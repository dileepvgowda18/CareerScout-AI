import asyncio
import os
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, call, patch

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from fastapi.testclient import TestClient

os.environ["CAREERSCOUT_ENV"] = "test"
os.environ["RATE_LIMIT_STORAGE"] = "memory"

import main
from email_otp import (
    EmailOtpService,
    BrevoEmailSender,
    OtpPurpose,
    OtpStorageError,
)


class FixedClock:
    def __init__(self):
        self.value = datetime(2026, 1, 1, tzinfo=timezone.utc)

    def __call__(self):
        return self.value

    def advance(self, delta):
        self.value += delta


class FakeOtpStore:
    def __init__(self):
        self.challenges = {}
        self.grants = {}

    def create_challenge(self, key, record, now):
        previous = self.challenges.get(key)
        if previous is not None and previous["expires_at"] > now:
            return "active"
        self.challenges[key] = dict(record)
        return "issued"

    def resend_challenge(self, key, record, now, cooldown):
        previous = self.challenges.get(key)
        if previous is None:
            return "missing", None
        remaining = cooldown.total_seconds() - (
            now - previous["sent_at"]
        ).total_seconds()
        if remaining > 0:
            return "cooldown", max(1, int(remaining + 0.999))
        self.challenges[key] = dict(record)
        return "issued", None

    def invalidate_challenge(self, key, challenge_id):
        previous = self.challenges.get(key)
        if previous is not None and previous["challenge_id"] == challenge_id:
            del self.challenges[key]

    def verify_challenge(
        self,
        key,
        purpose,
        uid,
        email_binding,
        now,
        max_attempts,
        matches_code,
        grant=None,
    ):
        record = self.challenges.get(key)
        if record is None:
            return "invalid", None
        if (
            record["purpose"] != purpose
            or record["uid"] != uid
            or record["email_binding"] != email_binding
        ):
            return "invalid", None
        if now >= record["expires_at"]:
            del self.challenges[key]
            return "expired", None
        if record["attempts"] >= max_attempts:
            return "attempts_exceeded", None
        if not matches_code(record["challenge_id"], record["otp_hmac"]):
            record["attempts"] += 1
            return (
                "attempts_exceeded" if record["attempts"] >= max_attempts else "invalid",
                None,
            )
        if grant is not None:
            self.grants[grant[0]] = dict(grant[1])
        del self.challenges[key]
        return "verified", uid

    def consume_reset_grant(self, grant_id, now):
        record = self.grants.get(grant_id)
        if record is None:
            return "invalid", None
        if now >= record["expires_at"]:
            del self.grants[grant_id]
            return "expired", None
        del self.grants[grant_id]
        return "consumed", record["uid"]


class StubEmailSender:
    def __init__(self):
        self.sent = []
        self.failure = None

    def send(self, recipient, code, purpose):
        if self.failure is not None:
            raise self.failure(code)
        self.sent.append((recipient, code, purpose))


class FailingOtpStore(FakeOtpStore):
    def create_challenge(self, _key, _record, _now):
        raise OtpStorageError("unavailable")


class FakeRevocationSnapshot:
    def __init__(self, data):
        self.exists = data is not None
        self._data = data

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


class FakeRevocationDocument:
    def __init__(self, document_id):
        self.id = document_id
        self.data = None

    def get(self, transaction=None):
        return FakeRevocationSnapshot(self.data)


class FakeRevocationCollection:
    def __init__(self):
        self.documents = {}

    def document(self, document_id):
        if document_id not in self.documents:
            self.documents[document_id] = FakeRevocationDocument(document_id)
        return self.documents[document_id]


class FakeRevocationTransaction:
    def __init__(self, client, transaction_number):
        self.client = client
        self.transaction_number = transaction_number
        self.operations = []

    def set(self, document, value):
        self.operations.append(("set", document, dict(value)))

    def update(self, document, value):
        self.operations.append(("update", document, dict(value)))

    def commit(self):
        if self.transaction_number in self.client.fail_transactions:
            raise RuntimeError("Firestore transaction failed")
        for operation, document, value in self.operations:
            if operation == "set":
                document.data = value
            else:
                if document.data is None:
                    raise RuntimeError("Cannot update a missing document")
                document.data.update(value)


class FakeRevocationFirestoreClient:
    def __init__(self, fail_transactions=()):
        self.collections = {}
        self.transaction_count = 0
        self.fail_transactions = set(fail_transactions)
        self.transaction_lock = threading.RLock()

    def collection(self, collection_id):
        if collection_id not in self.collections:
            self.collections[collection_id] = FakeRevocationCollection()
        return self.collections[collection_id]

    def transaction(self):
        self.transaction_count += 1
        return FakeRevocationTransaction(self, self.transaction_count)


def run_fake_firestore_transaction(firestore_client, operation):
    with firestore_client.transaction_lock:
        transaction = firestore_client.transaction()
        result = operation(transaction)
        transaction.commit()
        return result


def firebase_password_user(**attributes):
    return SimpleNamespace(
        provider_data=[SimpleNamespace(provider_id="password")],
        **attributes,
    )


class EmailOtpServiceTests(unittest.TestCase):
    def setUp(self):
        self.clock = FixedClock()
        self.store = FakeOtpStore()
        self.sender = StubEmailSender()
        self.codes = iter(("123456", "654321"))
        self.challenge_ids = iter(("challenge-1", "challenge-2"))
        self.grants = iter(("opaque-reset-grant-1", "opaque-reset-grant-2"))
        self.service = self.make_service()

    def make_service(self, store=None, sender=None):
        return EmailOtpService(
            store=store or self.store,
            email_sender=sender or self.sender,
            secret=b"s" * 32,
            clock=self.clock,
            otp_generator=lambda: next(self.codes),
            token_generator=lambda: next(self.grants),
            challenge_id_generator=lambda: next(self.challenge_ids),
        )

    def test_valid_code_succeeds_before_expiry_and_is_single_use(self):
        self.service.send_initial(OtpPurpose.REGISTRATION, "uid-1", "one@example.test")

        result = self.service.verify_registration("uid-1", "one@example.test", "123456")
        repeated = self.service.verify_registration("uid-1", "one@example.test", "123456")

        self.assertEqual(result.status, "verified")
        self.assertEqual(repeated.status, "invalid")

    def test_expired_code_is_rejected(self):
        self.service.send_initial(OtpPurpose.REGISTRATION, "uid-1", "one@example.test")
        self.clock.advance(timedelta(minutes=5))

        result = self.service.verify_registration("uid-1", "one@example.test", "123456")

        self.assertEqual(result.status, "expired")

    def test_malformed_and_incorrect_codes_are_rejected_and_attempts_are_capped(self):
        self.service.send_initial(OtpPurpose.REGISTRATION, "uid-1", "one@example.test")

        statuses = [
            self.service.verify_registration("uid-1", "one@example.test", code).status
            for code in ("x", "000000", "111111", "222222", "333333")
        ]

        self.assertEqual(statuses, ["invalid", "invalid", "invalid", "invalid", "attempts_exceeded"])
        self.assertEqual(
            self.service.verify_registration("uid-1", "one@example.test", "123456").status,
            "attempts_exceeded",
        )

    def test_resend_invalidates_previous_code(self):
        self.service.send_initial(OtpPurpose.REGISTRATION, "uid-1", "one@example.test")
        self.clock.advance(timedelta(seconds=60))

        resent = self.service.resend(OtpPurpose.REGISTRATION, "uid-1", "one@example.test")

        self.assertEqual(resent.status, "sent")
        self.assertEqual(
            self.service.verify_registration("uid-1", "one@example.test", "123456").status,
            "invalid",
        )
        self.assertEqual(
            self.service.verify_registration("uid-1", "one@example.test", "654321").status,
            "verified",
        )

    def test_resend_cooldown_is_enforced_by_store(self):
        self.service.send_initial(OtpPurpose.REGISTRATION, "uid-1", "one@example.test")

        result = self.service.resend(OtpPurpose.REGISTRATION, "uid-1", "one@example.test")

        self.assertEqual(result.status, "cooldown")
        self.assertEqual(result.retry_after, 60)

    def test_code_is_bound_to_registration_uid_and_email(self):
        self.service.send_initial(OtpPurpose.REGISTRATION, "uid-1", "one@example.test")

        result = self.service.verify_registration("uid-2", "other@example.test", "123456")

        self.assertEqual(result.status, "invalid")

    def test_reset_grant_is_short_lived_and_single_use(self):
        self.service.send_initial(OtpPurpose.PASSWORD_RESET, "uid-1", "one@example.test")
        verified = self.service.verify_password_reset(
            "uid-1", "one@example.test", "123456"
        )

        self.assertEqual(verified.status, "verified")
        self.assertEqual(
            self.service.consume_reset_grant(verified.reset_grant),
            ("consumed", "uid-1"),
        )
        self.assertEqual(
            self.service.consume_reset_grant(verified.reset_grant),
            ("invalid", None),
        )

    def test_expired_reset_grant_cannot_be_consumed(self):
        self.service.send_initial(OtpPurpose.PASSWORD_RESET, "uid-1", "one@example.test")
        verified = self.service.verify_password_reset(
            "uid-1", "one@example.test", "123456"
        )
        self.clock.advance(timedelta(minutes=5))

        self.assertEqual(
            self.service.consume_reset_grant(verified.reset_grant),
            ("expired", None),
        )

    def test_storage_failure_does_not_send_code(self):
        service = self.make_service(store=FailingOtpStore())

        with self.assertRaises(OtpStorageError):
            service.send_initial(OtpPurpose.REGISTRATION, "uid-1", "one@example.test")

        self.assertEqual(self.sender.sent, [])

    def test_email_failure_invalidates_challenge_and_never_logs_code(self):
        self.sender.failure = lambda code: RuntimeError(f"transport failed for {code}")
        main.app.dependency_overrides[main.get_email_otp_service] = lambda: self.service
        main.app.dependency_overrides[main.require_registration_otp_user] = lambda: {
            "uid": "uid-1",
            "email": "one@example.test",
            "firebase": {"sign_in_provider": "password"},
        }
        client = TestClient(main.app)
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=SimpleNamespace(
                    email="one@example.test",
                    email_verified=False,
                ),
            ),
            self.assertLogs(main.__name__, level="ERROR") as captured,
        ):
            response = client.post("/api/auth/registration/otp/send")

        main.app.dependency_overrides.clear()
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("123456", "\n".join(captured.output))
        self.assertEqual(self.store.challenges, {})

    def test_plaintext_codes_and_reset_grants_are_not_persisted(self):
        self.service.send_initial(OtpPurpose.PASSWORD_RESET, "uid-1", "one@example.test")
        result = self.service.verify_password_reset(
            "uid-1", "one@example.test", "123456"
        )
        persisted = repr((self.store.challenges, self.store.grants))

        self.assertNotIn("123456", persisted)
        self.assertNotIn(result.reset_grant, persisted)


class BrevoEmailSenderTests(unittest.TestCase):
    def test_sends_transactional_email_through_httpx(self):
        response = MagicMock()
        sender = BrevoEmailSender(
            "test-key",
            "sender@example.test",
            "CareerScout",
        )

        with patch("email_otp.httpx.post", return_value=response) as post:
            sender.send("recipient@example.test", "123456", OtpPurpose.REGISTRATION)

        args, kwargs = post.call_args
        self.assertEqual(args[0], BrevoEmailSender.API_URL)
        self.assertEqual(kwargs["headers"]["api-key"], "test-key")
        self.assertEqual(
            kwargs["json"]["to"],
            [{"email": "recipient@example.test"}],
        )
        self.assertIn("123456", kwargs["json"]["textContent"])
        response.raise_for_status.assert_called_once_with()


class EmailOtpAuthenticationAndApiTests(unittest.TestCase):
    def setUp(self):
        self.clock = FixedClock()
        self.store = FakeOtpStore()
        self.sender = StubEmailSender()
        self.service = EmailOtpService(
            store=self.store,
            email_sender=self.sender,
            secret=b"s" * 32,
            clock=self.clock,
            otp_generator=lambda: "123456",
            token_generator=lambda: "opaque-reset-grant-1",
            challenge_id_generator=lambda: "challenge-1",
        )
        main.rate_limiter._memory_events.clear()
        main.app.dependency_overrides[main.get_email_otp_service] = lambda: self.service
        self.client = TestClient(main.app)

    def tearDown(self):
        main.app.dependency_overrides.clear()

    def test_registration_token_dependency_accepts_unverified_password_user(self):
        claims = {
            "uid": "uid-1",
            "email": "one@example.test",
            "email_verified": False,
            "firebase": {"sign_in_provider": "password"},
        }
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer",
            credentials="test-id-token",
        )
        admin_app = SimpleNamespace()
        with (
            patch.object(main, "get_firebase_admin_app", return_value=admin_app),
            patch.object(main.firebase_auth, "verify_id_token", return_value=claims) as verify,
        ):
            result = main.require_registration_otp_user(
                credentials=credentials,
            )

        self.assertEqual(result["uid"], "uid-1")
        verify.assert_called_once_with(
            "test-id-token",
            app=admin_app,
            check_revoked=True,
        )

    def test_existing_protected_dependency_still_rejects_unverified_user(self):
        claims = {
            "uid": "uid-1",
            "email_verified": False,
            "firebase": {"sign_in_provider": "password"},
        }
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer",
            credentials="test-id-token",
        )
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(main.firebase_auth, "verify_id_token", return_value=claims),
            self.assertRaises(HTTPException) as raised,
        ):
            main.require_firebase_user(request=None, credentials=credentials)

        self.assertEqual(raised.exception.status_code, 403)

    def test_registration_verification_marks_the_authenticated_firebase_user(self):
        main.app.dependency_overrides[main.require_registration_otp_user] = lambda: {
            "uid": "verified-uid",
            "email": "one@example.test",
            "firebase": {"sign_in_provider": "password"},
        }
        self.service.send_initial(
            OtpPurpose.REGISTRATION,
            "verified-uid",
            "one@example.test",
        )
        admin_app = SimpleNamespace()
        with (
            patch.object(main, "get_firebase_admin_app", return_value=admin_app),
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=SimpleNamespace(
                    email="one@example.test",
                    email_verified=False,
                ),
            ),
            patch.object(main.firebase_auth, "update_user") as update_user,
        ):
            response = self.client.post(
                "/api/auth/registration/otp/verify",
                json={"code": "123456"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"verified": True})
        update_user.assert_called_once_with(
            "verified-uid",
            email_verified=True,
            app=admin_app,
        )

    def test_registration_resend_exposes_retry_after_to_browser_clients(self):
        main.app.dependency_overrides[main.require_registration_otp_user] = lambda: {
            "uid": "resend-uid",
            "email": "one@example.test",
            "firebase": {"sign_in_provider": "password"},
        }
        self.service.send_initial(
            OtpPurpose.REGISTRATION,
            "resend-uid",
            "one@example.test",
        )
        admin_app = SimpleNamespace()
        with (
            patch.object(main, "get_firebase_admin_app", return_value=admin_app),
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=SimpleNamespace(
                    email="one@example.test",
                    email_verified=False,
                ),
            ),
        ):
            response = self.client.post(
                "/api/auth/registration/otp/resend",
                headers={"Origin": "http://localhost:5173"},
            )

        self.assertEqual(response.status_code, 429)
        self.assertIn("retry-after", response.headers.get("access-control-expose-headers", "").lower())
        self.assertGreaterEqual(int(response.headers["Retry-After"]), 1)

    def test_password_reset_request_is_generic_for_existing_missing_and_google_accounts(self):
        missing = main.firebase_auth.UserNotFoundError("not found")
        account = SimpleNamespace(
            uid="reset-uid",
            email="known@example.test",
            disabled=False,
            provider_data=[SimpleNamespace(provider_id="password")],
        )
        google_account = SimpleNamespace(
            uid="google-uid",
            email="google@example.test",
            disabled=False,
            provider_data=[SimpleNamespace(provider_id="google.com")],
        )
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(
                main.firebase_auth,
                "get_user_by_email",
                side_effect=(missing, google_account, account),
            ),
        ):
            unknown_response = self.client.post(
                "/api/auth/password-reset/otp/send",
                json={"email": "unknown@example.test"},
            )
            google_response = self.client.post(
                "/api/auth/password-reset/otp/send",
                json={
                    "email": "google@example.test",
                    "providerId": "password",
                    "providerData": [{"providerId": "password"}],
                    "firebase": {"sign_in_provider": "password"},
                },
            )
            known_response = self.client.post(
                "/api/auth/password-reset/otp/send",
                json={"email": "known@example.test"},
            )

        self.assertEqual(
            [unknown_response.status_code, google_response.status_code],
            [known_response.status_code, known_response.status_code],
        )
        self.assertEqual(
            unknown_response.json(),
            google_response.json(),
        )
        self.assertEqual(unknown_response.json(), known_response.json())
        self.assertEqual(len(self.sender.sent), 1)
        self.assertEqual(self.sender.sent[0][0], "known@example.test")

    def test_password_reset_verify_rejects_google_only_accounts(self):
        self.service.send_initial(
            OtpPurpose.PASSWORD_RESET,
            "google-uid",
            "google@example.test",
        )
        google_account = SimpleNamespace(
            uid="google-uid",
            email="google@example.test",
            disabled=False,
            provider_data=[SimpleNamespace(provider_id="google.com")],
        )
        with (
            patch.object(main, "_enforce_otp_rate_limit", new=AsyncMock()),
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(
                main.firebase_auth,
                "get_user_by_email",
                return_value=google_account,
            ),
        ):
            response = self.client.post(
                "/api/auth/password-reset/otp/verify",
                json={
                    "email": "google@example.test",
                    "code": "123456",
                    "providerId": "password",
                    "providerData": [{"providerId": "password"}],
                    "firebase": {"sign_in_provider": "password"},
                },
            )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json()["detail"],
            "The verification code is invalid or expired.",
        )
        self.assertEqual(self.store.grants, {})

    def test_password_reset_verify_failure_responses_do_not_reveal_account_type(self):
        missing = main.firebase_auth.UserNotFoundError("not found")
        google_account = SimpleNamespace(
            uid="google-uid",
            email="google@example.test",
            disabled=False,
            provider_data=[SimpleNamespace(provider_id="google.com")],
        )
        disabled_account = SimpleNamespace(
            uid="disabled-uid",
            email="disabled@example.test",
            disabled=True,
            provider_data=[SimpleNamespace(provider_id="password")],
        )
        password_account = SimpleNamespace(
            uid="password-uid",
            email="password@example.test",
            disabled=False,
            provider_data=[SimpleNamespace(provider_id="password")],
        )
        test_cases = (
            ("missing@example.test", missing),
            ("google@example.test", google_account),
            ("disabled@example.test", disabled_account),
            ("password@example.test", password_account),
        )
        with (
            patch.object(main, "_enforce_otp_rate_limit", new=AsyncMock()),
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(
                main.firebase_auth,
                "get_user_by_email",
                side_effect=[account for _, account in test_cases],
            ),
        ):
            responses = [
                self.client.post(
                    "/api/auth/password-reset/otp/verify",
                    json={"email": email, "code": "123456"},
                )
                for email, _ in test_cases
            ]

        self.assertTrue(all(response.status_code == 400 for response in responses))
        self.assertTrue(
            all(response.json() == responses[0].json() for response in responses[1:])
        )
        self.assertEqual(
            responses[0].json()["detail"],
            "The verification code is invalid or expired.",
        )
        self.assertEqual(self.store.grants, {})

    def test_password_reset_completion_rejects_google_only_accounts(self):
        grant = self._create_reset_grant(uid="google-uid")
        google_account = SimpleNamespace(
            uid="google-uid",
            email="google@example.test",
            provider_data=[SimpleNamespace(provider_id="google.com")],
        )
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(main.firebase_auth, "get_user", return_value=google_account) as get_user,
            patch.object(main.firebase_admin.firestore, "client") as firestore_client,
            patch.object(main.firebase_auth, "update_user") as update_user,
        ):
            response = self.client.post(
                "/api/auth/password-reset/complete",
                json={
                    "resetGrant": grant,
                    "newPassword": "Long-password-1!",
                    "providerId": "password",
                    "providerData": [{"providerId": "password"}],
                    "firebase": {"sign_in_provider": "password"},
                    "disabled": False,
                },
            )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json()["detail"],
            "The password reset grant is invalid or expired.",
        )
        self.assertEqual(
            response.json()["detail"],
            "The password reset grant is invalid or expired.",
        )
        get_user.assert_called_once()
        firestore_client.assert_not_called()
        update_user.assert_not_called()

    def test_password_reset_completion_rejects_disabled_accounts(self):
        grant = self._create_reset_grant()
        disabled_account = firebase_password_user(
            uid="reset-uid",
            email="known@example.test",
            disabled=True,
        )
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(main.firebase_auth, "get_user", return_value=disabled_account),
            patch.object(main.firebase_admin.firestore, "client") as firestore_client,
            patch.object(main.firebase_auth, "update_user") as update_user,
        ):
            response = self._complete_reset(grant)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json()["detail"],
            "The password reset grant is invalid or expired.",
        )
        firestore_client.assert_not_called()
        update_user.assert_not_called()

    def test_password_reset_completion_failure_responses_do_not_reveal_account_type(self):
        grants = iter(
            (
                "google-account-reset-grant-0001",
                "disabled-account-reset-grant-0002",
            )
        )
        self.service._token_generator = lambda: next(grants)
        google_grant = self._create_reset_grant(
            uid="google-uid",
            email="google@example.test",
        )
        disabled_grant = self._create_reset_grant(
            uid="disabled-uid",
            email="disabled@example.test",
        )
        google_account = SimpleNamespace(
            uid="google-uid",
            email="google@example.test",
            disabled=False,
            provider_data=[SimpleNamespace(provider_id="google.com")],
        )
        disabled_account = firebase_password_user(
            uid="disabled-uid",
            email="disabled@example.test",
            disabled=True,
        )
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(
                main.firebase_auth,
                "get_user",
                side_effect=(google_account, disabled_account),
            ),
            patch.object(main.firebase_admin.firestore, "client") as firestore_client,
            patch.object(main.firebase_auth, "update_user") as update_user,
        ):
            invalid_grant_response = self._complete_reset(
                "invalid-reset-grant-token-0000"
            )
            google_response = self.client.post(
                "/api/auth/password-reset/complete",
                json={
                    "resetGrant": google_grant,
                    "newPassword": "Long-password-1!",
                    "providerId": "password",
                },
            )
            disabled_response = self._complete_reset(disabled_grant)

        responses = (invalid_grant_response, google_response, disabled_response)
        self.assertTrue(all(response.status_code == 400 for response in responses))
        self.assertTrue(
            all(response.json() == responses[0].json() for response in responses[1:])
        )
        self.assertEqual(
            responses[0].json()["detail"],
            "The password reset grant is invalid or expired.",
        )
        firestore_client.assert_not_called()
        update_user.assert_not_called()

    def test_password_reset_send_and_resend_defer_account_lookup_until_after_response(self):
        request = main.FastAPIRequest(
            {
                "type": "http",
                "method": "POST",
                "path": "/api/auth/password-reset/otp/send",
                "headers": [],
                "client": ("198.51.100.22", 443),
            }
        )
        handlers = (
            (main.send_password_reset_otp, "send"),
            (main.resend_password_reset_otp, "resend"),
        )
        for handler, operation in handlers:
            with self.subTest(operation=operation):
                background_tasks = main.BackgroundTasks()
                body = main.OtpEmailRequest(email="person@example.test")
                with (
                    patch.object(main, "_enforce_otp_rate_limit", new=AsyncMock()),
                    patch.object(
                        main.firebase_auth,
                        "get_user_by_email",
                        side_effect=main.firebase_auth.UserNotFoundError("not found"),
                    ) as account_lookup,
                    patch.object(
                        main,
                        "get_firebase_admin_app",
                        return_value=SimpleNamespace(),
                    ),
                ):
                    response = asyncio.run(
                        handler(
                            request=request,
                            body=body,
                            background_tasks=background_tasks,
                            service=self.service,
                        )
                    )

                    self.assertEqual(response, main._reset_request_accepted())
                    account_lookup.assert_not_called()
                    asyncio.run(background_tasks())
                    account_lookup.assert_called_once()

    def _create_reset_grant(self, uid="reset-uid", email="known@example.test"):
        self.service.send_initial(
            OtpPurpose.PASSWORD_RESET,
            uid,
            email,
        )
        return self.service.verify_password_reset(
            uid,
            email,
            "123456",
        ).reset_grant

    def _complete_reset(self, grant, password="Long-password-1!"):
        return self.client.post(
            "/api/auth/password-reset/complete",
            json={"resetGrant": grant, "newPassword": password},
        )

    def test_password_reset_policy_failure_does_not_consume_grant(self):
        grant = self._create_reset_grant()
        with (
            patch.object(
                self.service,
                "consume_reset_grant",
                wraps=self.service.consume_reset_grant,
            ) as consume_reset_grant,
            patch.object(main.firebase_auth, "update_user") as update_user,
        ):
            response = self._complete_reset(grant, "weak-pass-123!")

        self.assertEqual(response.status_code, 422)
        consume_reset_grant.assert_not_called()
        update_user.assert_not_called()

    def _patch_fake_revocation_firestore(self, client):
        return (
            patch.object(main.firebase_admin.firestore, "client", return_value=client),
            patch.object(
                main,
                "_run_firestore_transaction",
                side_effect=run_fake_firestore_transaction,
            ),
        )

    def test_password_reset_requires_a_valid_grant_and_finalizes_session_cutoff(self):
        admin_app = SimpleNamespace()
        firebase_cutoff_ms = 1_700_000_000_000
        firestore_client = FakeRevocationFirestoreClient()
        client_patch, transaction_patch = self._patch_fake_revocation_firestore(firestore_client)
        with (
            patch.object(main, "get_firebase_admin_app", return_value=admin_app),
            client_patch,
            transaction_patch,
            patch.object(main.firebase_auth, "update_user") as update_user,
            patch.object(main.firebase_auth, "revoke_refresh_tokens") as revoke_refresh_tokens,
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=firebase_password_user(
                    uid="reset-uid",
                    email="known@example.test",
                    tokens_valid_after_timestamp=firebase_cutoff_ms,
                ),
            ) as get_user,
        ):
            missing_grant = self._complete_reset("invalid-grant-token-at-least-16")
            grant = self._create_reset_grant()
            completed = self._complete_reset(grant)

        revocation_document = firestore_client.collection(
            "auth_session_revocations"
        ).document("reset-uid")
        self.assertEqual(missing_grant.status_code, 400)
        self.assertEqual(completed.status_code, 200)
        self.assertEqual(revocation_document.data, {
            "valid_after_ms": firebase_cutoff_ms,
            "reset_pending": False,
            "reset_operation_id": None,
            "reset_operation_started_at_ms": None,
        })
        self.assertEqual(firestore_client.transaction_count, 5)
        update_user.assert_called_once_with(
            "reset-uid",
            password="Long-password-1!",
            app=admin_app,
        )
        revoke_refresh_tokens.assert_called_once_with("reset-uid", app=admin_app)
        self.assertEqual(get_user.call_count, 2)
        get_user.assert_has_calls([
            call("reset-uid", app=admin_app),
            call("reset-uid", app=admin_app),
        ])

    def test_password_reset_stays_pending_if_finalization_fails(self):
        admin_app = SimpleNamespace()
        firestore_client = FakeRevocationFirestoreClient(fail_transactions={5})
        client_patch, transaction_patch = self._patch_fake_revocation_firestore(firestore_client)
        grant = self._create_reset_grant()
        with (
            patch.object(main, "get_firebase_admin_app", return_value=admin_app),
            client_patch,
            transaction_patch,
            patch.object(main.firebase_auth, "update_user") as update_user,
            patch.object(main.firebase_auth, "revoke_refresh_tokens") as revoke_refresh_tokens,
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=firebase_password_user(
                    uid="reset-uid",
                    email="known@example.test",
                    tokens_valid_after_timestamp=1_700_000_000_000,
                ),
            ),
        ):
            response = self._complete_reset(grant)

        document = firestore_client.collection("auth_session_revocations").document("reset-uid")
        self.assertEqual(response.status_code, 503)
        self.assertTrue(document.data["reset_pending"])
        self.assertIsInstance(document.data["reset_operation_id"], str)
        update_user.assert_called_once()
        revoke_refresh_tokens.assert_called_once()

    def test_password_reset_fails_closed_if_session_revocation_cannot_be_recorded(self):
        admin_app = SimpleNamespace()
        firestore_client = FakeRevocationFirestoreClient(fail_transactions={1})
        client_patch, transaction_patch = self._patch_fake_revocation_firestore(firestore_client)
        grant = self._create_reset_grant()
        with (
            patch.object(main, "get_firebase_admin_app", return_value=admin_app),
            client_patch,
            transaction_patch,
            patch.object(main.firebase_auth, "update_user") as update_user,
            patch.object(main.firebase_auth, "revoke_refresh_tokens") as revoke_refresh_tokens,
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=firebase_password_user(uid="reset-uid", email="known@example.test"),
            ),
        ):
            response = self._complete_reset(grant)

        self.assertEqual(response.status_code, 503)
        update_user.assert_not_called()
        revoke_refresh_tokens.assert_not_called()

    def test_password_reset_firestore_initialization_failure_returns_service_unavailable(self):
        grant = self._create_reset_grant()
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(
                main.firebase_admin.firestore,
                "client",
                side_effect=RuntimeError("Firestore unavailable"),
            ),
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=firebase_password_user(uid="reset-uid", email="known@example.test"),
            ),
            patch.object(main.firebase_auth, "update_user") as update_user,
        ):
            response = self._complete_reset(grant)

        self.assertEqual(response.status_code, 503)
        update_user.assert_not_called()

    def test_password_update_failure_leaves_pending_marker_and_retains_lock(self):
        firestore_client = FakeRevocationFirestoreClient()
        client_patch, transaction_patch = self._patch_fake_revocation_firestore(firestore_client)
        grant = self._create_reset_grant()
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            client_patch,
            transaction_patch,
            patch.object(main.firebase_auth, "update_user", side_effect=RuntimeError("update failed")) as update_user,
            patch.object(main.firebase_auth, "revoke_refresh_tokens") as revoke_refresh_tokens,
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=firebase_password_user(uid="reset-uid", email="known@example.test"),
            ),
        ):
            response = self._complete_reset(grant)

        document = firestore_client.collection("auth_session_revocations").document("reset-uid")
        self.assertEqual(response.status_code, 503)
        self.assertTrue(document.data["reset_pending"])
        self.assertIsInstance(document.data["reset_operation_id"], str)
        update_user.assert_called_once()
        revoke_refresh_tokens.assert_not_called()

    def test_token_revocation_failure_leaves_pending_marker_and_retains_lock(self):
        firestore_client = FakeRevocationFirestoreClient()
        client_patch, transaction_patch = self._patch_fake_revocation_firestore(firestore_client)
        grant = self._create_reset_grant()
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            client_patch,
            transaction_patch,
            patch.object(main.firebase_auth, "update_user") as update_user,
            patch.object(
                main.firebase_auth,
                "revoke_refresh_tokens",
                side_effect=RuntimeError("revoke failed"),
            ) as revoke_refresh_tokens,
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=firebase_password_user(uid="reset-uid", email="known@example.test"),
            ) as get_user,
        ):
            response = self._complete_reset(grant)

        document = firestore_client.collection("auth_session_revocations").document("reset-uid")
        self.assertEqual(response.status_code, 503)
        self.assertTrue(document.data["reset_pending"])
        self.assertIsInstance(document.data["reset_operation_id"], str)
        update_user.assert_called_once()
        revoke_refresh_tokens.assert_called_once()
        get_user.assert_called_once_with("reset-uid", app=SimpleNamespace())

    def test_a_later_reset_recovers_a_pending_session_revocation(self):
        admin_app = SimpleNamespace()
        firestore_client = FakeRevocationFirestoreClient()
        client_patch, transaction_patch = self._patch_fake_revocation_firestore(firestore_client)
        first_grant = self._create_reset_grant()
        with (
            patch.object(main, "get_firebase_admin_app", return_value=admin_app),
            client_patch,
            transaction_patch,
            patch.object(
                main.firebase_auth,
                "update_user",
                side_effect=[RuntimeError("update failed"), None],
            ) as update_user,
            patch.object(main.firebase_auth, "revoke_refresh_tokens") as revoke_refresh_tokens,
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=firebase_password_user(
                    uid="reset-uid",
                    email="known@example.test",
                    tokens_valid_after_timestamp=1_700_000_000_000,
                ),
            ),
        ):
            first_response = self._complete_reset(first_grant)
            self.assertEqual(first_response.status_code, 503)
            document = firestore_client.collection(
                "auth_session_revocations"
            ).document("reset-uid")
            self.assertTrue(document.data["reset_pending"])
            self.assertIsInstance(document.data["reset_operation_id"], str)
            self.assertTrue(
                main._release_password_reset_session_lock(
                    firestore_client,
                    document,
                    document.data["reset_operation_id"],
                )
            )
            self.assertTrue(document.data["reset_pending"])

            second_grant = self._create_reset_grant()
            second_response = self._complete_reset(second_grant, "Another-password-2!")

        self.assertEqual(second_response.status_code, 200)
        self.assertFalse(document.data["reset_pending"])
        self.assertIsNone(document.data["reset_operation_id"])
        self.assertEqual(update_user.call_count, 2)
        revoke_refresh_tokens.assert_called_once_with("reset-uid", app=admin_app)

    def test_overlapping_password_resets_cannot_finalize_another_operation(self):
        firestore_client = FakeRevocationFirestoreClient()
        document = firestore_client.collection("auth_session_revocations").document("reset-uid")
        start = threading.Barrier(2)

        def claim(operation_id):
            start.wait(timeout=10)
            return main._claim_password_reset_session_revocation(
                firestore_client,
                document,
                operation_id,
                1_000,
            )

        with patch.object(
            main,
            "_run_firestore_transaction",
            side_effect=run_fake_firestore_transaction,
        ):
            with ThreadPoolExecutor(max_workers=2) as executor:
                results = list(executor.map(claim, ("operation-a", "operation-b")))
            self.assertEqual(results.count(True), 1)
            self.assertEqual(results.count(False), 1)

            first_owner = document.data["reset_operation_id"]
            second_owner = "operation-b" if first_owner == "operation-a" else "operation-a"
            document.data["reset_operation_id"] = None
            self.assertFalse(
                main._claim_password_reset_session_revocation(
                    firestore_client, document, second_owner, 1_001
                )
            )
            document.data["reset_operation_id"] = first_owner
            self.assertFalse(
                main._claim_password_reset_session_revocation(
                    firestore_client, document, second_owner, 1_001
                )
            )
            self.assertTrue(
                main._release_password_reset_session_lock(
                    firestore_client, document, first_owner
                )
            )
            self.assertTrue(document.data["reset_pending"])
            self.assertTrue(
                main._claim_password_reset_session_revocation(
                    firestore_client, document, second_owner, 1_002
                )
            )
            self.assertFalse(
                main._verify_password_reset_session_lock(
                    firestore_client, document, first_owner
                )
            )
            self.assertFalse(
                main._finalize_password_reset_session_revocation(
                    firestore_client,
                    document,
                    first_owner,
                    1_700_000_000_000,
                )
            )
            self.assertTrue(
                main._finalize_password_reset_session_revocation(
                    firestore_client,
                    document,
                    second_owner,
                    1_700_000_000_000,
                )
            )

        self.assertFalse(document.data["reset_pending"])
        self.assertIsNone(document.data["reset_operation_id"])

    def test_reset_endpoint_rejects_a_second_operation_while_first_auth_update_is_blocked(self):
        grants = iter(("opaque-reset-grant-a", "opaque-reset-grant-b"))
        codes = iter(("123456", "654321"))
        service = EmailOtpService(
            store=FakeOtpStore(),
            email_sender=self.sender,
            secret=b"s" * 32,
            clock=self.clock,
            otp_generator=lambda: next(codes),
            token_generator=lambda: next(grants),
        )
        service.send_initial(OtpPurpose.PASSWORD_RESET, "reset-uid", "known@example.test")
        first_grant = service.verify_password_reset(
            "reset-uid", "known@example.test", "123456"
        ).reset_grant
        service.send_initial(OtpPurpose.PASSWORD_RESET, "reset-uid", "known@example.test")
        second_grant = service.verify_password_reset(
            "reset-uid", "known@example.test", "654321"
        ).reset_grant

        firestore_client = FakeRevocationFirestoreClient()
        client_patch, transaction_patch = self._patch_fake_revocation_firestore(firestore_client)
        first_update_started = threading.Event()
        release_first_update = threading.Event()
        update_passwords = []
        update_passwords_lock = threading.Lock()

        def update_user(_uid, password, app):
            with update_passwords_lock:
                update_passwords.append(password)
            if password == "First-password-1!":
                first_update_started.set()
                if not release_first_update.wait(timeout=10):
                    raise TimeoutError("Timed out waiting to release the first reset.")
            return SimpleNamespace(uid=_uid, app=app)

        def complete(grant, password):
            body = main.PasswordResetCompletionRequest(
                resetGrant=grant,
                newPassword=password,
            )
            try:
                return main.complete_password_reset(body=body, service=service)
            except HTTPException as error:
                return error

        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            client_patch,
            transaction_patch,
            patch.object(main.firebase_auth, "update_user", side_effect=update_user),
            patch.object(main.firebase_auth, "revoke_refresh_tokens"),
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=firebase_password_user(
                    uid="reset-uid",
                    email="known@example.test",
                    tokens_valid_after_timestamp=1_700_000_000_000,
                ),
            ),
        ):
            with ThreadPoolExecutor(max_workers=2) as executor:
                first_reset = executor.submit(complete, first_grant, "First-password-1!")
                self.assertTrue(first_update_started.wait(timeout=10))
                second_reset = executor.submit(complete, second_grant, "Second-password-2!")
                second_result = second_reset.result(timeout=10)
                self.assertIsInstance(second_result, HTTPException)
                self.assertEqual(second_result.status_code, 503)
                release_first_update.set()
                first_result = first_reset.result(timeout=10)

        self.assertEqual(first_result, {"message": "Password reset successfully."})
        self.assertEqual(update_passwords, ["First-password-1!"])
        document = firestore_client.collection("auth_session_revocations").document("reset-uid")
        self.assertFalse(document.data["reset_pending"])
        self.assertIsNone(document.data["reset_operation_id"])

    def test_reset_grant_and_new_password_are_not_logged(self):
        self.service.send_initial(
            OtpPurpose.PASSWORD_RESET,
            "reset-uid",
            "known@example.test",
        )
        verified = self.service.verify_password_reset(
            "reset-uid",
            "known@example.test",
            "123456",
        )
        password = "Sensitive-new-password-123!"
        firestore_client = FakeRevocationFirestoreClient()
        client_patch, transaction_patch = self._patch_fake_revocation_firestore(firestore_client)
        with (
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            client_patch,
            transaction_patch,
            patch.object(
                main.firebase_auth,
                "update_user",
                side_effect=RuntimeError(f"{verified.reset_grant} {password}"),
            ),
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=firebase_password_user(uid="reset-uid", email="known@example.test"),
            ),
            self.assertLogs(main.__name__, level="ERROR") as captured,
        ):
            response = self.client.post(
                "/api/auth/password-reset/complete",
                json={
                    "resetGrant": verified.reset_grant,
                    "newPassword": password,
                },
            )

        self.assertEqual(response.status_code, 503)
        self.assertNotIn(verified.reset_grant, "\n".join(captured.output))
        self.assertNotIn(password, "\n".join(captured.output))


if __name__ == "__main__":
    unittest.main()
