import os
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from uuid import uuid4

import firebase_admin
from firebase_admin import firestore
from google.auth.credentials import AnonymousCredentials

os.environ["CAREERSCOUT_ENV"] = "test"
os.environ["RATE_LIMIT_STORAGE"] = "memory"

import main
from email_otp import EmailOtpService, FirestoreOtpStore, OtpPurpose


class EmulatorEmailSender:
    def __init__(self):
        self.sent = []

    def send(self, recipient, code, purpose):
        self.sent.append((recipient, code, purpose))


@unittest.skipUnless(
    os.environ.get("FIRESTORE_EMULATOR_HOST") == "127.0.0.1:8080",
    "Set FIRESTORE_EMULATOR_HOST to the loopback Firestore Emulator before running.",
)
class FirestoreOtpEmulatorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admin_app = firebase_admin.initialize_app(
            credential=AnonymousCredentials(),
            options={"projectId": "demo-careerscout-ai"},
            name=f"otp-emulator-tests-{uuid4().hex}",
        )
        cls.client = firestore.client(app=cls.admin_app)

    @classmethod
    def tearDownClass(cls):
        firebase_admin.delete_app(cls.admin_app)

    def setUp(self):
        self.uid = f"emulator-test-{uuid4().hex}"
        self.email = f"{self.uid}@example.test"
        self.sender = EmulatorEmailSender()
        self.service = EmailOtpService(
            store=FirestoreOtpStore(self.client),
            email_sender=self.sender,
            secret=b"emulator-test-secret-material-32-bytes",
            clock=lambda: datetime.now(timezone.utc),
            otp_generator=lambda: "123456",
        )

    def tearDown(self):
        for purpose in (OtpPurpose.REGISTRATION, OtpPurpose.PASSWORD_RESET):
            key = self.service._challenge_key(purpose, self.uid)
            self.client.collection(FirestoreOtpStore.CHALLENGE_COLLECTION).document(key).delete()

    def test_admin_can_create_read_and_atomically_consume_registration_challenge(self):
        sent = self.service.send_initial(
            OtpPurpose.REGISTRATION,
            self.uid,
            self.email,
        )
        self.assertEqual(sent.status, "sent")
        key = self.service._challenge_key(OtpPurpose.REGISTRATION, self.uid)
        snapshot = self.client.collection(
            FirestoreOtpStore.CHALLENGE_COLLECTION
        ).document(key).get()
        self.assertTrue(snapshot.exists)
        self.assertNotIn("123456", repr(snapshot.to_dict()))

        verified = self.service.verify_registration(
            self.uid,
            self.email,
            "123456",
        )
        repeated = self.service.verify_registration(
            self.uid,
            self.email,
            "123456",
        )

        self.assertEqual(verified.status, "verified")
        self.assertEqual(repeated.status, "invalid")

    def test_admin_can_atomically_create_and_consume_a_reset_grant(self):
        self.service.send_initial(
            OtpPurpose.PASSWORD_RESET,
            self.uid,
            self.email,
        )

        verified = self.service.verify_password_reset(
            self.uid,
            self.email,
            "123456",
        )

        self.assertEqual(verified.status, "verified")
        self.assertIsNotNone(verified.reset_grant)
        self.assertEqual(
            self.service.consume_reset_grant(verified.reset_grant),
            ("consumed", self.uid),
        )
        self.assertEqual(
            self.service.consume_reset_grant(verified.reset_grant),
            ("invalid", None),
        )

    def test_concurrent_reset_claims_are_serialized_and_stale_owner_cannot_finalize(self):
        document = self.client.collection("auth_session_revocations").document(self.uid)
        claim_time = 1_700_000_000_000
        start = threading.Barrier(2)

        def claim(operation_id):
            start.wait(timeout=10)
            return main._claim_password_reset_session_revocation(
                self.client,
                document,
                operation_id,
                claim_time,
            )

        try:
            with ThreadPoolExecutor(max_workers=2) as executor:
                results = list(executor.map(claim, ("operation-a", "operation-b")))
            self.assertEqual(results.count(True), 1)
            self.assertEqual(results.count(False), 1)

            active_operation = document.get().to_dict()["reset_operation_id"]
            waiting_operation = (
                "operation-b" if active_operation == "operation-a" else "operation-a"
            )
            self.assertTrue(
                main._verify_password_reset_session_lock(
                    self.client,
                    document,
                    active_operation,
                )
            )
            self.assertFalse(
                main._verify_password_reset_session_lock(
                    self.client,
                    document,
                    waiting_operation,
                )
            )
            self.assertFalse(
                main._claim_password_reset_session_revocation(
                    self.client,
                    document,
                    waiting_operation,
                    claim_time + 1,
                )
            )
            self.assertTrue(
                main._release_password_reset_session_lock(
                    self.client,
                    document,
                    active_operation,
                )
            )
            self.assertTrue(document.get().to_dict()["reset_pending"])
            self.assertTrue(
                main._claim_password_reset_session_revocation(
                    self.client,
                    document,
                    waiting_operation,
                    claim_time + 2,
                )
            )
            self.assertFalse(
                main._verify_password_reset_session_lock(
                    self.client,
                    document,
                    active_operation,
                )
            )
            self.assertFalse(
                main._finalize_password_reset_session_revocation(
                    self.client,
                    document,
                    active_operation,
                    1_700_000_001_000,
                )
            )
            self.assertTrue(
                main._finalize_password_reset_session_revocation(
                    self.client,
                    document,
                    waiting_operation,
                    1_700_000_001_000,
                )
            )
            final_record = document.get().to_dict()
            self.assertFalse(final_record["reset_pending"])
            self.assertEqual(final_record["valid_after_ms"], 1_700_000_001_000)
            self.assertIsNone(final_record["reset_operation_id"])
        finally:
            document.delete()


if __name__ == "__main__":
    unittest.main()
