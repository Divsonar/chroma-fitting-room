"""Real browser, synthetic camera/mic, scripted upstream. No Google calls or disk recordings.

Build frontend/dist first. From the repo root run:
    python -m tests.browser_journey --seconds 185 --channel msedge
"""

import argparse
import asyncio
from array import array
from contextlib import asynccontextmanager, suppress
import hashlib
import math
from pathlib import Path
import re
import socket
import time
from types import SimpleNamespace
from unittest.mock import patch

from google.genai import types
from playwright.async_api import async_playwright, expect
import uvicorn

from backend.main import app


class ScriptedPeer:
    """Records counts and SHA-256 reference fingerprints only, in test process memory."""

    def __init__(self):
        self.messages = asyncio.Queue()
        self.configs = []
        self.frames = []
        self.audio_bytes = 0
        self.last_audio = 0.0
        self.nonzero_audio = False
        self.responses = {}
        self.turns = []
        self.context_updates = []
        self.reject_next = False
        self.aio = SimpleNamespace(live=self, aclose=self.aclose)

    async def aclose(self):
        pass

    @asynccontextmanager
    async def connect(self, model, config):
        self.configs.append(config)
        if self.reject_next:
            self.reject_next = False
            raise ConnectionError("Controlled upstream connection failure")
        yield self

    async def receive(self):
        while True:
            yield await self.messages.get()

    def emit(self, **fields):
        self.messages.put_nowait(types.LiveServerMessage(**fields))

    def tool(self, call_id, name, **args):
        self.emit(tool_call={"function_calls": [{"id": call_id, "name": name, "args": args}]})

    async def send_client_content(self, turns, turn_complete):
        parts = [(p.text or "", hashlib.sha256(p.inline_data.data).hexdigest() if p.inline_data else None)
                 for p in turns.parts]
        self.turns.append(parts)

    async def send_tool_response(self, function_responses):
        for result in function_responses:
            self.responses[result.id] = result.response

    async def send_context_update(self, **updates):
        self.context_updates.append(updates)

    async def send_realtime_input(self, audio=None, video=None, audio_stream_end=False):
        if audio:
            assert audio.mime_type == "audio/pcm;rate=16000"
            self.audio_bytes += len(audio.data)
            self.nonzero_audio |= any(audio.data)
            self.last_audio = time.monotonic()
        if video:
            assert video.mime_type == "image/jpeg" and video.data.startswith(bytes.fromhex("ffd8ff"))
            self.frames.append(time.monotonic())


async def until(check, timeout=8):
    async with asyncio.timeout(timeout):
        while not check():
            await asyncio.sleep(0.05)


def image_hashes(turn):
    return [digest for _, digest in turn if digest]


async def permission_test(browser, origin, peer):
    context = await browser.new_context()
    try:
        page = await context.new_page()
        cdp = await context.new_cdp_session(page)
        target = await cdp.send("Target.getTargetInfo")
        for device in ("camera", "microphone"):
            await cdp.send("Browser.setPermission", {
                "permission": {"name": device},
                "setting": "denied", "origin": origin,
                "browserContextId": target["targetInfo"]["browserContextId"],
            })
        await page.goto(origin + "/?room=live")
        await page.get_by_role("button", name="Start live session").click()
        await page.get_by_role("button", name="Continue to camera").click()
        await expect(page.get_by_role("alert")).to_contain_text("Allow camera and microphone")
        assert not peer.configs
    finally:
        await context.close()


async def browser_test(origin, peer, seconds, channel):
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(channel=channel, args=[
            "--use-fake-device-for-media-stream", "--mute-audio", "--autoplay-policy=no-user-gesture-required",
            "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
        ])
        try:
            await permission_test(browser, origin, peer)
            context = await browser.new_context(permissions=["camera", "microphone"])
            page = await context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            await page.add_init_script("""window.qaAudio = {started:0, stopped:0, rate:0};
              window.qaSockets = [];
              window.WebSocket = class extends WebSocket {
                constructor(...args) { super(...args); window.qaSockets.push(this); }
              };
              for (const name of ['start', 'stop']) {
                const original = AudioBufferSourceNode.prototype[name];
                AudioBufferSourceNode.prototype[name] = function(...args) {
                  if(this.buffer) {
                    window.qaAudio[name === 'start' ? 'started' : 'stopped']++;
                    window.qaAudio.rate = this.buffer.sampleRate;
                  }
                  return original.apply(this,args);
                };
              }""")
            await page.goto(origin + "/?room=live&studio=3d")
            await page.get_by_role("button", name="Start live session").click()
            await expect(page.get_by_role("dialog")).to_be_visible()
            assert not peer.configs
            await page.get_by_role("button", name="Continue to camera").click()
            await expect(page.get_by_text("Sharing camera + mic", exact=True)).to_be_visible(timeout=15000)
            await until(lambda: peer.frames and peer.nonzero_audio)
            await page.get_by_role("button", name="Show captions").click()
            tone = array("h", [int(3000 * math.sin(2 * math.pi * 330 * t / 24000))
                               for t in range(48000)]).tobytes()
            peer.emit(server_content={
                "output_transcription": {"text": "Controlled caption."},
                "model_turn": {"role": "model", "parts": [{"inline_data": {"mime_type": "audio/pcm;rate=24000", "data": tone}}]},
            })
            await expect(page.get_by_text("Chroma is speaking", exact=True)).to_be_visible()
            await expect(page.locator(".caption")).to_contain_text("Controlled caption.")
            peer.emit(server_content={"interrupted": True})
            await expect(page.get_by_text("Listening", exact=True)).to_be_visible()
            assert await page.evaluate("qaAudio.started > 0 && qaAudio.stopped > 0 && qaAudio.rate === 24000")
            peer.tool("decline", "capture_look", slot="A")
            await page.get_by_role("button", name="Skip", exact=True).click()
            await until(lambda: "decline" in peer.responses)
            assert peer.responses["decline"]["captured"] is False
            peer.tool("cancel", "capture_look", slot="A")
            await expect(page.get_by_role("dialog")).to_be_visible()
            peer.emit(tool_call_cancellation={"ids": ["cancel"]})
            await expect(page.get_by_role("dialog")).to_have_count(0)
            peer.tool("capture", "capture_look", slot="A")
            await page.get_by_role("dialog").get_by_role("button", name="Capture look A").click()
            await until(lambda: peer.responses.get("capture", {}).get("captured"))
            await page.get_by_role("button", name="Capture look B", exact=True).click()
            await until(lambda: any(len(image_hashes(turn)) == 2 for turn in peer.turns))
            pair = image_hashes(peer.turns[-1])
            await until(lambda: "request_id:" in peer.turns[-1][-1][0] and image_hashes(peer.turns[-1]) == pair)
            request_id = re.search(r"request_id: ([A-Za-z0-9_-]+)", peer.turns[-1][-1][0])
            compare_args = {"request_id": request_id.group(1)} if request_id else {}
            peer.tool("choice", "compare_looks", choice="A", reason="Controlled comparison of the saved references.",
                      colors=[{"name": "Ochre", "hex": "#B5844C"}], lighting="Controlled room lighting.", **compare_args)
            await expect(page.get_by_text("Controlled comparison of the saved references.")).to_be_visible()
            peer.tool("palette", "show_palette", colors=[{"name": "Moss", "hex": "#48513C"}],
                      lighting="Controlled lighting estimate.")
            await expect(page.get_by_text("#48513C", exact=True)).to_be_visible()
            previous_turns = len(peer.turns)
            peer.tool("spoken-goal", "remember_preferences", occasion="Gallery opening")
            await until(lambda: "spoken-goal" in peer.responses and len(peer.turns) > previous_turns)
            assert image_hashes(peer.turns[-1]) == pair
            await expect(page.get_by_text("For Gallery opening")).to_be_visible()
            await page.get_by_role("button", name="Occasion", exact=True).click()
            await page.get_by_label("Your occasion").fill("Formal dinner")
            await page.get_by_role("button", name="Update occasion").click()
            await until(lambda: "Formal dinner" in peer.turns[-1][-1][0] and image_hashes(peer.turns[-1]) == pair)
            peer.emit(session_resumption_update={"new_handle": "controlled-handle", "resumable": True})
            peer.emit(go_away={"time_left": "3s"})
            await until(lambda: len(peer.configs) == 2)
            await until(lambda: "stated occasion" in peer.turns[-1][-1][0] and
                        "Formal dinner" in peer.turns[-1][-1][0] and image_hashes(peer.turns[-1]) == pair)
            assert peer.configs[-1].session_resumption.handle == "controlled-handle"
            await expect(page.get_by_text("Sharing camera + mic", exact=True)).to_be_visible()
            # A browser-side socket drop exercises the browser retry and the server resume ticket.
            turns_before_drop = len(peer.turns)
            await page.evaluate("window.qaSockets.at(-1).close(4000, 'controlled network loss')")
            await until(lambda: len(peer.configs) == 3 and len(peer.turns) > turns_before_drop)
            assert "Formal dinner" in peer.turns[-1][-1][0] and image_hashes(peer.turns[-1]) == pair
            await page.get_by_role("button", name="Mute microphone").click()
            await page.get_by_role("button", name="Turn camera off").click()
            await expect(page.get_by_text("Sharing paused")).to_be_visible()
            await asyncio.sleep(0.3)
            counts = len(peer.frames), peer.audio_bytes
            await asyncio.sleep(1.2)
            assert counts == (len(peer.frames), peer.audio_bytes)
            await page.get_by_role("button", name="Unmute microphone").click()
            await page.get_by_role("button", name="Turn camera on").click()

            start = time.monotonic()
            audio_start, frame_start = peer.audio_bytes, len(peer.frames)
            print(f"Starting {seconds}s controlled duplex media run", flush=True)
            while time.monotonic() - start < seconds:
                await asyncio.sleep(min(5, max(0.05, start + seconds - time.monotonic())))
                assert time.monotonic() - peer.last_audio < 3
                assert time.monotonic() - peer.frames[-1] < 5
                peer.emit(server_content={"model_turn": {"role": "model", "parts": [
                    {"inline_data": {"mime_type": "audio/pcm;rate=24000", "data": tone[:4800]}}
                ]}})
            duration = time.monotonic() - start
            audio_bytes = peer.audio_bytes - audio_start
            frames = len(peer.frames) - frame_start
            assert audio_bytes >= seconds * 24000 and seconds * 0.65 <= frames <= seconds + 1
            print(f"Controlled browser stream: {duration:.1f}s, {frames} JPEG frames, "
                  f"{audio_bytes} PCM16 input bytes, output buffers "
                  f"{await page.evaluate('qaAudio.started')}.", flush=True)
            await page.get_by_role("button", name="Save", exact=True).click()
            assert await page.evaluate("localStorage.length > 0")
            await page.get_by_role("button", name="End", exact=True).click()
            await expect(page.get_by_text("Session ended", exact=True)).to_be_visible()
            await page.reload()
            await expect(page.get_by_role("button", name="Replace look A")).to_be_visible()
            await page.get_by_role("button", name="Clear", exact=True).click()
            await page.get_by_role("button", name="Clear looks", exact=True).click()
            assert await page.evaluate("localStorage.length === 0")
            # Check explicitly opted-in voice capture and immediate webcam release on disconnect.
            # Headless Edge can retire its fake device after navigation. Generate new test
            # tracks for these independent cleanup checks after the real media-device soak.
            await page.evaluate("""() => { navigator.mediaDevices.getUserMedia = async () => {
                const canvas = document.createElement('canvas');
                canvas.getContext('2d').fillRect(0,0,64,64);
                const fake = canvas.captureStream(15);
                const audio = new AudioContext();
                fake.addTrack(audio.createMediaStreamDestination().stream.getAudioTracks()[0]);
                window.qaInputs = {canvas, audio};
                setTimeout(() => canvas.getContext('2d').fillRect(0,0,8,8), 50);
                return fake;
            }; }""")
            await page.get_by_role("button", name="Start live session").click()
            await page.get_by_role("checkbox").check()
            await page.get_by_role("button", name="Continue to camera").click()
            await expect(page.get_by_text("Sharing camera + mic", exact=True)).to_be_visible(timeout=15000)
            peer.tool("hands-free", "capture_look", slot="B")
            await until(lambda: peer.responses.get("hands-free", {}).get("captured"))
            await expect(page.get_by_role("dialog")).to_have_count(0)
            await page.evaluate("window.qaTracks = document.querySelector('video').srcObject.getTracks()")
            await page.get_by_role("button", name="End", exact=True).click()
            assert await page.evaluate("window.qaTracks.every(track => track.readyState === 'ended')")
            peer.reject_next = True
            await page.get_by_role("button", name="Start live session").click()
            await page.get_by_role("button", name="Continue to camera").click()
            await expect(page.get_by_role("alert")).to_contain_text("could not connect")
            await expect(page.get_by_text("Camera off", exact=True)).to_be_visible()
            assert not errors, errors
            await context.close()
        finally:
            await browser.close()


async def main(seconds, channel):
    if not Path("frontend/dist/index.html").is_file():
        raise SystemExit("Build frontend/dist before running the browser journey.")
    peer = ScriptedPeer()
    with (
        socket.socket() as listener,
        patch("backend.live.router.create_client", return_value=peer),
        patch("backend.main.configuration_error", return_value=None),
        patch("backend.stylist.decisions.configured_key", return_value=None),
    ):
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, log_level="error", access_log=False))
        serving = asyncio.create_task(server.serve(sockets=[listener]))
        try:
            await until(lambda: server.started)
            await browser_test(f"http://127.0.0.1:{port}", peer, seconds, channel)
        finally:
            server.should_exit = True
            with suppress(asyncio.TimeoutError):
                await asyncio.wait_for(serving, 5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", default=185, type=int, choices=range(3, 601), metavar="3-600")
    parser.add_argument("--channel", default="msedge")
    args = parser.parse_args()
    asyncio.run(main(args.seconds, args.channel))
