import os
import unittest
from unittest.mock import patch

from backend.live import provider
from backend.main import live_status


class LiveSettingsTests(unittest.IsolatedAsyncioTestCase):
    async def test_preflight_checks_settings_locally(self):
        cases = [
            ({}, False, "GEMINI_API_KEY"),
            ({"GEMINI_PROVIDER": "unknown"}, False, "developer or vertex"),
            ({"GEMINI_PROVIDER": "vertex", "GOOGLE_CLOUD_PROJECT": "demo"}, False, "GOOGLE_CLOUD_LOCATION"),
            ({"GEMINI_API_KEY": "test-only-value"}, True, "settings are present"),
            ({"GEMINI_PROVIDER": "vertex", "GOOGLE_CLOUD_PROJECT": "demo",
              "GOOGLE_CLOUD_LOCATION": "test-location"}, True, "settings are present"),
        ]
        for settings, available, message in cases:
            with self.subTest(settings=tuple(settings)), patch.dict(os.environ, settings, clear=True), \
                    patch.object(provider.genai, "Client") as google:
                status = await live_status()
                self.assertIs(status["available"], available)
                self.assertIn(message, status["message"])
                self.assertNotIn("test-only-value", status["message"])
                if not available:
                    with self.assertRaises(provider.ConfigurationError):
                        provider.create_client()
                google.assert_not_called()
