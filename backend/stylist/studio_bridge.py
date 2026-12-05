"""Coordinate native Live tools and acknowledged, revisioned browser edits."""

import asyncio
import json
import secrets
import time
from collections import deque
from dataclasses import dataclass

from . import decisions, studio_roles
from .studio import CATALOG, DEFAULT_TRANSFORM, actions, anchor, short, studio_state
from .wardrobe import facts


@dataclass
class StudioBudget:
    consultations: int = 4
    plans: int = 20


@dataclass
class PendingPlan:
    id: str
    outcome: asyncio.Future
    base: int
    outfit: dict
    anchors: set

    @classmethod
    def create(cls, state, batch, catalog=CATALOG):
        outfit, anchors = state["outfit"].copy(), set()
        for action in batch:
            kind = action["kind"]
            if kind not in ("apply", "remove", "adjust"):
                continue
            item = action["itemId"]
            slot = catalog[item]["slot"]
            if kind == "remove":
                outfit.pop(slot, None)
                continue
            anchors.add(anchor(item, catalog))
            current = outfit.get(slot, {})
            preset = current.get("transform", DEFAULT_TRANSFORM) if current.get("itemId") == item else DEFAULT_TRANSFORM
            outfit[slot] = {"itemId": item, "transform": action.get("transform", preset)}
        return cls(secrets.token_urlsafe(9), asyncio.get_running_loop().create_future(), state["revision"], outfit, anchors)


class StudioBridge:
    def __init__(self, stream, budget):
        self.stream = stream
        self.budget = budget
        self.state = None
        self.task = None
        self.pending = None
        self.last_frame = None
        self.frame_time = 0.0
        self.state_times = deque()
        self.tool_id = None
        self.active_call = None
        self.requested_brief = None
        self.wardrobe = stream.ticket.wardrobe
        self.catalog = self.wardrobe.catalog

    def observe(self, jpeg):
        if self.state is not None and not self.state["paused"]:
            self.last_frame, self.frame_time = jpeg, time.monotonic()

    def forget_frame(self):
        self.last_frame = None

    def context_facts(self, camera_on):
        # studio_state admits only fixed catalog/slot IDs, booleans, a revision
        # and finite bounded edit transforms. Never put wearer text, model
        # rationales or captions into an instruction-level context update.
        record = studio_state(self.state, self.catalog) if self.state is not None else {}
        if self.wardrobe.imported:
            record["wardrobe"] = [facts(item) for item in self.wardrobe.imported]
        if camera_on is not None:
            record["cameraEnabled"] = camera_on
            if not camera_on:
                record["tracking"] = {"face": False, "torso": False}
        if not record:
            return ""
        return "\nApplication-reported studio state: " + json.dumps(record, separators=(",", ":"), sort_keys=True)

    async def update(self, raw):
        state = studio_state(raw, self.catalog)
        now = time.monotonic()
        while self.state_times and now - self.state_times[0] >= 10:
            self.state_times.popleft()
        if len(self.state_times) >= 100:
            raise ValueError("Too many studio updates.")
        self.state_times.append(now)
        previous = self.state
        if previous:
            if state["revision"] < previous["revision"]:
                return
            if state["revision"] == previous["revision"] and state["outfit"] != previous["outfit"]:
                raise ValueError("Changing an outfit requires a new revision.")
            if state == previous:
                return
        self.state = state
        self.stream.imports.tracking_changed(state)
        if state["paused"]:
            self.forget_frame()
        if self.pending:
            if state["paused"]:
                await self.cancel("Studio paused.")
            elif any(not state["tracking"][key] for key in self.pending.anchors):
                await self.cancel("Tracking changed. Keep the current outfit.")
            elif state["revision"] != self.pending.base and state["outfit"] != self.pending.outfit:
                await self.cancel("The wearer changed the outfit.")
        await self.stream.refresh_context()

    async def notice(self, text):
        await self.stream.ws.send_json({"type": "studio_notice", "message": text})

    async def reply(self, call, payload):
        if call is not None:
            await self.stream.answer_call(call, payload)
        elif payload.get("instruction"):
            await self.stream.memory(payload["instruction"], photos=False, complete=not self.stream.comparison.waiting)

    async def acknowledge(self, msg):
        if not isinstance(msg.get("id"), str) or len(msg["id"]) > 64 or type(msg.get("accepted")) is not bool:
            raise ValueError("Invalid studio acknowledgement.")
        reason = msg.get("reason", "")
        if not isinstance(reason, str) or len(reason) > 300:
            raise ValueError("Invalid studio acknowledgement reason.")
        if self.pending and msg["id"] == self.pending.id and not self.pending.outcome.done():
            self.pending.outcome.set_result((msg["accepted"], reason))

    async def cancel(self, reason):
        if self.pending and not self.pending.outcome.done():
            self.pending.outcome.set_result((False, reason))
            await self.stream.ws.send_json({"type": "studio_cancel", "id": self.pending.id})

    async def cancelled_tools(self, ids):
        if self.task and self.tool_id and self.tool_id in ids:
            await self.cancel("Voice command interrupted.")
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)

    async def close(self):
        self.forget_frame()
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)

    async def replace_request(self, brief):
        if self.task and not self.task.done() and brief != self.requested_brief:
            await self.cancel("The wearer changed the studio objective.")
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
            if self.active_call:
                await self.stream.answer_call(self.active_call, {"status": "superseded", "instruction": "Follow the wearer's newer objective."})

    async def start(self, brief, call=None, edit=None, featured=None):
        if self.state is None or self.state["paused"]:
            reason = "Resume the studio before requesting a virtual outfit change."
        elif self.task and not self.task.done():
            if not call and brief == self.requested_brief:
                return
            reason = "A studio request is already in progress."
        elif not self.budget.plans:
            reason = "The studio has reached this session's edit limit. Manual controls are available."
        else:
            reason = None
        if reason:
            if call:
                await self.stream.answer_call(call, {"status": "unavailable", "reason": reason})
            else:
                await self.notice(reason)
            return
        self.budget.plans -= 1
        self.tool_id = call.id if call else None
        self.active_call = call
        self.requested_brief = brief
        self.task = asyncio.create_task(self._work(self.state, brief, call, edit, featured, self.wardrobe.version))
        # Relay disconnects can precede this task completing its final send.
        self.task.add_done_callback(lambda task: None if task.cancelled() else task.exception())

    async def _work(self, initial, brief, call, edit, featured, wardrobe_version):
        missing = []
        try:
            if edit is not None:
                if not isinstance(edit, dict) or type(edit.get("base")) is not int or edit["base"] != initial["revision"]:
                    raise ValueError(f"The outfit changed. Use revision {initial['revision']} and review its current state.")
                batch = [{**v, "source": "Gemini Live"} for v in actions(edit.get("actions"), initial, "muse", self.catalog)]
            else:
                brief = short(brief, 300)
                key = decisions.configured_key()
                if key and self.budget.consultations > 0:
                    self.budget.consultations -= 1
                    jpeg = self.last_frame if time.monotonic() - self.frame_time <= 3.5 else None
                    batch, missing = await studio_roles.consult(key, initial, brief, self.stream.stylist.occasion,
                                                               self.stream.stylist.preference, jpeg, self.catalog.copy(), featured)
                else:
                    batch, missing = [], ["hue", "form"]
            if self.state["revision"] != initial["revision"] or self.state["paused"] or self.wardrobe.version != wardrobe_version:
                raise ValueError("The wearer edited or paused the studio. Keep the newer outfit.")
            if not batch:
                await self.notice("The specialist choices are unavailable. Muse can propose a catalog look.")
                fallback = ("The independent specialists are unavailable for this request. As Muse, use edit_studio "
                            f"for your own recommendation if the wearer's brief supports it, or ask a question. "
                            f"Current revision {initial['revision']}. Wearer's brief: {brief!r}.")
                await self.reply(call, {"status": "muse_fallback", "instruction": fallback})
                return
            # Tracking can change without changing the outfit revision.
            if edit is None:
                for action in batch:
                    raw = {k: v for k, v in action.items() if k not in {"source", "role", "confidence"}}
                    actions([raw], self.state, action["role"], self.catalog)
            else:
                actions(edit["actions"], self.state, "muse", self.catalog)
            plan = self.pending = PendingPlan.create(initial, batch, self.catalog)
            try:
                await self.stream.ws.send_json({"type": "studio_plan", "id": plan.id, "base": plan.base, "actions": batch})
                async with asyncio.timeout(14):
                    accepted, reason = await plan.outcome
            except TimeoutError:
                await self.stream.ws.send_json({"type": "studio_cancel", "id": plan.id})
                accepted, reason = False, "The mirror did not confirm the edit."
            finally:
                self.pending = None
            if not accepted:
                raise ValueError("The plan was interrupted or declined. " + reason)
            instruction = ("The mirror accepted this virtual studio plan. Describe one or two confirmed actions in a natural "
                           "sentence. A propose action is advice only. A palette is a suggestion. Do not say an item "
                           "was placed unless the action was apply or adjust. ")
            if missing:
                instruction += "These specialists were unavailable: " + ", ".join(missing) + ". "
            await self.reply(call, {"status": "confirmed", "actions": batch, "instruction": instruction + json.dumps(batch, ensure_ascii=False)})
        except ValueError as exc:
            reason = str(exc)
            await self.notice(reason)
            await self.reply(call, {"status": "declined", "instruction": "Explain that the edit did not complete. " + reason})
