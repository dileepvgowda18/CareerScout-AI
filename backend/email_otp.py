import hashlib
import hmac
import os
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from enum import Enum
from typing import Callable, Mapping, Protocol

import httpx
from firebase_admin import firestore


OTP_TTL = timedelta(minutes=5)
OTP_RESEND_COOLDOWN = timedelta(seconds=60)
OTP_MAX_ATTEMPTS = 5
RESET_GRANT_TTL = timedelta(minutes=5)
OTP_HMAC_SECRET_ENV = "CAREERSCOUT_OTP_HMAC_SECRET"


class OtpConfigurationError(RuntimeError):
    pass


class OtpStorageError(RuntimeError):
    pass


class OtpEmailError(RuntimeError):
    pass


class OtpPurpose(str, Enum):
    REGISTRATION = "registration"
    PASSWORD_RESET = "password_reset"


@dataclass(frozen=True)
class OtpResult:
    status: str
    retry_after: int | None = None
    reset_grant: str | None = None


class OtpStore(Protocol):
    def create_challenge(self, key: str, record: dict, now: datetime) -> str: ...

    def resend_challenge(
        self, key: str, record: dict, now: datetime, cooldown: timedelta
    ) -> tuple[str, int | None]: ...

    def invalidate_challenge(self, key: str, challenge_id: str) -> None: ...

    def verify_challenge(
        self,
        key: str,
        purpose: str,
        uid: str,
        email_binding: str,
        now: datetime,
        max_attempts: int,
        matches_code: Callable[[str, str], bool],
        grant: tuple[str, dict] | None = None,
    ) -> tuple[str, str | None]: ...

    def consume_reset_grant(self, grant_id: str, now: datetime) -> tuple[str, str | None]: ...


def load_hmac_secret(environ: Mapping[str, str] | None = None) -> bytes:
    environ = os.environ if environ is None else environ
    secret = environ.get(OTP_HMAC_SECRET_ENV, "").encode("utf-8")
    if len(secret) < 32:
        raise OtpConfigurationError(
            f"{OTP_HMAC_SECRET_ENV} must be configured with at least 32 bytes."
        )
    return secret


def _utc_datetime(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("OTP clock must return a timezone-aware datetime.")
    return value.astimezone(timezone.utc)


def _otp_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def _token() -> str:
    return secrets.token_urlsafe(32)


class BrevoEmailSender:
    API_URL = "https://api.brevo.com/v3/smtp/email"

    def __init__(self, api_key: str, sender_email: str, sender_name: str):
        self._api_key = api_key
        self._sender_email = sender_email
        self._sender_name = sender_name

    @classmethod
    def from_environment(cls, environ: Mapping[str, str] | None = None):
        environ = os.environ if environ is None else environ
        api_key = environ.get("BREVO_API_KEY", "").strip()
        sender_email = environ.get("BREVO_SENDER_EMAIL", "").strip()
        sender_name = environ.get("BREVO_SENDER_NAME", "").strip()
        if not api_key or not sender_email or not sender_name:
            raise OtpConfigurationError(
                "Brevo transactional email configuration is incomplete."
            )
        return cls(api_key, sender_email, sender_name)

    def send(self, recipient: str, code: str, purpose: OtpPurpose) -> None:
        if purpose is OtpPurpose.REGISTRATION:
            subject = "Verify your CareerScout AI email"
            message = f"Your CareerScout AI verification code is {code}. It expires in 5 minutes."
        else:
            subject = "Your CareerScout AI password reset code"
            message = f"Your CareerScout AI password reset code is {code}. It expires in 5 minutes."

        try:
            response = httpx.post(
                self.API_URL,
                headers={
                    "api-key": self._api_key,
                    "accept": "application/json",
                    "content-type": "application/json",
                },
                json={
                    "sender": {
                        "email": self._sender_email,
                        "name": self._sender_name,
                    },
                    "to": [{"email": recipient}],
                    "subject": subject,
                    "textContent": message,
                },
                timeout=10.0,
            )
            response.raise_for_status()
        except httpx.HTTPError as error:
            raise OtpEmailError("Brevo email delivery failed.") from error


class FirestoreOtpStore:
    CHALLENGE_COLLECTION = "careerscout_otp_challenges"
    RESET_GRANT_COLLECTION = "careerscout_otp_reset_grants"

    def __init__(self, client):
        self._client = client

    def create_challenge(self, key: str, record: dict, now: datetime) -> str:
        reference = self._client.collection(self.CHALLENGE_COLLECTION).document(key)

        @firestore.transactional
        def apply(transaction):
            snapshot = reference.get(transaction=transaction)
            if snapshot.exists:
                previous = snapshot.to_dict() or {}
                expires_at = previous.get("expires_at")
                if not isinstance(expires_at, datetime):
                    raise OtpStorageError("Stored OTP challenge has an invalid expiry.")
                if expires_at > now:
                    return "active"
            transaction.set(reference, record)
            return "issued"

        return self._run_transaction(apply)

    def resend_challenge(
        self, key: str, record: dict, now: datetime, cooldown: timedelta
    ) -> tuple[str, int | None]:
        reference = self._client.collection(self.CHALLENGE_COLLECTION).document(key)

        @firestore.transactional
        def apply(transaction):
            snapshot = reference.get(transaction=transaction)
            if not snapshot.exists:
                return "missing", None
            previous = snapshot.to_dict() or {}
            sent_at = previous.get("sent_at")
            if not isinstance(sent_at, datetime):
                raise OtpStorageError("Stored OTP challenge has an invalid send time.")
            wait = cooldown.total_seconds() - (now - sent_at).total_seconds()
            if wait > 0:
                return "cooldown", max(1, int(wait + 0.999))
            transaction.set(reference, record)
            return "issued", None

        return self._run_transaction(apply)

    def invalidate_challenge(self, key: str, challenge_id: str) -> None:
        reference = self._client.collection(self.CHALLENGE_COLLECTION).document(key)

        @firestore.transactional
        def apply(transaction):
            snapshot = reference.get(transaction=transaction)
            if snapshot.exists and (snapshot.to_dict() or {}).get("challenge_id") == challenge_id:
                transaction.delete(reference)

        self._run_transaction(apply)

    def verify_challenge(
        self,
        key: str,
        purpose: str,
        uid: str,
        email_binding: str,
        now: datetime,
        max_attempts: int,
        matches_code: Callable[[str, str], bool],
        grant: tuple[str, dict] | None = None,
    ) -> tuple[str, str | None]:
        reference = self._client.collection(self.CHALLENGE_COLLECTION).document(key)
        grant_reference = None
        if grant is not None:
            grant_reference = self._client.collection(self.RESET_GRANT_COLLECTION).document(grant[0])

        @firestore.transactional
        def apply(transaction):
            snapshot = reference.get(transaction=transaction)
            if not snapshot.exists:
                return "invalid", None
            record = snapshot.to_dict() or {}
            if (
                record.get("purpose") != purpose
                or record.get("uid") != uid
                or not hmac.compare_digest(str(record.get("email_binding", "")), email_binding)
            ):
                return "invalid", None

            expires_at = record.get("expires_at")
            if not isinstance(expires_at, datetime):
                raise OtpStorageError("Stored OTP challenge has an invalid expiry.")
            if now >= expires_at:
                transaction.delete(reference)
                return "expired", None

            attempts = record.get("attempts", 0)
            if not isinstance(attempts, int) or attempts < 0:
                raise OtpStorageError("Stored OTP challenge has an invalid attempt count.")
            if attempts >= max_attempts:
                return "attempts_exceeded", None

            stored_hash = record.get("otp_hmac")
            challenge_id = record.get("challenge_id")
            if not isinstance(stored_hash, str) or not isinstance(challenge_id, str):
                raise OtpStorageError("Stored OTP challenge is incomplete.")
            if not matches_code(challenge_id, stored_hash):
                attempts += 1
                transaction.update(reference, {"attempts": attempts})
                if attempts >= max_attempts:
                    return "attempts_exceeded", None
                return "invalid", None

            if grant is not None and grant_reference is not None:
                transaction.create(grant_reference, grant[1])
            transaction.delete(reference)
            return "verified", uid

        return self._run_transaction(apply)

    def consume_reset_grant(self, grant_id: str, now: datetime) -> tuple[str, str | None]:
        reference = self._client.collection(self.RESET_GRANT_COLLECTION).document(grant_id)

        @firestore.transactional
        def apply(transaction):
            snapshot = reference.get(transaction=transaction)
            if not snapshot.exists:
                return "invalid", None
            record = snapshot.to_dict() or {}
            expires_at = record.get("expires_at")
            if not isinstance(expires_at, datetime):
                raise OtpStorageError("Stored password reset grant has an invalid expiry.")
            if now >= expires_at:
                transaction.delete(reference)
                return "expired", None
            uid = record.get("uid")
            if not isinstance(uid, str) or not uid:
                raise OtpStorageError("Stored password reset grant is incomplete.")
            transaction.delete(reference)
            return "consumed", uid

        return self._run_transaction(apply)

    def _run_transaction(self, operation):
        try:
            return operation(self._client.transaction())
        except OtpStorageError:
            raise
        except Exception as error:
            raise OtpStorageError("OTP storage operation failed.") from error


class EmailOtpService:
    def __init__(
        self,
        store: OtpStore,
        email_sender,
        secret: bytes,
        clock: Callable[[], datetime] | None = None,
        otp_generator: Callable[[], str] | None = None,
        token_generator: Callable[[], str] | None = None,
        challenge_id_generator: Callable[[], str] | None = None,
    ):
        if len(secret) < 32:
            raise OtpConfigurationError("OTP HMAC secret must contain at least 32 bytes.")
        self._store = store
        self._email_sender = email_sender
        self._secret = secret
        self._clock = clock or (lambda: datetime.now(timezone.utc))
        self._otp_generator = otp_generator or _otp_code
        self._token_generator = token_generator or _token
        self._challenge_id_generator = challenge_id_generator or (lambda: secrets.token_hex(16))

    def rate_limit_subject(self, value: str) -> str:
        return self._digest("rate-limit", value)

    def send_initial(self, purpose: OtpPurpose, uid: str, email: str) -> OtpResult:
        return self._issue(purpose, uid, email, resend=False)

    def resend(self, purpose: OtpPurpose, uid: str, email: str) -> OtpResult:
        return self._issue(purpose, uid, email, resend=True)

    def verify_registration(self, uid: str, email: str, code: str) -> OtpResult:
        return self._verify(OtpPurpose.REGISTRATION, uid, email, code)

    def verify_password_reset(self, uid: str, email: str, code: str) -> OtpResult:
        now = _utc_datetime(self._clock())
        grant = self._token_generator()
        grant_id = self._digest("reset-grant", grant)
        grant_record = {
            "uid": uid,
            "created_at": now,
            "expires_at": now + RESET_GRANT_TTL,
        }
        status, _ = self._store.verify_challenge(
            self._challenge_key(OtpPurpose.PASSWORD_RESET, uid),
            OtpPurpose.PASSWORD_RESET.value,
            uid,
            self._email_binding(email),
            now,
            OTP_MAX_ATTEMPTS,
            self._code_matcher(OtpPurpose.PASSWORD_RESET, uid, email, code),
            grant=(grant_id, grant_record),
        )
        return OtpResult(status=status, reset_grant=grant if status == "verified" else None)

    def consume_reset_grant(self, grant: str) -> tuple[str, str | None]:
        now = _utc_datetime(self._clock())
        grant_id = self._digest("reset-grant", grant)
        return self._store.consume_reset_grant(grant_id, now)

    def _verify(
        self, purpose: OtpPurpose, uid: str, email: str, code: str
    ) -> OtpResult:
        now = _utc_datetime(self._clock())
        status, _ = self._store.verify_challenge(
            self._challenge_key(purpose, uid),
            purpose.value,
            uid,
            self._email_binding(email),
            now,
            OTP_MAX_ATTEMPTS,
            self._code_matcher(purpose, uid, email, code),
        )
        return OtpResult(status=status)

    def _issue(
        self, purpose: OtpPurpose, uid: str, email: str, resend: bool
    ) -> OtpResult:
        now = _utc_datetime(self._clock())
        challenge_id = self._challenge_id_generator()
        code = self._otp_generator()
        if len(code) != 6 or not code.isascii() or not code.isdigit():
            raise ValueError("OTP generator must return exactly six ASCII digits.")

        key = self._challenge_key(purpose, uid)
        record = {
            "purpose": purpose.value,
            "uid": uid,
            "email_binding": self._email_binding(email),
            "challenge_id": challenge_id,
            "otp_hmac": self._code_digest(purpose, uid, email, challenge_id, code),
            "created_at": now,
            "sent_at": now,
            "expires_at": now + OTP_TTL,
            "attempts": 0,
        }
        if resend:
            status, retry_after = self._store.resend_challenge(
                key, record, now, OTP_RESEND_COOLDOWN
            )
        else:
            status = self._store.create_challenge(key, record, now)
            retry_after = None

        if status != "issued":
            return OtpResult(status=status, retry_after=retry_after)

        try:
            self._email_sender.send(email, code, purpose)
        except Exception as error:
            try:
                self._store.invalidate_challenge(key, challenge_id)
            except Exception as storage_error:
                raise OtpStorageError("OTP storage cleanup failed after email failure.") from storage_error
            raise OtpEmailError("Verification email could not be sent.") from error
        return OtpResult(status="sent")

    def _challenge_key(self, purpose: OtpPurpose, uid: str) -> str:
        return self._digest("challenge-key", f"{purpose.value}\0{uid}")

    def _email_binding(self, email: str) -> str:
        return self._digest("email-binding", email.strip().casefold())

    def _code_digest(
        self, purpose: OtpPurpose, uid: str, email: str, challenge_id: str, code: str
    ) -> str:
        return self._digest(
            "otp-code",
            f"{purpose.value}\0{uid}\0{self._email_binding(email)}\0{challenge_id}\0{code}",
        )

    def _code_matcher(
        self, purpose: OtpPurpose, uid: str, email: str, code: str
    ) -> Callable[[str, str], bool]:
        return lambda challenge_id, stored_hash: hmac.compare_digest(
            self._code_digest(purpose, uid, email, challenge_id, code),
            stored_hash,
        )

    def _digest(self, purpose: str, value: str) -> str:
        message = f"careerscout\0{purpose}\0{value}".encode("utf-8")
        return hmac.new(self._secret, message, hashlib.sha256).hexdigest()
