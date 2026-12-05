"""A bounded same-origin browser relay. Audio and video never touch disk."""

import asyncio
import base64
import json
import logging
import os
import secrets
import time
from collections import deque
from contextlib import suppress
from dataclasses import dataclass, field
from urllib.parse import urlsplit

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from google.genai import types
from google.genai.errors import APIError

from backend.stylist import DecisionBudget, StylistSession
from backend.stylist.studio import CATALOG, short
from backend.stylist.studio_bridge import StudioBridge, StudioBudget
from backend.stylist.wardrobe import Wardrobe, request_key
from backend.stylist.wardrobe_bridge import WardrobeBridge
from backend.stylist import generative
from backend.generative_access import ImageBudget, start_access, end_access
from .provider import MODEL, ConfigurationError, create_client, live_config, session_instruction
from .comparison import ComparisonTurns
from .evidence import EvidenceGuard

router = APIRouter()
logger = logging.getLogger(__name__)
MAX_JPEG = 160_000
MAX_CONTROL = 2 * ((MAX_JPEG + 2) // 3 * 4) + 12_000
MAX_SESSIONS = max(1, min(8, int(os.getenv("MAX_LIVE_SESSIONS", "3"))))
SESSION_SECONDS = max(60, min(900, int(os.getenv("LIVE_SESSION_SECONDS", "480"))))
MAX_STARTS = max(1, min(120, int(os.getenv("LIVE_STARTS_PER_10_MINUTES", "12"))))
starts: deque[float] = deque()
active = 0


class BadInput(Exception):
    pass


class EndSession(Exception):
    pass


@dataclass
class Ticket:
    deadline: float
    handle: str | None = None
    busy: bool = False
    visual_actions: int = 0
    decision_budget: DecisionBudget = field(default_factory=DecisionBudget)
    studio_enabled: bool = False
    studio_budget: StudioBudget = field(default_factory=StudioBudget)
    wardrobe: Wardrobe = field(default_factory=Wardrobe)
    generative_enabled: bool = False
    mirror_ledger: generative.Ledger = field(default_factory=generative.Ledger)
    image_budget: ImageBudget = field(default_factory=ImageBudget)


# Reconnect tickets retain the upstream handle, session budgets, wardrobe
# descriptors and derived comparison evidence. Media stays on the active stream.
tickets: dict[str, Ticket] = {}


def allowed_origin(ws: WebSocket) -> bool:
    origin = ws.headers.get("origin", "")
    try:
        parsed = urlsplit(origin)
        return (
            parsed.scheme in {"https", "http"}
            and not parsed.username and not parsed.password
            and not parsed.path and not parsed.query and not parsed.fragment
            and parsed.netloc.lower() == ws.headers.get("host", "").lower()
        )
    except ValueError:
        return False


def valid_jpeg(data: bytes) -> bool:
    return 5 <= len(data) <= MAX_JPEG and data.startswith(b"\xff\xd8\xff") and data.endswith(b"\xff\xd9")


def decode_photo(value: object) -> bytes:
    if not isinstance(value, str) or len(value) > 4 * ((MAX_JPEG + 2) // 3):
        raise BadInput
    try:
        result = base64.b64decode(value, validate=True)
    except ValueError as exc:
        raise BadInput from exc
    if not valid_jpeg(result):
        raise BadInput
    return result


def parse_control(text: str) -> dict:
    if len(text) > MAX_CONTROL:
        raise BadInput
    try:
        data = json.loads(text)
    except (ValueError, RecursionError) as exc:
        raise BadInput from exc
    if not isinstance(data, dict):
        raise BadInput
    return data


def short_text(value: object, limit: int = 300) -> str:
    if not isinstance(value, str) or len(value) > limit:
        raise BadInput
    return value.strip()


def look_context(mode, items, catalog=CATALOG):
    if (mode not in ("physical", "composite") or not isinstance(items, list) or len(items) > 4 or
            any(not isinstance(item, str) or item not in catalog for item in items) or
            len({catalog[item]["slot"] for item in items}) != len(items) or (mode == "physical" and items)):
        raise BadInput
    return (mode, tuple(items))


class Stream:
    def __init__(self, ws, session, stylist, ticket):
        self.ws = ws
        self.session = session
        self.stylist = stylist
        self.ticket = ticket
        self.capture_calls = {}
        self.capture_requests = {}
        self.last_capture_id = {}
        self.saved_since_wearer_spoke = False
        self.hearing_wearer = False
        self.controls = deque()
        self.last_frame = 0.0
        self.synced = False
        self.comparison = ComparisonTurns(self)
        self.evidence = EvidenceGuard(self)
        self.palette_revision = None
        self.palette_priority = 0
        self.studio = StudioBridge(self, ticket.studio_budget)
        self.imports = WardrobeBridge(self)
        self.digital = generative.GenerativeBridge(self)
        self.stylist.catalog = ticket.wardrobe.catalog
        self.stylist.saved_labels = ticket.wardrobe.saved_labels
        self.camera_on = None
        self.context_lock = asyncio.Lock()
        self.passive_context_updates = 0
        self.last_instruction = session_instruction(ticket.studio_enabled, digital=ticket.generative_enabled)

    async def refresh_context(self, *, required=False):
        # Camera controls and confidence changes can arrive on different tasks.
        # Compose after acquiring the lock so an older write cannot undo a newer one.
        async with self.context_lock:
            studio = self.ticket.studio_enabled
            instruction = session_instruction(studio, uncertain=self.evidence.locked, digital=self.ticket.generative_enabled)
            if studio:
                instruction += self.studio.context_facts(self.camera_on)
            elif self.ticket.generative_enabled and self.camera_on is False:
                instruction += "\nThe camera is paused. Discuss submitted or saved references only."
            if instruction == self.last_instruction or (not required and self.passive_context_updates >= 64):
                return
            await self.session.send_context_update(system_instruction=instruction)
            self.last_instruction = instruction
            if not required:
                self.passive_context_updates += 1

    async def publish_palette(self, event):
        if not event:
            return
        if self.palette_revision != self.stylist.revision:
            self.palette_priority = 0
            self.palette_revision = self.stylist.revision
        source = event.get("source", "Gemini Live")
        priority = {"Photo samples": 1, "Gemini Decisions": 2, "Gemini Live": 3}[source] if event["colors"] else 0
        if priority >= self.palette_priority:
            self.palette_priority = priority
            await self.ws.send_json({**event, "source": source})

    async def publish_preview(self, verdict):
        await self.ws.send_json(verdict)
        await self.publish_palette(self.stylist.decision_palette())
        await self.evidence.set_locked(verdict["choice"] == "insufficient")

    async def memory(self, text, *, complete=True, photos=True):
        parts = []
        if photos:
            for slot in ("A", "B"):
                photo = self.stylist.looks.get(slot)
                if photo:
                    label = self.stylist.look_label(slot)
                    parts.extend([types.Part(text=f"Frozen reference for option {slot}: {label}"),
                                  types.Part.from_bytes(data=photo, mime_type="image/jpeg")])
        parts.append(types.Part(text=text))
        await self.session.send_client_content(
            turns=types.Content(role="user", parts=parts), turn_complete=complete
        )

    async def answer_call(self, call, response, *, scheduling="WHEN_IDLE"):
        options = {"scheduling": scheduling} if call.name == "act_on_mirror" else {}
        await self.session.send_tool_response(function_responses=[
            types.FunctionResponse(id=call.id, name=call.name, response=response, **options)
        ])

    async def control(self, msg):
        kind = msg.get("type")
        if kind == "end":
            raise EndSession
        if kind == "studio_state" and self.synced and self.ticket.studio_enabled:
            try:
                await self.studio.update(msg)
            except ValueError as exc:
                raise BadInput from exc
            return
        if kind == "compare" and self.comparison.waiting:
            return
        now = time.monotonic()
        while self.controls and now - self.controls[0] > 10:
            self.controls.popleft()
        if len(self.controls) >= 24:
            raise BadInput
        self.controls.append(now)
        if kind in ("compare", "occasion") and not msg.get("declined"):
            self.ticket.visual_actions += 1
            if self.ticket.visual_actions > 48:
                raise BadInput
        if kind == "sync":
            if self.synced:
                raise BadInput
            self.synced = True
            if self.ticket.generative_enabled:
                try:
                    await self.digital.sync(msg.get("mirror",{}),reconnect=True)
                except ValueError as exc:
                    await self.ws.send_json({"type":"mirror_error","message":str(exc)})
            missing_imports = False
            if "wardrobe" in msg and self.ticket.studio_enabled:
                try:
                    self.ticket.wardrobe.restore(msg["wardrobe"])
                except ValueError as exc:
                    missing_imports = True
                    await self.imports.error(str(exc))
            looks = msg.get("looks", {})
            if not isinstance(looks, dict) or set(looks) - {"A", "B"}:
                raise BadInput
            if self.ticket.generative_enabled and looks:
                raise BadInput
            modes, items = msg.get("lookModes", {}), msg.get("lookItems", {})
            if any(not isinstance(v, dict) or set(v) - {"A", "B"} for v in (modes, items)):
                raise BadInput
            def unavailable(item):
                return missing_imports and isinstance(item, str) and item.startswith("import-") and item not in self.studio.catalog
            for slot in ("A", "B"):
                ids = items.get(slot, [])
                if missing_imports and isinstance(ids, list):
                    ids = [item for item in ids if not unavailable(item)]
                meta = look_context(modes.get(slot, "physical"), ids, self.studio.catalog)
                self.stylist.set_look(slot, decode_photo(looks[slot]) if looks.get(slot) else None, *meta)
            self.saved_since_wearer_spoke = bool(self.stylist.looks)
            if "studio" in msg and self.ticket.studio_enabled:
                try:
                    state = msg["studio"]
                    if missing_imports and isinstance(state, dict) and isinstance(state.get("outfit"), dict):
                        state = {**state, "outfit": {slot: layer for slot, layer in state["outfit"].items()
                                 if not (isinstance(layer, dict) and unavailable(layer.get("itemId")))}}
                    await self.studio.update(state)
                except ValueError as exc:
                    raise BadInput from exc
            occasion = short_text(msg.get("occasion", ""), 160)
            preference = short_text(msg.get("preference", ""))
            self.stylist.set_preferences(occasion, preference)
            restored = self.stylist.decision_preview()
            if restored:
                await self.publish_preview({**restored, "type": "comparison"})
            if looks or occasion or preference:
                await self.memory(f"My stated occasion is {occasion!r}. My style preference is {preference!r}. "
                                  "Keep the labeled options as my current fitting-room references.",
                                  complete=False)
            if msg.get("greet") is True:
                await self.memory("I just entered the fitting room. Welcome me briefly and ask what I am trying on.", photos=False)
        elif not self.synced:
            raise BadInput
        elif kind in ("snapshot","compare") and self.ticket.generative_enabled:
            await self.ws.send_json({"type":"mirror_error","message":"Select and compare generated looks in the fitting mirror."})
        elif kind in ("mirror_state","mirror_request","mirror_ack","mirror_reference") and self.ticket.generative_enabled:
            try:
                if kind=="mirror_state": await self.digital.sync(msg.get("state"))
                elif kind=="mirror_request": await self.digital.request(msg.get("text"))
                elif kind=="mirror_reference": await self.digital.reference(msg)
                else: await self.digital.ack(msg)
            except (ValueError,BadInput) as exc:
                message = str(exc) or "The mirror could not read the supplied image."
                event={"type":"mirror_error","message":message}
                if isinstance(msg.get("id"),str) and len(msg["id"])<=80: event["id"]=msg["id"]
                await self.ws.send_json(event)
                if kind=="mirror_ack" and isinstance(msg.get("id"),str) and msg["id"] in self.digital.ledger.records:
                    await self.digital.ack({"id":msg["id"],"ok":False,"message":message})
        elif kind in ("wardrobe_photo", "wardrobe_register", "wardrobe_update") and self.ticket.studio_enabled:
            request = None
            try:
                if kind == "wardrobe_photo" or "requestId" in msg:
                    request = request_key(msg.get("requestId"))
                field = "data" if kind == "wardrobe_photo" else "item"
                if set(msg) - {"type", "requestId", field}:
                    raise ValueError("Unexpected wardrobe fields.")
                if kind == "wardrobe_photo":
                    await self.imports.upload(request, decode_photo(msg.get("data")))
                else:
                    await self.imports.register(msg.get("item"), update=kind == "wardrobe_update", request=request)
            except BadInput:
                await self.imports.error("Use a JPEG photograph no larger than 160 KB.", request)
            except ValueError as exc:
                await self.imports.error(str(exc), request)
        elif kind in ("studio_ack", "studio_request") and self.ticket.studio_enabled:
            try:
                if kind == "studio_ack":
                    await self.studio.acknowledge(msg)
                else:
                    brief = short(msg.get("brief"), 160)
                    self.imports.cancel_handoff()
                    if self.studio.state and not self.studio.state["paused"]:
                        await self.studio.replace_request(brief)
                        if self.stylist.occasion != brief:
                            self.stylist.set_preferences(brief, self.stylist.preference)
                            await self.evidence.set_locked(False)
                            await self.ws.send_json({"type": "preferences", "occasion": brief, "preference": self.stylist.preference})
                            prompt = f"My studio objective and current styling brief is {brief!r}."
                            if len(self.stylist.looks) == 2:
                                await self.comparison.request(prompt + " Reconsider my two saved references for this objective.")
                            else:
                                await self.memory(prompt, complete=False, photos=False)
                    await self.studio.start(brief)
            except ValueError as exc:
                raise BadInput from exc
        elif kind == "audio_end":
            await self.session.send_realtime_input(audio_stream_end=True)
        elif kind == "camera":
            if type(msg.get("on")) is not bool:
                raise BadInput
            if not msg["on"]:
                self.studio.forget_frame()
                self.imports.cancel_handoff()
            if self.ticket.studio_enabled or self.ticket.generative_enabled:
                self.camera_on = msg["on"]
                await self.refresh_context()
            else:
                description = ("I turned the camera on." if msg["on"] else
                               "I paused the camera. You can discuss saved options; ask me to turn the camera on for a current view.")
                await self.memory(description, complete=False, photos=False)
        elif kind == "snapshot":
            slot = msg.get("slot")
            if slot not in ("A", "B"):
                raise BadInput
            capture_id = msg.get("id")
            if capture_id is not None and (type(capture_id) is not int or not 0 <= capture_id < 2**31):
                raise BadInput
            last_id = self.last_capture_id.get(slot)
            if capture_id is not None and last_id is not None and capture_id <= last_id:
                # A retransmitted receipt must not create a second memory or comparison turn.
                same = (capture_id == last_id and not msg.get("declined") and
                        self.stylist.looks.get(slot) == decode_photo(msg.get("data")) and
                        self.stylist.look_context(slot) == look_context(msg.get("mode", "physical"), msg.get("itemIds", []), self.studio.catalog))
                await self.ws.send_json({"type": "snapshot_ack", "slot": slot, "id": capture_id, "accepted": same})
                return
            voice = msg.get("voice") is True
            if voice and (slot not in self.capture_calls or msg.get("request") != self.capture_requests.get(slot)):
                if capture_id is not None:
                    await self.ws.send_json({"type": "snapshot_ack", "slot": slot, "id": capture_id, "accepted": False})
                return
            call = self.capture_calls.pop(slot, None)
            request = self.capture_requests.pop(slot, None)
            if call and not voice:
                await self.ws.send_json({"type": "capture_cancelled", "slot": slot, "request": request})
            if msg.get("declined") is True:
                if call:
                    await self.answer_call(call, {"captured": False, "reason": "Capture declined or camera unavailable."})
                return
            self.ticket.visual_actions += 1
            if self.ticket.visual_actions > 48:
                raise BadInput
            jpeg = decode_photo(msg.get("data"))
            if self.stylist.looks.get(slot) != jpeg:
                await self.evidence.set_locked(False)
            meta = look_context(msg.get("mode", "physical"), msg.get("itemIds", []), self.studio.catalog)
            self.stylist.set_look(slot, jpeg, *meta)
            self.saved_since_wearer_spoke = True
            if capture_id is not None:
                self.last_capture_id[slot] = capture_id
                await self.ws.send_json({"type": "snapshot_ack", "slot": slot, "id": capture_id, "accepted": True})
            both = all(self.stylist.looks.get(key) for key in ("A", "B"))
            instruction = (f"Mirror status: option {slot} has already been saved. No capture is requested. " +
                           ("Compare the two labeled frozen options for the wearer's occasion and show their palette."
                            if both else "Acknowledge the saved reference briefly."))
            result = {"captured": True, "slot": slot, "both_available": both}
            if both:
                await self.comparison.request(instruction, call, result)
            else:
                await self.memory(instruction, complete=not call)
                if call:
                    await self.answer_call(call, result)
        elif kind == "compare":
            if all(self.stylist.looks.get(key) for key in ("A", "B")):
                await self.comparison.request("Compare the two labeled frozen options for my occasion.")
        elif kind == "occasion":
            occasion = short_text(msg.get("value", ""), 160)
            if occasion != self.stylist.occasion:
                self.imports.cancel_handoff()
                await self.evidence.set_locked(False)
            self.stylist.set_preferences(occasion, self.stylist.preference)
            prompt = f"My occasion is now {occasion!r}. Reconsider the saved options if available."
            if len(self.stylist.looks) == 2:
                await self.comparison.request(prompt)
            elif occasion and self.studio.state and not self.studio.state["paused"]:
                await self.memory(prompt, complete=False, photos=False)
                await self.studio.start(occasion)
            else:
                await self.memory(prompt)
        elif kind == "clear":
            self.comparison.cancel()
            await self.evidence.set_locked(False)
            for slot in ("A", "B"):
                self.stylist.set_look(slot, None)
            await self.memory("I cleared both options. Disregard their images and conclusions until I capture new ones.",
                              complete=False, photos=False)
        else:
            raise BadInput

    async def from_browser(self):
        # A small token bucket permits jitter while bounding charged audio duration.
        balance, last = 12_800.0, time.monotonic()
        sync_deadline = last + 12
        while True:
            if self.synced:
                msg = await self.ws.receive()
            else:
                # Media already in flight at GoAway belongs to the previous turn.
                # The ordered sync message is the boundary for the new stream.
                async with asyncio.timeout_at(sync_deadline):
                    msg = await self.ws.receive()
            if msg["type"] == "websocket.disconnect":
                raise WebSocketDisconnect
            packet = msg.get("bytes")
            if packet is None:
                control = parse_control(msg.get("text", ""))
                if self.synced or control.get("type") in {"sync", "end"}:
                    await self.control(control)
                continue
            if not self.synced:
                continue
            if not packet:
                raise BadInput
            now = time.monotonic()
            media = packet[1:]
            if packet[0] == 1:
                if not media or len(media) > 6_400 or len(media) % 2:
                    raise BadInput
                balance = min(12_800.0, balance + (now - last) * 33_600)
                last = now
                if len(media) > balance:
                    continue
                balance -= len(media)
                await self.session.send_realtime_input(audio=types.Blob(data=media, mime_type="audio/pcm;rate=16000"))
            elif packet[0] == 2 and valid_jpeg(media):
                if now >= self.last_frame + 1:
                    self.last_frame = now
                    self.studio.observe(media)
                    await self.session.send_realtime_input(video=types.Blob(data=media, mime_type="image/jpeg"))
                    await self.imports.frame_arrived()
            else:
                raise BadInput

    async def from_gemini(self):
        while True:
            async for msg in self.session.receive():
                update = msg.session_resumption_update
                if update:
                    self.ticket.handle = update.new_handle if update.resumable else None
                if msg.go_away:
                    return
                voice = msg.voice_activity
                vad = msg.voice_activity_detection_signal
                started = (voice and voice.voice_activity_type == "ACTIVITY_START") or (vad and vad.vad_signal_type == "VAD_SIGNAL_TYPE_SOS")
                content = msg.server_content
                transcript = content.input_transcription if content else None
                if started or (transcript and transcript.text and not self.hearing_wearer):
                    self.saved_since_wearer_spoke = False
                    self.imports.wearer_spoke()
                    if self.ticket.generative_enabled and not self.hearing_wearer: self.digital.user_turn()
                if started or (transcript and transcript.text):
                    self.hearing_wearer = True
                if transcript and transcript.finished:
                    self.hearing_wearer = False
                if started:
                    self.evidence.reset()
                    await self.ws.send_json({"type": "wearer_speaking"})
                    await self.comparison.wearer_interrupted()
                if msg.tool_call_cancellation:
                    cancelled = set(msg.tool_call_cancellation.ids or [])
                    await self.studio.cancelled_tools(cancelled)
                    await self.digital.cancelled(cancelled)
                    for slot, call in list(self.capture_calls.items()):
                        if call.id in cancelled:
                            del self.capture_calls[slot]
                            request = self.capture_requests.pop(slot, None)
                            await self.ws.send_json({"type": "capture_cancelled", "slot": slot, "request": request})
                held_for_tool = self.comparison.waiting and msg.tool_call is not None
                if msg.tool_call:
                    for call in msg.tool_call.function_calls or []:
                        if self.ticket.generative_enabled and call.name in {"act_on_mirror","inspect_mirror","describe_mirror_reference"}:
                            await self.digital.tool(call)
                            continue
                        if self.ticket.generative_enabled and (call.name == "capture_look" or
                                call.name == "compare_looks" and not self.comparison.waiting):
                            await self.answer_call(call, {"status":"declined","instruction":"Request the selected generated look or image pair through act_on_mirror."})
                            continue
                        if call.name == "import_garment" and self.ticket.studio_enabled:
                            await self.imports.tool(call)
                            continue
                        if call.name in ("consult_studio_team", "edit_studio") and self.ticket.studio_enabled:
                            waiting = self.imports.deferred
                            if waiting and waiting.last_speech == self.imports.last_speech:
                                await self.answer_call(call, {"status": "awaiting_tracking", "instruction": "The garment is saved. Wait for the wearer to step back so the original consultation can proceed."})
                                continue
                            self.imports.cancel_handoff()
                            args = call.args or {}
                            await self.studio.start(args.get("brief", ""), call, args if call.name == "edit_studio" else None)
                            continue
                        previous_brief = (self.stylist.occasion, self.stylist.preference)
                        serial = self.comparison.serial
                        if call.name == "compare_looks":
                            request_id = (call.args or {}).get("request_id")
                            if (self.comparison.waiting and (not self.comparison.prepared or request_id != self.comparison.request_id)
                                    or request_id is not None and request_id != self.comparison.request_id):
                                await self.answer_call(call, {"status": "superseded", "instruction": "Use only the newest comparison request_id."})
                                continue
                        result, event = await self.stylist.handle_tool(call.name, call.args or {})
                        if call.name == "compare_looks" and serial != self.comparison.serial:
                            await self.answer_call(call, {"status": "superseded", "instruction": "Follow the updated request."})
                            continue
                        if event and event.get("type") == "capture_request":
                            slot = event["slot"]
                            if self.saved_since_wearer_spoke:
                                await self.answer_call(call, {"captured": False, "already_saved": slot in self.stylist.looks,
                                    "reason": "The previous capture is complete. Wait for a new spoken request from the wearer."})
                            elif self.capture_calls:
                                await self.answer_call(call, {"captured": False, "reason": "Another capture awaits consent."})
                            else:
                                self.capture_calls[slot] = call
                                self.capture_requests[slot] = secrets.token_urlsafe(8)
                                await self.ws.send_json({**event, "request": self.capture_requests[slot]})
                        else:
                            if event:
                                if event.get("type") == "preferences" and previous_brief != (self.stylist.occasion, self.stylist.preference):
                                    self.imports.cancel_handoff()
                                if event.get("type") == "palette":
                                    await self.publish_palette(event)
                                else:
                                    await self.ws.send_json(event)
                                if event.get("type") == "comparison":
                                    await self.evidence.set_locked(event["choice"] == "insufficient")
                                    self.evidence.reset()
                                    if "colors" in event and "lighting" in event:
                                        await self.publish_palette({"type": "palette", "source": event.get("palette_source", "Gemini Live"),
                                                                    "colors": event["colors"], "lighting": event["lighting"]})
                                    await self.answer_call(call, result)
                                    self.comparison.cancel()
                                    continue
                                if (event.get("type") == "preferences" and len(self.stylist.looks) == 2
                                        and previous_brief != (self.stylist.occasion, self.stylist.preference)):
                                    await self.evidence.set_locked(False)
                                    await self.comparison.request("Reconsider these original options for my updated occasion and preferences.",
                                                                  call, result)
                                    continue
                            await self.answer_call(call, result)
                if not content:
                    continue
                if content.interrupted:
                    self.evidence.reset()
                    self.comparison.interrupted = self.comparison.waiting
                    await self.ws.send_json({"type": "interrupted"})
                if content.input_transcription and self.comparison.interrupted:
                    await self.comparison.wearer_interrupted()
                if content.input_transcription:
                    self.evidence.hear(content.input_transcription)
                    if content.input_transcription.text:
                        await self.ws.send_json({"type": "caption", "speaker": "You", "text": content.input_transcription.text})
                if not content.interrupted and not (self.comparison.waiting or held_for_tool):
                    await self.evidence.output(content)
                if content.turn_complete:
                    self.hearing_wearer = False
                    await self.ws.send_json({"type": "turn_complete"})

    async def run(self):
        tasks = [asyncio.create_task(self.from_browser()), asyncio.create_task(self.from_gemini()),
                 asyncio.create_task(self.comparison.run())]
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            await self.imports.close()
            await self.studio.close()
            await self.digital.close()


async def fail(ws, message, code=1011):
    with suppress(RuntimeError, WebSocketDisconnect, OSError):
        await ws.send_json({"type": "error", "message": message})
        await ws.close(code=code)


def provider_failure(exc):
    # Never log the exception text: SDK exceptions may contain complete payloads.
    code = getattr(exc, "code", None)
    if not isinstance(code, int):
        code = getattr(getattr(exc, "response", None), "status_code", None)
    logger.warning("Gemini Live connection failed (%s, code %s)", type(exc).__name__, code if isinstance(code, int) else "unknown")
    if code == 429 or code == 1013:
        return "Gemini Live has reached its Google quota. Try again in a few minutes."
    if code in {401, 403, 404, 1008}:
        return "Google did not grant this mirror access to Gemini 4 Live. The host can check its key, project and model access."
    return "Gemini Live could not connect. Check the host's model access, credentials and network."


@router.websocket("/ws/live")
async def live(ws: WebSocket):
    global active
    if not allowed_origin(ws):
        await ws.close(code=1008)
        return
    await ws.accept()
    if active >= MAX_SESSIONS:
        await fail(ws, "All mirrors are in use. Try again in a moment.", 1013)
        return
    active += 1
    ticket = client = None
    access = None
    key = ""
    try:
        hello = parse_control(await asyncio.wait_for(ws.receive_text(), 8))
        if hello.get("type") != "start":
            raise BadInput
        now = time.monotonic()
        for key in list(tickets):
            if tickets[key].deadline <= now and not tickets[key].busy:
                del tickets[key]
        key = short_text(hello.get("resume", ""), 100)
        if key and key in tickets and not tickets[key].busy:
            ticket = tickets[key]
        elif key:
            await fail(ws, "Your fitting session has expired. Start a new session.", 1008)
            return
        else:
            while starts and now - starts[0] >= 600:
                starts.popleft()
            if len(starts) >= MAX_STARTS:
                await fail(ws, "The mirror has reached its session limit. Try again in a few minutes.", 1013)
                return
            client = create_client()
            starts.append(now)
            key = secrets.token_urlsafe(32)
            digital = hello.get("generative") is True
            ticket = tickets[key] = Ticket(now + SESSION_SECONDS, studio_enabled=not digital and hello.get("studio") is True,
                                          generative_enabled=digital)
        ticket.busy = True
        client = client or create_client()
        stylist = StylistSession(decision_budget=ticket.decision_budget)
        async with asyncio.timeout(max(0, ticket.deadline - time.monotonic())):
            for attempt in range(4):
                opened = False
                try:
                    async with client.aio.live.connect(model=MODEL, config=live_config(ticket.handle, studio=ticket.studio_enabled,digital=ticket.generative_enabled)) as session:
                        if getattr(session, "setup_complete", True) is None:
                            raise ConfigurationError("Google did not acknowledge the Gemini Live setup. Check the host's model access.")
                        opened = True
                        await ws.send_json({"type": "ready", "resume": key, "model": MODEL})
                        if ticket.generative_enabled and access is None:
                            access = start_access(ticket.image_budget)
                            await ws.send_json({"type":"mirror_access","token":access})
                        await Stream(ws, session, stylist, ticket).run()
                except (WebSocketDisconnect, BadInput, EndSession):
                    raise
                except Exception as exc:
                    if isinstance(exc, APIError) and exc.code in {401, 403, 404, 429}:
                        raise
                    if not opened and not ticket.handle:
                        raise
                    if not opened:
                        ticket.handle = None
                if attempt == 3:
                    break
                await ws.send_json({"type": "reconnecting"})
                await asyncio.sleep(min(2, 0.4 * (attempt + 1)))
            await fail(ws, "Gemini Live lost its connection. Please start another session.")
    except ConfigurationError as exc:
        await fail(ws, str(exc))
    except EndSession:
        tickets.pop(key, None)
        with suppress(RuntimeError, WebSocketDisconnect, OSError):
            await ws.close(code=1000)
    except BadInput:
        await fail(ws, "The mirror received an invalid media or control message.", 1008)
    except TimeoutError:
        await fail(ws, "This fitting session has timed out. Start a new session to continue.", 1000)
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        await fail(ws, provider_failure(exc))
    finally:
        if access: end_access(access)
        if ticket:
            ticket.busy = False
        active -= 1
        if client:
            with suppress(Exception):
                await client.aio.aclose()
