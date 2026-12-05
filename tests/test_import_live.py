"""Opt-in deployed probe: python tests/test_import_live.py HTTPS_ORIGIN [--voice PCM_WAV] [--browser].

Uses a generated garment illustration, optional synthetic 16 kHz speech, and the
public app's normal WebSocket protocol. No credentials or wearer media are needed.
"""

import argparse
import asyncio
import base64
import io
import json
import time
import wave
from array import array
from contextlib import suppress
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image, ImageDraw, ImageFilter
from websockets.asyncio.client import connect


def garment_jpeg(*, green=False):
    shape = [(142, 66), (200, 48), (228, 66), (256, 48), (315, 66), (374, 132),
             (330, 173), (302, 147), (312, 301), (293, 310), (165, 310), (145, 301),
             (153, 147), (124, 172), (84, 133)]
    canvas = Image.new("RGB", (460, 350), "#E9E3D7")
    mask = Image.new("L", canvas.size)
    path = ImageDraw.Draw(mask)
    path.polygon(shape, fill=255)
    shadow = Image.new("L", canvas.size)
    ImageDraw.Draw(shadow).polygon([(x+3, y+6) for x, y in shape], fill=96)
    canvas.paste("#817568", mask=shadow.filter(ImageFilter.GaussianBlur(6)))
    fabric = Image.new("RGB", canvas.size, "#257458" if green else "#882B43")
    stripes = ImageDraw.Draw(fabric)
    if not green:
        for x in range(0, 460, 18):
            stripes.line((x, 40, x-5, 320), fill="#F1DFCD", width=6)
    canvas.paste(fabric, mask=mask)
    details = ImageDraw.Draw(canvas)
    collar, edge = ("#298365", "#1D624E") if green else ("#A74154", "#7B243D")
    details.polygon([(199,48),(228,66),(207,89),(190,61)], fill=collar, outline=edge)
    details.polygon([(256,48),(228,66),(246,89),(266,61)], fill=collar, outline=edge)
    details.rectangle((225,69,231,306), fill=collar)
    for y in range(91,300,25):
        details.ellipse((226,y,230,y+4), fill="#F2DCCE")
    details.line([(253,111),(285,111),(283,134),(270,141),(254,134),(253,111)], fill="#E5B7BB", width=2)
    with io.BytesIO() as buf:
        canvas.save(buf, format="JPEG", quality=85)
        return buf.getvalue()


async def browser_check(origin, voice=None):
    """Use the live studio UI and only synthetic devices. Report values, never image data."""
    from playwright.async_api import async_playwright
    root = Path(__file__).resolve().parents[1]
    async with async_playwright() as runner:
        browser = await runner.chromium.launch(channel="msedge", args=["--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream","--mute-audio","--autoplay-policy=no-user-gesture-required"])
        context = await browser.new_context(permissions=["camera","microphone"], viewport={"width":1366,"height":900})
        page = await context.new_page()
        await page.add_init_script(path=root/"tests/studio_media.js")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        try:
            await page.goto(origin.rstrip("/")+"/?room=live&studio=3d", wait_until="domcontentloaded")
            portrait = base64.b64encode((root/"frontend/src/ui/assets/ar-wearer.webp").read_bytes()).decode()
            async def camera(data):
                await page.evaluate("async s=>{const i=new Image();i.src=s;await i.decode();studioProbe.image=i}",data)
            await camera("data:image/webp;base64,"+portrait)
            if voice:
                await page.get_by_role("button",name="Start live session").click()
                await page.get_by_role("button",name="Continue to camera").click()
                await page.wait_for_function("studioProbe.ready===1 && studioProbe.states.some(s=>s.tracking.torso)")
                await camera("data:image/jpeg;base64,"+base64.b64encode(garment_jpeg(green=True)).decode())
                await page.wait_for_function("studioProbe.states.at(-1)?.tracking.torso===false")
                before = await page.evaluate("studioProbe.sentFrames.length")
                await page.wait_for_function("n=>studioProbe.sentFrames.length>=n+2",arg=before)
                start=time.monotonic()
                await page.evaluate("b=>studioProbe.say(b)",base64.b64encode(Path(voice).read_bytes()).decode())
                await page.wait_for_function("studioProbe.imports.length || studioProbe.importErrors.length")
                item=await page.evaluate("studioProbe.imports[0]")
                if not item:
                    raise RuntimeError(await page.evaluate("studioProbe.importErrors.at(-1)"))
                imported=time.monotonic()-start
                await page.wait_for_function("studioProbe.notices.some(n=>n.includes('Step back'))")
                assert not await page.evaluate("studioProbe.plans.length")
                assert item["origin"]=="photo" and item["pattern"]=="solid" and "secondaryHex" not in item
                await camera("data:image/webp;base64,"+portrait)
                await page.wait_for_function("studioProbe.states.at(-1)?.tracking.torso===true")
                visible=time.monotonic()
                await page.wait_for_function("studioProbe.plans.some(p=>p.actions.some(a=>a.source==='Gemini Decisions'))")
                decision=time.monotonic()-visible
                await page.wait_for_function("studioProbe.acks.some(a=>a.accepted) && studioProbe.peak>100")
                stats=await page.evaluate("""()=>({model:studioProbe.model, actions:studioProbe.plans.flatMap(p=>p.actions)
                  .map(a=>({role:a.role,kind:a.kind,itemId:a.itemId,source:a.source,confidence:a.confidence})),
                  sockets:studioProbe.sockets,frames:studioProbe.sentFrames.length,nativeBytes:studioProbe.nativeBytes,
                  peak:studioProbe.peak,wearer:studioProbe.captions.filter(c=>c[1]==='You').map(c=>c[2]).join(''),
                  notices:studioProbe.notices,acks:studioProbe.acks.map(a=>a.accepted)})""")
                await page.get_by_role("button",name="End",exact=True).click()
                await page.wait_for_function("studioProbe.tracks.every(t=>t.readyState==='ended')")
                print(json.dumps({**stats,"item":item,"importSecondsFromSpeechStart":round(imported,2),
                                  "planSecondsAfterVisibility":round(decision,2),"pageErrors":errors}),flush=True)
                assert not errors
                return
            await page.get_by_role("button",name="Import garment",exact=True).click()
            assert await page.evaluate("!studioProbe.permissionCalls && !studioProbe.sockets")
            await page.get_by_role("button",name="Continue to camera").click()
            await page.wait_for_function("studioProbe.ready===1")
            upload = page.get_by_label("Garment photo",exact=True)
            await upload.set_input_files({"name":"synthetic-striped-shirt.jpg","mimeType":"image/jpeg","buffer":garment_jpeg()})
            await page.get_by_role("button",name="Interpret photo with Gemini").click()
            await page.wait_for_function("studioProbe.imports.length || studioProbe.importErrors.length")
            photo = await page.evaluate("studioProbe.imports[0]")
            if not photo:
                raise RuntimeError(await page.evaluate("studioProbe.importErrors.at(-1)"))
            secondary = photo.get("secondaryHex")
            print(json.dumps({"model":await page.evaluate("studioProbe.model"),"pattern":photo["pattern"],
                              "hex":photo["hex"],"secondaryHex":secondary,"name":photo["name"]}),flush=True)
            assert photo["origin"]=="photo" and photo["pattern"]=="stripes" and secondary and secondary!=photo["hex"]
            await page.wait_for_function("id=>document.querySelector('[data-wardrobe-id=\"'+id+'\"] img')?.src.startsWith('data:image/')",arg=photo["id"])
            inspect = page.get_by_role("button",name="View "+photo["name"]+" in 3D",exact=True)
            await inspect.click()
            canvas=page.locator(".garment-view canvas")
            await page.wait_for_function("document.querySelector('.garment-view span')?.textContent.includes('Drag to rotate')")
            before = await canvas.evaluate("c=>c.toDataURL()")
            await page.get_by_role("button",name="Edit appearance",exact=True).click()
            control = page.get_by_label("Pattern color",exact=True)
            assert (await control.input_value()).upper()==secondary
            override = "#07FB37" if secondary!="#07FB37" else "#2105F8"
            # Use the color input's native value setter so React receives an ordinary input event.
            await control.evaluate("""(el,color)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,color);
              el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}""",override)
            await page.get_by_role("button",name="Update garment").click()
            await page.wait_for_function("c=>studioProbe.imports.some(i=>i.secondaryHex===c)",arg=override)
            await inspect.click()
            await page.wait_for_function("document.querySelector('.garment-view span')?.textContent.includes('Drag to rotate')")
            assert before != await canvas.evaluate("c=>c.toDataURL()")
            await page.get_by_role("button",name="Close dialog").click()
            await page.get_by_role("button",name="End",exact=True).click()
            await page.wait_for_function("studioProbe.tracks.every(t=>t.readyState==='ended')")
            print(json.dumps({"initialColorInEditor":secondary,"editedColor":override,"rotatableRenderChanged":True,
                              "sockets":await page.evaluate("studioProbe.sockets"),"pageErrors":errors}),flush=True)
            assert not errors
        finally:
            await browser.close()


async def verify(origin, voice=None):
    parts = urlsplit(origin)
    if parts.scheme != "https" or parts.path not in ("", "/"):
        raise ValueError("Supply an HTTPS service origin.")
    origin = "https://" + parts.netloc
    jpeg, clock = garment_jpeg(), time.monotonic
    garment = base64.b64encode(jpeg).decode("ascii")
    state = {"revision": 0, "paused": False, "outfit": {}, "tracking": {"face": True, "torso": True}}
    default = {"x": 0., "y": 0., "scale": 1., "rotation": 0.}
    slots = {"silver-frames":"eyewear", "cobalt-frames":"eyewear", "navy-cap":"hat", "ivory-bucket":"hat",
             "ivory-knit":"top", "sky-shirt":"top", "white-shirt":"top", "pine-tee":"top",
             "navy-jacket":"jacket", "sand-jacket":"jacket"}
    async with connect("wss://"+parts.netloc+"/ws/live", origin=origin) as ws:
        async def send(kind, **payload):
            await ws.send(json.dumps({"type":kind, **payload}))
        await send("start", studio=True)
        ready = json.loads(await ws.recv())
        if ready["type"] != "ready":
            raise RuntimeError(ready.get("message", "No Gemini session"))
        await send("sync", studio=state)
        started = clock()
        await send("wardrobe_photo", requestId="fixture01", data=garment)
        stats = {"model": ready["model"], "fixture":"generated burgundy striped collared shirt",
                 "nativeBytes":0, "nativePeak":0, "items":[], "plans":[], "caption":"", "wearerCaption":""}
        async def transmit():
            if not voice:
                return
            with wave.open(voice, "rb") as speech:
                if (speech.getframerate(), speech.getsampwidth(), speech.getnchannels()) != (16000, 2, 1):
                    raise ValueError("Use synthetic 16 kHz mono PCM16 speech.")
                audio = bytes(16000) + speech.readframes(speech.getnframes()) + bytes(32000)
            camera = garment_jpeg(green=True)
            for packet in range(0, len(audio), 1600):
                if packet % 32_000 == 0:
                    await ws.send(bytes([2])+camera)
                await ws.send(bytes([1])+audio[packet:packet+1600])
                await asyncio.sleep(.05)
            while True:
                await ws.send(bytes([2])+camera)
                await asyncio.sleep(1.05)
        feed = None
        try:
            async with asyncio.timeout(52 if voice else 35):
                while True:
                    msg = await ws.recv()
                    if isinstance(msg, bytes):
                        stats["nativeBytes"] += len(msg)
                        stats["nativePeak"] = max(stats["nativePeak"], max((abs(s) for s in array("h", msg)), default=0))
                    else:
                        event = json.loads(msg)
                        when = round(clock()-started, 2)
                        if event["type"] in ("wardrobe_error","error"):
                            raise RuntimeError(event["message"])
                        if event["type"] == "wardrobe_item":
                            item = event["item"]
                            if item["slot"] != "top" or item["origin"] != "photo":
                                raise AssertionError("Gemini did not identify the pictured garment as a top.")
                            stats["items"].append({"seconds":when, "requestId":event.get("requestId"), **item})
                            slots[item["id"]] = item["slot"]
                        if event["type"] == "studio_plan":
                            batch = event["actions"]
                            stats["plans"].append({"seconds":when, "actions":batch})
                            for a in batch:
                                if a["kind"] == "apply":
                                    state["outfit"][slots[a["itemId"]]] = {"itemId":a["itemId"], "transform":default.copy()}
                            state["revision"] += 1
                            await send("studio_state", **state)
                            await send("studio_ack", id=event["id"], accepted=True)
                        if event["type"] == "caption":
                            key = "wearerCaption" if event["speaker"] == "You" else "caption"
                            stats[key] = (stats[key] + event["text"])[-1600:]
                        if event["type"] == "turn_complete" and stats["plans"] and stats["nativeBytes"] > 24000:
                            if voice and feed is None:
                                feed = asyncio.create_task(transmit())
                            elif not voice or len(stats["items"]) >= 2 and len(stats["plans"]) >= 2:
                                break
        finally:
            if feed:
                feed.cancel()
                with suppress(asyncio.CancelledError):
                    await feed
            await send("end")
            print(json.dumps(stats, ensure_ascii=True, indent=2), flush=True)
        imports = {item["id"] for item in stats["items"]}
        if not any(a.get("itemId") in imports and a.get("source") == "Gemini Decisions"
                   for plan in stats["plans"] for a in plan["actions"]):
            raise AssertionError("No independent specialist decision selected the imported piece.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin")
    parser.add_argument("--voice")
    parser.add_argument("--browser",action="store_true",help="Check two-color photo imports in Edge, or camera imports and reacquisition with --voice.")
    args = parser.parse_args()
    asyncio.run(browser_check(args.origin,args.voice) if args.browser else verify(args.origin, args.voice))
