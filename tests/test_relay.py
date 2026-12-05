"""Protocol guardrails and SDK serialization, without a Gemini connection."""

import base64
from collections import deque
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from google.genai import types

from backend.live import router as endpoint
from backend.live.provider import live_config
from backend.stylist import StylistSession


class Protocol(unittest.IsolatedAsyncioTestCase):
    def test_same_origin_and_malformed_origin(self):
        for origin in ("https://mirror.test", "https://elsewhere.test", "null", "", "https://["):
            ws = SimpleNamespace(headers={"host": "mirror.test", "origin": origin})
            self.assertEqual(endpoint.allowed_origin(ws), origin == "https://mirror.test")

    def test_wire_limits(self):
        for message in ("[]", "nulll", "[", "x" * (endpoint.MAX_CONTROL + 1)):
            with self.assertRaises(endpoint.BadInput):
                endpoint.parse_control(message)
        for photo in ("https://untrusted.test/photo", "!!!!", base64.b64encode(b"not jpeg").decode()):
            with self.assertRaises(endpoint.BadInput):
                endpoint.decode_photo(photo)

    def test_sdk_configuration(self):
        config = live_config("resume-test")
        self.assertIsNotNone(config.context_window_compression.sliding_window)
        self.assertEqual(config.session_resumption.handle, "resume-test")
        self.assertIsNotNone(config.input_audio_transcription)
        self.assertIsNotNone(config.output_audio_transcription)
        self.assertEqual([str(x.value) for x in config.response_modalities], ["AUDIO"])
        declared = {f.name: f.behavior for f in config.tools[0].function_declarations}
        self.assertEqual(declared["compare_looks"].value, "BLOCKING")

    async def test_control_flood_rejected(self):
        stream = endpoint.Stream(AsyncMock(), AsyncMock(), StylistSession(), endpoint.Ticket(1))
        await stream.control({"type": "sync"})
        with self.assertRaises(endpoint.BadInput):
            for _ in range(40):
                await stream.control({"type": "audio_end"})

    async def test_canceled_voice_snapshot_does_not_repopulate_memory(self):
        room = StylistSession()
        stream = endpoint.Stream(AsyncMock(), AsyncMock(), room, endpoint.Ticket(1))
        await stream.control({"type": "sync"})
        await stream.control({"type": "snapshot", "slot": "B", "voice": True})
        self.assertEqual(room.looks, {})

    async def test_start_quota_and_concurrency_precede_upstream_connection(self):
        ws = AsyncMock()
        ws.headers = {"origin": "https://mirror.test", "host": "mirror.test"}
        ws.receive_text.return_value = '{"type":"start"}'
        with patch.object(endpoint, "active", endpoint.MAX_SESSIONS), patch.object(endpoint, "create_client") as client:
            await endpoint.live(ws)
            client.assert_not_called()
            ws.close.assert_awaited_with(code=1013)
        with patch.object(endpoint, "starts", deque([time.monotonic()] * endpoint.MAX_STARTS)), \
                patch.object(endpoint, "create_client") as client:
            await endpoint.live(ws)
            client.assert_not_called()
            ws.close.assert_awaited_with(code=1013)

    async def test_foreign_origin_never_accepts_websocket(self):
        ws = AsyncMock()
        ws.headers = {"origin": "https://elsewhere.test", "host": "mirror.test"}
        with patch.object(endpoint, "create_client") as client:
            await endpoint.live(ws)
            client.assert_not_called()
            ws.accept.assert_not_awaited()
            ws.close.assert_awaited_once_with(code=1008)

    async def test_early_audio_and_old_comparison_stay_off_the_mirror(self):
        ws = AsyncMock()
        room = StylistSession()
        for slot in ("A", "B"):
            room.set_look(slot, bytes.fromhex("ffd8ffe0") + slot.encode() + bytes.fromhex("ffd9"))
        args = {"choice": "A", "reason": "The dark rim repeats the jacket color.",
                "colors": [{"name": "Navy", "hex": "#182A40"}], "lighting": "Warm light."}
        def audio(text, pcm):
            return {"output_transcription": {"text": text},
                    "model_turn": {"parts": [{"inline_data": {"mime_type": "audio/pcm", "data": pcm}}]}}
        def call(request_id):
            return {"function_calls": [{"name": "compare_looks", "id": request_id,
                                        "args": {**args, "request_id": request_id}}]}
        async def events():
            yield types.LiveServerMessage(server_content=audio("premature", b"early"))
            yield types.LiveServerMessage(tool_call=call("expired"))
            yield types.LiveServerMessage(tool_call=call("current"), server_content=audio("premature", b"early"))
            yield types.LiveServerMessage(server_content=audio("confirmed", b"ready"))
            yield types.LiveServerMessage(go_away={"time_left": "1s"})
        upstream = SimpleNamespace(receive=events, send_tool_response=AsyncMock())
        stream = endpoint.Stream(ws, upstream, room, endpoint.Ticket(1))
        stream.comparison.waiting = stream.comparison.prepared = True
        stream.comparison.request_id = "current"
        with patch("backend.stylist.decisions.configured_key", return_value=None):
            await stream.from_gemini()
        ws.send_bytes.assert_awaited_once_with(b"ready")
        outbound = [entry.args[0] for entry in ws.send_json.await_args_list]
        self.assertEqual([e["type"] for e in outbound], ["comparison", "palette", "caption"])
        self.assertEqual(outbound[-1]["text"], "confirmed")
        first = upstream.send_tool_response.await_args_list[0].kwargs["function_responses"][0]
        self.assertEqual(first.response["status"], "superseded")
