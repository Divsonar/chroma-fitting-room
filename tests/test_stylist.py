"""Offline checks. All numeric Decisions responses here are test doubles."""

import asyncio
import base64
import json
from io import BytesIO
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from PIL import Image

from backend.stylist import DecisionBudget, StylistSession
from backend.stylist import decisions
from backend.stylist.decisions import Decision


class StylingTools(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.room = StylistSession()
        self.call = self.room.handle_tool
        self.comparison = {
            "choice": "A", "reason": "The quieter finish suits the occasion.",
            "colors": [{"name": "Navy", "hex": "#182A40"}], "lighting": "Soft indoor light.",
        }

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

    async def test_observed_samples_come_from_both_images(self):
        def jpeg(color, size=(64, 64)):
            output = BytesIO()
            with Image.new("RGB", size, color) as image:
                image.save(output, format="JPEG", quality=95)
            return output.getvalue()
        self.room.set_look("A", jpeg("black"))
        self.room.set_look("B", jpeg("white"))
        event = self.room.sampled_palette()
        self.assertEqual(event["source"], "Photo samples")
        self.assertEqual({c["hex"] for c in event["colors"]}, {"#000000", "#FFFFFF"})
        self.room.set_look("B", jpeg("blue", (1800, 1200)))
        self.assertIsNone(self.room.sampled_palette())

    async def test_low_confidence_and_goal_change(self):
        self.capture_pair()
        with patch("backend.stylist.decisions.configured_key", return_value="test"), \
                patch("backend.stylist.decisions.decide", new_callable=AsyncMock) as scorer:
            scorer.return_value = Decision("B", 0.52)
            self.assertIn("INSUFFICIENT", await self.room.comparison_guidance())
            preview = self.room.decision_preview()
            self.assertEqual((preview["choice"], preview["evaluatedChoice"], preview["confidence"]),
                             ("insufficient", "B", 0.52))
            response, event = await self.call("compare_looks", self.comparison)
            self.assertIn("Ask this clarification", response["voice_instruction"])
            self.assertNotIn("evaluatedChoice", response)
            self.assertEqual(event["colors"], self.comparison["colors"])
            self.assertEqual((event["choice"], event["evaluatedChoice"], event["confidence"]),
                             ("insufficient", "B", 0.52))
            await self.call("compare_looks", self.comparison)
            self.assertEqual(scorer.await_count, 1)
            self.room.set_preferences("Cocktail hour", "soft contrast")
            self.assertIsNone(self.room.decision_preview())
            scorer.return_value = Decision("B", 0.89)
            self.assertEqual((await self.call("compare_looks", self.comparison))[0]["status"], "revise")
            revised = {**self.comparison, "choice": "B", "reason": "Its metallic finish echoes the collar."}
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
            self.assertEqual(set(payload["questions"]), {"styling_choice", "palette_base", "palette_accent", "palette_scheme"})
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

    async def test_one_decisions_request_supplies_roles_to_board_and_voice(self):
        self.capture_pair()
        answers = {
            "styling_choice": {"choice": "B", "confidence": 0.879123},
            "palette_scheme": {"choice": "warm_metal", "confidence": 0.812345},
            "palette_base": {"choice": "ivory", "confidence": 0.85945},
            "palette_accent": {"choice": "gold", "confidence": 0.903},
        }
        requests = []
        def handler(request):
            requests.append(request)
            return httpx.Response(200, json={"answers": answers})
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with patch("httpx.AsyncClient", return_value=client), \
                patch("backend.stylist.decisions.configured_key", return_value="test"):
            context = await self.room.comparison_guidance()
            palette = self.room.decision_palette()
            self.assertIn("base Ivory (#F4EFE2)", context)
            self.assertEqual(palette["source"], "Gemini Decisions")
            self.assertEqual([c["role"] for c in palette["colors"]], ["base", "neutral", "accent"])
            self.assertEqual(palette["colors"][0]["confidence"], 0.85945)
            self.assertEqual(palette["schemeConfidence"], 0.812345)
            self.assertNotIn("confidence", palette["colors"][1])
            self.assertEqual(self.room.decision_preview()["confidence"], 0.879123)
            reply, event = await self.call("compare_looks", {**self.comparison, "choice": "B", "colors": []})
            self.assertEqual(reply["decisions_palette"], palette["colors"])
            self.assertEqual(event["palette_source"], "Gemini Decisions")
            self.assertEqual(event["colors"], palette["colors"])
            reply, event = await self.call("compare_looks", {**self.comparison, "choice": "B"})
            self.assertEqual(event["palette_source"], "Gemini Live")
            self.assertEqual(reply["displayed_colors"], self.comparison["colors"])
            self.assertEqual(len(requests), 1)
            self.room.set_preferences("a different occasion", "")
            self.assertIsNone(self.room.decision_palette())

    def test_confident_accent_survives_an_unresolved_scheme_and_base(self):
        answers = {
            "palette_base": {"choice": "ivory", "confidence": 0.48},
            "palette_scheme": {"choice": "unclear", "confidence": 0.92},
            "palette_accent": {"choice": "gold", "confidence": 0.8733},
        }
        colors, name, score = decisions._palette_result(answers)
        self.assertIsNone(name)
        self.assertIsNone(score)
        self.assertEqual([(c.role,c.name,c.confidence) for c in colors], [("accent","Soft gold",0.8733)])
        for unusable in ({"choice": "unclear", "confidence": 0.99},
                         {"choice": "invented", "confidence": 0.99},
                         {"choice": "gold", "confidence": 0.59},
                         {"choice": "gold", "confidence": float("nan")}):
            self.assertEqual(decisions._palette_result({**answers, "palette_accent": unusable})[0], ())

    async def test_decisions_failure_keeps_live_advice_and_omits_number(self):
        self.capture_pair()
        with patch("backend.stylist.decisions.configured_key", return_value="test"), \
                patch("backend.stylist.decisions.decide", side_effect=TimeoutError):
            event = (await self.call("compare_looks", self.comparison))[1]
        self.assertEqual(event["source"], "Gemini Live")
        self.assertNotIn("confidence", event)

    async def test_resume_reuses_only_the_exact_same_pair_and_brief(self):
        budget = DecisionBudget()
        self.room = StylistSession(budget)
        self.capture_pair()
        self.room.set_preferences("Formal dinner", "understated")
        with patch("backend.stylist.decisions.configured_key", return_value="test"), \
                patch("backend.stylist.decisions.decide", new_callable=AsyncMock) as scorer:
            scorer.return_value = Decision("B", 0.97)
            await self.room.comparison_guidance()
            resumed = StylistSession(budget)
            for slot, photo in self.room.looks.items():
                resumed.set_look(slot, photo)
            resumed.set_preferences("Formal dinner", "understated")
            self.assertEqual(resumed.decision_preview()["choice"], "B")
            await resumed.comparison_guidance()
            self.assertEqual(scorer.await_count, 1)
            resumed.set_preferences("Formal dinner", "statement jewelry")
            self.assertIsNone(resumed.decision_preview())
            resumed.set_look("B", None)
            self.assertIsNone(budget.last_pair)
