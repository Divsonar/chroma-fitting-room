"""Studio bounds, independent specialist provenance, browser conflicts and memory."""

import asyncio
import base64
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from google.genai import types

from backend.live.provider import live_config
from backend.live.router import BadInput, Stream, Ticket
from backend.stylist import StylistSession, UNCERTAIN_INSTRUCTION, studio_roles
from backend.stylist.studio import DEFAULT_TRANSFORM, STUDIO_INSTRUCTION, actions, studio_state


def state(**changes):
    return {"revision": 0, "paused": False, "outfit": {}, "tracking": {"face": True, "torso": True}, **changes}


def edit(item="silver-frames", **changes):
    return {"kind": "apply", "itemId": item, "rationale": "Repeat the cool metal finish.", **changes}


def layer(item):
    return {"itemId": item, "transform": DEFAULT_TRANSFORM.copy()}


class StudioProtocol(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.remote, self.browser = AsyncMock(), AsyncMock()
        self.stream = Stream(self.browser, self.remote, StylistSession(), Ticket(500, studio_enabled=True))
        await self.stream.control({"type": "sync", "studio": state()})
        self.bridge = self.stream.studio
        self.call = SimpleNamespace(id="editor", name="edit_studio")

    async def asyncTearDown(self):
        await self.bridge.close()

    def test_only_opted_in_clients_receive_tool_declarations(self):
        configs = [live_config(), live_config(studio=True)]
        legacy, studio = [{f.name for f in c.tools[0].function_declarations} for c in configs]
        self.assertEqual(studio - legacy, {"consult_studio_team", "edit_studio", "import_garment"})
        self.assertNotIn("Muse", configs[0].system_instruction)

    async def test_uncertainty_lock_keeps_the_native_studio_instruction(self):
        baseline = self.remote.send_context_update.await_args.kwargs["system_instruction"]
        await self.stream.evidence.set_locked(True)
        locked = self.remote.send_context_update.await_args.kwargs["system_instruction"]
        self.assertIn(STUDIO_INSTRUCTION, locked)
        self.assertIn(UNCERTAIN_INSTRUCTION, locked)
        await self.stream.evidence.set_locked(False)
        self.assertEqual(self.remote.send_context_update.await_args.kwargs["system_instruction"], baseline)

    async def test_passive_changes_use_context_updates_and_preserve_the_current_lock(self):
        wearer_text = "Custom wearer text must never be included in the system instruction."
        self.stream.stylist.set_preferences(wearer_text, wearer_text)
        await self.stream.evidence.set_locked(True)
        current = state(revision=1, outfit={"top": layer("sky-shirt")})
        await self.stream.control({"type": "studio_state", **current})
        await self.stream.control({"type": "camera", "on": False})
        instruction = self.remote.send_context_update.await_args.kwargs["system_instruction"]
        self.assertIn(STUDIO_INSTRUCTION, instruction)
        self.assertIn(UNCERTAIN_INSTRUCTION, instruction)
        self.assertNotIn(wearer_text, instruction)
        facts = json.loads(instruction.split("Application-reported studio state: ")[1])
        self.assertEqual(facts["outfit"], current["outfit"])
        self.assertEqual(facts["tracking"], {"face": False, "torso": False})
        self.assertFalse(facts["cameraEnabled"])
        count = self.remote.send_context_update.await_count
        await self.stream.control({"type": "camera", "on": False})
        await self.stream.control({"type": "studio_state", **current})
        self.assertEqual(self.remote.send_context_update.await_count, count)
        await self.stream.control({"type": "camera", "on": True})
        await self.stream.evidence.set_locked(False)
        latest = self.remote.send_context_update.await_args.kwargs["system_instruction"]
        self.assertNotIn(UNCERTAIN_INSTRUCTION, latest)
        self.assertIn('"cameraEnabled":true', latest)
        self.assertIn('"itemId":"sky-shirt"', latest)
        self.remote.send_client_content.assert_not_awaited()

    async def test_legacy_camera_controls_keep_the_existing_user_turn_contract(self):
        stream = Stream(AsyncMock(), self.remote, StylistSession(), Ticket(500))
        self.remote.reset_mock()
        await stream.control({"type": "sync"})
        await stream.control({"type": "camera", "on": False})
        self.remote.send_context_update.assert_not_awaited()
        self.remote.send_client_content.assert_awaited_once()
        kwargs = self.remote.send_client_content.await_args.kwargs
        self.assertFalse(kwargs["turn_complete"])
        self.assertIn("paused the camera", kwargs["turns"].parts[0].text)

    def test_bounded_and_atomic_actions(self):
        fitted = state(outfit={"eyewear": layer("silver-frames")})
        for adjustment in [{"scale": 1.451}, {"x": -.351}, {"y": float("nan")}, {"rotation": 26}, {"scale": True}]:
            with self.assertRaises(ValueError):
                actions([edit(kind="adjust", transform=adjustment)], fitted, "muse")
        with self.assertRaises(ValueError):
            actions([edit(), edit("unknown")], fitted, "muse")
        with self.assertRaises(ValueError):
            actions([edit(kind="remove"), edit(kind="adjust", transform={"x": .1})], fitted, "muse")
        result = actions([edit(kind="adjust", transform={"scale": 1.2})], fitted, "muse")[0]
        self.assertEqual(result["transform"], {**DEFAULT_TRANSFORM, "scale": 1.2})
        self.assertEqual(fitted["outfit"], {"eyewear": layer("silver-frames")})
        with self.assertRaises(ValueError):
            actions([edit()], state(tracking={"face": False, "torso": True}), "muse")
        with self.assertRaises(ValueError):
            actions([edit(kind="propose")], state(paused=True), "muse")
        with self.assertRaises(ValueError):
            actions([{"kind": "palette", "colors": [{"name": "Gold", "hex": "bad"}], "rationale": "A swatch."}], fitted, "muse")

    async def test_tracking_metadata_is_booleans_only_and_outfit_edits_require_new_revision(self):
        for invalid in [state(tracking={"face": [1, 2], "torso": True}), state(tracking={"face": True, "torso": True, "points": []}),
                        state(outfit={"top": layer("silver-frames")}), state(revision=True), state(outfit={"bag": layer("silver-frames")})]:
            with self.assertRaises(ValueError):
                studio_state(invalid)
        with self.assertRaises(BadInput):
            await self.stream.control({"type": "studio_state", **state(outfit={"eyewear": layer("silver-frames")})})

    async def pending(self, args=None):
        await self.bridge.start("", self.call, args or {"base": 0, "actions": [edit()]})
        async with asyncio.timeout(1):
            while not self.bridge.pending:
                await asyncio.sleep(0)
        return self.bridge.pending.id

    async def test_edit_waits_for_matching_ack_and_can_receive_final_state_first(self):
        token = await self.pending()
        self.remote.send_tool_response.assert_not_awaited()
        await self.bridge.acknowledge({"id": "stale", "accepted": True})
        self.assertFalse(self.bridge.pending.outcome.done())
        await self.bridge.update(state(revision=1, outfit={"eyewear": layer("silver-frames")}))
        self.assertFalse(self.bridge.pending.outcome.done())
        await self.bridge.acknowledge({"id": token, "accepted": True})
        await self.bridge.task
        response = self.remote.send_tool_response.await_args.kwargs["function_responses"][0].response
        self.assertEqual(response["status"], "confirmed")
        self.assertEqual(response["actions"][0]["source"], "Gemini Live")
        self.assertNotIn("confidence", response["actions"][0])

    async def test_manual_change_and_tracking_loss_cancel_before_completion(self):
        for change in [state(revision=1, outfit={"top": layer("pine-tee")}), state(tracking={"face": False, "torso": True}), state(paused=True)]:
            self.bridge.state = state()
            token = await self.pending()
            await self.bridge.update(change)
            await self.bridge.task
            await self.bridge.acknowledge({"id": token, "accepted": True})
            self.assertIn({"type": "studio_cancel", "id": token}, [v.args[0] for v in self.browser.send_json.await_args_list])
            response = self.remote.send_tool_response.await_args.kwargs["function_responses"][0].response
            self.assertEqual(response["status"], "declined")

    async def test_stale_base_and_unavailable_specialists_have_no_fabricated_role_results(self):
        await self.bridge.start("", self.call, {"base": 4, "actions": [edit()]})
        await self.bridge.task
        with patch("backend.stylist.decisions.configured_key", return_value=None):
            await self.bridge.start("Style a dinner look", self.call)
            await self.bridge.task
        self.assertFalse(any(v.args[0]["type"] == "studio_plan" for v in self.browser.send_json.await_args_list))
        response = self.remote.send_tool_response.await_args.kwargs["function_responses"][0].response
        self.assertEqual(response["status"], "muse_fallback")

    async def test_typed_objective_is_remembered_and_updates_existing_comparison(self):
        for slot in ("A", "B"):
            self.stream.stylist.set_look(slot, bytes.fromhex("ffd8ffe0ffd9"))
        self.stream.stylist.set_preferences("Work", "quiet contrast")
        with patch.object(self.bridge, "start", new_callable=AsyncMock) as team:
            await self.stream.control({"type": "studio_request", "brief": "Formal dinner"})
            team.assert_awaited_once_with("Formal dinner")
        self.assertEqual(self.stream.stylist.occasion, "Formal dinner")
        emitted = [call.args[0] for call in self.browser.send_json.await_args_list]
        self.assertIn({"type": "preferences", "occasion": "Formal dinner", "preference": "quiet contrast"}, emitted)
        self.assertTrue(self.stream.comparison.waiting)
        self.assertEqual(set(self.stream.stylist.looks), {"A", "B"})

    async def test_inflight_decision_cannot_overwrite_an_outfit_edit(self):
        started, release = asyncio.Event(), asyncio.Event()
        async def decide(*args):
            started.set()
            await release.wait()
            return [{**edit(), "role": "form", "source": "Gemini Decisions", "confidence": .83}], []
        with patch("backend.stylist.decisions.configured_key", return_value="example"), patch.object(studio_roles, "consult", side_effect=decide):
            await self.bridge.start("Dinner")
            await started.wait()
            await self.bridge.update(state(revision=1, outfit={"top": layer("pine-tee")}))
            release.set()
            await self.bridge.task
        self.assertFalse(any(v.args[0]["type"] == "studio_plan" for v in self.browser.send_json.await_args_list))
        self.assertEqual(self.stream.ticket.studio_budget.consultations, 3)

    async def test_composite_and_physical_references_keep_labels_across_sync(self):
        jpeg = base64.b64encode(bytes.fromhex("ffd8ffe0ffe0ffd9")).decode()
        stream = Stream(AsyncMock(), self.remote, StylistSession(), Ticket(500, studio_enabled=True))
        await stream.control({"type": "sync", "studio": state(), "looks": {"A": jpeg, "B": jpeg},
                              "lookModes": {"A": "physical", "B": "composite"}, "lookItems": {"B": ["silver-frames"]}})
        text = [part.text for part in self.remote.send_client_content.await_args.kwargs["turns"].parts if part.text]
        self.assertIn("Physical camera photograph", text[0])
        self.assertIn("AR composite", text[1])
        self.assertIn("Silver panto glasses", text[1])
        first = stream.stylist._pair_digest()
        stream.stylist.set_look("B", base64.b64decode(jpeg), "physical")
        self.assertNotEqual(stream.stylist._pair_digest(), first)

    async def test_snapshot_replay_is_acknowledged_once_and_manual_replacement_still_works(self):
        jpeg = base64.b64encode(bytes.fromhex("ffd8ffe0ffd9")).decode()
        msg = {"type": "snapshot", "slot": "A", "id": 1, "data": jpeg, "voice": False}
        await self.stream.control(msg)
        prior = self.remote.send_client_content.await_count
        await self.stream.control(msg)
        self.assertEqual(self.remote.send_client_content.await_count, prior)
        self.assertEqual(self.stream.ticket.visual_actions, 1)
        self.assertTrue(self.browser.send_json.await_args.args[0]["accepted"])
        changed = base64.b64encode(bytes.fromhex("ffd8ffe1ffd9")).decode()
        await self.stream.control({**msg, "data": changed})
        self.assertFalse(self.browser.send_json.await_args.args[0]["accepted"])
        await self.stream.control({**msg, "id": 2, "data": changed})
        self.assertEqual(self.remote.send_client_content.await_count, prior + 1)
        self.assertTrue(self.browser.send_json.await_args.args[0]["accepted"])
        await self.stream.control({**msg, "slot": "B", "id": 3})
        first_request = self.stream.comparison.request_id
        await self.stream.control({**msg, "slot": "B", "id": 3})
        self.assertEqual(self.stream.comparison.request_id, first_request)
        self.assertEqual(self.stream.comparison.jobs.qsize(), 1)

    async def test_native_echo_after_a_manual_save_needs_a_new_wearer_turn(self):
        async def upstream(messages):
            async def events():
                for data in messages:
                    yield types.LiveServerMessage(**data)
                yield types.LiveServerMessage(go_away={"time_left": "1s"})
            self.remote.receive = events
            await self.stream.from_gemini()
        def capture(key):
            return {"tool_call": {"function_calls": [{"id": key, "name": "capture_look", "args": {"slot": "A"}}]}}
        jpeg = base64.b64encode(bytes.fromhex("ffd8ffe0ffd9")).decode()
        await upstream([{"voice_activity": {"voice_activity_type": "ACTIVITY_START"}}])
        await self.stream.control({"type": "snapshot", "slot": "A", "id": 1, "data": jpeg})
        await upstream([{"server_content": {"input_transcription": {"text": "…the frames.", "finished": True}}}, capture("echo")])
        self.assertFalse(any(call.args[0]["type"] == "capture_request" for call in self.browser.send_json.await_args_list))
        reply = self.remote.send_tool_response.await_args.kwargs["function_responses"][0].response
        self.assertTrue(reply["already_saved"])
        await upstream([{**capture("real"), "server_content": {"input_transcription": {"text": "Replace option A.", "finished": True}}}])
        requests = [call.args[0] for call in self.browser.send_json.await_args_list if call.args[0]["type"] == "capture_request"]
        self.assertEqual(len(requests), 1)
        request = requests[0]
        await self.stream.control({"type": "snapshot", "slot": "A", "id": 2, "data": jpeg,
                                   "voice": True, "request": request["request"]})
        self.assertTrue(self.remote.send_tool_response.await_args.kwargs["function_responses"][0].response["captured"])
        await upstream([capture("echo2")])
        self.assertEqual(sum(call.args[0]["type"] == "capture_request" for call in self.browser.send_json.await_args_list), 1)

    async def test_real_role_request_shapes_and_independent_partial_failures(self):
        constructor = httpx.AsyncClient
        sent = []
        async def respond(request):
            body = json.loads(request.content)
            sent.append(body)
            self.assertEqual(body["model"], "gemini-decision-1")
            self.assertNotIn("transform", body["input"][0]["text"])
            if "palette" not in body["questions"]:
                return httpx.Response(503)
            return httpx.Response(200, json={"answers": {"piece": {"choice": "ivory_knit", "confidence": .92},
                                  "palette": {"choice": "cool_tonal", "confidence": .84}}})
        with patch("httpx.AsyncClient", side_effect=lambda **kwargs: constructor(transport=httpx.MockTransport(respond), **kwargs)):
            results, missing = await studio_roles.consult("test", state(tracking={"face": True, "torso": False}), "Dinner", "", "", b"test")
        self.assertEqual(len(sent), 2)
        self.assertEqual(missing, ["form"])
        self.assertEqual([(v["role"], v["kind"], v["confidence"]) for v in results], [("hue", "propose", .92), ("hue", "palette", .84)])
        self.assertEqual(results[0]["source"], "Gemini Decisions")
