"""Exercise a deployed CHROMA relay and real Gemini with synthetic media for 185 seconds.

Run explicitly with python -m tests.native_soak --url https://YOUR-SERVICE.
Requires Pillow in the test environment. Uses project quota and no camera or mic.
"""

import argparse
import asyncio
import io
import json
import time
from array import array
from urllib.parse import urlsplit

from PIL import Image, ImageDraw
from websockets.asyncio.client import connect


def frame(color):
    board = Image.new("RGB", (320, 180), "#ece4d6")
    draw = ImageDraw.Draw(board)
    for left in (28, 170):
        draw.ellipse((left, 54, left + 116, 128), outline=color, width=7)
    draw.line((144, 81, 170, 81), fill=color, width=6)
    image = io.BytesIO()
    board.save(image, "JPEG", quality=72)
    return b"\x02" + image.getvalue()


async def run(site):
    url = urlsplit(site)
    if url.scheme != "https" or not url.netloc or url.path not in ("", "/") or url.query or url.fragment:
        raise SystemExit("Provide the HTTPS origin of your deployed CHROMA service.")
    host = url.netloc
    images = [frame("#672c31"), frame("#9f8752")]
    stats = {"frames": 0, "input_bytes": 0, "output_bytes": 0, "peak": 0, "late_output_bytes": 0}
    async with asyncio.timeout(235), connect(f"wss://{host}/ws/live", origin=f"https://{host}") as ws:
        await ws.send(json.dumps({"type": "start"}))
        hello = json.loads(await ws.recv())
        if hello.get("type") != "ready" or hello.get("model") != "gemini-4-live":
            raise RuntimeError(hello.get("message", "No native Gemini 4 Live session."))
        await ws.send(json.dumps({"type": "sync", "looks": {}, "occasion": "", "preference": "", "greet": True}))
        start = time.monotonic()
        asked_late = False
        late = asyncio.Event()

        async def receive():
            async for packet in ws:
                if isinstance(packet, bytes):
                    stats["output_bytes"] += len(packet)
                    peak = max((abs(v) for v in array("h", packet)), default=0)
                    stats["peak"] = max(stats["peak"], peak)
                    if asked_late and peak > 128:
                        stats["late_output_bytes"] += len(packet)
                        if stats["late_output_bytes"] >= 12000:
                            late.set()
                else:
                    event = json.loads(packet)
                    if event.get("type") in {"error", "reconnecting"}:
                        raise RuntimeError(event.get("message", "Connection changed during the uninterrupted soak."))

        async with asyncio.TaskGroup() as group:
            listener = group.create_task(receive())
            next_audio = next_frame = start
            while time.monotonic() - start < 185:
                now = time.monotonic()
                if now >= next_frame:
                    await ws.send(images[int((now - start) // 30) % 2])
                    stats["frames"] += 1
                    next_frame = now + 1.02
                if now >= next_audio:
                    # 50 ms of silent 16-bit mono samples, paced as real input.
                    await ws.send(b"\x01" + bytes(1600))
                    stats["input_bytes"] += 1600
                    next_audio = max(next_audio + 0.05, now)
                if now - start >= 145 and not asked_late:
                    asked_late = True
                    await ws.send(json.dumps({"type": "occasion", "value": "a formal dinner, with these glasses"}))
                await asyncio.sleep(max(0, min(next_frame, next_audio) - time.monotonic()))
            await asyncio.wait_for(late.wait(), timeout=8)
            await ws.send(json.dumps({"type": "end"}))
            listener.cancel()
        print(f"Native Gemini, one client WebSocket, {time.monotonic() - start:.1f}s: {stats}")
        if stats["frames"] < 170 or stats["input_bytes"] < 5_600_000:
            raise RuntimeError("Input did not sustain the expected media rates.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    asyncio.run(run(parser.parse_args().url))
