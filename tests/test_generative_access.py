import unittest
from collections import deque
from unittest.mock import patch

from fastapi import HTTPException
from backend import generative_access as access


class ImageAllowanceTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(access, "_tokens", {}))
        self.enterContext(patch.object(access, "_starts", deque()))

    def assert_status(self, code, token):
        with self.assertRaises(HTTPException) as failure:
            access.acquire_access(token)
        self.assertEqual(failure.exception.status_code, code)

    def test_reconnect_revokes_old_bearer_and_preserves_active_job(self):
        session = access.ImageBudget()
        first = access.start_access(session)
        pending = access.acquire_access(first)
        access.end_access(first)
        second = access.start_access(session)
        self.assert_status(401, first)
        self.assert_status(409, second)
        access.release_access(pending)
        access.acquire_access(second)
        self.assertEqual(session.used, 2)

    def test_session_and_shared_hourly_caps(self):
        with patch.object(access, "_session_limit", 1), patch.object(access, "_hour_limit", 2):
            first = access.start_access()
            access.release_access(access.acquire_access(first))
            self.assert_status(429, first)
            access.release_access(access.acquire_access(access.start_access()))
            last = access.start_access()
            self.assert_status(429, last)
            with patch.object(access.time, "monotonic", return_value=access._starts[-1] + 3601):
                self.assert_status(401, last)
                access.acquire_access(access.start_access())
