"""Exercise in-flight voice render replacement against the offline relay."""
import time
import unittest
from unittest.mock import AsyncMock

from google.genai import types

from backend.live.router import Stream, Ticket
from backend.stylist import StylistSession
from backend.stylist.generative import Record
from tests.test_generative_live import CONTEXT, call


class GenerationSupersession(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.ws=AsyncMock()
        self.upstream=AsyncMock()
        self.stream=Stream(self.ws,self.upstream,StylistSession(),Ticket(time.monotonic()+480,generative_enabled=True))
        self.bridge=self.stream.digital
        self.addAsyncCleanup(self.bridge.close)
        await self.stream.control({"type":"sync","mirror":CONTEXT})

    def events(self):
        return [entry.args[0] for entry in self.ws.send_json.await_args_list]

    async def test_new_spoken_refinement_replaces_old_try_on_and_ignores_late_receipt(self):
        self.bridge.user_turn()
        await self.bridge.tool(call("old-call"))
        old_id=self.events()[0]["action"]["id"]
        await self.bridge.sync({**CONTEXT,"busy":True,"busyKind":"try_on"})
        change=call("new-call","refine",instruction="Change the buttons on my saved look.")
        async def receive():
            yield types.LiveServerMessage(server_content={"input_transcription":{"text":"Actually, change the buttons.","finished":True}})
            yield types.LiveServerMessage(tool_call={"function_calls":[change]})
            yield types.LiveServerMessage(go_away={"time_left":"1s"})
        self.upstream.receive=receive
        await self.stream.from_gemini()
        events=[e for e in self.events() if e["type"] in ("mirror_action","mirror_cancel")]
        self.assertEqual([e["type"] for e in events],["mirror_action","mirror_cancel","mirror_action"])
        self.assertEqual(events[1]["id"],old_id)
        new=events[2]["action"]
        self.assertEqual((new["kind"],new["lookId"]),("refine","look2"))
        response=self.upstream.send_tool_response.await_args.kwargs["function_responses"][0]
        self.assertEqual((response.id,response.response["status"],response.scheduling.value),("old-call","superseded","SILENT"))
        await self.bridge.ack({"id":old_id,"ok":True,"lookId":"stale","message":"Late result."})
        await self.bridge.tool(call("old-call"))
        self.assertEqual(self.bridge.ledger.records[old_id].result["status"],"superseded")
        self.assertNotIn(old_id,self.bridge.timers)
        self.assertIsNone(self.bridge.ledger.records[new["id"]].result)
        await self.bridge.ack({"id":new["id"],"ok":True,"lookId":"new-look","message":"Updated look is ready."})
        self.assertEqual(self.bridge.ledger.records[new["id"]].result["lookId"],"new-look")

    async def test_same_turn_or_duplicate_cannot_replace_a_pending_render(self):
        self.bridge.user_turn()
        await self.bridge.tool(call("original"))
        await self.bridge.tool(call("same-turn","refine"))
        self.bridge.user_turn()
        await self.bridge.tool(call("retried-id"))
        await self.bridge.tool(call("original"))
        self.assertEqual([e["type"] for e in self.events()],["mirror_action"])
        self.assertIsNone(next(iter(self.bridge.ledger.records.values())).result)

    async def test_busy_gate_protects_unknown_and_reference_jobs_and_allows_newer_manual_render_replacement(self):
        for state in ({"busy":True},{"busy":True,"busyKind":"reference"}):
            await self.bridge.sync({**CONTEXT,**state})
            self.bridge.user_turn()
            await self.bridge.tool(call("disallowed"))
        await self.bridge.sync({**CONTEXT,"busy":True,"busyKind":"edit"})
        await self.bridge.tool(call("not-newer"))
        self.assertEqual(self.events(),[])
        self.bridge.user_turn()
        await self.bridge.tool(call("newer","capture_try_on"))
        self.assertEqual([e["action"]["kind"] for e in self.events()],["capture_try_on"])

    async def test_new_turn_preserves_pending_non_generation_actions_and_select_stays_select(self):
        self.bridge.user_turn()
        await self.bridge.tool(call("select-only","select"))
        self.bridge.user_turn()
        await self.bridge.tool(call("wait","edit"))
        self.assertEqual([e["action"]["kind"] for e in self.events()],["select"])
        await self.bridge.ack({"id":self.events()[0]["action"]["id"],"ok":True,"message":"Selected."})
        self.assertEqual(len(self.bridge.ledger.records),1)

    async def test_session_limit_checked_before_cancelling_a_valid_old_job(self):
        self.bridge.user_turn()
        await self.bridge.tool(call("last-allowed"))
        pending=next(iter(self.bridge.ledger.records.values()))
        for index in range(47):
            self.bridge.ledger.records[f"done-{index}"]=Record(str(index),{"kind":"select"},1,result={"status":"completed"})
        self.bridge.user_turn()
        await self.bridge.tool(call("over-budget","refine"))
        self.assertEqual([e["type"] for e in self.events()],["mirror_action"])
        self.assertIsNone(pending.result)
        answer=self.upstream.send_tool_response.await_args.kwargs["function_responses"][0]
        self.assertIn("limit",answer.response["reason"])
