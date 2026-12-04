import unittest

import fastapi
from opentelemetry import _logs


class FastApiTelemetryCompatibilityTests(unittest.TestCase):
    def test_native_telemetry_logger_call_accepts_fastapi_positional_arguments(self):
        logger = _logs.get_logger(
            "fastapi",
            fastapi.__version__,
            None,
            schema_url="https://opentelemetry.io/schemas/1.44.0",
        )

        self.assertIsNotNone(logger)
