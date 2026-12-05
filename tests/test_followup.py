"""Regressions for a repeat A/B question after a low-confidence decision."""

from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock
from unittest.mock import patch

from google.genai import types

from backend.live.router import Stream, Ticket
from backend.stylist import StylistSession, UNCERTAIN_INSTRUCTION


def audio_frame(text, pcm):
    return types.LiveServerContent(
        output_transcription={"text": text},
        model_turn={"parts": [{"inline_data": {"mime_type": "audio/pcm;rate=24000", "data": pcm}}]},
    )


class UncertainFollowup(IsolatedAsyncioTestCase):
    def setUp(self):
        self.stream = Stream(AsyncMock(), AsyncMock(), StylistSession(), Ticket(480))

    async def test_late_input_transcript_prevents_repeated_pick_from_reaching_speaker(self):
        guard = self.stream.evidence
        await guard.set_locked(True)
        instruction = self.stream.session.send_context_update.await_args.kwargs["system_instruction"]
        self.assertIn(UNCERTAIN_INSTRUCTION, instruction)
        await guard.output(audio_frame("I would", b"early"))
        self.stream.ws.send_bytes.assert_not_awaited()
        guard.hear(types.Transcription(text="Please show the recommended palette and publish your choice between the two looks.", finished=True))
        await guard.output(audio_frame(" choose look B.", b"wrong"))
        self.assertTrue(self.stream.comparison.waiting)
        self.stream.ws.send_bytes.assert_not_awaited()
        serial = self.stream.comparison.serial
        await self.stream.control({"type": "compare"})
        self.assertEqual(self.stream.comparison.serial, serial)
        self.assertEqual(self.stream.comparison.jobs.qsize(), 1)

    async def test_unrelated_palette_question_still_streams_without_a_new_comparison(self):
        guard = self.stream.evidence
        await guard.set_locked(True)
        guard.hear(types.Transcription(text="Which scarf color would match navy?", finished=True))
        await guard.output(audio_frame("I recommend a warm plum scarf.", b"native"))
        self.stream.ws.send_bytes.assert_awaited_once_with(b"native")
        self.assertFalse(self.stream.comparison.waiting)
        await guard.set_locked(False)
        instruction = self.stream.session.send_context_update.await_args.kwargs["system_instruction"]
        self.assertNotIn(UNCERTAIN_INSTRUCTION, instruction)

    async def test_watchdog_retains_the_api_result_and_wearer_can_interrupt(self):
        comparison = self.stream.comparison
        comparison.waiting = comparison.prepared = True
        comparison.preview = {"type": "comparison_preview", "choice": "insufficient", "source": "Gemini Decisions",
                              "reason": "Could you show the two options in the same light?", "confidence": .49}
        await comparison.retry_or_clarify()
        self.assertTrue(comparison.waiting and comparison.retried)
        await comparison.retry_or_clarify()
        self.assertFalse(comparison.waiting)
        self.assertEqual(self.stream.ws.send_json.await_args.args[0]["confidence"], .49)
        await comparison.request("Compare again.")
        await comparison.wearer_interrupted()
        self.assertFalse(comparison.waiting)

    async def test_decisions_palette_is_published_with_verdict_and_kept_if_live_omits_swatches(self):
        def palette(source, colors):
            return {"type": "palette", "source": source, "colors": colors, "lighting": "Approximate swatch."}
        swatches = [{"name": "Moss", "hex": "#566747"}]
        sample = palette("Photo samples", swatches)
        decision = palette("Gemini Decisions", swatches)
        live = palette("Gemini Live", swatches)
        preview = {"type": "comparison_preview", "choice": "B", "source": "Gemini Decisions", "confidence": .89}
        await self.stream.publish_palette(sample)
        with patch.object(self.stream.stylist, "decision_palette", return_value=decision):
            await self.stream.publish_preview(preview)
        await self.stream.publish_palette(palette("Gemini Live", []))
        await self.stream.publish_palette(sample)
        await self.stream.publish_palette(live)
        await self.stream.publish_palette(decision)
        seen = [call.args[0] for call in self.stream.ws.send_json.await_args_list]
        self.assertEqual(seen, [sample, preview, decision, live])
        self.stream.stylist.set_preferences("Gallery", "")
        await self.stream.publish_palette(sample)
        self.assertEqual(self.stream.ws.send_json.await_args.args[0], sample)
