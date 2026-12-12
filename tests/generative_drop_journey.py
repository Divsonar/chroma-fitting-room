"""Offline browser regression for the cursor-to-image handoff.

Build the frontend, then run python -m tests.generative_drop_journey --channel msedge.
Only local fixture responses and fictional wearer media are used.
"""
import argparse
import asyncio
import base64
import io
import json
import math
import threading
from collections import deque
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image
from playwright.async_api import async_playwright, expect


ROOT = Path(__file__).resolve().parents[1]
WEARER = ROOT / "frontend/src/ui/assets/ar-wearer.webp"
ARGS = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
        "--mute-audio", "--autoplay-policy=no-user-gesture-required"]


@contextmanager
def static_origin():
    class QuietHandler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    dist = ROOT / "frontend/dist"
    if not (dist / "index.html").is_file():
        raise RuntimeError("Build frontend/dist before running this regression.")
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(dist))) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()


async def prepare(page, origin):
    await page.add_init_script(path=ROOT / "tests/studio_media.js")
    await page.add_init_script(path=ROOT / "tests/generative_drop_probe.js")
    await page.goto(origin.rstrip("/") + "/?room=live", wait_until="domcontentloaded")
    await page.locator("[data-generation-phase=idle]").wait_for()
    bundle = await page.locator('script[type=module][src]').first.get_attribute("src")
    print(f"Testing frontend bundle {bundle}", flush=True)
    await page.evaluate("""async data => {const img=new Image(); img.src='data:image/webp;base64,'+data;
        await img.decode(); studioProbe.image=img;}""", base64.b64encode(WEARER.read_bytes()).decode())
    await page.get_by_role("button", name="Start live session", exact=True).click()
    await page.get_by_role("dialog").get_by_role("checkbox").check()
    await page.get_by_role("button", name="Continue to camera").click()
    await page.wait_for_function("studioProbe.ready && studioProbe.sentFrames.length && studioProbe.inputBytes > 0")


async def begin_observation(page, hold_decode=False):
    await page.evaluate("""held=>{dropProbe.events=[];dropProbe.holdDecode=held;
        dropProbe.release=null;dropProbe.result=null;dropProbe.responseAt=dropProbe.decodeAt=null;}""", hold_decode)


async def read_observation(page, previous_look=None):
    """Return only timings, geometry and media counts, never personal images."""
    await page.wait_for_function("""previous=>{const el=document.querySelector('.gm-generated');
        return el && el.dataset.lookId!==previous && !document.querySelector('.gm-flight');}""", arg=previous_look)
    record = await page.evaluate("({events:dropProbe.events,decodedAt:dropProbe.decodeAt,responseAt:dropProbe.responseAt})")
    rows = record["events"]
    pending = [r for r in rows if r["phase"] == "pending"]
    committed = next(r for r in rows if r["look"] and r["look"] != previous_look)
    assert pending and not any(r["cursors"] for r in pending), "Cursor appeared while waiting for the model."
    assert committed["visible"] and committed["decoded"], "The mirror did not adopt the predecoded image."
    assert record["responseAt"] <= record["decodedAt"] <= committed["t"]
    assert all(r["look"] == previous_look for r in rows if r["phase"] in ("pending", "placing"))
    moving = [r for r in rows if r["cursors"]]
    if moving:
        assert moving[0]["t"] >= record["decodedAt"]
    return {
        "look": committed["look"], "pendingMs": record["responseAt"] - pending[0]["t"],
        "decodeToDropMs": committed["t"] - record["decodedAt"], "decodedNode": committed["decoded"],
        "pendingFrames": pending[-1]["frames"] - pending[0]["frames"],
        "pendingPcmBytes": pending[-1]["mic"] - pending[0]["mic"],
        "cursorSamples": len(moving), "first": moving[0] if moving else None,
        "committed": committed, "moving": moving,
    }


def inspect_motion(result):
    moving = result["moving"]
    placed = result["committed"]
    assert moving and any(row["t"] < placed["t"] for row in moving)
    direction = [(r, c) for r in moving for c in r["cursors"] if c["role"] == "Direction"]
    assert direction, "No visible delivery cursor."
    assert any(r["t"] >= placed["t"] and c["opacity"] < 0.95 for r, c in direction), "Missing fade after drop."
    finalists = [c for r, c in direction if r["t"] == placed["t"]]
    assert finalists, "The delivery cursor must still occupy the drop point at commit."
    assert any(c["phase"] == "drop" for c in finalists)
    assert not any(c["phase"] == "drop" for r, c in direction if r["t"] < placed["t"])
    x, y, w, h = placed["stage"]
    assert all(x <= c["p"][0] <= x+w and y <= c["p"][1] <= y+h for c in finalists)
    actual = next(c["p"] for c in finalists if c["phase"] == "drop")
    assert math.dist(actual[:2], [x + w * .53, y + h * .67]) <= 3, "Drop missed the mirror anchor."
    assert max(math.dist(direction[0][1]["p"][:2], c["p"][:2]) for _, c in direction) > 50


class Fixture:
    def __init__(self):
        self.calls = []
        self.latency = 0.35
        self.outcomes = deque()
        self.hold = None

    async def socket(self, socket):
        def receive(frame):
            if not isinstance(frame, str):
                return
            if json.loads(frame).get("type") == "start":
                socket.send(json.dumps({"type": "ready", "model": "controlled", "resume": "controlled"}))
                socket.send(json.dumps({"type": "mirror_access", "token": "local-fixture"}))
        socket.on_message(receive)

    async def image(self, route):
        mode = route.request.post_data_json["mode"]
        self.calls.append(mode)
        outcome = self.outcomes.popleft() if self.outcomes else 200
        color = ("#DAA860", "#779ABE", "#C193A2")[len(self.calls) % 3]
        data = io.BytesIO()
        Image.new("RGB", (80, 100), color).save(data, "PNG")
        payload = {"model": "controlled", "latencyMs": int(self.latency * 1000),
                   "image": "data:image/png;base64," + base64.b64encode(data.getvalue()).decode()}
        await asyncio.sleep(self.latency)
        if self.hold is not None:
            await self.hold.wait()
        if outcome == "unreadable":
            payload["image"] = "data:image/png;base64,bm90IGFuIGltYWdl"
            await route.fulfill(json=payload)
        elif outcome != 200:
            await route.fulfill(status=outcome, json={"detail": f"Controlled failure {outcome}."})
        else:
            await route.fulfill(json=payload)


async def describe(page, text, *, wait=True):
    await page.get_by_role("button", name="Add a garment", exact=True).click()
    dialog = page.get_by_role("dialog")
    await dialog.get_by_role("button", name="Describe", exact=True).click()
    await dialog.get_by_role("textbox").fill(text)
    await dialog.get_by_role("button", name="Generate reference", exact=True).click()
    if wait:
        await expect(dialog).not_to_be_visible()


async def run(channel):
    with static_origin() as origin:
        async with async_playwright() as p:
            browser = await p.chromium.launch(channel=channel, args=ARGS)
            context = await browser.new_context(permissions=["camera", "microphone"],
                                                viewport={"width":1440,"height":1000})
            page = await context.new_page()
            fixture = Fixture()
            await page.route_web_socket("**/ws/live", fixture.socket)
            await page.route("**/api/mirror/generate", fixture.image)
            await page.route("**/api/live/status", lambda route: route.fulfill(json={"available": True}))
            try:
                await prepare(page, origin)
                cards = page.locator("[data-ref-id]")
                await begin_observation(page, hold_decode=True)
                await cards.nth(0).click()
                await page.wait_for_function("!!dropProbe.release")
                await cards.nth(0).click()
                await page.wait_for_timeout(300)
                assert fixture.calls == ["try_on"], "Repeat selection started a duplicate request."
                await expect(page.locator("[data-generation-phase=pending]")).to_be_visible()
                await expect(page.locator(".gm-flight,.gm-generated")).to_have_count(0)
                await page.evaluate("dropProbe.release()")
                report = await read_observation(page)
                inspect_motion(report)
                prior = report["look"]
                print("Decoded result committed while the direction cursor occupied the mirror, followed by its fade.")

                # Ignore late delivery from an explicitly cancelled request.
                fixture.latency = 1
                async with page.expect_request("**/api/mirror/generate"):
                    await cards.nth(1).click()
                await page.get_by_role("button", name="Cancel generation").click()
                await page.wait_for_timeout(1250)
                await expect(page.locator(".gm-generated")).to_have_attribute("data-look-id", prior)
                await expect(page.locator(".gm-history button")).to_have_count(1)

                # Cancelling after predecode, while the delivery is travelling, must not commit.
                await begin_observation(page)
                await cards.nth(1).click()
                await page.locator("[data-generation-phase=placing]").wait_for()
                await page.get_by_role("button", name="Cancel generation").click()
                await expect(page.locator(".gm-flight")).to_have_count(0)
                await page.wait_for_timeout(1800)
                await expect(page.locator(".gm-history button")).to_have_count(1)
                await expect(page.locator(".gm-generated")).to_have_attribute("data-look-id", prior)

                # A new card supersedes an image that completed on the network but is still decoding.
                await begin_observation(page, hold_decode=True)
                await cards.nth(1).click()
                await page.wait_for_function("!!dropProbe.release")
                await page.evaluate("dropProbe.releaseOld=dropProbe.release; dropProbe.holdDecode=false")
                await cards.nth(2).click()
                await page.evaluate("dropProbe.releaseOld()")
                await page.wait_for_function("document.querySelectorAll('.gm-history button').length===2")
                await page.wait_for_function("!document.querySelector('.gm-flight')")
                assert await page.locator(".gm-history button").count() == 2
                winning_name = await cards.nth(2).locator("b").inner_text()
                await expect(page.locator(".gm-history button").first).to_contain_text(winning_name)
                prior = await page.locator(".gm-generated").get_attribute("data-look-id")
                await page.emulate_media(reduced_motion="reduce")
                await begin_observation(page)
                await cards.nth(0).click()
                reduced = await read_observation(page, prior)
                assert reduced["decodeToDropMs"] < 250, reduced["decodeToDropMs"]
                anchors = {c["role"]: c["p"][:2] for c in reduced["committed"]["cursors"]}
                for row in reduced["moving"]:
                    for cursor in row["cursors"]:
                        if cursor["opacity"] > 0:
                            assert math.dist(cursor["p"][:2], anchors[cursor["role"]]) < 3, cursor
                print("Pending cancellation, supersession, and reduced motion passed.")

                # Server errors and failed decoding must leave the last good look intact.
                fixture.latency = .25
                prior = reduced["look"]
                for outcome, message in [(429, "429"), (503, "503"), ("unreadable", "could not be opened")]:
                    await begin_observation(page)
                    before = len(fixture.calls)
                    fixture.outcomes.append(outcome)
                    await cards.nth(1).click()
                    await expect(page.locator(".gm-notice")).to_contain_text(message)
                    await expect(page.locator("[data-generation-phase=idle]")).to_be_visible()
                    assert len(fixture.calls) == before + 1
                    rows = await page.evaluate("dropProbe.events")
                    assert any(r["phase"] == "pending" for r in rows)
                    assert all(not r["cursors"] and r["look"] == prior for r in rows)
                    await expect(page.locator(".gm-history button")).to_have_count(3)
                # An admission conflict precedes inference. Its one successful retry reveals once.
                await begin_observation(page)
                before = len(fixture.calls)
                fixture.outcomes.extend([409, 200])
                await cards.nth(1).click()
                retried = await read_observation(page, prior)
                assert len(fixture.calls) == before + 2
                assert retried["decodedNode"]
                await expect(page.locator(".gm-history button")).to_have_count(4)
                print("HTTP 429/503 and undecodable images kept the mirror intact; 409 retried and revealed once.")

                # Close the composer while its reference is pending. A card click must leave
                # this request alive, and its returned image must become the selected reference.
                initial_cards = await cards.count()
                count = len(fixture.calls)
                fixture.hold = asyncio.Event()
                async with page.expect_request("**/api/mirror/generate"):
                    await describe(page, "A moss green cropped corduroy jacket", wait=False)
                await page.get_by_role("dialog").get_by_role("button", name="Close dialog").click()
                await cards.nth(0).click()
                await expect(page.locator(".gm-notice")).to_contain_text("garment reference is being created")
                await expect(page.locator("[data-generation-phase=pending]")).to_be_visible()
                fixture.hold.set()
                await expect(cards).to_have_count(initial_cards + 1)
                await expect(cards.first).to_have_attribute("aria-pressed", "true")
                assert fixture.calls[count:] == ["reference"]
                count = len(fixture.calls)
                await describe(page, "  a moss green   cropped corduroy jacket  ")
                assert len(fixture.calls) == count, "A repeated reference made another image call."
                print("Pending reference survived card selection and was reused without an additional image call.")
            finally:
                await browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--channel", default="msedge")
    asyncio.run(run(parser.parse_args().channel))
