"""Exercise the public studio's camera pipeline, native Gemini, photo and local GLB import.

Uses test media devices with a synthetic portrait, shopper WAVs and a model-rendered
reference garment. Sends no personal photographs or audio. See tests/studio_voice.ps1.
"""
import argparse
import asyncio
import base64
import json
import time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]


async def journey(args):
    async with async_playwright() as runner:
        browser = await runner.chromium.launch(channel="msedge", args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--mute-audio",
            "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--autoplay-policy=no-user-gesture-required",
        ])
        context = await browser.new_context(permissions=["camera","microphone"], viewport={"width":1440,"height":960})
        page = await context.new_page()
        await page.add_init_script(path=ROOT/"tests/studio_media.js")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        observed = {}
        async def wait(expr, arg=None, seconds=60):
            await page.wait_for_function(expr, arg=arg, timeout=seconds*1000)
        async def say(name):
            voice = base64.b64encode((args.speech_dir/(name+".wav")).read_bytes()).decode()
            await page.evaluate("s=>studioProbe.say(s)", voice)
        async def wear(item):
            await page.locator('[data-wardrobe-id="'+item+'"]').click()
            await wait("id=>document.querySelector('[data-worn-item=\"'+id+'\"]')", item)
            await wait("Number(document.querySelector('[data-ar-layer]')?.dataset.riggedGarments)>0")
        async def ready(id):
            await wait("id=>document.querySelector('[data-wardrobe-id=\"'+id+'\"] img')?.src.startsWith('data:image/')", id)
        try:
            await page.goto(args.url.rstrip("/")+"/?room=live&studio=3d", wait_until="domcontentloaded")
            await page.locator("[data-item-origin=prebuilt]").first.wait_for()
            assert await page.locator("[data-item-origin=prebuilt]").count()==10
            await page.locator('[data-wardrobe-id="white-shirt"]').click()
            await wait("document.querySelector('.garment-view span')?.textContent.includes('Drag to rotate')")
            canvas=page.locator(".garment-view canvas")
            before=await canvas.evaluate("el=>el.toDataURL()")
            await canvas.press("ArrowRight")
            assert await canvas.evaluate("el=>el.toDataURL()")!=before
            await page.get_by_role("button",name="Close dialog").click()
            assert not await page.evaluate("studioProbe.permissionCalls")
            picture=base64.b64encode((ROOT/"frontend/src/ui/assets/ar-wearer.webp").read_bytes()).decode()
            await page.evaluate("async d=>{const i=new Image();i.src='data:image/webp;base64,'+d;await i.decode();studioProbe.image=i}",picture)
            await page.get_by_role("button",name="Import garment",exact=True).click()
            await page.get_by_role("button",name="Continue to camera").click()
            await wait("studioProbe.ready===1 && studioProbe.sentFrames.length>0")
            started=time.monotonic()
            await wait("document.querySelector('[data-ar-layer]')?.dataset.torsoX")
            await page.get_by_label("Garment photo",exact=True).set_input_files(args.photo)
            await page.get_by_role("button",name="Interpret photo with Gemini").click()
            await wait("studioProbe.imports.some(i=>i.origin==='photo')")
            photo=await page.evaluate("studioProbe.imports.find(i=>i.origin==='photo')")
            pid=photo["id"]
            print("Gemini photo interpretation",photo["name"],photo["templateId"],flush=True)
            await ready(pid)
            await wait("!document.querySelector('dialog[open]')")
            # An import may itself create a committed team plan. Finish it before a manual fitting.
            await wait("studioProbe.plans.some(p=>p.actions.some(a=>a.role==='hue'||a.role==='form') && studioProbe.acks.some(x=>x.id===p.id && x.accepted))")
            await wear(pid)
            await page.get_by_role("button",name="View "+photo["name"]+" in 3D",exact=True).click()
            await page.get_by_role("button",name="Edit appearance",exact=True).click()
            controls=page.locator("dialog .import-settings select")
            await controls.nth(0).select_option("checks")
            await controls.nth(1).select_option("satin")
            await controls.nth(2).select_option("relaxed")
            await page.get_by_role("button",name="Update garment").click()
            await wait("studioProbe.imports.some(i=>i.pattern==='checks'&&i.finish==='satin'&&i.silhouette==='relaxed')")
            await page.get_by_role("button",name="Capture look A").click()
            await wait("id=>studioProbe.captures.some(c=>c.slot==='A'&&c.mode==='composite'&&c.items.includes(id))",pid)
            await page.get_by_role("button",name="Import garment",exact=True).click()
            await page.get_by_role("button",name="3D model",exact=True).click()
            file=page.get_by_label("Compatible GLB file")
            await file.set_input_files({"name":"invalid.glb","mimeType":"model/gltf-binary","buffer":b"invalid"})
            await page.get_by_role("button",name="Add 3D model").click()
            await wait("document.querySelector('.import-error')?.textContent")
            assert not await page.evaluate("studioProbe.registrations.length")
            await file.set_input_files(ROOT/"frontend/public/wardrobe/white-shirt.glb")
            await page.get_by_label("Wardrobe name").fill("Studio test shirt")
            await page.get_by_role("button",name="Add 3D model").click()
            await wait("studioProbe.imports.some(i=>i.origin==='glb')")
            gid=await page.evaluate("studioProbe.imports.find(i=>i.origin==='glb').id")
            print("Compatible local GLB accepted",flush=True)
            await ready(gid)
            await wear(gid)
            await page.get_by_role("button",name="Capture look B").click()
            await wait("id=>studioProbe.captures.some(c=>c.slot==='B'&&c.mode==='composite'&&c.items.includes(id))",gid)
            await page.wait_for_timeout(650)
            compare=page.get_by_role("button",name="Compare",exact=True)
            if await compare.is_enabled(): await compare.click()
            await wait("studioProbe.comparisons.length>0")
            await say("explain")
            await wait("document.querySelector('.session-state')?.textContent.includes('speaking')")
            mark=await page.evaluate("[studioProbe.stopped,studioProbe.interruptions]")
            await say("interrupt")
            await wait("k=>studioProbe.stopped>k[0] && studioProbe.interruptions>k[1]",mark,35)
            while time.monotonic()-started<args.seconds:
                await asyncio.sleep(min(3,max(.1,args.seconds-(time.monotonic()-started))))
                assert await page.evaluate("studioProbe.sockets===1 && performance.now()-studioProbe.sentFrames.at(-1)<6500")
            observed["continuous_seconds"]=round(time.monotonic()-started,1)
            observed["single_socket"]=await page.evaluate("studioProbe.sockets===1")
            await page.evaluate("studioProbe.socket.close(4000,'Test explicit reconnect')")
            await wait("studioProbe.ready>1 && studioProbe.resyncs.at(-1).wardrobe.length===2")
            assert set(await page.evaluate("studioProbe.resyncs.at(-1).wardrobe"))=={pid,gid}
            assert await page.locator(".look-slot img").count()==2
            assert await page.locator('[data-worn-item="'+gid+'"]').count()==1
            await page.get_by_role("button",name="End",exact=True).click()
            await wait("studioProbe.tracks.every(t=>t.readyState==='ended') && !document.querySelector('[data-item-origin=glb]')")
            observed.update(reconnected=True, cleaned_up=True)
        finally:
            observed.update(errors=errors)
            observed["media"]=await page.evaluate("""()=>{const q=studioProbe;return {model:q.model,ready:q.ready, nativeBytes:q.nativeBytes,
              inputBytes:q.inputBytes,frames:q.sentFrames.length,peak:q.peak,playbacks:q.scheduled,cancelled:q.stopped,
              interruptions:q.interruptions,permissionCalls:q.permissionCalls,imports:q.imports,fields:q.registrations,
              decisions:q.comparisons,plans:q.plans.map(p=>p.actions.map(a=>[a.role,a.kind,a.source])),notices:q.notices,
              importErrors:q.importErrors,uiErrors:[...document.querySelectorAll('[role=alert],.toast,.import-status')].map(x=>x.textContent)}}""")
            print(json.dumps(observed),flush=True)
            if args.report: args.report.write_text(json.dumps(observed,indent=2),encoding="utf-8")
            await browser.close()
        obs=observed["media"]
        assert not errors and observed["single_socket"] and obs["nativeBytes"] and obs["playbacks"]
        assert len(obs["fields"])==1 and set(obs["fields"][0]).isdisjoint({"modelUrl","previewUrl","data","blob","uri","bytes"})


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url",required=True)
    parser.add_argument("--speech-dir",type=Path,required=True)
    parser.add_argument("--photo",type=Path,default=ROOT/"frontend/public/samples/burgundy-check-shirt.jpg")
    parser.add_argument("--seconds",type=int,default=188)
    parser.add_argument("--report",type=Path)
    asyncio.run(journey(parser.parse_args()))
