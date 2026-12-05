"""Verify the deployed AR studio with disclosed synthetic camera/speech and real Google calls.

Windows: run tests/studio_voice.ps1 -Directory .tools/ar-qa-audio, then
python -m tests.studio_journey --url https://SERVICE --speech-dir .tools/ar-qa-audio
Other systems can supply their own WAV recordings under the filenames in studio_voice.ps1.
"""

import argparse
import asyncio
import base64
import json
import time
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import TimeoutError as BrowserTimeout, async_playwright

ROOT = Path(__file__).resolve().parents[1]


def encoded(path):
    return base64.b64encode(path.read_bytes()).decode("ascii")


async def run(args):
    origin = args.url.rstrip("/")
    if urlsplit(origin).scheme != "https":
        raise ValueError("Use a public HTTPS studio origin.")
    output = {"url": origin, "input": "moving synthetic portrait and synthesized wearer speech", "spoken_repetitions":[]}
    async with async_playwright() as runner:
        browser = await runner.chromium.launch(channel=args.channel, args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--mute-audio", "--disable-renderer-backgrounding",
            "--disable-background-timer-throttling", "--autoplay-policy=no-user-gesture-required",
        ])
        context = await browser.new_context(permissions=["camera", "microphone"], viewport={"width":1470,"height":960})
        page = await context.new_page()
        await page.add_init_script(path=ROOT/"tests/studio_media.js")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        async def until(js, arg=None, timeout=35):
            await page.wait_for_function(js, arg=arg, timeout=timeout*1000)

        async def speak(label):
            print("Synthetic wearer:",label,flush=True)
            duration = await page.evaluate("s=>studioProbe.say(s)", encoded(args.speech_dir/f"{label}.wav"))
            await asyncio.sleep(duration + .15)

        async def worn():
            return await page.locator("[data-worn-item]").evaluate_all("xs=>xs.map(x=>x.value).sort()")

        async def voice_item(label, item):
            # Give the previous blocking tool response time to reach Muse. The
            # separate barge-in check below speaks directly over audible output.
            await page.wait_for_timeout(1300)
            for attempt in range(2):
                await speak(label)
                try:
                    await until("id=>document.querySelector('[data-worn-item=\"'+id+'\"]')", item, 18 if not attempt else 32)
                    return
                except BrowserTimeout:
                    if attempt: raise
                    output["spoken_repetitions"].append(label)

        try:
            await page.goto(origin, wait_until="domcontentloaded")
            await page.get_by_role("link",name="Enter the fitting room").first.click(timeout=25000)
            await page.get_by_role("button",name="Session guide").click()
            await page.get_by_role("link",name="Open the 3D fitting studio").click()
            await page.evaluate("""async data=>{
                const image = new Image(); image.src='data:image/webp;base64,'+data;
                await image.decode(); studioProbe.image=image;
            }""", encoded(ROOT/"frontend/src/ui/assets/ar-wearer.webp"))
            await page.get_by_role("button",name="Start live session").click()
            await page.get_by_role("checkbox").check()
            await page.get_by_role("button",name="Continue to camera").click()
            await until("studioProbe.ready===1 && studioProbe.sentFrames.length > 0",timeout=55)
            started=time.monotonic()
            await until("document.querySelector('[data-ar-layer]')?.dataset.faceX && document.querySelector('[data-ar-layer]')?.dataset.torsoX",timeout=65)
            await speak("team")
            await until("""studioProbe.plans.some(p=>p.actions.some(a=>a.role==='hue'||a.role==='form')
                && studioProbe.acks.some(ack=>ack.id===p.id && ack.accepted))""",timeout=48)
            if "silver-frames" not in await worn():
                await voice_item("glasses","silver-frames")
            await page.get_by_role("button",name="Capture look A").click()
            await until("studioProbe.captures.some(c=>c.slot==='A' && c.mode==='composite')")
            await voice_item("casual","sand-jacket")
            await voice_item("alternative","cobalt-frames")
            await page.get_by_role("button",name="Capture look B").click()
            await until("studioProbe.captures.some(c=>c.slot==='B' && c.mode==='composite')")
            await page.wait_for_timeout(450)
            compare=page.get_by_role("button",name="Compare",exact=True)
            if await compare.count() and await compare.is_enabled(): await compare.click()
            await until("studioProbe.comparisons.length>0",timeout=40)
            if await page.evaluate("studioProbe.comparisons.at(-1).choice==='insufficient'"):
                await page.wait_for_timeout(1300)
                await speak("clarify")
                await page.wait_for_timeout(8000)
            await page.get_by_role("button",name="Pause agents").click()
            await until("studioProbe.states.at(-1)?.paused===true")
            await page.locator("[data-wardrobe-id='navy-cap']").click()
            await until("document.querySelector('[data-worn-item=\"navy-cap\"]')")
            await page.get_by_role("button",name="Undo last change").click()
            await until("!document.querySelector('[data-worn-item=\"navy-cap\"]')")
            await page.get_by_role("button",name="Resume agents").click()
            await page.evaluate("studioProbe.blank=true")
            await until("!document.querySelector('[data-ar-layer]').dataset.faceX && !document.querySelector('[data-ar-layer]').dataset.torsoX")
            await page.evaluate("studioProbe.blank=false")
            await until("document.querySelector('[data-ar-layer]').dataset.faceX && document.querySelector('[data-ar-layer]').dataset.torsoX")
            output["occlusion_recovered"] = True
            if args.check_camera_toggle:
                await page.get_by_role("button",name="Turn camera off").click()
                await until("!document.querySelector('[data-ar-layer]') && studioProbe.states.at(-1)?.tracking.face===false && studioProbe.states.at(-1)?.tracking.torso===false")
                await page.get_by_role("button",name="Turn camera on").click()
                await until("document.querySelector('[data-ar-layer]')?.dataset.faceX && document.querySelector('[data-ar-layer]')?.dataset.torsoX",timeout=45)
                output["camera_toggle_retracked"]=True
            while time.monotonic()-started < args.seconds-42:
                await asyncio.sleep(min(5,max(.1,args.seconds-42-(time.monotonic()-started))))
                assert await page.evaluate("studioProbe.sockets===1 && performance.now()-studioProbe.sentFrames.at(-1)<6000")
            for attempt in range(2):
                await speak("explain")
                try:
                    await until("document.querySelector('.session-state').textContent.includes('speaking')",timeout=26)
                    break
                except BrowserTimeout:
                    if attempt: raise
                    output["spoken_repetitions"].append("explain")
            stopped=await page.evaluate("studioProbe.stopped")
            await speak("interrupt")
            await until("n=>studioProbe.stopped>n",stopped,22)
            if args.seconds > 100:
                elapsed=time.monotonic()-started
                if elapsed<145: await asyncio.sleep(145-elapsed)
            mark=await page.evaluate("performance.now()")
            await speak("recall")
            await until("t=>studioProbe.lastOutput>t+2600",mark,30)
            while time.monotonic()-started < args.seconds:
                await asyncio.sleep(min(5,max(.1,args.seconds-(time.monotonic()-started))))
                assert await page.evaluate("studioProbe.sockets===1 && performance.now()-studioProbe.sentFrames.at(-1)<6000")
            output["duration_s"]=round(time.monotonic()-started,1)
            output["uninterrupted_sockets"]=await page.evaluate("studioProbe.sockets")
            before=await worn()
            refs=await page.locator(".look-slot img").evaluate_all("xs=>xs.map(x=>x.src)")
            await page.evaluate("studioProbe.socket.close(4000,'Test reconnection')")
            await until("studioProbe.ready>=2 && studioProbe.resyncs.length>=2")
            output["resumed_outfit"]=await worn()==before
            output["resumed_snapshots"]=len(refs)==2 and await page.locator(".look-slot img").evaluate_all("xs=>xs.map(x=>x.src)")==refs
            await page.get_by_role("button",name="End",exact=True).click()
            await until("studioProbe.tracks.every(x=>x.readyState==='ended')")
            output["stopped_tracks"]=True
        finally:
            output["errors"]=errors
            output["observations"]=await page.evaluate("""()=>{const q=studioProbe,f=q.sentFrames;
              return {model:q.model,permissionCalls:q.permissionCalls,ready:q.ready,frames:f.length,frameSpan:(f.at(-1)-f[0])/1000,
                deviceError:q.deviceError??null,screenErrors:[...document.querySelectorAll('[role=alert],.toast,.agent-notice')].map(n=>n.textContent),
                maxFrameGapMs:Math.max(0,...f.slice(1).map((t,i)=>t-f[i])),inputBytes:q.inputBytes,nativeBytes:q.nativeBytes,
                peak:q.peak,scheduled:q.scheduled,stopped:q.stopped,interruptions:q.interruptions,captures:q.captures,requests:q.requests,comparisons:q.comparisons,
                cursors:q.cursors,plans:q.plans.map(p=>p.actions.map(a=>[a.role,a.kind,a.itemId||null,a.source])),
                acks:q.acks.map(a=>[a.accepted,a.reason]),notices:q.notices,resyncs:q.resyncs,
                syntheticDialog:q.captions.map(v=>[v[1],v[2]]).reduce((arr,[who,text])=>{
                  if(arr.length && arr.at(-1)[0]===who) arr.at(-1)[1]+=text; else arr.push([who,text]); return arr;
                },[])}}""")
            if args.report:
                args.report.write_text(json.dumps(output,indent=2),encoding="utf-8")
            print(json.dumps(output,indent=2),flush=True)
            await browser.close()
        obs=output["observations"]
        assert obs["peak"]>0 and obs["scheduled"]>0 and obs["stopped"]>0 and obs["inputBytes"]>0
        assert all(output[k] for k in ("resumed_outfit","resumed_snapshots","stopped_tracks"))
        assert output["uninterrupted_sockets"]==1 and len(obs["cursors"])>=2 and not errors


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url",required=True)
    parser.add_argument("--speech-dir",type=Path,required=True)
    parser.add_argument("--channel",default="msedge")
    parser.add_argument("--seconds",type=int,default=188)
    parser.add_argument("--report",type=Path)
    parser.add_argument("--check-camera-toggle",action="store_true")
    asyncio.run(run(parser.parse_args()))
