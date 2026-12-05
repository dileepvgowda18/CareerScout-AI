import os
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

os.environ["CAREERSCOUT_ENV"] = "test"
os.environ["RATE_LIMIT_STORAGE"] = "memory"

import main
from fastapi import HTTPException
from fastapi.testclient import TestClient


def password_user(uid="account-uid", email="person@example.test", **attributes):
    return SimpleNamespace(
        uid=uid,
        email=email,
        disabled=False,
        provider_data=[SimpleNamespace(provider_id="password")],
        **attributes,
    )


class PasswordRouteTests(unittest.TestCase):
    def setUp(self):
        main.rate_limiter._memory_events.clear()
        self.client = TestClient(main.app)

    def tearDown(self):
        main.app.dependency_overrides.clear()

    def test_registration_validates_policy_before_firebase_account_creation(self):
        with (
            patch.object(main.rate_limiter, "check", new=AsyncMock(return_value=None)),
            patch.object(main.firebase_auth, "create_user") as create_user,
        ):
            response = self.client.post(
                "/api/auth/register",
                json={
                    "email": "person@example.test",
                    "password": "weak-password-123!",
                },
            )

        self.assertEqual(response.status_code, 422)
        create_user.assert_not_called()

    def test_registration_creates_only_a_policy_valid_password_account(self):
        admin_app = SimpleNamespace()
        with (
            patch.object(main.rate_limiter, "check", new=AsyncMock(return_value=None)),
            patch.object(main, "get_firebase_admin_app", return_value=admin_app),
            patch.object(main.firebase_auth, "create_user") as create_user,
        ):
            response = self.client.post(
                "/api/auth/register",
                json={
                    "email": " Person@Example.Test ",
                    "password": "Strong-password-123!",
                },
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(
            response.json(),
            {
                "message": (
                    "If this email can be registered, sign in to continue. "
                    "Verify your email if prompted."
                )
            },
        )
        create_user.assert_called_once_with(
            email="person@example.test",
            password="Strong-password-123!",
            app=admin_app,
        )

    def test_registration_duplicate_email_has_indistinguishable_response(self):
        duplicate_error = main.firebase_auth.EmailAlreadyExistsError(
            "Email already exists.",
            None,
            None,
        )
        with (
            patch.object(main.rate_limiter, "check", new=AsyncMock(return_value=None)),
            patch.object(main, "get_firebase_admin_app", return_value=SimpleNamespace()),
            patch.object(main.firebase_auth, "create_user", side_effect=duplicate_error),
        ):
            response = self.client.post(
                "/api/auth/register",
                json={
                    "email": "person@example.test",
                    "password": "Strong-password-123!",
                },
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(
            response.json(),
            {
                "message": (
                    "If this email can be registered, sign in to continue. "
                    "Verify your email if prompted."
                )
            },
        )

    def test_registration_rate_limit_prevents_firebase_account_creation(self):
        with (
            patch.object(main.rate_limiter, "check", new=AsyncMock(return_value=15)),
            patch.object(main.firebase_auth, "create_user") as create_user,
        ):
            response = self.client.post(
                "/api/auth/register",
                json={
                    "email": "person@example.test",
                    "password": "Strong-password-123!",
                },
            )

        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.headers["Retry-After"], "15")
        create_user.assert_not_called()

    def test_password_change_requires_recent_verified_password_account(self):
        admin_app = SimpleNamespace()
        identity = {
            "uid": "authenticated-uid",
            "email": "person@example.test",
            "email_verified": True,
            "auth_time": int(time.time()),
            "firebase": {"sign_in_provider": "password"},
        }
        with (
            patch.object(main, "get_firebase_admin_app", return_value=admin_app),
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=password_user(),
            ) as get_user,
            patch.object(main, "_ensure_password_reset_not_pending") as ensure_not_pending,
        ):
            result = main.require_password_change_user(identity=identity)

        self.assertEqual(result, {"uid": "authenticated-uid", "admin_app": admin_app})
        get_user.assert_called_once_with("authenticated-uid", app=admin_app)
        ensure_not_pending.assert_called_once_with(admin_app, "authenticated-uid")

    def test_password_change_rejects_stale_or_non_password_identity(self):
        now = int(time.time())
        identities = (
            {
                "uid": "authenticated-uid",
                "email": "person@example.test",
                "email_verified": True,
                "auth_time": now - 301,
                "firebase": {"sign_in_provider": "password"},
            },
            {
                "uid": "authenticated-uid",
                "email": "person@example.test",
                "email_verified": True,
                "auth_time": now,
                "firebase": {"sign_in_provider": "google.com"},
            },
            {
                "uid": "authenticated-uid",
                "email": "person@example.test",
                "email_verified": False,
                "auth_time": now,
                "firebase": {"sign_in_provider": "password"},
            },
        )
        with patch.object(main.firebase_auth, "get_user") as get_user:
            for identity in identities:
                with self.subTest(identity=identity), self.assertRaises(HTTPException):
                    main.require_password_change_user(identity=identity)

        get_user.assert_not_called()

    def test_password_change_uses_authenticated_uid_and_revokes_old_sessions(self):
        admin_app = SimpleNamespace()
        main.app.dependency_overrides[main.require_password_change_user] = lambda: {
            "uid": "verified-uid",
            "admin_app": admin_app,
        }
        firebase_cutoff_ms = 1_700_000_000_000
        firestore_client = MagicMock()
        with (
            patch.object(
                main.firebase_admin.firestore,
                "client",
                return_value=firestore_client,
            ),
            patch.object(main, "_claim_password_reset_session_revocation", return_value=True),
            patch.object(main, "_verify_password_reset_session_lock", return_value=True),
            patch.object(
                main,
                "_finalize_password_reset_session_revocation",
                return_value=True,
            ) as finalize,
            patch.object(main.firebase_auth, "update_user") as update_user,
            patch.object(main.firebase_auth, "revoke_refresh_tokens") as revoke,
            patch.object(
                main.firebase_auth,
                "get_user",
                return_value=password_user(
                    tokens_valid_after_timestamp=firebase_cutoff_ms,
                ),
            ),
        ):
            response = self.client.post(
                "/api/auth/password/change",
                json={
                    "newPassword": "New-password-123!",
                    "uid": "client-supplied-uid",
                },
            )

        self.assertEqual(response.status_code, 200)
        update_user.assert_called_once_with(
            "verified-uid",
            password="New-password-123!",
            app=admin_app,
        )
        revoke.assert_called_once_with("verified-uid", app=admin_app)
        finalize.assert_called_once()

    def test_password_change_rate_limit_prevents_auth_mutation(self):
        main.app.dependency_overrides[main.require_password_change_user] = lambda: {
            "uid": "verified-uid",
            "admin_app": SimpleNamespace(),
        }
        with (
            patch.object(
                main.rate_limiter,
                "check",
                new=AsyncMock(side_effect=[None, 15]),
            ) as check,
            patch.object(main.firebase_auth, "update_user") as update_user,
        ):
            response = self.client.post(
                "/api/auth/password/change",
                json={"newPassword": "New-password-123!"},
            )

        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.headers["Retry-After"], "15")
        self.assertEqual(check.await_count, 2)
        self.assertEqual(
            [call.args[0] for call in check.await_args_list],
            [
                "email-password-change-account",
                "email-password-change-ip",
            ],
        )
        update_user.assert_not_called()

    def test_password_change_rejects_invalid_password_before_auth_mutation(self):
        main.app.dependency_overrides[main.require_password_change_user] = lambda: {
            "uid": "verified-uid",
            "admin_app": SimpleNamespace(),
        }
        with patch.object(main.firebase_auth, "update_user") as update_user:
            response = self.client.post(
                "/api/auth/password/change",
                json={"newPassword": "missing-uppercase-123!"},
            )

        self.assertEqual(response.status_code, 422)
        update_user.assert_not_called()


if __name__ == "__main__":
    unittest.main()
