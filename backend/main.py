import asyncio
import http.client
import json
import logging
import os
import re
import socket
import threading
import time
import unicodedata
import uuid
from concurrent.futures import wait
from datetime import datetime, timezone
from functools import lru_cache
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, quote, urlparse
from urllib.request import Request as URLRequest, urlopen

import firebase_admin
from dotenv import load_dotenv
from firebase_admin import auth as firebase_auth
from firebase_admin import exceptions as firebase_exceptions
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request as FastAPIRequest
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google.auth import exceptions as google_auth_exceptions
from google.auth.exceptions import DefaultCredentialsError
from pydantic import BaseModel, Field, SecretStr, field_validator

from email_otp import (
    BrevoEmailSender,
    EmailOtpService,
    FirestoreOtpStore,
    OtpEmailError,
    OtpPurpose,
    OtpStorageError,
    load_hmac_secret,
)
from password_policy import validate_password
from rate_limiting import (
    JobDiscoveryRateLimitMiddleware,
    RateLimitConfig,
    RateLimitStorageError,
    RateLimiter,
    resolve_client_ip,
)
from provider_controls import (
    BoundedThreadPoolExecutor,
    COMPANY_BOARD_MAX_FETCHES_PER_SEARCH,
    PROVIDER_CONCURRENCY_LEASE_SECONDS,
    PROVIDER_MAX_CONCURRENT,
    PROVIDER_MAX_PENDING,
    PROVIDER_SINGLEFLIGHT_WAIT_SECONDS,
    PROVIDER_WORKERS,
    ProviderCapacityExceeded,
    ProviderConcurrency,
)

load_dotenv(Path(__file__).with_name(".env"))
logging.getLogger(__name__).warning(
    "CareerScout backend loaded; FIREBASE_PROJECT_ID configured: %s; YOUTUBE_API_KEY configured: %s",
    bool(os.environ.get("FIREBASE_PROJECT_ID", "").strip()),
    bool(os.environ.get("YOUTUBE_API_KEY", "").strip()),
)


def _positive_environment_integer(name, default):
    try:
        value = int(os.environ.get(name, str(default)))
    except ValueError as error:
        raise ValueError(f"{name} must be a positive integer.") from error
    if value < 1:
        raise ValueError(f"{name} must be a positive integer.")
    return value


JOB_DISCOVERY_MAX_REQUEST_BODY_BYTES = _positive_environment_integer(
    "CAREERSCOUT_JOB_DISCOVERY_MAX_REQUEST_BODY_BYTES",
    64 * 1024,
)
YOUTUBE_MAX_RESPONSE_BYTES = _positive_environment_integer(
    "CAREERSCOUT_YOUTUBE_MAX_RESPONSE_BYTES",
    2 * 1024 * 1024,
)
YOUTUBE_MAX_PAGE_TOKEN_LENGTH = 512


class JobDiscoveryBodySizeLimitMiddleware:
    def __init__(self, app, max_body_bytes):
        self.app = app
        self.max_body_bytes = max_body_bytes

    async def __call__(self, scope, receive, send):
        if (
            scope["type"] != "http"
            or scope.get("path") != "/api/job-discovery"
            or scope.get("method") != "POST"
        ):
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers", ()))
        content_length = headers.get(b"content-length")
        if content_length:
            try:
                declared_length = int(content_length)
            except ValueError:
                declared_length = None
            if declared_length is not None and declared_length > self.max_body_bytes:
                await JSONResponse(
                    status_code=413,
                    content={"detail": "Request body exceeds the allowed size."},
                )(scope, receive, send)
                return

        messages = []
        total_bytes = 0
        while True:
            message = await receive()
            if message["type"] != "http.request":
                messages.append(message)
                break
            total_bytes += len(message.get("body", b""))
            if total_bytes > self.max_body_bytes:
                await JSONResponse(
                    status_code=413,
                    content={"detail": "Request body exceeds the allowed size."},
                )(scope, receive, send)
                return
            messages.append(message)
            if not message.get("more_body", False):
                break

        remaining_messages = iter(messages)

        async def replay_receive():
            return next(remaining_messages, None) or await receive()

        await self.app(scope, replay_receive, send)


rate_limit_config = RateLimitConfig.from_environment()
rate_limiter = RateLimiter(rate_limit_config)
provider_concurrency = ProviderConcurrency(
    storage=rate_limit_config.storage,
    redis_url=rate_limit_config.redis_url,
    max_concurrent=PROVIDER_MAX_CONCURRENT,
    lease_seconds=PROVIDER_CONCURRENCY_LEASE_SECONDS,
)
provider_executor = BoundedThreadPoolExecutor(
    max_workers=PROVIDER_WORKERS,
    max_pending=PROVIDER_MAX_PENDING,
)
app = FastAPI(title="CareerScout AI API")
app.add_middleware(
    JobDiscoveryBodySizeLimitMiddleware,
    max_body_bytes=JOB_DISCOVERY_MAX_REQUEST_BODY_BYTES,
)
app.add_middleware(
    JobDiscoveryRateLimitMiddleware,
    limiter=rate_limiter,
    config=rate_limit_config,
)
additional_cors_origins = [
    origin.strip().rstrip("/")
    for origin in os.environ.get("CAREERSCOUT_ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
        *additional_cors_origins,
    ],
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["Retry-After"],
)
bearer_scheme = HTTPBearer(auto_error=False)


@app.on_event("startup")
async def startup_rate_limiter():
    try:
        await rate_limiter.startup()
        await asyncio.to_thread(provider_concurrency.startup)
    except Exception:
        try:
            await rate_limiter.shutdown()
        finally:
            await asyncio.to_thread(provider_concurrency.shutdown)
        raise


@app.on_event("shutdown")
async def shutdown_rate_limiter():
    try:
        await rate_limiter.shutdown()
    finally:
        await asyncio.to_thread(provider_concurrency.shutdown)


YOUTUBE_LANGUAGES = {
    "en": "English",
    "kn": "Kannada",
    "hi": "Hindi",
    "te": "Telugu",
    "ta": "Tamil",
    "ml": "Malayalam",
    "mr": "Marathi",
    "bn": "Bengali",
}
REMOTIVE_API_URL = "https://remotive.com/api/remote-jobs?limit=100"
REMOTIVE_CACHE_SECONDS = 8 * 60 * 60
REMOTIVE_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
JOB_DISCOVERY_MAX_RESULTS = 500
JOB_DISCOVERY_MAX_CATEGORY_TERMS = 400
JOBICY_API_URL = "https://jobicy.com/api/jobs"
JOBICY_CACHE_SECONDS = 60 * 60
JOBICY_CACHE_MAX_ENTRIES = 128
JOBICY_PAGE_SIZE = 200
JOBICY_MAX_PAGES = 2
JOBICY_MAX_RESPONSE_BYTES = 8 * 1024 * 1024
JOBSFORCE_INDIA_API_URL = "https://jobsforceindia.com/api/public/v1/jobs"
JOBSFORCE_INDIA_CACHE_SECONDS = 60 * 60
JOBSFORCE_INDIA_CACHE_MAX_ENTRIES = 512
JOBSFORCE_INDIA_PAGE_SIZE = 20
JOBSFORCE_INDIA_MAX_PAGE = 10000
JOBSFORCE_INDIA_MAX_PAGES_PER_SEARCH = 3
JOBSFORCE_INDIA_MAX_RESULTS_PER_SEARCH = 20
JOBSFORCE_INDIA_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
_job_cache = {"jobs": None, "fetched_at": None, "expires_at": 0.0}
_job_cache_lock = threading.Lock()
_jobicy_cache = {}
_jobicy_stale_cache = {}
_jobicy_cache_lock = threading.Lock()
_jobsforce_india_cache = {}
_jobsforce_india_stale_cache = {}
_jobsforce_india_cache_lock = threading.Lock()
COMPANY_BOARD_CACHE_SECONDS = 15 * 60
COMPANY_BOARD_MAX_RESULTS = 500
COMPANY_BOARD_TIMEOUT_SECONDS = 5
COMPANY_BOARD_MAX_CONFIGS = 12
_company_board_cache = {}
_company_board_cache_lock = threading.Lock()
JOB_DISCOVERY_DEADLINE_SECONDS = _positive_environment_integer(
    "CAREERSCOUT_JOB_DISCOVERY_DEADLINE_SECONDS",
    15,
)
JOB_DISCOVERY_STALE_CACHE_MAX_AGE_SECONDS = _positive_environment_integer(
    "CAREERSCOUT_JOB_DISCOVERY_STALE_CACHE_MAX_AGE_SECONDS",
    24 * 60 * 60,
)


def _cache_entry_within_max_age(fetched_at):
    if not isinstance(fetched_at, str) or not fetched_at:
        return False
    try:
        fetched_datetime = datetime.fromisoformat(fetched_at)
    except ValueError:
        return False
    if fetched_datetime.tzinfo is None:
        fetched_datetime = fetched_datetime.replace(tzinfo=timezone.utc)
    age_seconds = max(
        0.0,
        (datetime.now(timezone.utc) - fetched_datetime).total_seconds(),
    )
    return age_seconds <= JOB_DISCOVERY_STALE_CACHE_MAX_AGE_SECONDS


def _store_bounded_cache_entry(cache, key, entry, max_entries):
    cache.pop(key, None)
    cache[key] = entry
    while len(cache) > max_entries:
        cache.pop(next(iter(cache)))


def _prune_provider_cache(cache, stale_cache, now, max_entries):
    for key, entry in tuple(cache.items()):
        if now < entry.get("expires_at", 0.0):
            continue
        cache.pop(key, None)
        if _cache_entry_within_max_age(entry.get("fetched_at")):
            _store_bounded_cache_entry(
                stale_cache,
                key,
                entry,
                max_entries,
            )

    for key, entry in tuple(stale_cache.items()):
        if not _cache_entry_within_max_age(entry.get("fetched_at")):
            stale_cache.pop(key, None)

    while len(cache) > max_entries:
        cache.pop(next(iter(cache)))
    while len(stale_cache) > max_entries:
        stale_cache.pop(next(iter(stale_cache)))


def _stale_provider_cache(provider_name, keyword="", config=None):
    if provider_name == "Remotive":
        if not _job_cache_lock.acquire(blocking=False):
            return None
        try:
            cached = dict(_job_cache)
        finally:
            _job_cache_lock.release()
    elif provider_name == "Jobicy":
        cache_key = keyword.strip().casefold() if isinstance(keyword, str) else ""
        if not _jobicy_cache_lock.acquire(blocking=False):
            return None
        try:
            _prune_provider_cache(
                _jobicy_cache,
                _jobicy_stale_cache,
                time.monotonic(),
                JOBICY_CACHE_MAX_ENTRIES,
            )
            cached = _jobicy_cache.get(cache_key) or _jobicy_stale_cache.get(cache_key)
            cached = dict(cached) if cached else None
        finally:
            _jobicy_cache_lock.release()
    elif provider_name == "JobsForce India" and config:
        cache_key = (
            (config.get("city") or "").strip().casefold(),
            config.get("page", 1),
        )
        if not _jobsforce_india_cache_lock.acquire(blocking=False):
            return None
        try:
            _prune_provider_cache(
                _jobsforce_india_cache,
                _jobsforce_india_stale_cache,
                time.monotonic(),
                JOBSFORCE_INDIA_CACHE_MAX_ENTRIES,
            )
            cached = (
                _jobsforce_india_cache.get(cache_key)
                or _jobsforce_india_stale_cache.get(cache_key)
            )
            cached = dict(cached) if cached else None
        finally:
            _jobsforce_india_cache_lock.release()
    elif provider_name in {"Greenhouse", "Lever", "Ashby"} and config:
        provider = provider_name.casefold()
        board = config.get("boards", {}).get(provider)
        if not board:
            return None
        company_identity = ":".join((
            _normalize_company_name(config.get("normalizedName", "")),
            _normalize_company_name(config.get("company", "")),
        ))
        cache_key = f"{provider}:{board.casefold()}:{company_identity}"
        if not _company_board_cache_lock.acquire(blocking=False):
            return None
        try:
            cached = _company_board_cache.get(cache_key)
            cached = dict(cached) if cached else None
        finally:
            _company_board_cache_lock.release()
    else:
        return None

    if (
        not cached
        or not isinstance(cached.get("jobs"), list)
        or not cached["jobs"]
        or not _cache_entry_within_max_age(cached.get("fetched_at"))
    ):
        return None
    return cached["jobs"], cached["fetched_at"], cached.get("pagination")


class JobDiscoverySearchRequest(BaseModel):
    query: str | None = Field(default=None, max_length=100)
    category: list[str] = Field(default_factory=list, max_length=JOB_DISCOVERY_MAX_CATEGORY_TERMS)
    role_terms: list[str] = Field(default_factory=list, alias="roleTerms", max_length=12)
    skills: list[str] = Field(default_factory=list, max_length=30)
    company: str | None = Field(default=None, max_length=120)
    location: str | None = Field(default=None, max_length=120)
    work_mode: str | None = Field(default=None, alias="workMode", max_length=30)
    employment_type: str | None = Field(default=None, alias="employmentType", max_length=50)
    experience: str | None = Field(default=None, max_length=50)
    region: str | None = Field(default=None, pattern="^(India|Worldwide)$")
    jobs_force_page: int = Field(
        default=1,
        alias="jobsForcePage",
        ge=1,
        le=JOBSFORCE_INDIA_MAX_PAGE,
    )
    jobs_force_offset: int = Field(
        default=0,
        alias="jobsForceOffset",
        ge=0,
        lt=JOBSFORCE_INDIA_PAGE_SIZE,
    )
    mode: str = Field(default="jobs", pattern="^(jobs|company)$")
    remote_only: bool = Field(default=False, alias="remoteOnly")
    limit: int = Field(default=100, ge=1, le=JOB_DISCOVERY_MAX_RESULTS)


class _JobDescriptionParser(HTMLParser):
    _BLOCK_TAGS = {"br", "div", "li", "p", "tr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.hidden_depth = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}:
            self.hidden_depth += 1
        elif not self.hidden_depth and tag in self._BLOCK_TAGS:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in {"script", "style"} and self.hidden_depth:
            self.hidden_depth -= 1
        elif not self.hidden_depth and tag in self._BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.hidden_depth:
            self.parts.append(data)


def _plain_job_description(value):
    if not isinstance(value, str):
        return ""
    parser = _JobDescriptionParser()
    parser.feed(value[:50000])
    return re.sub(r"\n{3,}", "\n\n", "".join(parser.parts)).strip()[:20000]


_EXPERIENCE_METADATA_FIELDS = (
    ("Experience level", "experienceLevel"),
    ("Experience level", "experience_level"),
    ("Job level", "jobLevel"),
    ("Job level", "job_level"),
    ("Seniority", "seniority"),
    ("Seniority", "seniorityLevel"),
    ("Seniority", "seniority_level"),
    ("Career level", "careerLevel"),
    ("Career level", "career_level"),
    ("Level", "level"),
    ("Experience", "experience"),
)


def _normalize_experience_metadata(item, extra_fields=(), custom_metadata=False):
    entries = []
    seen = set()

    def add(label, value):
        if not isinstance(value, str) or not value.strip():
            return
        normalized = (label.casefold(), value.strip().casefold())
        if normalized in seen:
            return
        seen.add(normalized)
        entries.append({"label": label[:100], "value": value.strip()[:500]})

    for label, key in (*_EXPERIENCE_METADATA_FIELDS, *extra_fields):
        value = item
        for part in key.split("."):
            value = value.get(part) if isinstance(value, dict) else None
        add(label, value)

    if custom_metadata and isinstance(item.get("metadata"), list):
        for field in item["metadata"]:
            if not isinstance(field, dict):
                continue
            label = field.get("name")
            value = field.get("value")
            normalized_label = _normalize_company_name(label)
            if isinstance(label, str) and (
                re.search(r"\b(experience|seniority|career level|job level)\b", normalized_label)
                or normalized_label == "level"
            ):
                add(label, value)

    return entries[:20]


def _experience_level_text(metadata):
    values = []
    seen = set()
    for entry in metadata:
        value = entry["value"]
        normalized = value.casefold()
        if normalized not in seen:
            values.append(value)
            seen.add(normalized)
    return " / ".join(values)[:500]


def _normalize_remotive_job(item):
    if not isinstance(item, dict):
        return None

    title = item.get("title")
    company = item.get("company_name")
    url = item.get("url")
    if not all(isinstance(value, str) and value.strip() for value in (title, company, url)):
        return None

    try:
        parsed_url = urlparse(url.strip())
    except ValueError:
        return None
    host = (parsed_url.hostname or "").lower()
    if parsed_url.scheme != "https" or not (host == "remotive.com" or host.endswith(".remotive.com")):
        return None

    def optional_text(key, max_length=500):
        value = item.get(key)
        return value.strip()[:max_length] if isinstance(value, str) else ""

    tags = item.get("tags")
    experience_metadata = _normalize_experience_metadata(item)
    return {
        "id": str(item.get("id", ""))[:100],
        "title": title.strip()[:200],
        "company": company.strip()[:200],
        "location": optional_text("candidate_required_location"),
        "publicationDate": optional_text("publication_date", 40),
        "description": _plain_job_description(item.get("description")),
        "url": url.strip()[:2048],
        "category": optional_text("category"),
        "employmentType": optional_text("job_type", 100),
        "experienceLevel": _experience_level_text(experience_metadata),
        "experienceMetadata": experience_metadata,
        "workMode": "Remote",
        "salary": optional_text("salary", 200),
        "skills": [
            tag.strip()[:100]
            for tag in tags[:30]
            if isinstance(tag, str) and tag.strip()
        ] if isinstance(tags, list) else [],
        "isRemote": True,
        "source": "Remotive",
        "sourceType": "aggregator",
        "sourceLabel": "Remotive job aggregator",
    }


def _get_remotive_jobs():
    now = time.monotonic()
    if _job_cache["jobs"] is not None and now < _job_cache["expires_at"]:
        return _job_cache["jobs"], _job_cache["fetched_at"], True

    with _job_cache_lock:
        now = time.monotonic()
        if _job_cache["jobs"] is not None and now < _job_cache["expires_at"]:
            return _job_cache["jobs"], _job_cache["fetched_at"], True

        request = URLRequest(
            REMOTIVE_API_URL,
            headers={
                "Accept": "application/json",
                "User-Agent": "CareerScout-AI/1.0 (job discovery; https://remotive.com)",
            },
        )
        try:
            with provider_concurrency.permit() as lease:
                with urlopen(request, timeout=10) as response:
                    body = _read_provider_response(
                        response,
                        REMOTIVE_MAX_RESPONSE_BYTES,
                        lease_guards=(lease,),
                    )
        except HTTPError as error:
            logging.getLogger(__name__).warning(
                "Remotive job search failed: status=%s", error.code
            )
            raise HTTPException(
                status_code=503,
                detail="Remote job listings are temporarily unavailable. Please try again later.",
            ) from error
        except (URLError, TimeoutError, OSError, json.JSONDecodeError, ValueError) as error:
            logging.getLogger(__name__).warning(
                "Remotive job search failed: exception_type=%s",
                _safe_exception_type(error),
            )
            raise HTTPException(
                status_code=503,
                detail="Remote job listings are temporarily unavailable. Please try again later.",
            ) from error

        if len(body) > REMOTIVE_MAX_RESPONSE_BYTES:
            raise HTTPException(
                status_code=502,
                detail="The remote job provider returned an invalid response.",
            )
        try:
            payload = json.loads(body)
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise HTTPException(
                status_code=502,
                detail="The remote job provider returned an invalid response.",
            ) from error

        if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
            raise HTTPException(
                status_code=502,
                detail="The remote job provider returned an invalid response.",
            )

        jobs = [
            job for job in (_normalize_remotive_job(item) for item in payload["jobs"])
            if job is not None
        ][:100]
        if payload["jobs"] and not jobs:
            raise HTTPException(
                status_code=502,
                detail="The remote job provider returned an invalid response.",
            )

        fetched_at = datetime.now(timezone.utc).isoformat()
        _job_cache.update(
            jobs=jobs,
            fetched_at=fetched_at,
            expires_at=time.monotonic() + REMOTIVE_CACHE_SECONDS,
        )
        return jobs, fetched_at, False


def _normalize_company_name(value):
    if not isinstance(value, str):
        return ""
    normalized = re.sub(r"[^a-z0-9]+", " ", value.casefold()).strip()
    normalized = re.sub(r"\bfront\s+end\b", "frontend", normalized)
    normalized = re.sub(r"\bback\s+end\b", "backend", normalized)
    normalized = re.sub(r"\bfull\s+stack\b", "fullstack", normalized)
    return normalized


def _normalize_jobicy_job(item):
    if not isinstance(item, dict):
        return None
    title = item.get("jobTitle")
    company = item.get("companyName")
    url = item.get("url")
    if not all(isinstance(value, str) and value.strip() for value in (title, company, url)):
        return None
    try:
        parsed_url = urlparse(url.strip())
    except ValueError:
        return None
    if parsed_url.scheme != "https" or (parsed_url.hostname or "").lower() not in {"jobicy.com", "www.jobicy.com"}:
        return None

    job_types = item.get("jobType")
    industries = item.get("jobIndustry")
    salary_min = item.get("salaryMin")
    salary_max = item.get("salaryMax")
    salary_currency = item.get("salaryCurrency")
    salary_period = item.get("salaryPeriod")
    salary = ""
    numeric_salary = [
        f"{value:,.0f}" for value in (salary_min, salary_max)
        if isinstance(value, (int, float)) and not isinstance(value, bool)
    ]
    if numeric_salary:
        amount = " - ".join(numeric_salary)
        currency = salary_currency.strip() if isinstance(salary_currency, str) else ""
        period = salary_period.strip() if isinstance(salary_period, str) else ""
        salary = " ".join(part for part in (currency, amount, period) if part)[:200]

    job_level = item.get("jobLevel")
    experience_metadata = _normalize_experience_metadata(item)
    location = item.get("jobGeo")
    description = item.get("jobDescription") or item.get("jobExcerpt")
    provider_id = str(item.get("id", "")).strip()
    return {
        "id": f"jobicy:{provider_id[:100]}" if provider_id else "",
        "title": title.strip()[:200],
        "company": company.strip()[:200],
        "location": location.strip()[:300] if isinstance(location, str) else "",
        "employmentType": ", ".join(
            value.strip()[:100] for value in job_types[:10]
            if isinstance(value, str) and value.strip()
        ) if isinstance(job_types, list) else "",
        "experienceLevel": _experience_level_text(experience_metadata)
        or (job_level.strip()[:500] if isinstance(job_level, str) else ""),
        "experienceMetadata": experience_metadata,
        "workMode": "Remote",
        "salary": salary,
        "skills": [],
        "description": _plain_job_description(description),
        "publicationDate": item.get("pubDate", "")[:40] if isinstance(item.get("pubDate"), str) else "",
        "url": url.strip()[:2048],
        "category": ", ".join(
            value.strip()[:100] for value in industries[:10]
            if isinstance(value, str) and value.strip()
        ) if isinstance(industries, list) else "",
        "isRemote": True,
        "source": "Jobicy",
        "sourceType": "aggregator",
        "sourceLabel": "Jobicy remote job aggregator",
    }


def _get_jobicy_jobs(keyword=""):
    normalized_keyword = keyword.strip().casefold() if isinstance(keyword, str) else ""
    cache_key = normalized_keyword
    with _jobicy_cache_lock:
        now = time.monotonic()
        _prune_provider_cache(
            _jobicy_cache,
            _jobicy_stale_cache,
            now,
            JOBICY_CACHE_MAX_ENTRIES,
        )
        cached_result = _jobicy_cache.get(cache_key)
        if cached_result and now < cached_result["expires_at"]:
            _jobicy_cache.pop(cache_key)
            _jobicy_cache[cache_key] = cached_result
            return cached_result["jobs"], cached_result["fetched_at"], True, cached_result["warnings"]

        jobs = []
        warnings = []
        cursor = ""
        seen_cursors = set()
        for page in range(JOBICY_MAX_PAGES):
            params = {"count": JOBICY_PAGE_SIZE}
            if normalized_keyword:
                params["tag"] = keyword.strip()
            if cursor:
                params["cursor"] = cursor
            url = f"{JOBICY_API_URL}?{urlencode(params)}"
            try:
                payload = _provider_json(url, "Jobicy", JOBICY_MAX_RESPONSE_BYTES)
            except (HTTPException, ValueError) as error:
                if page == 0:
                    raise
                warnings.append(f"Jobicy pagination stopped after a provider error: {error}")
                break
            if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
                if page == 0:
                    raise ValueError("Jobicy returned an invalid job-feed response.")
                warnings.append("Jobicy pagination stopped because a later response was invalid.")
                break

            page_jobs = [
                job for job in (_normalize_jobicy_job(item) for item in payload["jobs"])
                if job is not None
            ]
            if payload["jobs"] and not page_jobs:
                if page == 0:
                    raise ValueError("Jobicy returned no valid listings.")
                warnings.append("Jobicy pagination stopped because a later page had no valid listings.")
                break
            jobs.extend(page_jobs)
            next_cursor = payload.get("nextCursor")
            if not isinstance(next_cursor, str) or not next_cursor.strip():
                break
            cursor = next_cursor.strip()
            if cursor in seen_cursors:
                warnings.append("Jobicy pagination stopped because the provider repeated a cursor.")
                break
            seen_cursors.add(cursor)
            if page == JOBICY_MAX_PAGES - 1:
                warnings.append(
                    f"Jobicy retrieval was capped at {JOBICY_MAX_PAGES} cursor pages."
                )
                break

        if not jobs and warnings:
            raise ValueError(warnings[0])
        jobs = _deduplicate_provider_jobs(jobs)
        fetched_at = datetime.now(timezone.utc).isoformat()
        cache_entry = {
            "jobs": jobs,
            "fetched_at": fetched_at,
            "expires_at": time.monotonic() + JOBICY_CACHE_SECONDS,
            "warnings": warnings,
        }
        _jobicy_stale_cache.pop(cache_key, None)
        _store_bounded_cache_entry(
            _jobicy_cache,
            cache_key,
            cache_entry,
            JOBICY_CACHE_MAX_ENTRIES,
        )
        return jobs, fetched_at, False, warnings


def _jobsforce_india_https_url(value):
    if not isinstance(value, str) or not value.strip():
        return ""
    try:
        parsed_url = urlparse(value.strip())
        host = (parsed_url.hostname or "").lower()
        port = parsed_url.port
    except ValueError:
        return ""
    if (
        parsed_url.scheme != "https"
        or host not in {"jobsforceindia.com", "www.jobsforceindia.com"}
        or parsed_url.username
        or parsed_url.password
        or (port is not None and port != 443)
    ):
        return ""
    return value.strip()[:2048]


def _normalize_jobsforce_india_job(item):
    if not isinstance(item, dict):
        return None

    title = item.get("title")
    listing_url = _jobsforce_india_https_url(item.get("url"))
    if not isinstance(title, str) or not title.strip() or not listing_url:
        return None

    hiring = item.get("hiring")
    hiring = hiring if isinstance(hiring, dict) else {}
    if isinstance(hiring.get("type"), str) and hiring["type"].strip().casefold() == "agency":
        company = "JobsForce India (recruiting for a confidential client)"
    else:
        company = next(
            (
                value.strip()[:200]
                for value in (hiring.get("display"), hiring.get("employer"), hiring.get("name"))
                if isinstance(value, str) and value.strip()
            ),
            "Employer not specified",
        )

    location_data = item.get("location")
    location_data = location_data if isinstance(location_data, dict) else {}
    location_parts = [
        value.strip()[:150]
        for value in (
            location_data.get("city"),
            location_data.get("state"),
            location_data.get("country"),
        )
        if isinstance(value, str) and value.strip()
    ]
    country = location_data.get("country")
    confirmed_india = isinstance(country, str) and country.strip().casefold() in {
        "india", "in", "ind",
    }

    work_mode = item.get("work_mode")
    work_mode = work_mode.strip()[:100] if isinstance(work_mode, str) else ""
    is_remote_value = location_data.get("remote")
    if isinstance(is_remote_value, bool):
        is_remote = is_remote_value
    elif work_mode.casefold() == "remote":
        is_remote = True
    elif work_mode.casefold() in {"hybrid", "on-site", "onsite", "office"}:
        is_remote = False
    else:
        is_remote = None

    def optional_text(value, max_length=500):
        return value.strip()[:max_length] if isinstance(value, str) else ""

    salary_data = item.get("salary")
    salary_data = salary_data if isinstance(salary_data, dict) else {}
    experience_data = item.get("experience")
    experience_data = experience_data if isinstance(experience_data, dict) else {}
    apply_url = _jobsforce_india_https_url(item.get("apply_url"))
    provider_id = str(item.get("id", "")).strip()
    normalized = {
        "id": f"jobsforce-india:{provider_id[:100]}" if provider_id else "",
        "title": title.strip()[:200],
        "company": company,
        "location": ", ".join(location_parts)[:300],
        "publicationDate": optional_text(item.get("posted_date"), 40),
        "description": _plain_job_description(item.get("summary")),
        "url": listing_url,
        "category": optional_text(item.get("category")),
        "employmentType": optional_text(item.get("job_type"), 100),
        "experienceLevel": optional_text(experience_data.get("label")),
        "experienceMetadata": [],
        "workMode": work_mode,
        "salary": optional_text(salary_data.get("label"), 200),
        "skills": [],
        "isRemote": is_remote,
        "source": "JobsForce India",
        "sourceType": "aggregator",
        "sourceLabel": "JobsForce India job listings",
    }
    if confirmed_india:
        normalized["region"] = "India"
    if isinstance(country, str) and country.strip():
        normalized["country"] = country.strip()[:100]
    if apply_url:
        normalized["applyUrl"] = apply_url
    return normalized


def _get_jobsforce_india_jobs(city="", page=1):
    city = city.strip() if isinstance(city, str) else ""
    try:
        page = int(page)
    except (TypeError, ValueError) as error:
        raise ValueError("JobsForce India page must be a positive integer.") from error
    if page < 1 or page > JOBSFORCE_INDIA_MAX_PAGE:
        raise ValueError("JobsForce India page is outside the supported range.")

    cache_key = (city.casefold(), page)
    with _jobsforce_india_cache_lock:
        now = time.monotonic()
        _prune_provider_cache(
            _jobsforce_india_cache,
            _jobsforce_india_stale_cache,
            now,
            JOBSFORCE_INDIA_CACHE_MAX_ENTRIES,
        )
        cached_result = _jobsforce_india_cache.get(cache_key)
        if cached_result and now < cached_result["expires_at"]:
            _jobsforce_india_cache.pop(cache_key)
            _jobsforce_india_cache[cache_key] = cached_result
            return (
                cached_result["jobs"],
                cached_result["fetched_at"],
                True,
                cached_result["warnings"],
                cached_result["pagination"],
            )

        params = {
            "page": page,
            "per_page": JOBSFORCE_INDIA_PAGE_SIZE,
        }
        if city:
            params["city"] = city
        payload = _provider_json(
            f"{JOBSFORCE_INDIA_API_URL}?{urlencode(params)}",
            "JobsForce India",
            JOBSFORCE_INDIA_MAX_RESPONSE_BYTES,
        )
        if not isinstance(payload, dict) or not isinstance(payload.get("results"), list):
            raise ValueError("JobsForce India returned an invalid job-feed response.")

        jobs = _deduplicate_provider_jobs([
            job for job in (
                _normalize_jobsforce_india_job(item)
                for item in payload["results"][:JOBSFORCE_INDIA_PAGE_SIZE]
            )
            if job is not None
        ])
        if payload["results"] and not jobs:
            raise ValueError("JobsForce India returned no valid listings.")

        warnings = []
        has_more = payload.get("has_more") is True
        next_page = payload.get("next_page")
        if isinstance(next_page, str) and next_page.isdigit():
            next_page = int(next_page)
        valid_next_page = (
            isinstance(next_page, int)
            and not isinstance(next_page, bool)
            and page < next_page <= JOBSFORCE_INDIA_MAX_PAGE
        )
        if has_more and not valid_next_page:
            warnings.append(
                "JobsForce India reported more listings without a valid next page."
            )
        pagination = {
            "hasMore": has_more and valid_next_page,
            "nextPage": next_page if has_more and valid_next_page else None,
        }
        fetched_at = datetime.now(timezone.utc).isoformat()
        cache_entry = {
            "jobs": jobs,
            "fetched_at": fetched_at,
            "expires_at": time.monotonic() + JOBSFORCE_INDIA_CACHE_SECONDS,
            "warnings": warnings,
            "pagination": pagination,
        }
        _jobsforce_india_stale_cache.pop(cache_key, None)
        _store_bounded_cache_entry(
            _jobsforce_india_cache,
            cache_key,
            cache_entry,
            JOBSFORCE_INDIA_CACHE_MAX_ENTRIES,
        )
        return jobs, fetched_at, False, warnings, pagination


def _fetch_remotive_source(_keyword=""):
    return _get_remotive_jobs()


JOB_DISCOVERY_PROVIDERS = {
    "Remotive": lambda _keyword: _fetch_remotive_source(),
    "Jobicy": lambda keyword: _get_jobicy_jobs(keyword),
    "JobsForce India": lambda keyword, city="", page=1: _get_jobsforce_india_jobs(city, page),
}


def _safe_https_url(value):
    if not isinstance(value, str) or not value.strip():
        return ""
    try:
        parsed = urlparse(value.strip())
    except ValueError:
        return ""
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        return ""
    return value.strip()[:2048]


def _get_company_board_configs():
    raw = os.environ.get("COMPANY_JOB_BOARDS_JSON", "").strip()
    if not raw:
        return []
    try:
        configured = json.loads(raw)
    except json.JSONDecodeError as error:
        logging.getLogger(__name__).error(
            "Company job board configuration is invalid JSON: exception_type=%s",
            _safe_exception_type(error),
        )
        return []
    if not isinstance(configured, dict):
        logging.getLogger(__name__).error("Company job board configuration must be a JSON object.")
        return []

    configs = []
    seen_companies = set()
    for requested_name, details in configured.items():
        if not isinstance(requested_name, str) or not requested_name.strip() or not isinstance(details, dict):
            continue
        normalized_name = _normalize_company_name(requested_name)
        if not normalized_name or normalized_name in seen_companies:
            continue
        boards = details.get("boards", {})
        if not isinstance(boards, dict):
            boards = {}
        valid_boards = {
            provider: board.strip()
            for provider in ("greenhouse", "lever", "ashby")
            for board in [boards.get(provider)]
            if isinstance(board, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,120}", board.strip())
        }
        careers_url = _safe_https_url(details.get("careersUrl"))
        website = _safe_https_url(details.get("website"))
        config = {
            "key": requested_name,
            "company": str(details.get("officialName", requested_name)).strip()[:200],
            "normalizedName": normalized_name,
            "website": website,
            "careersUrl": careers_url,
            "description": details.get("description", "").strip()[:2000]
            if isinstance(details.get("description"), str) else "",
            "industry": details.get("industry", "").strip()[:200]
            if isinstance(details.get("industry"), str) else "",
            "headquarters": details.get("headquarters", "").strip()[:200]
            if isinstance(details.get("headquarters"), str) else "",
            "officeLocations": [
                location.strip()[:200]
                for location in details.get("officeLocations", [])[:30]
                if isinstance(location, str) and location.strip()
            ] if isinstance(details.get("officeLocations"), list) else [],
            "verifiedAt": details.get("verifiedAt", "").strip()[:40]
            if isinstance(details.get("verifiedAt"), str) else "",
            "boards": valid_boards,
        }
        configs.append(config)
        seen_companies.add(normalized_name)
    return configs


def _provider_json(
    url,
    source,
    max_response_bytes=REMOTIVE_MAX_RESPONSE_BYTES,
    lease_guard=None,
):
    request = URLRequest(
        url,
        headers={
            "Accept": "application/json",
            "User-Agent": "CareerScout-AI/1.0 (job discovery)",
        },
    )
    try:
        with provider_concurrency.permit() as lease:
            with urlopen(request, timeout=COMPANY_BOARD_TIMEOUT_SECONDS) as response:
                body = _read_provider_response(
                    response,
                    max_response_bytes,
                    lease_guards=tuple(
                        guard for guard in (lease, lease_guard) if guard is not None
                    ),
                )
    except (HTTPError, URLError, TimeoutError, OSError) as error:
        logging.getLogger(__name__).warning(
            "%s job source failed: exception_type=%s",
            source,
            _safe_exception_type(error),
        )
        raise ValueError(f"{source} is temporarily unavailable.") from error
    if len(body) > max_response_bytes:
        raise ValueError(f"{source} returned an oversized response.")
    try:
        return json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise ValueError(f"{source} returned invalid JSON.") from error


def _read_provider_response(response, max_response_bytes, lease_guards=()):
    for lease in lease_guards:
        lease.ensure_valid()
    if isinstance(response, http.client.HTTPResponse):
        body = bytearray()
        while len(body) <= max_response_bytes:
            for lease in lease_guards:
                lease.ensure_valid()
            chunk = response.read1(min(65536, max_response_bytes + 1 - len(body)))
            if not chunk:
                break
            body.extend(chunk)
        for lease in lease_guards:
            lease.ensure_valid()
        return bytes(body)
    body = response.read(max_response_bytes + 1)
    for lease in lease_guards:
        lease.ensure_valid()
    return body


def _normalize_company_board_job(provider, item, company):
    if not isinstance(item, dict):
        return None

    if provider == "greenhouse":
        title = item.get("title")
        location_data = item.get("location")
        location = location_data.get("name", "") if isinstance(location_data, dict) else ""
        url = item.get("absolute_url")
        description = item.get("content")
        published = item.get("updated_at")
        department = item.get("departments")
        category = ", ".join(
            value.get("name", "").strip()
            for value in department
            if isinstance(value, dict) and isinstance(value.get("name"), str) and value.get("name").strip()
        ) if isinstance(department, list) else ""
        job_id = item.get("id")
        experience_metadata = _normalize_experience_metadata(item, custom_metadata=True)
        employment = ""
        work_mode = ""
        salary = ""
    elif provider == "lever":
        categories = item.get("categories") if isinstance(item.get("categories"), dict) else {}
        title = item.get("text")
        location = categories.get("location", "") if isinstance(categories.get("location"), str) else ""
        url = item.get("hostedUrl")
        description = item.get("descriptionPlain") or item.get("description")
        published = item.get("createdAt")
        category = categories.get("team", "") if isinstance(categories.get("team"), str) else ""
        job_id = item.get("id")
        experience_metadata = _normalize_experience_metadata(
            item,
            extra_fields=(
                ("Experience level", "categories.experienceLevel"),
                ("Job level", "categories.jobLevel"),
                ("Seniority", "categories.seniority"),
                ("Seniority", "categories.seniorityLevel"),
                ("Seniority", "categories.seniority_level"),
                ("Level", "categories.level"),
                ("Experience level", "categories.experience_level"),
                ("Job level", "categories.job_level"),
            ),
        )
        employment = categories.get("commitment", "") if isinstance(categories.get("commitment"), str) else ""
        work_mode = item.get("workplaceType", "") if isinstance(item.get("workplaceType"), str) else ""
        salary = ""
    else:
        title = item.get("title")
        location = item.get("location", "") if isinstance(item.get("location"), str) else ""
        url = item.get("jobUrl")
        description = item.get("descriptionPlain") or item.get("description")
        published = item.get("publishedAt")
        category = item.get("department", "") if isinstance(item.get("department"), str) else ""
        job_id = item.get("id")
        experience_metadata = _normalize_experience_metadata(item)
        employment = item.get("employmentType", "") if isinstance(item.get("employmentType"), str) else ""
        work_mode = item.get("workplaceType", "") if isinstance(item.get("workplaceType"), str) else ""
        compensation = item.get("compensation") if isinstance(item.get("compensation"), dict) else {}
        salary = compensation.get("compensationTierSummary", "") if isinstance(
            compensation.get("compensationTierSummary"), str
        ) else ""

    if not isinstance(title, str) or not title.strip() or not isinstance(url, str):
        return None
    try:
        parsed_url = urlparse(url.strip())
    except ValueError:
        return None
    allowed_hosts = {
        "greenhouse": {"boards.greenhouse.io", "job-boards.greenhouse.io"},
        "lever": {"jobs.lever.co", "jobs.eu.lever.co"},
        "ashby": {"jobs.ashbyhq.com"},
    }[provider]
    if parsed_url.scheme != "https" or (parsed_url.hostname or "").lower() not in allowed_hosts:
        return None

    def safe_text(value, length=200):
        return value.strip()[:length] if isinstance(value, str) else ""

    source = {"greenhouse": "Greenhouse", "lever": "Lever", "ashby": "Ashby"}[provider]
    work_mode = safe_text(work_mode, 50)
    normalized_mode = work_mode.casefold()
    is_remote = True if "remote" in normalized_mode else (
        False if normalized_mode in {"onsite", "on-site", "in person", "in-person"} else None
    )
    return {
        "id": f"{provider}:{str(job_id)[:100]}" if job_id is not None else "",
        "title": title.strip()[:200],
        "company": company["company"],
        "location": safe_text(location, 300),
        "employmentType": safe_text(employment, 100),
        "experienceLevel": _experience_level_text(experience_metadata),
        "experienceMetadata": experience_metadata,
        "workMode": work_mode,
        "salary": safe_text(salary, 200),
        "skills": [],
        "description": _plain_job_description(description),
        "publicationDate": safe_text(published, 40),
        "url": url.strip()[:2048],
        "category": safe_text(category, 200),
        "isRemote": is_remote,
        "source": source,
        "sourceType": "official_company_board",
        "sourceLabel": f"Official {source} company board",
    }


def _fetch_company_board(provider, board, company):
    company_identity = ":".join((
        _normalize_company_name(company.get("normalizedName", "")),
        _normalize_company_name(company.get("company", "")),
    ))
    cache_key = f"{provider}:{board.casefold()}:{company_identity}"
    now = time.monotonic()
    with _company_board_cache_lock:
        cached = _company_board_cache.get(cache_key)
        if cached and now < cached["expires_at"]:
            return cached["jobs"], cached["fetched_at"], True

    with provider_concurrency.singleflight(
        cache_key,
        PROVIDER_SINGLEFLIGHT_WAIT_SECONDS,
    ) as singleflight_lease:
        now = time.monotonic()
        with _company_board_cache_lock:
            cached = _company_board_cache.get(cache_key)
            if cached and now < cached["expires_at"]:
                return cached["jobs"], cached["fetched_at"], True

        shared_cache = provider_concurrency.get_shared_board_cache(cache_key)
        if shared_cache is not None:
            jobs, fetched_at, expires_at = shared_cache
            try:
                fetched_datetime = datetime.fromisoformat(fetched_at)
                if fetched_datetime.tzinfo is None:
                    fetched_datetime = fetched_datetime.replace(tzinfo=timezone.utc)
                age = max(
                    0.0,
                    (datetime.now(timezone.utc) - fetched_datetime).total_seconds(),
                )
            except ValueError:
                age = COMPANY_BOARD_CACHE_SECONDS
            remaining = min(
                expires_at - time.time(),
                COMPANY_BOARD_CACHE_SECONDS - age,
            )
            if remaining > 0:
                singleflight_lease.ensure_valid()
                with _company_board_cache_lock:
                    _company_board_cache[cache_key] = {
                        "jobs": jobs,
                        "fetched_at": fetched_at,
                        "expires_at": time.monotonic() + remaining,
                    }
                return jobs, fetched_at, True

        encoded_board = quote(board, safe="")
        if provider == "greenhouse":
            url = f"https://boards-api.greenhouse.io/v1/boards/{encoded_board}/jobs?content=true"
        elif provider == "lever":
            url = f"https://api.lever.co/v0/postings/{encoded_board}?mode=json"
        else:
            url = f"https://api.ashbyhq.com/posting-api/job-board/{encoded_board}?includeCompensation=true"
        payload = _provider_json(
            url,
            provider.title(),
            lease_guard=singleflight_lease,
        )
        if provider == "greenhouse":
            records = payload.get("jobs") if isinstance(payload, dict) else None
        elif provider == "lever":
            records = payload
        else:
            records = payload.get("jobs") if isinstance(payload, dict) else None
        if not isinstance(records, list):
            raise ValueError(f"{provider.title()} returned an invalid job-board response.")

        jobs = [
            job
            for job in (_normalize_company_board_job(provider, item, company) for item in records[:COMPANY_BOARD_MAX_RESULTS])
            if job is not None
        ]
        fetched_at = datetime.now(timezone.utc).isoformat()
        singleflight_lease.ensure_valid()
        provider_concurrency.set_shared_board_cache(
            cache_key,
            jobs,
            fetched_at,
            COMPANY_BOARD_CACHE_SECONDS,
        )
        singleflight_lease.ensure_valid()
        with _company_board_cache_lock:
            _company_board_cache[cache_key] = {
                "jobs": jobs,
                "fetched_at": fetched_at,
                "expires_at": time.monotonic() + COMPANY_BOARD_CACHE_SECONDS,
            }
        return jobs, fetched_at, False


def _fetch_board_config(config):
    jobs = []
    fetched_at = ""
    cached = True
    errors = []
    for provider, board in config["boards"].items():
        try:
            provider_jobs, provider_fetched_at, provider_cached = _fetch_company_board(provider, board, config)
            jobs.extend(provider_jobs)
            fetched_at = max(fetched_at, provider_fetched_at)
            cached = cached and provider_cached
        except (ValueError, HTTPException) as error:
            errors.append(str(error))
    return jobs, fetched_at, cached, errors


def _listing_identity(listing):
    parsed = urlparse(listing.get("url", ""))
    host = (parsed.hostname or "").lower()
    path = re.sub(r"/+", "/", parsed.path).rstrip("/").casefold()
    if host and path:
        return "url", host, path
    provider_id = str(listing.get("id", "")).strip().casefold()
    if provider_id:
        return "id", str(listing.get("source", "")).casefold(), provider_id
    return (
        _normalize_company_name(listing.get("company", "")),
        _normalize_company_name(listing.get("title", "")),
        _normalize_company_name(listing.get("location", "")),
    )


def _deduplicate_provider_jobs(jobs):
    unique = []
    seen = set()
    for job in jobs:
        url_identity = _listing_identity(job)
        id_identity = (
            "id",
            str(job.get("source", "")).casefold(),
            str(job.get("id", "")).strip().casefold(),
        ) if str(job.get("id", "")).strip() else None
        if url_identity in seen or (id_identity and id_identity in seen):
            continue
        seen.add(url_identity)
        if id_identity:
            seen.add(id_identity)
        unique.append(job)
    return unique


def _normalize_job_search_text(value):
    if not isinstance(value, str):
        return ""
    normalized = unicodedata.normalize("NFKD", value)
    normalized = "".join(character for character in normalized if not unicodedata.combining(character))
    normalized = normalized.casefold()
    normalized = re.sub(r"[^\w+#.]+", " ", normalized).replace("_", " ")
    normalized = re.sub(r"\s+", " ", normalized).strip()
    normalized = re.sub(r"\bfront end\b", "frontend", normalized)
    normalized = re.sub(r"\bback end\b", "backend", normalized)
    return re.sub(r"\bfull stack\b", "fullstack", normalized)


def _job_search_text(listing):
    parts = [
        listing.get("title", ""),
        listing.get("description", ""),
        listing.get("category", ""),
    ]
    skills = listing.get("skills", [])
    if isinstance(skills, list):
        parts.extend(skill for skill in skills if isinstance(skill, str))
    return _normalize_job_search_text(" ".join(part for part in parts if isinstance(part, str)))


_UNRESTRICTED_ROLE_VALUES = {
    "all type job",
    "all types job",
    "all type jobs",
    "all types jobs",
    "all job type",
    "all job types",
    "all types of job",
    "all types of jobs",
    "all jobs",
    "all roles",
    "any job",
    "any role",
}


def _is_unrestricted_role(value):
    normalized = _normalize_job_search_text(value)
    return not normalized or normalized in _UNRESTRICTED_ROLE_VALUES


def _is_unrestricted_selection(value):
    normalized = _normalize_job_search_text(value)
    return _is_unrestricted_role(normalized) or normalized in {"any skill", "any skills", "all skills"}


def _matches_search_phrase(text, phrase):
    normalized_text = _normalize_job_search_text(text)
    normalized_phrase = _normalize_job_search_text(phrase)
    if not normalized_text or not normalized_phrase:
        return False
    pattern = rf"(?<![^\W_]){re.escape(normalized_phrase)}(?![^\W_])"
    return re.search(pattern, normalized_text) is not None


def _matches_job_text(listing, terms):
    text = _job_search_text(listing)
    return all(term in text for term in terms)


def _matches_any_role_term(listing, terms):
    selected_terms = [term for term in terms if not _is_unrestricted_role(term)]
    if not selected_terms:
        return True
    text = _job_search_text(listing)
    return any(_matches_search_phrase(text, term) for term in selected_terms)


def _matches_any_search_phrase(listing, terms):
    selected_terms = [term for term in terms if not _is_unrestricted_selection(term)]
    if not selected_terms:
        return True
    text = _job_search_text(listing)
    return any(_matches_search_phrase(text, term) for term in selected_terms)


def _known_work_mode(listing):
    supplied = _normalize_job_search_text(listing.get("workMode", ""))
    if _matches_search_phrase(supplied, "hybrid"):
        return "Hybrid"
    if _matches_search_phrase(supplied, "remote"):
        return "Remote"
    if any(_matches_search_phrase(supplied, term) for term in ("on site", "onsite", "in person")):
        return "On-site"
    if listing.get("isRemote") is True:
        return "Remote"
    if listing.get("isRemote") is False:
        return "On-site"
    return ""


def _known_employment_types(listing):
    supplied = _normalize_job_search_text(listing.get("employmentType", ""))
    employment_terms = {
        "Full-time": ("full-time", "full time", "fulltime"),
        "Part-time": ("part-time", "part time", "parttime"),
        "Internship": ("internship", "intern"),
        "Contract": ("contract", "contractor"),
    }
    return [
        label for label, terms in employment_terms.items()
        if any(_matches_search_phrase(supplied, term) for term in terms)
    ]


def _canonical_work_mode(value):
    requested = _normalize_job_search_text(value)
    if requested in {"remote", "hybrid", "on site", "onsite"}:
        return "On-site" if requested in {"on site", "onsite"} else requested.title()
    return ""


def _canonical_employment_type(value):
    requested = _normalize_job_search_text(value)
    aliases = {
        "full time": "Full-time",
        "fulltime": "Full-time",
        "part time": "Part-time",
        "parttime": "Part-time",
        "intern": "Internship",
        "internship": "Internship",
        "contractor": "Contract",
        "contract": "Contract",
    }
    return aliases.get(requested, "")


_EXPERIENCE_CLASS_PATTERNS = (
    ("fresher/graduate", re.compile(r"\b(?:freshers?|graduates?|new grad(?:uate)?)\b")),
    ("entry-level", re.compile(r"\b(?:junior|entry level|apprentice|apprenticeship)\b")),
    ("experienced", re.compile(r"\b(?:senior|principal|staff|lead|director|experienced|mid level|mid senior)\b")),
)
_EXPERIENCE_TITLE_PATTERNS = (
    ("fresher/graduate", re.compile(r"\b(?:freshers?|graduates?|new grad(?:uate)?)\b")),
    ("entry-level", re.compile(r"\b(?:junior|entry level)\b")),
    ("experienced", re.compile(r"\b(?:senior|principal|experienced)\b")),
)
_DESCRIPTION_INTERNSHIP_PATTERN = re.compile(
    r"\b(?:internship\s+(?:position|role|opportunity|program)|summer\s+internship|"
    r"(?:as|working\s+as)\s+an?\s+intern|intern\s+(?:position|role|opportunity)|"
    r"(?:this|the|advertised)\s+(?:position|role|opportunity)\s+(?:is|will\s+be)\s+"
    r"(?:an?\s+)?(?:paid\s+)?internship|this\s+is\s+(?:an?\s+)?(?:paid\s+)?internship)\b",
    re.IGNORECASE,
)
_DESCRIPTION_FRESHER_PATTERN = re.compile(
    r"\b(?:open\s+to|welcome(?:d)?\s+to\s+apply|encouraged\s+to\s+apply|designed\s+for|"
    r"seeking|looking\s+for|ideal\s+for|intended\s+for|accept(?:ing)?\s+applications\s+from)"
    r"\s+(?:recent\s+|new\s+)?(?:college\s+)?(?:graduates?|grads?|freshers?)\b|"
    r"\b(?:recent|new)\s+(?:college\s+)?(?:graduates?|grads?|freshers?)\s+"
    r"(?:are\s+)?(?:welcome|encouraged|eligible|invited)\b",
    re.IGNORECASE,
)
_DESCRIPTION_NO_EXPERIENCE_PATTERN = re.compile(
    r"(?:^|[\r\n]|[.!?;:,]\s*|[-*]\s*)"
    r"(?:no\s+(?:(?:prior|previous|professional)\s+)?experience\s+(?:is\s+)?"
    r"(?:required|needed|necessary)|(?:(?:prior|previous|professional)\s+)?"
    r"experience\s+(?:is\s+)?not\s+required)\b",
    re.IGNORECASE,
)
_DESCRIPTION_ENTRY_LEVEL_PATTERN = re.compile(
    r"\bentry[- ]level\s+(?:position|role|opportunity)\b",
    re.IGNORECASE,
)
_DESCRIPTION_NEGATED_INTERNSHIP_PATTERN = re.compile(
    r"\b(?:not|isn't|is\s+not|is\s+never)\s+(?:an?\s+)?(?:paid\s+)?internship"
    r"(?:\s+(?:position|role|opportunity|program))?\b",
    re.IGNORECASE,
)
_DESCRIPTION_ROLE_EXPERIENCE_PATTERN = re.compile(
    r"\b(?P<years>\d+(?:\.\d+)?\+?|one|two|three|four|five|six|seven|eight|nine|ten)"
    r"\s+years?\s+(?:of\s+)?experience\s+(?:"
    r"(?:as|working\s+as)\s+(?:an?\s+)?[^.;\n]{1,100}\b"
    r"(?:engineer|developer|analyst|scientist|architect|designer|administrator|technician|"
    r"specialist|consultant|manager|professional|role|position)\b|"
    r"in\s+(?:similar|related)\s+roles?\b|"
    r"in\s+(?:an?\s+)?[^.;\n]{1,80}\b(?:role|position)\b|"
    r"providing\s+[^.;\n]{1,100}\b"
    r"(?:services?|support|operations|engineering|development|management)\b)",
    re.IGNORECASE,
)
_NUMBER_WORDS = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
}


def _experience_signals(value, *, title=False):
    normalized = _normalize_company_name(value)
    if not normalized:
        return set()
    patterns = _EXPERIENCE_TITLE_PATTERNS if title else _EXPERIENCE_CLASS_PATTERNS
    return {
        classification
        for classification, pattern in patterns
        if pattern.search(normalized)
    }


def _description_seniority_signal(description):
    matches = []
    for classification, pattern in (
        ("entry-level", _DESCRIPTION_NO_EXPERIENCE_PATTERN),
        ("entry-level", _DESCRIPTION_ENTRY_LEVEL_PATTERN),
        ("fresher/graduate", _DESCRIPTION_FRESHER_PATTERN),
    ):
        matches.extend((classification, match) for match in pattern.finditer(description))

    for match in _DESCRIPTION_ROLE_EXPERIENCE_PATTERN.finditer(description):
        years = match.group("years").casefold().rstrip("+")
        try:
            years_value = float(years) if years not in _NUMBER_WORDS else _NUMBER_WORDS[years]
        except ValueError:
            years_value = 0
        if years_value >= 2:
            matches.append(("experienced", match))

    classifications = {classification for classification, _match in matches}
    if not classifications:
        return "", None
    if len(classifications) > 1:
        evidence = "; ".join(match.group(0).strip() for _classification, match in matches[:2])
        return "unknown", evidence
    classification = next(iter(classifications))
    return classification, next(
        match.group(0).strip()
        for level, match in matches
        if level == classification
    )


def _dimension_result(classification="", source="", evidence=""):
    return {
        "classification": classification or "unknown",
        "source": source or "unknown",
        "evidence": evidence,
    }


def _resolve_experience_dimension(provider_signals, title_signals, description_signal, provider_evidence, title, unknown_evidence):
    if description_signal and description_signal["classification"] == "unknown":
        return _dimension_result(evidence=f"Description contains conflicting seniority evidence: {description_signal['evidence']}")
    if len(provider_signals) > 1:
        return _dimension_result(evidence="Provider metadata indicates conflicting values.")
    if provider_signals:
        classification = next(iter(provider_signals))
        if (title_signals and title_signals != {classification}) or (
            description_signal and description_signal["classification"] != classification
        ):
            return _dimension_result(evidence="Provider metadata, title, or description indicate conflicting values.")
        return _dimension_result(classification, "provider", "; ".join(provider_evidence))
    if len(title_signals) > 1:
        return _dimension_result(evidence="The title contains conflicting experience-level terms.")
    if title_signals:
        classification = next(iter(title_signals))
        if description_signal and description_signal["classification"] != classification:
            return _dimension_result(evidence="The title and description indicate conflicting experience levels.")
        return _dimension_result(classification, "title", title.strip())
    if description_signal:
        return _dimension_result(
            description_signal["classification"],
            "description",
            description_signal["evidence"],
        )
    return _dimension_result(evidence=unknown_evidence)


def _classify_experience_level(listing):
    provider_values = []
    experience_level = listing.get("experienceLevel")
    if isinstance(experience_level, str) and experience_level.strip():
        provider_values.append(experience_level)
    metadata = listing.get("experienceMetadata")
    if isinstance(metadata, list):
        provider_values.extend(
            entry["value"]
            for entry in metadata
            if isinstance(entry, dict)
            and isinstance(entry.get("value"), str)
            and entry["value"].strip()
        )
    unique_provider_values = []
    seen_provider_values = set()
    for value in provider_values:
        normalized_value = value.casefold()
        if normalized_value not in seen_provider_values:
            unique_provider_values.append(value)
            seen_provider_values.add(normalized_value)
    provider_values = unique_provider_values

    provider_seniority_signals = set()
    provider_seniority_evidence = []
    provider_opportunity_signals = set()
    provider_opportunity_evidence = []
    for value in provider_values:
        normalized_value = _normalize_company_name(value)
        if re.search(r"\b(?:intern|internship)\b", normalized_value):
            provider_opportunity_signals.add("internship")
            provider_opportunity_evidence.append(value.strip())
        signals = _experience_signals(value)
        provider_seniority_signals.update(signals)
        if signals:
            provider_seniority_evidence.append(value.strip())

    employment = listing.get("employmentType")
    known_employment_types = _known_employment_types(listing)
    if "Internship" in known_employment_types:
        provider_opportunity_signals.add("internship")
        provider_opportunity_evidence.append(f"employment type: {employment.strip()}")
    if any(value != "Internship" for value in known_employment_types):
        provider_opportunity_signals.add("non-internship")
        provider_opportunity_evidence.append(f"employment type: {employment.strip()}")

    title = listing.get("title", "")
    title = title if isinstance(title, str) else ""
    title_seniority_signals = _experience_signals(title, title=True)
    title_opportunity_signals = {"internship"} if re.search(
        r"\b(?:intern|internship)\b",
        _normalize_company_name(title),
    ) else set()
    description = listing.get("description", "")
    description = description if isinstance(description, str) else ""
    description_seniority, description_seniority_evidence = _description_seniority_signal(description)
    description_opportunity_match = _DESCRIPTION_INTERNSHIP_PATTERN.search(description)
    description_internship_negation = _DESCRIPTION_NEGATED_INTERNSHIP_PATTERN.search(description)
    description_opportunity_signal = {
        "classification": "unknown" if description_internship_negation else "internship",
        "evidence": "; ".join(
            match.group(0).strip()
            for match in (description_opportunity_match, description_internship_negation)
            if match
        ),
    } if description_opportunity_match else None
    description_seniority_signal = {
        "classification": description_seniority,
        "evidence": description_seniority_evidence,
    } if description_seniority and description_seniority_evidence else None

    seniority = _resolve_experience_dimension(
        provider_seniority_signals,
        title_seniority_signals,
        description_seniority_signal,
        provider_seniority_evidence,
        title,
        "The source did not state a seniority level, and the title or description has no clear eligibility signal.",
    )
    opportunity_type = _resolve_experience_dimension(
        provider_opportunity_signals,
        title_opportunity_signals,
        description_opportunity_signal,
        provider_opportunity_evidence,
        title,
        "The source did not state an opportunity type, and the title or description does not clearly identify an internship.",
    )

    if opportunity_type["classification"] == "internship":
        primary = opportunity_type
    elif seniority["classification"] != "unknown":
        primary = seniority
    else:
        primary = _dimension_result(evidence="Experience and opportunity type are not stated clearly by the source.")
    return {
        "classification": primary["classification"],
        "source": primary["source"],
        "evidence": primary["evidence"],
        "opportunityType": opportunity_type["classification"],
        "opportunityTypeSource": opportunity_type["source"],
        "opportunityTypeEvidence": opportunity_type["evidence"],
        "seniority": seniority["classification"],
        "senioritySource": seniority["source"],
        "seniorityEvidence": seniority["evidence"],
    }


def _known_experience_level(listing):
    return _classify_experience_level(listing)["classification"]


def _matches_experience_filter(listing, experience):
    selected = _normalize_company_name(experience)
    if not selected or selected in {"any experience", "all opportunities"}:
        return True
    details = _classify_experience_level(listing)
    if selected in {"internship", "internships"}:
        return details["opportunityType"] in {"internship", "unknown"}
    if selected in {
        "fresher",
        "freshers graduates",
        "fresher graduate",
        "freshers graduate",
        "graduate",
        "graduates",
    }:
        return details["seniority"] in {"fresher/graduate", "unknown"}
    if selected in {"entry level", "entry level jobs"}:
        return details["seniority"] in {"entry-level", "unknown"}
    if selected in {"experienced", "experienced jobs"}:
        return details["seniority"] in {"experienced", "unknown"}
    return details["seniority"] in {"unknown", selected}


def _classify_location_match(listing, requested_location):
    if not requested_location.strip():
        return ""
    location = _normalize_company_name(listing.get("location", ""))
    requested = _normalize_company_name(requested_location)
    location_terms = [term for term in requested.split() if term]
    if location_terms and all(term in location for term in location_terms):
        return "local"
    is_remote = listing.get("isRemote") is True
    if is_remote and re.search(
        r"\b(worldwide|anywhere|global|from anywhere|anywhere in the world)\b",
        location,
    ):
        return "remote-global"
    if is_remote and location in {"", "remote"}:
        return "remote-unspecified"
    return ""


def _is_india_eligible_listing(listing):
    country = listing.get("country")
    if isinstance(country, str) and country.strip():
        return country.strip().casefold() in {"india", "in", "ind"}

    if listing.get("region") == "India":
        return True

    location = listing.get("location")
    if isinstance(location, str) and re.search(r"\bindia\b", location, re.IGNORECASE):
        return True

    return listing.get("source") == "JobsForce India"


def _filter_provider_jobs(
    jobs,
    *,
    query,
    role_terms,
    category_terms,
    skills,
    company,
    location,
    work_mode,
    employment,
    experience,
    region=None,
):
    normalized_query = _normalize_job_search_text(query)
    query_terms = normalized_query.split()
    normalized_company = _normalize_company_name(company)
    location_terms = [_normalize_company_name(term) for term in location.split() if _normalize_company_name(term)]
    requested_mode = _canonical_work_mode(work_mode)
    requested_employment = _canonical_employment_type(employment)
    selected_experience = _normalize_company_name(experience)
    filtered = []
    for job in jobs:
        if region == "India" and not _is_india_eligible_listing(job):
            continue
        if query_terms and not _matches_job_text(job, query_terms):
            continue
        if role_terms and not _matches_any_role_term(job, role_terms):
            continue
        if category_terms and not _matches_any_search_phrase(job, category_terms):
            continue
        if skills and not _matches_any_search_phrase(job, skills):
            continue
        if normalized_company and normalized_company not in _normalize_company_name(job.get("company", "")):
            continue
        if location_terms:
            location_match = _classify_location_match(job, location)
            if region == "India":
                india_eligible_remote = (
                    job.get("isRemote") is True
                    and _is_india_eligible_listing(job)
                )
                if location_match != "local" and not india_eligible_remote:
                    continue
            elif not location_match:
                continue
        known_mode = _known_work_mode(job)
        if requested_mode and known_mode and requested_mode != known_mode:
            continue
        known_employment = _known_employment_types(job)
        if requested_employment and known_employment and requested_employment not in known_employment:
            continue
        if selected_experience and not _matches_experience_filter(job, experience):
            continue
        filtered.append(job)
    return filtered


_VERIFIED_COMPANY_CAREERS = {
    "google": {
        "officialName": "Google",
        "website": "https://about.google/",
        "careersUrl": "https://www.google.com/about/careers/applications/",
    },
    "microsoft": {
        "officialName": "Microsoft",
        "website": "https://www.microsoft.com/",
        "careersUrl": "https://careers.microsoft.com/v2/global/en/home.html",
    },
    "amazon": {
        "officialName": "Amazon",
        "website": "https://www.amazon.com/",
        "careersUrl": "https://www.amazon.jobs/en/",
    },
    "infosys": {
        "officialName": "Infosys",
        "website": "https://www.infosys.com/",
        "careersUrl": "https://www.infosys.com/careers.html",
    },
    "tcs": {
        "officialName": "Tata Consultancy Services",
        "website": "https://www.tcs.com/",
        "careersUrl": "https://www.tcs.com/careers",
    },
}


def _registered_company_profile(requested_name):
    normalized_name = _normalize_company_name(requested_name)
    aliases = {
        "google llc": "google",
        "microsoft corporation": "microsoft",
        "amazon com": "amazon",
        "tata consultancy services": "tcs",
        "tata consultancy services limited": "tcs",
    }
    registry_key = aliases.get(normalized_name, normalized_name)
    registered = _VERIFIED_COMPANY_CAREERS.get(registry_key)
    if not registered:
        return None
    return {
        "name": requested_name.strip(),
        "officialName": registered["officialName"],
        "website": registered["website"],
        "description": "",
        "industry": "",
        "headquarters": "",
        "officeLocations": [],
        "careersUrl": registered["careersUrl"],
        "detailsSource": "Verified official careers-link registry",
        "verifiedAt": "",
    }


def _company_profile(config, requested_name):
    if not config:
        return {
            "name": requested_name.strip(),
            "officialName": "",
            "website": "",
            "description": "",
            "industry": "",
            "headquarters": "",
            "officeLocations": [],
            "careersUrl": "",
            "detailsSource": "",
            "verifiedAt": "",
        }
    registered = _registered_company_profile(requested_name) or {}
    return {
        "name": requested_name.strip(),
        "officialName": config["company"] or registered.get("officialName", ""),
        "website": config["website"] or registered.get("website", ""),
        "description": config["description"],
        "industry": config["industry"],
        "headquarters": config["headquarters"],
        "officeLocations": config["officeLocations"],
        "careersUrl": config["careersUrl"] or registered.get("careersUrl", ""),
        "detailsSource": "CareerScout administrator configuration" if config["description"] or config["industry"]
        or config["headquarters"] or config["officeLocations"] else registered.get("detailsSource", ""),
        "verifiedAt": config["verifiedAt"] or registered.get("verifiedAt", ""),
    }


_SAFE_EXCEPTION_TYPES = {
    "CertificateFetchError",
    "ConnectionError",
    "DefaultCredentialsError",
    "DeadlineExceededError",
    "ExpiredIdTokenError",
    "InvalidIdTokenError",
    "InvalidValue",
    "MalformedError",
    "RevokedIdTokenError",
    "TimeoutError",
    "TransportError",
    "TypeError",
    "UnavailableError",
    "ValueError",
}


def _safe_exception_type(error):
    if error is None:
        return "None"
    name = type(error).__name__
    if name in _SAFE_EXCEPTION_TYPES:
        return name
    if len(name) <= 64 and name.isascii() and name.isidentifier():
        return name
    return "OtherError"


def _exception_chain(error, max_types=6):
    chain = []
    pending = [error]
    seen = set()
    while pending and len(chain) < max_types:
        current = pending.pop(0)
        if not isinstance(current, BaseException) or id(current) in seen:
            continue
        seen.add(id(current))
        chain.append(current)
        pending.extend(
            related
            for related in (
                getattr(current, "cause", None),
                current.__cause__,
                current.__context__,
            )
            if isinstance(related, BaseException) and id(related) not in seen
        )
    return chain


def _safe_exception_chain(error):
    return ">".join(_safe_exception_type(item) for item in _exception_chain(error)) or "None"


def _verification_failure_category(error):
    if isinstance(error, (firebase_auth.UserDisabledError, firebase_auth.UserNotFoundError)):
        return "firebase-user-lookup-failure"
    if isinstance(error, firebase_auth.CertificateFetchError):
        return "certificate-fetch-failure"
    if isinstance(
        error,
        (
            google_auth_exceptions.TransportError,
            google_auth_exceptions.TimeoutError,
            TimeoutError,
            ConnectionError,
            socket.gaierror,
        ),
    ) or isinstance(error, (firebase_exceptions.UnavailableError, firebase_exceptions.DeadlineExceededError)):
        return "network-or-dns-failure"
    if isinstance(error, firebase_exceptions.ResourceExhaustedError):
        return "firebase-quota-or-rate-limit"
    if isinstance(error, firebase_exceptions.PermissionDeniedError):
        return "firebase-admin-permission-or-quota-failure"
    if isinstance(
        error,
        (
            google_auth_exceptions.DefaultCredentialsError,
            google_auth_exceptions.RefreshError,
            google_auth_exceptions.UserAccessTokenError,
            google_auth_exceptions.OAuthError,
        ),
    ):
        return "google-credentials-or-quota-failure"
    if isinstance(error, firebase_exceptions.FirebaseError):
        return "firebase-admin-service-failure"
    return "unexpected-verification-failure"


def _classify_token_verification_error(error):
    chain = _exception_chain(error)
    reason = " ".join(str(item) for item in chain).lower()

    if "token expired" in reason:
        return (
            "expired-token",
            "firebase-token-expired",
            "The Firebase sign-in token has expired.",
        )
    if "audience" in reason or '"aud"' in reason:
        return (
            "project-mismatch",
            "firebase-token-project-mismatch",
            "The Firebase sign-in token belongs to a different Firebase project.",
        )
    if "issuer" in reason or '"iss"' in reason:
        return (
            "issuer-mismatch",
            "firebase-token-issuer-mismatch",
            "The Firebase sign-in token issuer does not match this backend project.",
        )
    if "signature" in reason:
        return (
            "signature-invalid",
            "firebase-token-signature-invalid",
            "Firebase could not validate the sign-in token signature.",
        )
    if (
        any(
            isinstance(
                item,
                (google_auth_exceptions.MalformedError, google_auth_exceptions.InvalidType),
            )
            for item in chain
        )
        or any(
            marker in reason
            for marker in (
                "malformed",
                "not enough segments",
                "invalid header",
                "invalid payload",
                'no "kid" claim',
                "incorrect algorithm",
                'no "sub" claim',
                'empty string "sub"',
            )
        )
    ):
        return (
            "malformed-token",
            "firebase-token-invalid",
            "Firebase could not verify this sign-in token.",
        )
    if isinstance(error, firebase_auth.InvalidIdTokenError):
        return (
            "invalid-token",
            "firebase-token-invalid",
            "Firebase could not verify this sign-in token.",
        )
    return (
        "unknown-verification-failure",
        "firebase-token-invalid",
        "Firebase could not verify this sign-in token.",
    )


def get_firebase_admin_app():
    project_id = os.environ.get("FIREBASE_PROJECT_ID", "").strip()
    if not project_id:
        logging.getLogger(__name__).error(
            "Firebase Admin unavailable: category=admin-credentials"
        )
        raise HTTPException(
            status_code=503,
            detail={"code": "firebase-admin-not-configured", "message": "Firebase server authentication is not configured."},
        )

    try:
        admin_app = firebase_admin.get_app()
    except ValueError:
        try:
            admin_app = firebase_admin.initialize_app(options={"projectId": project_id})
        except Exception as error:
            category = _verification_failure_category(error)
            if category == "unexpected-verification-failure":
                category = "admin-initialization-failure"
            logging.getLogger(__name__).error(
                "Firebase Admin initialization failed: category=%s; exception_type=%s; exception_chain=%s",
                category,
                _safe_exception_type(error),
                _safe_exception_chain(error),
            )
            raise HTTPException(
                status_code=503,
                detail={"code": "firebase-admin-not-configured", "message": "Firebase server authentication is not configured."},
            ) from error

    if admin_app.project_id != project_id:
        logging.getLogger(__name__).error(
            "Firebase Admin project mismatch: category=admin-project-mismatch"
        )
        raise HTTPException(
            status_code=503,
            detail={
                "code": "firebase-project-mismatch",
                "message": "Firebase authentication is configured for a different project.",
            },
        )
    return admin_app


def _ensure_password_reset_not_pending(admin_app, user_id):
    try:
        revocation = (
            firebase_admin.firestore.client(app=admin_app)
            .collection("auth_session_revocations")
            .document(user_id)
            .get()
        )
        if not revocation.exists:
            return
        data = revocation.to_dict()
        if not isinstance(data, dict):
            raise RuntimeError("Invalid password reset session state.")
        pending = data.get("reset_pending", False)
        if pending is True:
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "password-reset-in-progress",
                    "message": "This account is temporarily unavailable while its password is being reset.",
                },
            )
        if pending is not False:
            raise RuntimeError("Invalid password reset session state.")
    except HTTPException:
        raise
    except Exception as error:
        logging.getLogger(__name__).error(
            "Firebase session state unavailable: category=password-reset-state-read-failure; exception_type=%s",
            _safe_exception_type(error),
        )
        raise HTTPException(
            status_code=503,
            detail={
                "code": "firebase-session-state-unavailable",
                "message": "Firebase session state is temporarily unavailable.",
            },
        ) from error


def require_firebase_user(
    request: FastAPIRequest,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
):
    if credentials is None or credentials.scheme.lower() != "bearer":
        logging.getLogger(__name__).warning(
            "Firebase auth rejected request: category=missing-bearer"
        )
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-sign-in-required", "message": "A Firebase sign-in token is required."},
        )

    admin_app = get_firebase_admin_app()
    try:
        decoded_token = firebase_auth.verify_id_token(
            credentials.credentials,
            app=admin_app,
            check_revoked=True,
        )
    except firebase_auth.ExpiredIdTokenError as error:
        logging.getLogger(__name__).warning(
            "Firebase auth rejected request: category=expired-token; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-token-expired", "message": "The Firebase sign-in token has expired."},
        ) from error
    except firebase_auth.RevokedIdTokenError as error:
        logging.getLogger(__name__).warning(
            "Firebase auth rejected request: category=revoked-token; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-token-revoked", "message": "This Firebase sign-in is no longer valid."},
        ) from error
    except firebase_auth.InvalidIdTokenError as error:
        category, error_code, user_message = _classify_token_verification_error(error)
        logging.getLogger(__name__).warning(
            "Firebase auth rejected request: category=%s; exception_type=%s; exception_chain=%s",
            category,
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=401,
            detail={"code": error_code, "message": user_message},
        ) from error
    except (
        google_auth_exceptions.MalformedError,
        google_auth_exceptions.InvalidValue,
        google_auth_exceptions.InvalidType,
    ) as error:
        category, error_code, user_message = _classify_token_verification_error(error)
        logging.getLogger(__name__).warning(
            "Firebase auth rejected request: category=%s; exception_type=%s; exception_chain=%s",
            category,
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=401,
            detail={"code": error_code, "message": user_message},
        ) from error
    except DefaultCredentialsError as error:
        logging.getLogger(__name__).error(
            "Firebase token verification unavailable: category=google-credentials-or-quota-failure; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=503,
            detail={
                "code": "firebase-admin-credentials-missing",
                "message": "Firebase server credentials are not configured. Set up Application Default Credentials for the backend and restart it.",
            },
        ) from error
    except firebase_auth.CertificateFetchError as error:
        logging.getLogger(__name__).error(
            "Firebase token verification unavailable: category=certificate-fetch-failure; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=503,
            detail={"code": "firebase-verification-unavailable", "message": "Firebase token verification is temporarily unavailable."},
        ) from error
    except (
        google_auth_exceptions.TransportError,
        google_auth_exceptions.TimeoutError,
        TimeoutError,
        ConnectionError,
        socket.gaierror,
    ) as error:
        logging.getLogger(__name__).error(
            "Firebase token verification unavailable: category=network-or-dns-failure; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=503,
            detail={"code": "firebase-verification-unavailable", "message": "Firebase token verification is temporarily unavailable."},
        ) from error
    except (ValueError, TypeError) as error:
        logging.getLogger(__name__).warning(
            "Firebase auth rejected request: category=malformed-token; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-token-invalid", "message": "Firebase could not verify this sign-in token."},
        ) from error
    except firebase_auth.UserDisabledError as error:
        logging.getLogger(__name__).warning(
            "Firebase auth rejected request: category=firebase-user-disabled; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-token-invalid", "message": "This Firebase account cannot access the requested resource."},
        ) from error
    except firebase_auth.UserNotFoundError as error:
        logging.getLogger(__name__).warning(
            "Firebase auth rejected request: category=firebase-user-not-found; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-token-invalid", "message": "Firebase could not verify this sign-in token."},
        ) from error
    except firebase_exceptions.ResourceExhaustedError as error:
        logging.getLogger(__name__).error(
            "Firebase token verification unavailable: category=firebase-quota-or-rate-limit; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=503,
            detail={"code": "firebase-verification-unavailable", "message": "Firebase token verification is temporarily unavailable."},
        ) from error
    except firebase_exceptions.PermissionDeniedError as error:
        logging.getLogger(__name__).error(
            "Firebase token verification unavailable: category=firebase-admin-permission-or-quota-failure; exception_type=%s; exception_chain=%s",
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=503,
            detail={"code": "firebase-verification-unavailable", "message": "Firebase token verification is temporarily unavailable."},
        ) from error
    except firebase_exceptions.FirebaseError as error:
        category = _verification_failure_category(error)
        logging.getLogger(__name__).error(
            "Firebase token verification failed: category=%s; exception_type=%s; exception_chain=%s",
            category,
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=503,
            detail={"code": "firebase-verification-unavailable", "message": "Firebase token verification is temporarily unavailable."},
        ) from error
    except Exception as error:
        category = _verification_failure_category(error)
        logging.getLogger(__name__).error(
            "Firebase token verification failed: category=%s; exception_type=%s; exception_chain=%s",
            category,
            _safe_exception_type(error),
            _safe_exception_chain(error),
        )
        raise HTTPException(
            status_code=503,
            detail={"code": "firebase-verification-unavailable", "message": "Firebase token verification is temporarily unavailable."},
        ) from error

    user_id = decoded_token.get("uid")
    if not user_id:
        logging.getLogger(__name__).warning(
            "Firebase auth rejected request: category=invalid-token"
        )
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-token-invalid", "message": "Firebase could not verify this sign-in token."},
        )
    firebase_claims = decoded_token.get("firebase", {})
    if decoded_token.get("email_verified") is not True and firebase_claims.get("sign_in_provider") != "google.com":
        raise HTTPException(status_code=403, detail="Verify your email before requesting learning resources.")
    _ensure_password_reset_not_pending(admin_app, user_id)
    return user_id


def require_registration_otp_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
):
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-sign-in-required", "message": "A Firebase sign-in token is required."},
        )

    admin_app = get_firebase_admin_app()
    try:
        decoded_token = firebase_auth.verify_id_token(
            credentials.credentials,
            app=admin_app,
            check_revoked=True,
        )
    except (
        firebase_auth.ExpiredIdTokenError,
        firebase_auth.RevokedIdTokenError,
        firebase_auth.InvalidIdTokenError,
        google_auth_exceptions.MalformedError,
        google_auth_exceptions.InvalidValue,
        google_auth_exceptions.InvalidType,
        ValueError,
        TypeError,
        firebase_auth.UserDisabledError,
        firebase_auth.UserNotFoundError,
    ) as error:
        category, error_code, user_message = _classify_token_verification_error(error)
        logging.getLogger(__name__).warning(
            "Registration OTP auth rejected request: category=%s; exception_type=%s",
            category,
            _safe_exception_type(error),
        )
        raise HTTPException(
            status_code=401,
            detail={"code": error_code, "message": user_message},
        ) from error
    except (
        DefaultCredentialsError,
        google_auth_exceptions.TransportError,
        google_auth_exceptions.TimeoutError,
        TimeoutError,
        ConnectionError,
        socket.gaierror,
        firebase_exceptions.FirebaseError,
    ) as error:
        logging.getLogger(__name__).error(
            "Registration OTP token verification unavailable: exception_type=%s",
            _safe_exception_type(error),
        )
        raise HTTPException(
            status_code=503,
            detail={"code": "firebase-verification-unavailable", "message": "Firebase token verification is temporarily unavailable."},
        ) from error
    except Exception as error:
        logging.getLogger(__name__).error(
            "Registration OTP token verification failed: exception_type=%s",
            _safe_exception_type(error),
        )
        raise HTTPException(
            status_code=503,
            detail={"code": "firebase-verification-unavailable", "message": "Firebase token verification is temporarily unavailable."},
        ) from error

    if not decoded_token.get("uid") or not decoded_token.get("email"):
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-token-invalid", "message": "Firebase could not verify this sign-in token."},
        )
    return decoded_token


def require_password_change_user(
    identity: dict = Depends(require_registration_otp_user),
):
    uid = identity.get("uid")
    email = identity.get("email")
    firebase_claims = identity.get("firebase")
    if not isinstance(firebase_claims, dict):
        firebase_claims = {}
    if (
        not isinstance(uid, str)
        or not uid
        or not isinstance(email, str)
        or not email
        or identity.get("email_verified") is not True
        or firebase_claims.get("sign_in_provider") != "password"
    ):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "password-account-required",
                "message": "A verified email and password account is required.",
            },
        )

    auth_time = identity.get("auth_time")
    auth_age = time.time() - auth_time if (
        not isinstance(auth_time, bool)
        and isinstance(auth_time, int)
    ) else None
    if (
        auth_age is None
        or auth_age < 0
        or auth_age > 5 * 60
    ):
        raise HTTPException(
            status_code=401,
            detail={
                "code": "recent-login-required",
                "message": "Sign in again before changing your password.",
            },
        )

    admin_app = get_firebase_admin_app()
    try:
        firebase_user = firebase_auth.get_user(uid, app=admin_app)
    except firebase_auth.UserNotFoundError as error:
        raise HTTPException(
            status_code=401,
            detail={"code": "firebase-token-invalid", "message": "Firebase account is unavailable."},
        ) from error
    except Exception as error:
        _log_otp_failure("Password-change account lookup failed", error)
        raise HTTPException(
            status_code=503,
            detail="Password change is temporarily unavailable.",
        ) from error

    if (
        getattr(firebase_user, "disabled", False)
        or not _has_password_sign_in_provider(firebase_user)
        or (getattr(firebase_user, "email", None) or "").casefold() != email.casefold()
    ):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "password-account-required",
                "message": "A verified email and password account is required.",
            },
        )

    _ensure_password_reset_not_pending(admin_app, uid)
    return {"uid": uid, "admin_app": admin_app}


async def require_rate_limited_learning_user(
    user_id: str = Depends(require_firebase_user),
):
    try:
        retry_after = await rate_limiter.check(
            "learning-resources-user",
            user_id,
            rate_limit_config.learning_user_limit,
            rate_limit_config.learning_user_window_seconds,
        )
    except RateLimitStorageError as error:
        logging.getLogger(__name__).exception("Learning-resource rate-limit storage failed.")
        raise HTTPException(
            status_code=503,
            detail="Rate limiting is temporarily unavailable.",
        ) from error
    if retry_after is not None:
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded. Please retry later.",
            headers={"Retry-After": str(retry_after)},
        )
    return user_id


class OtpCodeRequest(BaseModel):
    code: str = Field(max_length=64)


class OtpEmailRequest(BaseModel):
    email: str = Field(max_length=254)


class PasswordResetOtpVerificationRequest(OtpEmailRequest):
    code: str = Field(max_length=64)


class PasswordResetCompletionRequest(BaseModel):
    reset_grant: SecretStr = Field(alias="resetGrant", min_length=16, max_length=128)
    new_password: SecretStr = Field(alias="newPassword", min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def enforce_password_policy(cls, value):
        validate_password(value.get_secret_value())
        return value


class PasswordRegistrationRequest(BaseModel):
    email: str = Field(max_length=254)
    password: SecretStr = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value):
        normalized = value.strip().casefold()
        if len(normalized) > 254 or not re.fullmatch(
            r"[^@\s]+@[^@\s]+\.[^@\s]+",
            normalized,
        ):
            raise ValueError("Enter a valid email address.")
        return normalized

    @field_validator("password")
    @classmethod
    def enforce_password_policy(cls, value):
        validate_password(value.get_secret_value())
        return value


class PasswordChangeRequest(BaseModel):
    new_password: SecretStr = Field(alias="newPassword", min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def enforce_password_policy(cls, value):
        validate_password(value.get_secret_value())
        return value


@lru_cache(maxsize=1)
def get_email_otp_service():
    try:
        admin_app = get_firebase_admin_app()
        return EmailOtpService(
            store=FirestoreOtpStore(firebase_admin.firestore.client(app=admin_app)),
            email_sender=BrevoEmailSender.from_environment(),
            secret=load_hmac_secret(),
        )
    except HTTPException:
        raise
    except Exception as error:
        logging.getLogger(__name__).error(
            "Email OTP service is unavailable: exception_type=%s",
            _safe_exception_type(error),
        )
        raise HTTPException(
            status_code=503,
            detail="Email verification is temporarily unavailable.",
        ) from error


async def _enforce_otp_rate_limit(
    request: FastAPIRequest,
    service: EmailOtpService,
    purpose: OtpPurpose,
    operation: str,
    account_subject: str,
):
    if operation == "send":
        limit = rate_limit_config.otp_send_limit
        window_seconds = rate_limit_config.otp_send_window_seconds
    elif operation == "resend":
        limit = rate_limit_config.otp_resend_limit
        window_seconds = rate_limit_config.otp_resend_window_seconds
    else:
        limit = rate_limit_config.otp_verify_limit
        window_seconds = rate_limit_config.otp_verify_window_seconds

    account_hash = service.rate_limit_subject(account_subject)
    client_ip = resolve_client_ip(
        request.scope,
        rate_limit_config.trusted_proxy_networks,
    )
    checks = (
        (f"email-otp-{purpose.value}-{operation}-account", account_hash),
        (f"email-otp-{purpose.value}-{operation}-ip", client_ip),
    )
    for scope, subject in checks:
        try:
            retry_after = await rate_limiter.check(
                scope,
                subject,
                limit,
                window_seconds,
            )
        except RateLimitStorageError as error:
            logging.getLogger(__name__).error(
                "Email OTP rate-limit storage failed: exception_type=%s",
                _safe_exception_type(error),
            )
            raise HTTPException(
                status_code=503,
                detail="Rate limiting is temporarily unavailable.",
            ) from error
        if retry_after is not None:
            raise HTTPException(
                status_code=429,
                detail="Rate limit exceeded. Please retry later.",
                headers={"Retry-After": str(retry_after)},
            )


async def _enforce_password_registration_rate_limit(request, email):
    client_ip = resolve_client_ip(
        request.scope,
        rate_limit_config.trusted_proxy_networks,
    )
    checks = (
        ("email-password-registration-account", email),
        ("email-password-registration-ip", client_ip),
    )
    for scope, subject in checks:
        try:
            retry_after = await rate_limiter.check(
                scope,
                subject,
                rate_limit_config.otp_send_limit,
                rate_limit_config.otp_send_window_seconds,
            )
        except RateLimitStorageError as error:
            logging.getLogger(__name__).error(
                "Password-registration rate-limit storage failed: exception_type=%s",
                _safe_exception_type(error),
            )
            raise HTTPException(
                status_code=503,
                detail="Rate limiting is temporarily unavailable.",
            ) from error
        if retry_after is not None:
            raise HTTPException(
                status_code=429,
                detail="Rate limit exceeded. Please retry later.",
                headers={"Retry-After": str(retry_after)},
            )


async def _enforce_password_change_rate_limit(request, uid):
    client_ip = resolve_client_ip(
        request.scope,
        rate_limit_config.trusted_proxy_networks,
    )
    checks = (
        ("email-password-change-account", uid),
        ("email-password-change-ip", client_ip),
    )
    for scope, subject in checks:
        try:
            retry_after = await rate_limiter.check(
                scope,
                subject,
                rate_limit_config.otp_verify_limit,
                rate_limit_config.otp_verify_window_seconds,
            )
        except RateLimitStorageError as error:
            logging.getLogger(__name__).error(
                "Password-change rate-limit storage failed: exception_type=%s",
                _safe_exception_type(error),
            )
            raise HTTPException(
                status_code=503,
                detail="Rate limiting is temporarily unavailable.",
            ) from error
        if retry_after is not None:
            raise HTTPException(
                status_code=429,
                detail="Rate limit exceeded. Please retry later.",
                headers={"Retry-After": str(retry_after)},
            )


def _normalized_otp_email(email: str) -> str | None:
    normalized = email.strip().casefold()
    if len(normalized) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized):
        return None
    return normalized


def _log_otp_failure(message: str, error: Exception):
    logging.getLogger(__name__).error(
        "%s: exception_type=%s",
        message,
        _safe_exception_type(error),
    )


def _reset_request_accepted():
    return {
        "message": "If an account exists for that email, a password reset code will be sent."
    }


def _has_password_sign_in_provider(firebase_user):
    providers = getattr(firebase_user, "provider_data", None)
    if not isinstance(providers, (list, tuple)):
        return False
    return any(
        getattr(provider, "provider_id", None) == "password"
        for provider in providers
    )


def _process_password_reset_otp_request(
    service: EmailOtpService,
    email: str,
    resend: bool,
):
    try:
        firebase_user = firebase_auth.get_user_by_email(
            email,
            app=get_firebase_admin_app(),
        )
    except firebase_auth.UserNotFoundError:
        return
    except Exception as error:
        _log_otp_failure("Password reset account lookup failed", error)
        return

    uid = getattr(firebase_user, "uid", None)
    account_email = getattr(firebase_user, "email", None)
    if (
        not uid
        or not account_email
        or getattr(firebase_user, "disabled", False)
        or not _has_password_sign_in_provider(firebase_user)
    ):
        return

    try:
        if resend:
            service.resend(OtpPurpose.PASSWORD_RESET, uid, account_email)
        else:
            service.send_initial(OtpPurpose.PASSWORD_RESET, uid, account_email)
    except Exception as error:
        _log_otp_failure("Password reset OTP background task failed", error)


def _invalid_reset_code():
    return HTTPException(
        status_code=400,
        detail="The verification code is invalid or expired.",
    )


def _get_registration_otp_context(identity: dict):
    if identity.get("firebase", {}).get("sign_in_provider") != "password":
        raise HTTPException(status_code=403, detail="Email OTP is available for email/password accounts.")

    uid = identity["uid"]
    token_email = identity["email"]
    admin_app = get_firebase_admin_app()
    try:
        firebase_user = firebase_auth.get_user(uid, app=admin_app)
    except firebase_auth.UserNotFoundError as error:
        raise HTTPException(status_code=401, detail="Firebase account is unavailable.") from error
    except Exception as error:
        _log_otp_failure("Registration OTP account lookup failed", error)
        raise HTTPException(status_code=503, detail="Firebase is temporarily unavailable.") from error

    email = getattr(firebase_user, "email", None)
    if not email or email.casefold() != token_email.strip().casefold():
        raise HTTPException(status_code=409, detail="The account email changed. Sign in again to continue.")
    return uid, email, admin_app, getattr(firebase_user, "email_verified", False)


@app.post("/api/auth/register", status_code=201)
async def register_password_account(
    request: FastAPIRequest,
    body: PasswordRegistrationRequest,
):
    await _enforce_password_registration_rate_limit(request, body.email)
    registration_response = {
        "message": "If this email can be registered, sign in to continue. Verify your email if prompted."
    }
    try:
        admin_app = get_firebase_admin_app()
        firebase_auth.create_user(
            email=body.email,
            password=body.password.get_secret_value(),
            app=admin_app,
        )
    except firebase_auth.EmailAlreadyExistsError:
        return registration_response
    except Exception as error:
        _log_otp_failure("Password registration failed", error)
        raise HTTPException(
            status_code=503,
            detail="Account creation is temporarily unavailable.",
        ) from error
    return registration_response


@app.post("/api/auth/registration/otp/send")
async def send_registration_otp(
    request: FastAPIRequest,
    identity: dict = Depends(require_registration_otp_user),
    service: EmailOtpService = Depends(get_email_otp_service),
):
    uid = identity["uid"]
    await _enforce_otp_rate_limit(
        request, service, OtpPurpose.REGISTRATION, "send", uid
    )
    uid, email, _, email_verified = _get_registration_otp_context(identity)
    if email_verified:
        return {"verified": True}

    try:
        result = service.send_initial(OtpPurpose.REGISTRATION, uid, email)
    except (OtpStorageError, OtpEmailError) as error:
        _log_otp_failure("Registration OTP request failed", error)
        raise HTTPException(
            status_code=503,
            detail="A verification code could not be sent. Please try again later.",
        ) from error

    if result.status == "active":
        raise HTTPException(
            status_code=409,
            detail="A verification code is already active. Use the resend endpoint after the cooldown.",
        )
    return {"message": "Verification code sent."}


@app.post("/api/auth/registration/otp/resend")
async def resend_registration_otp(
    request: FastAPIRequest,
    identity: dict = Depends(require_registration_otp_user),
    service: EmailOtpService = Depends(get_email_otp_service),
):
    uid = identity["uid"]
    await _enforce_otp_rate_limit(
        request, service, OtpPurpose.REGISTRATION, "resend", uid
    )
    uid, email, _, email_verified = _get_registration_otp_context(identity)
    if email_verified:
        return {"verified": True}

    try:
        result = service.resend(OtpPurpose.REGISTRATION, uid, email)
    except (OtpStorageError, OtpEmailError) as error:
        _log_otp_failure("Registration OTP resend failed", error)
        raise HTTPException(
            status_code=503,
            detail="A verification code could not be sent. Please try again later.",
        ) from error
    if result.status == "cooldown":
        raise HTTPException(
            status_code=429,
            detail="Please wait before requesting another verification code.",
            headers={"Retry-After": str(result.retry_after or 1)},
        )
    if result.status == "missing":
        raise HTTPException(status_code=409, detail="Request a verification code first.")
    return {"message": "Verification code sent."}


@app.post("/api/auth/registration/otp/verify")
async def verify_registration_otp(
    request: FastAPIRequest,
    body: OtpCodeRequest,
    identity: dict = Depends(require_registration_otp_user),
    service: EmailOtpService = Depends(get_email_otp_service),
):
    uid, email, admin_app, email_verified = _get_registration_otp_context(identity)
    await _enforce_otp_rate_limit(
        request, service, OtpPurpose.REGISTRATION, "verify", uid
    )
    if email_verified:
        return {"verified": True}

    try:
        result = service.verify_registration(uid, email, body.code)
    except OtpStorageError as error:
        _log_otp_failure("Registration OTP verification failed", error)
        raise HTTPException(
            status_code=503,
            detail="Email verification is temporarily unavailable.",
        ) from error
    if result.status != "verified":
        raise HTTPException(status_code=400, detail="The verification code is invalid or expired.")

    try:
        firebase_auth.update_user(uid, email_verified=True, app=admin_app)
    except Exception as error:
        _log_otp_failure("Firebase email verification update failed", error)
        raise HTTPException(status_code=503, detail="Firebase is temporarily unavailable.") from error
    return {"verified": True}


@app.post("/api/auth/password-reset/otp/send", status_code=202)
async def send_password_reset_otp(
    request: FastAPIRequest,
    body: OtpEmailRequest,
    background_tasks: BackgroundTasks,
    service: EmailOtpService = Depends(get_email_otp_service),
):
    accepted = _reset_request_accepted()
    email = _normalized_otp_email(body.email)
    rate_subject = email or body.email.strip().casefold()
    await _enforce_otp_rate_limit(
        request, service, OtpPurpose.PASSWORD_RESET, "send", rate_subject
    )
    if email is None:
        return accepted

    background_tasks.add_task(
        _process_password_reset_otp_request,
        service,
        email,
        False,
    )
    return accepted


@app.post("/api/auth/password-reset/otp/resend", status_code=202)
async def resend_password_reset_otp(
    request: FastAPIRequest,
    body: OtpEmailRequest,
    background_tasks: BackgroundTasks,
    service: EmailOtpService = Depends(get_email_otp_service),
):
    accepted = _reset_request_accepted()
    email = _normalized_otp_email(body.email)
    rate_subject = email or body.email.strip().casefold()
    await _enforce_otp_rate_limit(
        request, service, OtpPurpose.PASSWORD_RESET, "resend", rate_subject
    )
    if email is None:
        return accepted

    background_tasks.add_task(
        _process_password_reset_otp_request,
        service,
        email,
        True,
    )
    return accepted


@app.post("/api/auth/password-reset/otp/verify")
async def verify_password_reset_otp(
    request: FastAPIRequest,
    body: PasswordResetOtpVerificationRequest,
    service: EmailOtpService = Depends(get_email_otp_service),
):
    email = _normalized_otp_email(body.email)
    rate_subject = email or body.email.strip().casefold()
    await _enforce_otp_rate_limit(
        request, service, OtpPurpose.PASSWORD_RESET, "verify", rate_subject
    )
    if email is None:
        raise _invalid_reset_code()
    try:
        firebase_user = firebase_auth.get_user_by_email(
            email,
            app=get_firebase_admin_app(),
        )
    except firebase_auth.UserNotFoundError:
        raise _invalid_reset_code()
    except Exception as error:
        _log_otp_failure("Password reset account lookup failed", error)
        raise _invalid_reset_code() from error

    uid = getattr(firebase_user, "uid", None)
    account_email = getattr(firebase_user, "email", None)
    if (
        not uid
        or not account_email
        or getattr(firebase_user, "disabled", False)
        or not _has_password_sign_in_provider(firebase_user)
    ):
        raise _invalid_reset_code()
    try:
        result = service.verify_password_reset(uid, account_email, body.code)
    except OtpStorageError as error:
        _log_otp_failure("Password reset OTP verification failed", error)
        raise _invalid_reset_code() from error
    if result.status != "verified" or not result.reset_grant:
        raise _invalid_reset_code()
    return {"resetGrant": result.reset_grant}


def _update_password_with_session_revocation(uid, password, admin_app):
    operation_id = uuid.uuid4().hex
    lock_now_ms = int(time.time() * 1000)
    try:
        firestore_client = firebase_admin.firestore.client(app=admin_app)
        revocation_document = firestore_client.collection(
            "auth_session_revocations"
        ).document(uid)
        claimed = _claim_password_reset_session_revocation(
            firestore_client,
            revocation_document,
            operation_id,
            lock_now_ms,
        )
    except Exception as error:
        _log_otp_failure("Password-change session lock failed", error)
        raise HTTPException(
            status_code=503,
            detail="Password change is temporarily unavailable. Sign in again and retry.",
        ) from error
    if not claimed:
        raise HTTPException(
            status_code=503,
            detail="Password change is temporarily unavailable. Sign in again and retry.",
        )

    auth_mutation_started = False
    try:
        if not _verify_password_reset_session_lock(
            firestore_client,
            revocation_document,
            operation_id,
        ):
            raise RuntimeError("Password-change operation lock was lost.")
        auth_mutation_started = True
        firebase_auth.update_user(uid, password=password, app=admin_app)
        if not _verify_password_reset_session_lock(
            firestore_client,
            revocation_document,
            operation_id,
        ):
            raise RuntimeError("Password-change operation lock was lost.")
        firebase_auth.revoke_refresh_tokens(uid, app=admin_app)
        if not _verify_password_reset_session_lock(
            firestore_client,
            revocation_document,
            operation_id,
        ):
            raise RuntimeError("Password-change operation lock was lost.")
        firebase_user = firebase_auth.get_user(uid, app=admin_app)
        valid_after_ms = getattr(firebase_user, "tokens_valid_after_timestamp", None)
        if (
            isinstance(valid_after_ms, bool)
            or not isinstance(valid_after_ms, int)
            or valid_after_ms <= 0
        ):
            raise RuntimeError("Firebase did not provide a valid token revocation timestamp.")
        if not _finalize_password_reset_session_revocation(
            firestore_client,
            revocation_document,
            operation_id,
            valid_after_ms,
        ):
            raise RuntimeError("Password-change operation lock was lost.")
    except Exception as error:
        if auth_mutation_started:
            logging.getLogger(__name__).error(
                "Password-change ownership retained: category=auth-mutation-outcome-unknown"
            )
        else:
            try:
                _release_password_reset_session_lock(
                    firestore_client,
                    revocation_document,
                    operation_id,
                )
            except Exception as release_error:
                _log_otp_failure("Password-change session lock release failed", release_error)
        _log_otp_failure("Firebase password change failed", error)
        raise HTTPException(
            status_code=503,
            detail="Password change is temporarily unavailable. Sign in again and retry.",
        ) from error


@app.post("/api/auth/password/change")
async def change_password(
    request: FastAPIRequest,
    body: PasswordChangeRequest,
    identity: dict = Depends(require_password_change_user),
):
    await _enforce_password_change_rate_limit(request, identity["uid"])
    _update_password_with_session_revocation(
        identity["uid"],
        body.new_password.get_secret_value(),
        identity["admin_app"],
    )
    return {"message": "Password changed successfully."}


@app.post("/api/auth/password-reset/complete")
def complete_password_reset(
    body: PasswordResetCompletionRequest,
    service: EmailOtpService = Depends(get_email_otp_service),
):
    reset_grant = body.reset_grant.get_secret_value()
    try:
        status, uid = service.consume_reset_grant(reset_grant)
    except OtpStorageError as error:
        _log_otp_failure("Password reset grant storage failed", error)
        raise HTTPException(
            status_code=503,
            detail="Password reset is temporarily unavailable.",
        ) from error
    if status != "consumed" or not uid:
        raise HTTPException(status_code=400, detail="The password reset grant is invalid or expired.")

    try:
        admin_app = get_firebase_admin_app()
        firebase_user = firebase_auth.get_user(uid, app=admin_app)
    except firebase_auth.UserNotFoundError as error:
        raise HTTPException(
            status_code=400,
            detail="The password reset grant is invalid or expired.",
        ) from error
    except Exception as error:
        _log_otp_failure("Password reset account lookup failed", error)
        raise HTTPException(
            status_code=503,
            detail="Password reset is temporarily unavailable.",
        ) from error
    if (
        getattr(firebase_user, "disabled", False)
        or not _has_password_sign_in_provider(firebase_user)
    ):
        raise HTTPException(status_code=400, detail="The password reset grant is invalid or expired.")

    operation_id = uuid.uuid4().hex
    lock_now_ms = int(time.time() * 1000)
    try:
        firestore_client = firebase_admin.firestore.client(app=admin_app)
        revocation_document = firestore_client.collection(
            "auth_session_revocations"
        ).document(uid)
        claimed = _claim_password_reset_session_revocation(
            firestore_client,
            revocation_document,
            operation_id,
            lock_now_ms,
        )
    except Exception as error:
        _log_otp_failure("Password reset session lock failed", error)
        raise HTTPException(
            status_code=503,
            detail="Password reset is temporarily unavailable. Request a new reset code to try again.",
        ) from error
    if not claimed:
        raise HTTPException(
            status_code=503,
            detail="Password reset is temporarily unavailable. Request a new reset code to try again.",
        )

    auth_mutation_started = False
    try:
        if not _verify_password_reset_session_lock(
            firestore_client,
            revocation_document,
            operation_id,
        ):
            raise RuntimeError("Password reset operation lock was lost.")
        auth_mutation_started = True
        firebase_auth.update_user(
            uid,
            password=body.new_password.get_secret_value(),
            app=admin_app,
        )
        if not _verify_password_reset_session_lock(
            firestore_client,
            revocation_document,
            operation_id,
        ):
            raise RuntimeError("Password reset operation lock was lost.")
        firebase_auth.revoke_refresh_tokens(uid, app=admin_app)
        if not _verify_password_reset_session_lock(
            firestore_client,
            revocation_document,
            operation_id,
        ):
            raise RuntimeError("Password reset operation lock was lost.")
        firebase_user = firebase_auth.get_user(uid, app=admin_app)
        valid_after_ms = getattr(firebase_user, "tokens_valid_after_timestamp", None)
        if (
            isinstance(valid_after_ms, bool)
            or not isinstance(valid_after_ms, int)
            or valid_after_ms <= 0
        ):
            raise RuntimeError("Firebase did not provide a valid token revocation timestamp.")
        if not _finalize_password_reset_session_revocation(
            firestore_client,
            revocation_document,
            operation_id,
            valid_after_ms,
        ):
            raise RuntimeError("Password reset operation lock was lost.")
    except Exception as error:
        if auth_mutation_started:
            logging.getLogger(__name__).error(
                "Password reset ownership retained: category=auth-mutation-outcome-unknown"
            )
        else:
            try:
                _release_password_reset_session_lock(
                    firestore_client,
                    revocation_document,
                    operation_id,
                )
            except Exception as release_error:
                _log_otp_failure("Password reset session lock release failed", release_error)
        _log_otp_failure("Firebase password reset failed", error)
        raise HTTPException(
            status_code=503,
            detail="Password reset is temporarily unavailable. Request a new reset code to try again.",
        ) from error
    return {"message": "Password reset successfully."}


def _run_firestore_transaction(firestore_client, operation):
    transaction = firestore_client.transaction()

    @firebase_admin.firestore.transactional
    def run(transaction):
        return operation(transaction)

    return run(transaction)


def _claim_password_reset_session_revocation(
    firestore_client,
    revocation_document,
    operation_id,
    now_ms,
):
    def claim(transaction):
        snapshot = revocation_document.get(transaction=transaction)
        current = snapshot.to_dict() if snapshot.exists else {}
        current_operation = current.get("reset_operation_id")
        operation_started_at = current.get("reset_operation_started_at_ms")
        if current_operation or (
            current.get("reset_pending") is True
            and operation_started_at is not None
        ):
            return False

        transaction.set(
            revocation_document,
            {
                "valid_after_ms": now_ms,
                "reset_pending": True,
                "reset_operation_id": operation_id,
                "reset_operation_started_at_ms": now_ms,
            },
        )
        return True

    return _run_firestore_transaction(firestore_client, claim)


def _verify_password_reset_session_lock(
    firestore_client,
    revocation_document,
    operation_id,
):
    def verify(transaction):
        snapshot = revocation_document.get(transaction=transaction)
        current = snapshot.to_dict() if snapshot.exists else {}
        return (
            current.get("reset_operation_id") == operation_id
            and current.get("reset_pending") is True
        )

    return _run_firestore_transaction(firestore_client, verify)


def _finalize_password_reset_session_revocation(
    firestore_client,
    revocation_document,
    operation_id,
    valid_after_ms,
):
    def finalize(transaction):
        snapshot = revocation_document.get(transaction=transaction)
        current = snapshot.to_dict() if snapshot.exists else {}
        if (
            current.get("reset_operation_id") != operation_id
            or current.get("reset_pending") is not True
        ):
            return False
        transaction.set(
            revocation_document,
            {
                "valid_after_ms": valid_after_ms,
                "reset_pending": False,
                "reset_operation_id": None,
                "reset_operation_started_at_ms": None,
            },
        )
        return True

    return _run_firestore_transaction(firestore_client, finalize)


def _release_password_reset_session_lock(
    firestore_client,
    revocation_document,
    operation_id,
):
    def release(transaction):
        snapshot = revocation_document.get(transaction=transaction)
        current = snapshot.to_dict() if snapshot.exists else {}
        if (
            current.get("reset_operation_id") != operation_id
            or current.get("reset_pending") is not True
        ):
            return False
        transaction.update(
            revocation_document,
            {
                "reset_operation_id": None,
                "reset_operation_started_at_ms": None,
            },
        )
        return True

    return _run_firestore_transaction(firestore_client, release)


@app.get("/")
def read_root():
    return {"message": "Welcome to the CareerScout AI API!"}


@app.get("/api/health")
def health_check():
    return {"status": "ok", "message": "CareerScout AI API is running."}


@app.get("/api/job-discovery")
def get_job_discovery(
    query: str | None = Query(default=None, max_length=100),
    category: list[str] | None = Query(default=None, max_length=JOB_DISCOVERY_MAX_CATEGORY_TERMS),
    role_terms: list[str] | None = Query(default=None, alias="roleTerms", max_length=12),
    skills: list[str] | None = Query(default=None, max_length=30),
    company: str | None = Query(default=None, max_length=120),
    location: str | None = Query(default=None, max_length=120),
    work_mode: str | None = Query(default=None, alias="workMode", max_length=30),
    employment_type: str | None = Query(default=None, alias="employmentType", max_length=50),
    experience: str | None = Query(default=None, max_length=50),
    region: str | None = Query(default=None, pattern="^(India|Worldwide)$"),
    jobs_force_page: int = Query(
        default=1,
        alias="jobsForcePage",
        ge=1,
        le=JOBSFORCE_INDIA_MAX_PAGE,
    ),
    jobs_force_offset: int = Query(
        default=0,
        alias="jobsForceOffset",
        ge=0,
        lt=JOBSFORCE_INDIA_PAGE_SIZE,
    ),
    mode: str = Query(default="jobs", pattern="^(jobs|company)$"),
    remote_only: bool = Query(default=False, alias="remoteOnly"),
    limit: int = Query(default=100, ge=1, le=JOB_DISCOVERY_MAX_RESULTS),
):
    deadline = time.monotonic() + JOB_DISCOVERY_DEADLINE_SECONDS
    selected_role_terms = []
    for term in role_terms or []:
        normalized_term = term.strip()
        if len(normalized_term) > 100:
            raise HTTPException(status_code=422, detail="Job role search terms must be 100 characters or fewer.")
        if normalized_term and not _is_unrestricted_role(normalized_term) and _normalize_company_name(normalized_term) not in {
            _normalize_company_name(value) for value in selected_role_terms
        }:
            selected_role_terms.append(normalized_term)
    if len(selected_role_terms) > 12:
        raise HTTPException(status_code=422, detail="Choose one job role at a time.")

    selected_category_terms = []
    for term in category or []:
        normalized_term = term.strip()
        if len(normalized_term) > 100:
            raise HTTPException(status_code=422, detail="Job category search terms must be 100 characters or fewer.")
        if normalized_term and not _is_unrestricted_selection(normalized_term) and _normalize_job_search_text(normalized_term) not in {
            _normalize_job_search_text(value) for value in selected_category_terms
        }:
            selected_category_terms.append(normalized_term)

    selected_skills = []
    for skill in skills or []:
        normalized_skill = skill.strip()
        if len(normalized_skill) > 100:
            raise HTTPException(status_code=422, detail="Job skill search terms must be 100 characters or fewer.")
        if normalized_skill and not _is_unrestricted_selection(normalized_skill) and _normalize_job_search_text(normalized_skill) not in {
            _normalize_job_search_text(value) for value in selected_skills
        }:
            selected_skills.append(normalized_skill)

    requested_company = (company or "").strip()
    configured_companies = _get_company_board_configs()
    selected_company_config = next(
        (
            item for item in configured_companies
            if _normalize_company_name(item["key"]) == _normalize_company_name(requested_company)
            or _normalize_company_name(item["company"]) == _normalize_company_name(requested_company)
        ),
        None,
    ) if requested_company else None
    board_configs = configured_companies
    if mode == "company":
        board_configs = [selected_company_config] if selected_company_config else []
    truncated_board_list = len(board_configs) > COMPANY_BOARD_MAX_CONFIGS
    board_configs = board_configs[:COMPANY_BOARD_MAX_CONFIGS]
    board_fetches = [
        (provider, config)
        for config in board_configs
        for provider in config["boards"]
    ]
    truncated_board_fetches = len(board_fetches) > COMPANY_BOARD_MAX_FETCHES_PER_SEARCH
    board_fetches = board_fetches[:COMPANY_BOARD_MAX_FETCHES_PER_SEARCH]

    provider_status = []
    provider_errors = []
    provider_jobs = []
    provider_fetched_at = []
    provider_cache_flags = []
    provider_pagination = {}
    jobsforce_collected_positions = []
    tasks = {}

    def submit_provider(provider_name, function, *args, config=None):
        try:
            future = provider_executor.submit(function, *args)
        except ProviderCapacityExceeded:
            provider_status.append({"name": provider_name, "status": "error"})
            provider_errors.append(
                f"{provider_name} job listings were skipped because provider capacity is exhausted."
            )
            return
        tasks[future] = (provider_name, config)

    has_selected_job_filters = any(
        (
            (query or "").strip(),
            selected_role_terms,
            selected_category_terms,
            selected_skills,
            requested_company,
            (location or "").strip(),
            (work_mode or "").strip(),
            (employment_type or "").strip(),
            (experience or "").strip(),
            remote_only,
        )
    )

    def filter_jobsforce_page(jobs):
        if not has_selected_job_filters:
            return jobs
        filtered = _filter_provider_jobs(
            jobs,
            query=(query or "").strip(),
            role_terms=selected_role_terms,
            category_terms=selected_category_terms,
            skills=selected_skills,
            company=requested_company if mode == "company" else "",
            location=(location or "").strip(),
            work_mode=(work_mode or "").strip(),
            employment=(employment_type or "").strip(),
            experience=(experience or "").strip(),
            region="India",
        )
        if remote_only:
            filtered = [job for job in filtered if job.get("isRemote") is not False]
        return filtered

    def fetch_jobsforce_india(_keyword, city="", page=1, offset=0):
        collected_jobs = []
        collected_positions = []
        fetched_at = ""
        cached_flags = []
        warnings = []
        pagination = {"hasMore": False, "nextPage": None}
        current_page = page
        current_offset = offset

        for _ in range(JOBSFORCE_INDIA_MAX_PAGES_PER_SEARCH):
            if cached_flags and (
                time.monotonic() + COMPANY_BOARD_TIMEOUT_SECONDS > deadline
            ):
                warnings.append(
                    "JobsForce India pagination stopped to keep within the request deadline."
                )
                break

            try:
                page_jobs, page_fetched_at, page_cached, page_warnings, pagination = (
                    _get_jobsforce_india_jobs(city, current_page)
                )
            except Exception as error:
                if not cached_flags:
                    raise
                if isinstance(error, HTTPException):
                    message = error.detail
                elif isinstance(error, ValueError):
                    message = str(error)
                else:
                    logging.getLogger(__name__).warning(
                        "JobsForce India pagination failed: exception_type=%s",
                        _safe_exception_type(error),
                    )
                    message = "JobsForce India pagination stopped because a provider page failed."
                warnings.append(message)
                break

            warnings.extend(page_warnings)
            fetched_at = max(fetched_at, page_fetched_at)
            cached_flags.append(page_cached)
            page_jobs = filter_jobsforce_page(page_jobs)
            for page_offset, job in enumerate(page_jobs):
                if page_offset < current_offset:
                    continue
                previous_count = len(collected_jobs)
                deduplicated = _deduplicate_provider_jobs(collected_jobs + [job])
                if len(deduplicated) == previous_count:
                    continue
                collected_jobs = deduplicated
                collected_positions.append((current_page, page_offset))
                if len(collected_jobs) == JOBSFORCE_INDIA_MAX_RESULTS_PER_SEARCH:
                    break

            if len(collected_jobs) >= JOBSFORCE_INDIA_MAX_RESULTS_PER_SEARCH:
                break
            if not has_selected_job_filters or not pagination.get("hasMore"):
                break
            current_page = pagination["nextPage"]
            current_offset = 0

        return (
            collected_jobs,
            fetched_at,
            bool(cached_flags) and all(cached_flags),
            warnings,
            pagination,
            collected_positions,
        )

    def record_jobsforce_fallback(jobs, config):
        filtered_jobs = filter_jobsforce_page(
            _deduplicate_provider_jobs(jobs)
        )
        remaining_jobs = []
        for page_offset, job in enumerate(filtered_jobs):
            if page_offset >= config.get("offset", 0):
                remaining_jobs.append(job)
                jobsforce_collected_positions.append((
                    job,
                    (config.get("page", 1), page_offset),
                ))
        return remaining_jobs

    for provider_name, adapter in JOB_DISCOVERY_PROVIDERS.items():
        if provider_name == "JobsForce India":
            if region != "India" or mode != "jobs":
                continue
            config = {
                "city": (location or "").strip(),
                "page": jobs_force_page,
                "offset": jobs_force_offset,
            }
            submit_provider(
                provider_name,
                fetch_jobsforce_india,
                (query or "").strip(),
                config["city"],
                config["page"],
                config["offset"],
                config=config,
            )
        else:
            submit_provider(provider_name, adapter, (query or "").strip())
    for provider, config in board_fetches:
        label = {
            "greenhouse": "Greenhouse",
            "lever": "Lever",
            "ashby": "Ashby",
        }[provider]
        submit_provider(
            label,
            _fetch_company_board,
            provider,
            config["boards"][provider],
            config,
            config=config,
        )

    completed_tasks, pending_tasks = wait(
        tasks,
        timeout=max(0.0, deadline - time.monotonic()),
    )
    for future in tasks:
        if future not in completed_tasks:
            continue
        provider_name, config = tasks[future]
        try:
            result = future.result()
            jobs, fetched_at, cached = result[:3]
            warnings = result[3] if len(result) > 3 else []
            pagination = result[4] if len(result) > 4 else None
            positions = result[5] if len(result) > 5 else []
            provider_jobs.extend(jobs)
            if provider_name == "JobsForce India":
                if isinstance(pagination, dict):
                    provider_pagination[provider_name] = pagination
                jobsforce_collected_positions.extend(
                    (job, position) for job, position in zip(jobs, positions)
                )
            if fetched_at:
                provider_fetched_at.append(fetched_at)
            provider_cache_flags.append(cached)
            provider_status.append({
                "name": provider_name,
                "status": "partial" if warnings else "ok" if jobs else "empty",
                "listingCount": len(jobs),
            })
            provider_errors.extend(warnings)
        except Exception as error:
            if isinstance(error, HTTPException):
                message = error.detail
            elif isinstance(error, ValueError):
                message = str(error)
            elif isinstance(error, ProviderCapacityExceeded):
                message = f"{provider_name} job listings were skipped because provider capacity is exhausted."
            else:
                logging.getLogger(__name__).warning(
                    "%s job source failed: exception_type=%s",
                    provider_name,
                    _safe_exception_type(error),
                )
                message = f"{provider_name} job listings are temporarily unavailable."
            fallback = _stale_provider_cache(
                provider_name,
                (query or "").strip(),
                config,
            )
            if fallback:
                jobs, cached_fetched_at, *fallback_metadata = fallback
                if provider_name == "JobsForce India":
                    jobs = record_jobsforce_fallback(jobs, config)
                    if fallback_metadata:
                        provider_pagination[provider_name] = fallback_metadata[0] or {
                            "hasMore": False,
                            "nextPage": None,
                        }
                provider_jobs.extend(jobs)
                provider_fetched_at.append(cached_fetched_at)
                provider_cache_flags.append(True)
                provider_status.append({
                    "name": provider_name,
                    "status": "partial",
                    "listingCount": len(jobs),
                })
                provider_errors.append(f"{message} Serving previously cached listings.")
            else:
                provider_status.append({"name": provider_name, "status": "error"})
                provider_errors.append(message)

    for future in pending_tasks:
        provider_name, config = tasks[future]
        future.cancel()
        fallback = _stale_provider_cache(
            provider_name,
            (query or "").strip(),
            config,
        )
        timeout_message = (
            f"{provider_name} job listings exceeded the "
            f"{JOB_DISCOVERY_DEADLINE_SECONDS}-second request deadline."
        )
        if fallback:
            jobs, cached_fetched_at, *fallback_metadata = fallback
            if provider_name == "JobsForce India":
                jobs = record_jobsforce_fallback(jobs, config)
                if fallback_metadata:
                    provider_pagination[provider_name] = fallback_metadata[0] or {
                        "hasMore": False,
                        "nextPage": None,
                    }
            provider_jobs.extend(jobs)
            provider_fetched_at.append(cached_fetched_at)
            provider_cache_flags.append(True)
            provider_status.append({
                "name": provider_name,
                "status": "partial",
                "listingCount": len(jobs),
            })
            provider_errors.append(
                f"{timeout_message} Serving previously cached listings."
            )
        else:
            provider_status.append({"name": provider_name, "status": "error"})
            provider_errors.append(timeout_message)

    if truncated_board_list:
        provider_errors.append(
            f"Only the first {COMPANY_BOARD_MAX_CONFIGS} configured company boards were searched."
        )
    if truncated_board_fetches:
        provider_errors.append(
            "Only the first "
            f"{COMPANY_BOARD_MAX_FETCHES_PER_SEARCH} configured company board feeds were searched."
        )

    if not provider_status or all(item["status"] == "error" for item in provider_status):
        raise HTTPException(
            status_code=503,
            detail={
                "message": "Configured job sources are temporarily unavailable. Please retry.",
                "providerStatus": provider_status,
                "providerErrors": provider_errors,
                "providerPagination": provider_pagination,
            },
        )

    all_jobs = _deduplicate_provider_jobs(provider_jobs)
    filtered_jobs = _filter_provider_jobs(
        all_jobs,
        query=(query or "").strip(),
        role_terms=selected_role_terms,
        category_terms=selected_category_terms,
        skills=selected_skills,
        company=requested_company if mode == "company" else "",
        location=(location or "").strip(),
        work_mode=(work_mode or "").strip(),
        employment=(employment_type or "").strip(),
        experience=(experience or "").strip(),
        region=region if mode == "jobs" else None,
    )
    if remote_only:
        filtered_jobs = [job for job in filtered_jobs if job.get("isRemote") is not False]
    filtered_jobs = [dict(job) for job in filtered_jobs]
    if location and location.strip():
        for job in filtered_jobs:
            location_match = _classify_location_match(job, location)
            if (
                region == "India"
                and job.get("isRemote") is True
                and _is_india_eligible_listing(job)
                and location_match != "local"
            ):
                location_match = "remote-india"
            job["locationMatch"] = location_match
    for job in filtered_jobs:
        classification = _classify_experience_level(job)
        job["experienceClassification"] = classification["classification"]
        job["experienceClassificationSource"] = classification["source"]
        job["experienceClassificationEvidence"] = classification["evidence"]
        job["experienceOpportunityType"] = classification["opportunityType"]
        job["experienceOpportunityTypeSource"] = classification["opportunityTypeSource"]
        job["experienceOpportunityTypeEvidence"] = classification["opportunityTypeEvidence"]
        job["experienceSeniority"] = classification["seniority"]
        job["experienceSenioritySource"] = classification["senioritySource"]
        job["experienceSeniorityEvidence"] = classification["seniorityEvidence"]
    returned_jobs = filtered_jobs[:limit]
    jobsforce_pagination = provider_pagination.get("JobsForce India")
    if jobsforce_pagination:
        returned_identities = {_listing_identity(job) for job in returned_jobs}
        first_unreturned = next(
            (
                position
                for job, position in jobsforce_collected_positions
                if _listing_identity(job) not in returned_identities
            ),
            None,
        )
        if first_unreturned:
            page, offset = first_unreturned
            jobsforce_pagination = {
                "hasMore": True,
                "nextPage": page,
            }
            if offset:
                jobsforce_pagination["nextOffset"] = offset
            provider_pagination["JobsForce India"] = jobsforce_pagination

    grouped_provider_status = {}
    for status in provider_status:
        name = status["name"]
        if name not in grouped_provider_status:
            grouped_provider_status[name] = {
                "name": name,
                "status": status["status"],
                "listingCount": status.get("listingCount", 0),
            }
            continue
        summary = grouped_provider_status[name]
        summary["listingCount"] += status.get("listingCount", 0)
        if summary["status"] != status["status"]:
            summary["status"] = "partial"
    provider_status = list(grouped_provider_status.values())
    for status in provider_status:
        status["matchedCount"] = sum(
            1 for job in returned_jobs if job.get("source") == status["name"]
        )

    fetched_at = max(provider_fetched_at, default="")
    successful_sources = list(dict.fromkeys(
        item["name"] for item in provider_status
        if item["status"] in {"ok", "empty", "partial"}
    ))
    cached = bool(provider_cache_flags) and all(provider_cache_flags)
    company_matches = [
        item for item in configured_companies
        if _normalize_company_name(item["key"]) == _normalize_company_name(requested_company)
        or _normalize_company_name(item["company"]) == _normalize_company_name(requested_company)
    ] if requested_company else []
    company_config = company_matches[0] if company_matches else None
    registered_company_profile = (
        _registered_company_profile(requested_company) if mode == "company" else None
    )
    company_profile = (
        _company_profile(company_config, requested_company)
        if mode == "company" and company_config
        else registered_company_profile
        if mode == "company"
        else None
    )
    if mode == "company" and company_profile is None:
        company_profile = _company_profile(None, requested_company)
    if mode == "company":
        has_board = bool(company_config and company_config["boards"])
        company_state = "configured" if has_board else (
            "profile_configured" if company_config else
            "careers_link_available" if registered_company_profile else "not_configured"
        )
    else:
        company_state = ""

    return {
        "jobs": returned_jobs,
        "fetchedAt": fetched_at,
        "cached": cached,
        "source": ", ".join(successful_sources),
        "sources": successful_sources,
        "providerStatus": provider_status,
        "providerErrors": provider_errors,
        "providerPagination": provider_pagination,
        "partial": bool(provider_errors and successful_sources),
        "totalRetrieved": len(returned_jobs),
        "company": company_profile,
        "companyStatus": company_state,
        "configuredCompanyBoards": sorted(company_config["boards"].keys()) if company_config else [],
        "officialListings": sum(
            1 for job in filtered_jobs if job.get("sourceType") == "official_company_board"
        ),
        "aggregatorListings": sum(
            1 for job in filtered_jobs if job.get("sourceType") == "aggregator"
        ),
    }


@app.post("/api/job-discovery")
def post_job_discovery(filters: JobDiscoverySearchRequest):
    return get_job_discovery(
        query=filters.query,
        category=filters.category,
        role_terms=filters.role_terms,
        skills=filters.skills,
        company=filters.company,
        location=filters.location,
        work_mode=filters.work_mode,
        employment_type=filters.employment_type,
        experience=filters.experience,
        region=filters.region,
        jobs_force_page=filters.jobs_force_page,
        jobs_force_offset=filters.jobs_force_offset,
        mode=filters.mode,
        remote_only=filters.remote_only,
        limit=filters.limit,
    )


@app.get("/api/learning-resources")
def get_learning_resources(
    skill: str = Query(min_length=1, max_length=120),
    language: str = Query(min_length=2, max_length=2),
    page_token: str | None = Query(
        default=None,
        alias="pageToken",
        max_length=YOUTUBE_MAX_PAGE_TOKEN_LENGTH,
    ),
    _user_id: str = Depends(require_rate_limited_learning_user),
):
    language_code = language.strip().lower()
    language_name = YOUTUBE_LANGUAGES.get(language_code)
    if not language_name:
        raise HTTPException(status_code=422, detail="Unsupported learning language.")

    api_key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    if not api_key:
        logging.getLogger(__name__).error(
            "YouTube learning resources unavailable: YOUTUBE_API_KEY is missing or empty in this backend process."
        )
        raise HTTPException(status_code=503, detail="YouTube learning resources are not configured.")

    query_parameters = urlencode({
        "key": api_key,
        "part": "snippet",
        "q": f"{skill.strip()} tutorial {language_name}",
        "type": "video",
        "maxResults": 10,
        "safeSearch": "moderate",
        "videoEmbeddable": "true",
        "relevanceLanguage": language_code,
        "regionCode": "IN",
        **({"pageToken": page_token} if page_token else {}),
    })
    request = URLRequest(
        f"https://www.googleapis.com/youtube/v3/search?{query_parameters}",
        headers={"Accept": "application/json"},
    )

    try:
        with urlopen(request, timeout=10) as response:
            body = response.read(YOUTUBE_MAX_RESPONSE_BYTES + 1)
        if not isinstance(body, bytes):
            raise ValueError("YouTube returned a non-byte response body.")
        if len(body) > YOUTUBE_MAX_RESPONSE_BYTES:
            raise ValueError("YouTube response exceeded the configured size limit.")
        payload = json.loads(body.decode("utf-8"))
        _validate_youtube_search_payload(payload)
    except HTTPError as error:
        status_code = 429 if error.code == 429 else 502
        raise HTTPException(
            status_code=status_code,
            detail="YouTube learning resources could not be loaded. Check the YouTube API configuration and quota.",
        ) from error
    except (
        URLError,
        TimeoutError,
        OSError,
        http.client.HTTPException,
        UnicodeDecodeError,
        json.JSONDecodeError,
        RecursionError,
        ValueError,
    ) as error:
        logging.getLogger(__name__).warning(
            "YouTube learning resources failed: exception_type=%s",
            _safe_exception_type(error),
        )
        raise HTTPException(
            status_code=502,
            detail="YouTube learning resources are temporarily unavailable.",
        ) from error

    videos = []
    for item in payload.get("items", [])[:10]:
        snippet = item.get("snippet", {})
        video_id = item.get("id", {}).get("videoId")
        if not video_id or not snippet.get("title") or not snippet.get("channelTitle"):
            continue
        thumbnails = snippet.get("thumbnails", {})
        thumbnail = (
            thumbnails.get("high", {}).get("url")
            or thumbnails.get("medium", {}).get("url")
            or thumbnails.get("default", {}).get("url")
        )
        videos.append({
            "videoId": video_id,
            "title": snippet["title"],
            "channelName": snippet["channelTitle"],
            "thumbnailUrl": thumbnail,
            "videoUrl": f"https://www.youtube.com/watch?v={quote(video_id, safe='')}",
        })

    next_page_token = payload.get("nextPageToken")
    return {
        "videos": videos,
        "nextPageToken": next_page_token if isinstance(next_page_token, str) and next_page_token else None,
    }


def _validate_youtube_search_payload(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
        raise ValueError("YouTube returned an invalid search response.")

    if "nextPageToken" in payload and not isinstance(payload["nextPageToken"], str):
        raise ValueError("YouTube returned an invalid pagination token.")

    for item in payload["items"]:
        if not isinstance(item, dict):
            raise ValueError("YouTube returned an invalid video item.")
        video_data = item.get("id")
        if not isinstance(video_data, dict) or not isinstance(video_data.get("videoId"), str):
            raise ValueError("YouTube returned an invalid video identifier.")

        snippet = item.get("snippet")
        if not isinstance(snippet, dict):
            raise ValueError("YouTube returned an invalid video snippet.")
        for field in ("title", "channelTitle"):
            if not isinstance(snippet.get(field), str):
                raise ValueError(f"YouTube returned an invalid {field} field.")

        if "thumbnails" in snippet and not isinstance(snippet["thumbnails"], dict):
            raise ValueError("YouTube returned invalid thumbnails.")
        thumbnails = snippet.get("thumbnails", {})
        for size in ("high", "medium", "default"):
            if size in thumbnails and not isinstance(thumbnails[size], dict):
                raise ValueError("YouTube returned an invalid thumbnail.")
            image = thumbnails.get(size, {})
            if "url" in image and not isinstance(image["url"], str):
                raise ValueError("YouTube returned an invalid thumbnail URL.")
