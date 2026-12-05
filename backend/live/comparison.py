"""Coordinate a decision and its native spoken turn without pausing the microphone."""

import asyncio
import secrets
import time


class ComparisonTurns:
    def __init__(self, stream):
        self.stream = stream
        self.jobs = asyncio.Queue(maxsize=24)
        self.serial = 0
        self.waiting = False
        self.prepared = False
        self.deadline = None
        self.retried = False
        self.guidance = ""
        self.prefix = secrets.token_hex(2)
        self.request_id = None
        self.interrupted = False
        self.preview = None

    def cancel(self):
        self.serial += 1
        self.waiting = self.prepared = False
        self.deadline = None
        self.request_id = None
        self.interrupted = False

    async def request(self, prompt, call=None, response=None):
        self.cancel()
        self.waiting = True
        self.retried = False
        self.request_id = f"{self.prefix}-{self.serial}"
        self.preview = None
        self.stream.evidence.reset()
        keep_palette = self.stream.palette_revision == self.stream.stylist.revision and self.stream.palette_priority > 0
        await self.stream.ws.send_json({"type": "comparison_pending", "keepPalette": keep_palette})
        await self.jobs.put((self.serial, prompt, call, response))

    async def wearer_interrupted(self):
        if self.waiting:
            self.cancel()
            await self.stream.ws.send_json({"type": "comparison_cancelled"})

    async def run(self):
        while True:
            timeout = None if self.deadline is None else max(0, self.deadline - time.monotonic())
            try:
                async with asyncio.timeout(timeout):
                    serial, prompt, call, response = await self.jobs.get()
            except TimeoutError:
                await self.retry_or_clarify()
                continue
            if self.serial == serial:
                sampled = self.stream.stylist.sampled_palette()
                if sampled:
                    await self.stream.publish_palette(sampled)
                self.guidance = await self.stream.stylist.comparison_guidance()
            if self.serial != serial:
                if call:
                    await self.stream.answer_call(call, {**response, "instruction": "Follow the wearer's latest request."})
                continue
            self.preview = self.stream.stylist.decision_preview()
            if self.preview:
                await self.stream.publish_preview(self.preview)
            self.guidance += f" Comparison request_id: {self.request_id}. Copy that request_id into compare_looks."
            await self.stream.memory(prompt + " " + self.guidance, complete=call is None)
            if self.serial == serial:
                self.prepared = True
                self.deadline = time.monotonic() + 9
            if call:
                instruction = self.guidance if self.serial == serial else "Follow the wearer's latest request."
                await self.stream.answer_call(call, {**response, "next_action": instruction})

    async def retry_or_clarify(self):
        if not self.waiting or not self.prepared:
            self.deadline = None
            return
        if not self.retried:
            self.retried = True
            self.deadline = time.monotonic() + 7
            await self.stream.memory("Publish the pending comparison using compare_looks now. " + self.guidance, photos=False)
            return
        self.cancel()
        serial = self.serial
        message = "Could you show both looks in the same light and tell me which detail matters most?"
        if self.preview:
            message = self.preview["reason"]
            if self.preview["choice"] != "insufficient":
                choice = self.preview["choice"]
                message = "Both looks work for the current brief." if choice == "both" else f"The current evaluation favors look {choice}."
                self.preview = {**self.preview, "reason": message}
            await self.stream.ws.send_json({**self.preview, "type": "comparison"})
        else:
            await self.stream.ws.send_json({"type": "comparison_unavailable", "message": message})
        if self.serial == serial:
            await self.stream.memory("Give the wearer just this current, published note aloud: " + message,
                                     photos=False)
