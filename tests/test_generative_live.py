"""Offline protocol regressions. No model, external service, or camera is contacted."""
import asyncio
import base64
import io
import json
import time
import unittest
from collections import deque
from unittest.mock import AsyncMock, patch

from google.genai import types
from PIL import Image

from backend import generative_access
from backend.live import router
from backend.live.provider import live_config
from backend.stylist import StylistSession
from tests.browser_journey import ScriptedPeer


CONTEXT = {"items":[{"id":"slate","name":"Slate blazer","category":"Jacket"}],
           "looks":[{"id":"look1","name":"Slate preview"},{"id":"look2","name":"Ink preview"}],
           "selectedId":"slate","activeLookId":"look2","slotA":"look1","slotB":"look2"}
DESCRIPTION = {"status":"identified","requestId":"upload-1","name":"Olive trousers","category":"Trousers",
               "color":"Olive","hex":"#556b2f","pattern":"Solid","silhouette":"Wide leg"}


def jpeg(color):
    buffer=io.BytesIO()
    Image.new("RGB",(24,24),color=color).save(buffer,"JPEG")
    return base64.b64encode(buffer.getvalue()).decode()


def call(ident="call-1", kind="capture_try_on", **fields):
    return types.FunctionCall(id=ident, name="act_on_mirror",
        args={"kind":kind,"role":"Direction","instruction":"Style the selected look.",**fields})


class NativeMirror(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.ticket=router.Ticket(time.monotonic()+480,generative_enabled=True)
        self.upstream=AsyncMock()
        self.stream=router.Stream(AsyncMock(),self.upstream,StylistSession(),self.ticket)
        self.bridge=self.stream.digital
        await self.stream.control({"type":"sync","mirror":CONTEXT})
        self.addAsyncCleanup(self.bridge.close)

    def events(self, kind):
        return [args.args[0] for args in self.stream.ws.send_json.await_args_list if args.args[0]["type"]==kind]

    def answer(self):
        return self.upstream.send_tool_response.await_args.kwargs["function_responses"][0]

    def test_capabilities_and_live_configuration(self):
        tools={t.name:t for t in live_config(digital=True).tools[0].function_declarations}
        self.assertEqual(tools["act_on_mirror"].behavior.value,"NON_BLOCKING")
        self.assertIn("describe_mirror_reference",tools)
        self.assertIn("show_palette",tools)
        self.assertNotIn("capture_look",tools)
        self.assertIn("capture_look",{t.name for t in live_config().tools[0].function_declarations})
        self.assertEqual([s.value for s in live_config(digital=True).response_modalities],["AUDIO"])

    async def test_refs_context_and_camera_are_not_unsolicited_user_turns(self):
        await self.stream.control({"type":"camera","on":False})
        await self.stream.control({"type":"mirror_state","state":{**CONTEXT,"busy":True}})
        self.upstream.send_client_content.assert_not_awaited()
        await self.bridge.tool(types.FunctionCall(name="inspect_mirror",id="check"))
        self.assertFalse(self.answer().response["cameraIsOn"])
        self.assertEqual(self.answer().response["state"]["selectedId"],"slate")
        self.assertNotIn("slate",self.upstream.send_context_update.await_args.kwargs["system_instruction"])
        await self.bridge.tool(call())
        self.assertEqual(self.answer().response["status"],"declined")

    async def test_generation_is_idempotent_and_reports_real_outcome(self):
        await self.stream.control({"type":"mirror_request","text":"Try the slate blazer."})
        await self.bridge.tool(call())
        await self.bridge.tool(call())
        action=self.events("mirror_action")[0]["action"]
        self.assertEqual(action["role"],"Direction")
        self.assertEqual(action["itemId"],"slate")
        self.upstream.send_tool_response.assert_not_awaited()
        await self.stream.control({"type":"mirror_ack","id":action["id"],"ok":True,"message":"Rendered.","lookId":"new-look"})
        self.assertEqual(self.answer().response["lookId"],"new-look")
        self.assertEqual(self.answer().scheduling.value,"WHEN_IDLE")
        self.assertEqual(self.answer().response["status"],"completed")
        await self.bridge.tool(call("call-2"))
        self.assertEqual(self.answer().response["status"],"declined")
        self.assertEqual(len(self.events("mirror_action")),1)
        self.bridge.user_turn()
        await self.bridge.tool(call("call-3"))
        self.assertEqual(len(self.events("mirror_action")),2)

    async def test_reconnect_reconciles_same_action_without_redispatch(self):
        self.bridge.user_turn()
        await self.bridge.tool(call())
        ident=self.events("mirror_action")[0]["action"]["id"]
        await self.bridge.close()
        self.ticket.handle="active-google-handle"
        resumed=router.Stream(AsyncMock(),AsyncMock(),StylistSession(),self.ticket)
        self.addAsyncCleanup(resumed.digital.close)
        await resumed.control({"type":"sync","mirror":CONTEXT})
        resumed.ws.send_json.assert_awaited_once_with({"type":"mirror_reconcile","ids":[ident]})
        await resumed.control({"type":"mirror_ack","id":ident,"ok":False,"message":"The wearer cancelled."})
        receipt=resumed.session.send_tool_response.await_args.kwargs["function_responses"][0]
        self.assertEqual((receipt.id,receipt.response["status"]),("call-1","declined"))

    async def test_real_capture_consent_receipt_can_decline(self):
        self.bridge.user_turn()
        await self.bridge.sync({})
        await self.bridge.tool(call(kind="edit",role="Form",formReason="A sculpted collar emphasizes the outline.",
                                    palette=[{"name":"Ink","hex":"#111122"},{"name":"Cream","hex":"#eeeeaa"}]))
        action=self.events("mirror_action")[0]["action"]
        self.assertNotIn("lookId",action)
        self.assertEqual(action["palette"][1]["hex"],"#EEEEAA")
        await self.stream.control({"type":"mirror_ack","id":action["id"],"ok":False,"message":"Camera capture declined."})
        self.assertEqual(self.answer().response["status"],"declined")

    async def test_native_receive_keeps_playing_and_hearing_while_ui_is_busy(self):
        self.bridge.user_turn()
        async def events():
            yield types.LiveServerMessage(tool_call={"function_calls":[call()]})
            yield types.LiveServerMessage(server_content={"interrupted":True,"input_transcription":{"text":"What color is it?","finished":True}})
            yield types.LiveServerMessage(server_content={"model_turn":{"parts":[{"inline_data":{"mime_type":"audio/pcm","data":b"native-output"}}]}})
            yield types.LiveServerMessage(go_away={"time_left":"1s"})
        self.stream.session.receive=events
        await self.stream.from_gemini()
        self.assertEqual(len(self.events("interrupted")),1)
        self.assertTrue(self.events("caption"))
        self.stream.ws.send_bytes.assert_awaited_once_with(b"native-output")
        self.assertIsNone(next(iter(self.ticket.mirror_ledger.records.values())).result)

    async def test_comparison_accepts_only_matching_consented_jpegs(self):
        self.bridge.user_turn()
        await self.bridge.tool(call(kind="compare"))
        ident=self.events("mirror_action")[-1]["action"]["id"]
        ack={"type":"mirror_ack","id":ident,"ok":True,"message":"Compare the two generated images."}
        await self.stream.control({**ack,"images":[{"id":"unknown","data":jpeg("navy")}]})
        self.assertEqual(len(self.events("mirror_error")),1)
        self.assertFalse(self.stream.comparison.waiting)
        self.bridge.user_turn()
        await self.bridge.tool(call("compare-2","compare"))
        ident=self.events("mirror_action")[-1]["action"]["id"]
        images=[{"id":name,"data":jpeg(color)} for name,color in (("look1","navy"),("look2","tan"))]
        await self.stream.control({**ack,"id":ident,"images":images})
        self.assertTrue(self.stream.comparison.waiting)
        self.assertTrue(all("AI-generated" in self.stream.stylist.look_label(slot) for slot in ("A","B")))
        self.assertNotIn("images",self.ticket.mirror_ledger.records[ident].result)
        self.assertNotIn(images[0]["data"],repr(self.ticket))
        await self.bridge.sync({**CONTEXT,"slotB":None})
        self.assertFalse(self.stream.comparison.waiting)
        self.assertFalse(self.stream.stylist.looks)
        self.assertTrue(self.events("comparison_cancelled")[-1]["clear"])

    async def test_cancellation_id_aborts_only_its_action_and_late_receipts_cannot_restart_it(self):
        self.bridge.user_turn()
        await self.bridge.tool(call("old"))
        ident=self.events("mirror_action")[0]["action"]["id"]
        cancellation=types.LiveServerMessage(tool_call_cancellation={"ids":["different","old"]})
        async def events():
            yield types.LiveServerMessage(server_content={"input_transcription":{"text":"Actually, change it.","finished":True}})
            yield cancellation
            yield types.LiveServerMessage(go_away={"time_left":"1s"})
        self.stream.session.receive=events
        await self.stream.from_gemini()
        self.assertEqual(self.events("mirror_cancel"),[{"type":"mirror_cancel","id":ident}])
        await self.bridge.ack({"id":ident,"ok":True,"message":"Late success."})
        await self.bridge.tool(call("old"))
        self.upstream.send_tool_response.assert_not_awaited()
        self.assertEqual(self.ticket.mirror_ledger.records[ident].result["status"],"declined")
        self.assertNotIn(ident,self.bridge.timers)
        await self.bridge.tool(call("next"))
        self.assertEqual(len(self.events("mirror_action")),2)

    async def test_unrelated_speech_while_rendering_does_not_renew_a_late_duplicate(self):
        self.bridge.user_turn()
        await self.bridge.tool(call("first"))
        ident=self.events("mirror_action")[0]["action"]["id"]
        self.bridge.user_turn()
        await self.bridge.ack({"id":ident,"ok":True,"message":"Finished."})
        await self.bridge.tool(call("retry-by-new-id"))
        self.assertEqual(len(self.events("mirror_action")),1)
        self.assertEqual(self.answer().response["status"],"declined")

    async def test_expired_browser_confirmation_aborts_queued_or_running_work(self):
        self.bridge.user_turn()
        await self.bridge.tool(call("timed"))
        ident=self.events("mirror_action")[0]["action"]["id"]
        old=self.bridge.timers.pop(ident)
        old.cancel()
        await asyncio.gather(old,return_exceptions=True)
        self.ticket.mirror_ledger.records[ident].deadline=0
        await self.bridge.expire(ident)
        self.assertEqual(self.events("mirror_cancel")[-1]["id"],ident)
        self.assertEqual(self.answer().response["status"],"declined")

    async def test_async_comparison_sends_fresh_complete_image_turn_and_native_verdict(self):
        self.bridge.user_turn()
        await self.bridge.tool(call("pair","compare"))
        ident=self.events("mirror_action")[0]["action"]["id"]
        await self.bridge.ack({"id":ident,"ok":True,"message":"Compare both generated looks.",
            "images":[{"id":"look1","data":jpeg("tan")},{"id":"look2","data":jpeg("navy")}]})
        self.assertEqual(self.answer().response["status"],"pair_received")
        self.assertEqual(self.answer().scheduling.value,"SILENT")
        with patch("backend.stylist.decisions.configured_key",return_value=None):
            worker=asyncio.create_task(self.stream.comparison.run())
            try:
                async with asyncio.timeout(1):
                    while not self.stream.comparison.prepared: await asyncio.sleep(0)
                turn=self.upstream.send_client_content.await_args.kwargs
                self.assertTrue(turn["turn_complete"])
                self.assertEqual(len([part for part in turn["turns"].parts if part.inline_data]),2)
                args={"request_id":self.stream.comparison.request_id,"reason":"The navy blazer suits the dinner.",
                      "choice":"B","colors":[{"name":"Navy","hex":"#151B32"}],"lighting":"Warm interior light."}
                async def events():
                    yield types.LiveServerMessage(tool_call={"function_calls":[{"id":"verdict","name":"compare_looks","args":args}]})
                    yield types.LiveServerMessage(server_content={"output_transcription":{"text":"Option B suits the dinner."},
                        "model_turn":{"parts":[{"inline_data":{"mime_type":"audio/pcm","data":b"native PCM"}}]}})
                    yield types.LiveServerMessage(go_away={"time_left":"1s"})
                self.stream.session.receive=events
                await self.stream.from_gemini()
                self.assertEqual(self.events("comparison")[-1]["choice"],"B")
                self.assertEqual(self.events("caption")[-1]["text"],"Option B suits the dinner.")
                self.stream.ws.send_bytes.assert_awaited_once_with(b"native PCM")
            finally:
                worker.cancel()
                await asyncio.gather(worker,return_exceptions=True)

    async def test_current_action_criteria_reach_decisions_cache_and_native_turn_without_becoming_preferences(self):
        import httpx

        room=self.stream.stylist
        room.set_preferences("formal dinner","comfortable tailoring")
        images=[{"id":"look1","data":jpeg("ivory")},{"id":"look2","data":jpeg("navy")}]
        dark="Favor the darker and more traditional look."
        light="Favor the lighter and more contemporary look."
        client=AsyncMock()
        client.post.return_value=httpx.Response(200,request=httpx.Request("POST","https://example.test"),
                                                json={"answers":{"styling_choice":{"choice":"A","confidence":0.4}}})
        with patch("backend.stylist.decisions.configured_key",return_value="fixture"),patch("httpx.AsyncClient") as factory:
            factory.return_value.__aenter__.return_value=client
            worker=asyncio.create_task(self.stream.comparison.run())
            try:
                for index,criteria in enumerate((dark,dark,light)):
                    self.bridge.user_turn()
                    await self.bridge.tool(call(f"pair-{index}","compare",instruction=criteria))
                    ident=self.events("mirror_action")[-1]["action"]["id"]
                    await self.bridge.ack({"id":ident,"ok":True,"message":"Both previews are available.","images":images})
                    async with asyncio.timeout(1):
                        while not self.stream.comparison.prepared: await asyncio.sleep(0)
                    expected={"occasion":"formal dinner","preference":"comfortable tailoring","comparison_criteria":criteria}
                    upstream_input=client.post.await_args.kwargs["json"]["input"][0]["text"]
                    self.assertEqual(json.loads(upstream_input.split(": ",1)[1]),expected)
                    turn=self.upstream.send_client_content.await_args.kwargs["turns"].parts[-1].text
                    self.assertIn(json.dumps(expected),turn)
                    self.assertEqual(client.post.await_count,1 if index<2 else 2)
                    self.assertEqual(room.decision_preview()["choice"],"insufficient")
                    self.stream.comparison.cancel()
            finally:
                worker.cancel()
                await asyncio.gather(worker,return_exceptions=True)
        room.set_look("B",None)
        self.assertEqual((room.occasion,room.preference,room.comparison_criteria),("formal dinner","comfortable tailoring",""))

    async def test_native_upload_interpretation_during_voice_request_and_dedup(self):
        self.bridge.user_turn()
        await self.bridge.tool(call(kind="reference",referenceSource="camera"))
        upload={"type":"mirror_reference","id":"upload-1","data":jpeg("olive")}
        await self.stream.control(upload)
        content=self.upstream.send_client_content.await_args.kwargs["turns"]
        self.assertEqual(content.parts[0].inline_data.mime_type,"image/jpeg")
        self.assertEqual(str(content.role),"user")
        await self.bridge.tool(types.FunctionCall(name="describe_mirror_reference",id="description",args=DESCRIPTION))
        descriptor=self.events("mirror_reference_result")[0]["description"]
        self.assertEqual((descriptor["category"],descriptor["hex"]),("Trousers","#556B2F"))
        await self.stream.control(upload)
        self.assertEqual(self.upstream.send_client_content.await_count,1)
        self.assertEqual(self.ticket.mirror_ledger.reference_count,1)
        self.assertNotIn(upload["data"],repr(self.ticket))

    async def test_unclear_malformed_and_unrequested_reference(self):
        await self.bridge.tool(types.FunctionCall(name="describe_mirror_reference",id="unexpected",args=DESCRIPTION))
        self.assertEqual(self.answer().response["status"],"declined")
        await self.stream.control({"type":"mirror_reference","id":"upload-1","data":"invalid"})
        self.assertEqual(self.events("mirror_error")[-1]["id"],"upload-1")
        await self.stream.control({"type":"mirror_reference","id":"upload-1","data":jpeg("tan")})
        await self.bridge.tool(types.FunctionCall(name="describe_mirror_reference",id="other",args={**DESCRIPTION,"requestId":"wrong"}))
        self.assertEqual(self.answer().response["status"],"declined")
        await self.bridge.tool(types.FunctionCall(name="describe_mirror_reference",id="uncertain",args={"requestId":"upload-1","status":"unclear","reason":"Move closer to the garment."}))
        self.assertEqual(self.events("mirror_error")[-1]["message"],"Move closer to the garment.")
        self.assertFalse(self.ticket.mirror_ledger.descriptions)

    async def test_authenticated_capability_issued_only_after_ready_and_rotated_on_reconnect(self):
        peer=ScriptedPeer()
        ws=AsyncMock()
        ws.headers={"host":"mirror.test","origin":"https://mirror.test"}
        ws.receive_text.return_value='{"type":"start","generative":true}'
        with patch.object(router,"create_client",return_value=peer), patch.object(router,"starts",deque()), \
             patch.object(router,"tickets",{}), patch.object(router.Stream,"run",new_callable=AsyncMock,side_effect=router.WebSocketDisconnect):
            await router.live(ws)
            messages=[c.args[0] for c in ws.send_json.await_args_list]
            self.assertEqual([m["type"] for m in messages],["ready","mirror_access"])
            first=messages[1]["token"]
            self.assertNotIn(first,generative_access._tokens)
            ticket=router.tickets[messages[0]["resume"]]
            ticket.image_budget.used=2
            ws.reset_mock()
            ws.receive_text.return_value='{"type":"start","generative":true,"resume":"'+messages[0]["resume"]+'"}'
            await router.live(ws)
            current=ws.send_json.await_args.args[0]["token"]
            self.assertNotEqual(first,current)
            self.assertEqual(ticket.image_budget.used,2)
            self.assertNotIn(current,generative_access._tokens)
