"""Record a physical CHROMA fitting privately in Edge. Capture requires the operator's consent.

Install Playwright in the active Python environment and install its FFmpeg helper with
`python -m playwright install ffmpeg`. Edge must be installed locally. From the repo root:

    python scripts/record_demo.py https://YOUR-SERVICE.run.app
    python scripts/record_demo.py --self-test --seconds 5

Wear headphones. Have both physical items ready. Open the private recorder tab, read the
consent text, tick the box, and choose Start. Select the CHROMA tab and enable Share tab
audio, then allow the recorder's microphone. Narrate the everyday problem, start the
CHROMA live session, and grant CHROMA its own camera/mic permission. CHROMA receives
its usual live session input. The extra recording stays on this computer.

Return to the recorder tab and choose Stop, or end tab sharing. The default stop is 177
seconds. The terminal reports the final WebM path after verifying audio, video, and duration.
Play back the result to confirm the physical item's visibility and both voices before sharing.
"""
import argparse
import asyncio
import base64
from contextlib import suppress
from datetime import datetime
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import time
from urllib.parse import urlsplit

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
CONTROL_ORIGIN = "http://127.0.0.1:44192"
MAX_SECONDS = 179
CUES = (
    (0, "Introduce the everyday outfit choice."),
    (20, "Start the live mirror and speak with the stylist."),
    (55, "Capture look A, swap a physical item, and capture B."),
    (95, "Interrupt and change the occasion to a formal dinner."),
    (125, "Show the actual palette and comparison."),
    (155, "Explain the Google APIs and Cloud deployment actually used."),
)


def locate_ffmpeg():
    if binary := shutil.which("ffmpeg"):
        return binary
    override = os.getenv("PLAYWRIGHT_BROWSERS_PATH")
    if override and override != "0":
        folders = [Path(override)]
    else:
        folders = [
            Path(os.getenv("LOCALAPPDATA", Path.home())) / "ms-playwright",
            Path.home() / ".cache/ms-playwright",
            Path.home() / "Library/Caches/ms-playwright",
        ]
    for folder in folders:
        for item in sorted(folder.glob("ffmpeg-*/*"), reverse=True):
            if item.name in {"ffmpeg-win64.exe", "ffmpeg-linux", "ffmpeg-mac"} and item.is_file():
                return str(item)
    raise SystemExit("Install FFmpeg or run: python -m playwright install ffmpeg")


def controls(seconds, synthetic):
    heading = "Synthetic recorder self-test" if synthetic else "Private demo recorder"
    details = ("Synthetic video and generated 440 Hz and 660 Hz tones. Hardware is unused."
               if synthetic else "The file includes the selected CHROMA tab, Gemini’s spoken replies, and your microphone.")
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"/><title>{heading}</title>
<meta name="viewport" content="width=device-width, initial-scale=1"/><style>
*{{box-sizing:border-box}}body{{max-width:660px;margin:8vh auto;padding:24px;background:#f8f5ec;color:#292720;font:16px/1.5 system-ui}}
h1{{font:40px/1.1 Georgia,serif;margin:0}}h2{{font:22px Georgia,serif}}
button{{background:#663733;border:0;border-radius:4px;color:white;padding:10px 18px;margin-right:8px;font:inherit}}
button:disabled{{background:#d4cec1;color:#625d53}}label{{display:block;margin:16px 0}}
meter{{width:120px;vertical-align:middle}}#state{{font-weight:bold;min-height:24px}}small{{color:#655d51}}
</style></head><body><h1>{heading}</h1><p>{details}</p>
<p>Use headphones. Choose the CHROMA tab and enable <strong>Share tab audio</strong>. Grant this recorder microphone access.
Once recording starts, the fitting room opens. Give the fitting room its camera and microphone permission when you start its live session.</p>
<label><input type="checkbox" id="consent"> I consent to recording the tab and my voice to a private file on this device.</label>
<button id="start" disabled>Start recording</button><button id="stop" disabled>Stop recording</button>
<p id="state" role="status">Ready for consent</p><p>Tab audio <meter id="tab-meter" min="0" max="1" value="0"></meter>
 &nbsp; Microphone <meter id="mic-meter" min="0" max="1" value="0"></meter></p>
<small>Automatic stop after {seconds} seconds. You can also stop from the browser’s sharing indicator.
The terminal prints the verified file in recordings/.</small></body></html>"""


def finalize(ffmpeg, raw, output):
    staging = output.with_suffix(".finishing")
    command = [
        ffmpeg, "-nostdin", "-v", "error", "-i", str(raw), "-map", "0:v:0", "-map", "0:a:0",
        "-t", str(MAX_SECONDS), "-c", "copy", "-f", "webm", str(staging),
    ]
    try:
        subprocess.run(command, capture_output=True, check=True, timeout=90)
        info = subprocess.run([ffmpeg, "-hide_banner", "-i", str(staging)], capture_output=True,
                              text=True, errors="replace", timeout=30).stderr
        duration = re.search(r"Duration:\s*(\d+):(\d+):([\d.]+)", info)
        if not duration or "Audio: opus" not in info or not re.search(r"Video: vp[89]", info):
            raise RuntimeError("Output verification could not confirm Opus audio, VP video, and duration.")
        elapsed = int(duration[1]) * 3600 + int(duration[2]) * 60 + float(duration[3])
        if not 0 < elapsed <= 180:
            raise RuntimeError(f"Export duration {elapsed:.2f}s is outside the permitted interval.")
        staging.replace(output)
        raw.unlink()
        return elapsed
    finally:
        staging.unlink(missing_ok=True)


async def verify_synthetic(page, output):
    encoded = base64.b64encode(output.read_bytes()).decode("ascii")
    strengths = await page.evaluate("""async encoded => {
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      const audio = new AudioContext();
      try {
        const samples = await audio.decodeAudioData(bytes.buffer);
        const data = samples.getChannelData(0);
        const rate = samples.sampleRate, start = Math.floor(rate * .5), count = Math.floor(rate / 3);
        return [440, 660].map(hz => {
          let real = 0, imaginary = 0;
          for (let i = 0; i < count; i++) {
            const angle = 2 * Math.PI * hz * i / rate;
            real += data[start + i] * Math.cos(angle);
            imaginary += data[start + i] * Math.sin(angle);
          }
          return 2 * Math.hypot(real, imaginary) / count;
        });
      } finally { await audio.close(); }
    }""", encoded)
    if min(strengths) < 0.015:
        raise RuntimeError(f"Synthetic audio mix verification failed: {strengths}")
    print("Decoded both synthetic audio sources at 440 Hz and 660 Hz.")


async def run(args):
    ffmpeg = locate_ffmpeg()
    destination = ROOT / "recordings"
    destination.mkdir(exist_ok=True)
    prefix = "synthetic-recorder-test" if args.self_test else "chroma-demo"
    stem = prefix + datetime.now().strftime("-%Y%m%d-%H%M%S-") + secrets.token_hex(3)
    raw = destination / (stem + ".partial")
    output = destination / (stem + ".webm")
    started = asyncio.Event()
    done = asyncio.Event()
    failed = asyncio.Event()
    seconds = args.seconds or (5 if args.self_test else 177)
    print("Synthetic recorder self-test. Hardware is unused." if args.self_test else
          "Open the recorder tab, give consent, choose the CHROMA tab with Share tab audio, and allow the microphone.", flush=True)
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="msedge", headless=args.self_test,
            args=["--disable-background-timer-throttling", "--disable-renderer-backgrounding"])
        try:
            context = await browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=False)
            demo = None
            handle = secrets.token_urlsafe(20)
            check_handle = False
            if not args.self_test:
                demo = await context.new_page()
                response = await demo.goto(args.url, wait_until="domcontentloaded")
                if not response or not response.ok or "CHROMA" not in (await demo.title()).upper():
                    raise RuntimeError("The requested page did not open as a CHROMA fitting room.")
                check_handle = await demo.evaluate("""({origin, handle}) => {
                    if (!navigator.mediaDevices?.setCaptureHandleConfig) return false;
                    navigator.mediaDevices.setCaptureHandleConfig({handle, exposeOrigin: false, permittedOrigins: [origin]});
                    return true;
                }""", {"origin": CONTROL_ORIGIN, "handle": handle})
            page = await context.new_page()
            if args.self_test:
                page.on("console", lambda message: print("Browser:", message.text) if message.type == "error" else None)
            control_path = CONTROL_ORIGIN + "/" + secrets.token_urlsafe(12)
            await page.route(control_path, lambda route: route.fulfill(
                content_type="text/html; charset=utf-8", body=controls(seconds, args.self_test)))
            await page.goto(control_path)

            async def chunk(source, data):
                if source["frame"] != page.main_frame or page.url != control_path or not isinstance(data, str):
                    raise ValueError("Invalid recorder data source")
                if not data or len(data) > 28_000_000 or (raw.exists() and raw.stat().st_size > 170_000_000):
                    raise ValueError("Recording size exceeded its local allowance")
                block = base64.b64decode(data, validate=True)
                with raw.open("ab") as file:
                    file.write(block)

            async def on_start():
                started.set()
                if demo:
                    await demo.bring_to_front()

            await page.expose_binding("privateRecordingChunk", chunk)
            await page.expose_function("privateRecordingStarted", on_start)
            await page.expose_function("privateRecordingDone", done.set)
            await page.expose_function("privateRecordingFailed", failed.set)
            page.on("close", lambda _: failed.set())
            browser.on("disconnected", lambda _: failed.set())
            await page.add_script_tag(path=str(ROOT / "scripts/recorder.js"))
            await page.evaluate("options => window.setupChromaRecorder(options)", {
                "seconds": seconds, "synthetic": args.self_test, "handle": handle, "checkHandle": check_handle,
            })
            await page.bring_to_front()
            if args.self_test:
                await page.get_by_role("checkbox").check()
                await page.get_by_role("button", name="Start recording").click()
            while not started.is_set() and not failed.is_set():
                if args.self_test and await page.locator("#state").get_attribute("data-error"):
                    raise RuntimeError(await page.locator("#state").inner_text())
                await asyncio.sleep(.2)
            began = time.monotonic()
            cue = 0
            while started.is_set() and not done.is_set() and not failed.is_set():
                elapsed = time.monotonic() - began
                if not args.self_test and cue < len(CUES) and elapsed >= CUES[cue][0]:
                    print(f"{CUES[cue][0] // 60}:{CUES[cue][0] % 60:02d}  {CUES[cue][1]}", flush=True)
                    cue += 1
                if elapsed > seconds + 20:
                    raise RuntimeError("The recorder did not finish within its time limit.")
                await asyncio.sleep(.2)
            if failed.is_set() or not raw.exists():
                raise RuntimeError("Recording ended before a complete local stream was received.")
            elapsed = await asyncio.to_thread(finalize, ffmpeg, raw, output)
            if args.self_test:
                await verify_synthetic(page, output)
            print(f"Verified WebM with video and Opus audio, {elapsed:.2f} seconds.\n{output}")
            if not args.self_test:
                print("Play the file and confirm the conversation, both looks, and both voices before sharing.")
        finally:
            if raw.exists():
                print(f"Unfinalized private capture retained for recovery: {raw}")
            with suppress(Exception):
                await browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("url", nargs="?", help="HTTPS URL for the deployed CHROMA fitting room")
    parser.add_argument("--self-test", action="store_true", help="Use synthetic video and two tones without opening the deployed site")
    parser.add_argument("--seconds", type=int, choices=range(3, MAX_SECONDS + 1), metavar="3-179")
    args = parser.parse_args()
    if args.self_test and args.url:
        parser.error("Choose a deployment URL or the isolated synthetic self-test.")
    if not args.self_test and (not args.url or urlsplit(args.url).scheme != "https" or not urlsplit(args.url).hostname):
        parser.error("Supply the HTTPS deployment URL or use --self-test.")
    try:
        asyncio.run(run(args))
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        raise SystemExit(str(exc)) from exc
