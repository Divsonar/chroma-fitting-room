"""Offline checks. All numeric Decisions responses here are test doubles."""

import asyncio
import base64
import json
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from backend.stylist import StylistSession
from backend.stylist import decisions
from backend.stylist.decisions import Decision


class StylingTools(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.room = StylistSession()
        self.call = self.room.handle_tool
        self.comparison = {"choice": "A", "reason": "The quieter finish suits the occasion."}

    def capture_pair(self):
        for slot in ("A", "B"):
            self.room.set_look(slot, bytes.fromhex("ffd8ffe0") + slot.encode() + bytes.fromhex("ffd9"))

    async def test_consent_and_two_reference_gate(self):
        result, event = await self.call("capture_look", {"slot": "A"})
        self.assertEqual(result["status"], "awaiting_browser")
        self.assertEqual(event, {"type": "capture_request", "slot": "A"})
        self.assertFalse(self.room.looks)
        self.assertIsNone((await self.call("compare_looks", self.comparison))[1])
        self.capture_pair()
        self.room.set_look("A", None)
        self.assertIsNone((await self.call("compare_looks", self.comparison))[1])

    async def test_palette_and_preferences(self):
        await self.call("remember_preferences", {"occasion": "formal dinner"})
        await self.call("remember_preferences", {"preference": "soft contrast"})
        self.assertEqual(self.room.occasion, "formal dinner")
        args = {"colors": [{"hex": "#be8765", "name": "Saddle"}], "lighting": "Warm interior light"}
        self.assertEqual((await self.call("show_palette", args))[1]["colors"][0]["hex"], "#BE8765")
        args["colors"][0]["hex"] = "url(x)"
        self.assertIsNone((await self.call("show_palette", args))[1])

    async def test_live_recommendation_has_no_confidence(self):
        self.capture_pair()
        with patch("backend.stylist.decisions.configured_key", return_value=None):
            event = (await self.call("compare_looks", self.comparison))[1]
        self.assertEqual(event["source"], "Gemini Live")
        self.assertNotIn("confidence", event)

    async def test_low_confidence_and_goal_change(self):
        self.capture_pair()
        with patch("backend.stylist.decisions.configured_key", return_value="test"), \
                patch("backend.stylist.decisions.decide", new_callable=AsyncMock) as scorer:
            scorer.return_value = Decision("B", 0.52)
            event = (await self.call("compare_looks", self.comparison))[1]
            self.assertEqual((event["choice"], event["evaluatedChoice"], event["confidence"]),
                             ("insufficient", "B", 0.52))
            await self.call("compare_looks", self.comparison)
            self.assertEqual(scorer.await_count, 1)
            self.room.set_preferences("Cocktail hour", "soft contrast")
            scorer.return_value = Decision("B", 0.89)
            self.assertEqual((await self.call("compare_looks", self.comparison))[0]["status"], "revise")
            revised = {"choice": "B", "reason": "Its metallic finish echoes the collar."}
            result = (await self.call("compare_looks", revised))[1]
            self.assertEqual((result["source"], result["confidence"]), ("Gemini Decisions", 0.89))
            self.assertEqual(scorer.await_count, 2)

    async def test_changed_snapshot_invalidates_inflight_result(self):
        self.capture_pair()
        started, finish = asyncio.Event(), asyncio.Event()

        async def score(*args):
            started.set()
            await finish.wait()
            return Decision("A", 0.9)

        with patch("backend.stylist.decisions.configured_key", return_value="test"), \
                patch("backend.stylist.decisions.decide", side_effect=score):
            task = asyncio.create_task(self.call("compare_looks", self.comparison))
            await asyncio.wait_for(started.wait(), 2)
            self.room.set_look("A", None)
            finish.set()
            response, event = await task
            self.assertEqual(response["status"], "changed")
            self.assertIsNone(event)

    async def test_decisions_rest_payload_binds_each_label_to_its_image(self):
        self.capture_pair()
        def handler(request):
            self.assertEqual(str(request.url), "https://generativelanguage.googleapis.com/v1beta/decisions")
            payload = json.loads(request.content)
            self.assertEqual(payload["model"], "gemini-decision-1")
            blocks = payload["input"]
            self.assertIn("Formal dinner", blocks[0]["text"])
            for index, slot in ((1, "A"), (3, "B")):
                self.assertIn(f"look {slot}", blocks[index]["text"])
                self.assertEqual(base64.b64decode(blocks[index + 1]["data"]), self.room.looks[slot])
            return httpx.Response(200, json={"answers": {"styling_choice": {
                "type": "choice", "choice": "B", "confidence": 0.879123,
            }}})

        transport_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with patch("httpx.AsyncClient", return_value=transport_client):
            result = await decisions.decide("test-key", self.room.looks, "Formal dinner", "muted")
        self.assertEqual(result, Decision("B", 0.879123))

    async def test_decisions_failure_keeps_live_advice_and_omits_number(self):
        self.capture_pair()
        with patch("backend.stylist.decisions.configured_key", return_value="test"), \
                patch("backend.stylist.decisions.decide", side_effect=TimeoutError):
            event = (await self.call("compare_looks", self.comparison))[1]
        self.assertEqual(event["source"], "Gemini Live")
        self.assertNotIn("confidence", event)
