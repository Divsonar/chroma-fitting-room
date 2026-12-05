"""Opt-in live Google image regression using the public sample shirt and synthetic wearer.

Requires Playwright and Chromium. This opens one billable Live session, generates
one garment reference, then tries it on. Supply an external speech directory with
newgarment.wav saying: "Create a moss green cropped corduroy jacket with brass
buttons for my wardrobe. Just create the garment reference."

    python tests/generative_wardrobe_journey.py https://YOUR-SERVICE --speech-dir /path/to/wavs
"""

import argparse
import base64
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "frontend/public/samples/burgundy-check-shirt.jpg"
WEARER = ROOT / "frontend/src/ui/assets/ar-wearer.webp"


def encoded(path):
    return base64.b64encode(path.read_bytes()).decode("ascii")


def image_response(mode):
    def matches(response):
        request = response.request
        return (response.url.endswith("/api/mirror/generate") and request.method == "POST"
                and request.post_data_json.get("mode") == mode)
    return matches


def is_description(frame):
    return isinstance(frame, str) and json.loads(frame).get("type") == "mirror_reference_result"


def check(origin, speech_dir, channel):
    voice = encoded(speech_dir / "newgarment.wav")
    wearer = encoded(WEARER)
    reference_actions = []

    def observe_frame(frame):
        if not isinstance(frame, str):
            return
        event = json.loads(frame)
        if event.get("type") == "mirror_action" and event["action"]["kind"] == "reference":
            reference_actions.append(event["action"]["instruction"])

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel=channel, args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
                                   "--autoplay-policy=no-user-gesture-required", "--mute-audio"],
        )
        context = browser.new_context(permissions=["camera", "microphone"], viewport={"width": 1440, "height": 900})
        page = context.new_page()
        page.set_default_timeout(20_000)
        page.add_init_script(path=ROOT / "tests/studio_media.js")
        page_errors = []
        page.on("pageerror", lambda _: page_errors.append(True))
        end = page.get_by_role("button", name="End", exact=True)
        try:
            page.goto(origin.rstrip("/") + "/?room=live", wait_until="domcontentloaded")
            cards = page.locator("[data-ref-id]")
            cards.first.wait_for()
            initial = cards.count()
            assert page.evaluate("studioProbe.permissionCalls") == 0
            page.evaluate("""async photo => {
                const image = new Image(); image.src = 'data:image/webp;base64,' + photo;
                await image.decode(); studioProbe.image = image;
            }""", wearer)
            page.get_by_role("button", name="Start live session", exact=True).click()
            with page.expect_websocket(lambda socket: socket.url.endswith("/ws/live")) as connection:
                page.get_by_role("button", name="Continue to camera", exact=True).click()
            socket = connection.value
            socket.on("framereceived", observe_frame)
            page.wait_for_function("studioProbe.ready === 1 && studioProbe.sentFrames.length > 0")

            page.get_by_role("button", name="Add a garment", exact=True).click()
            dialog = page.get_by_role("dialog")
            dialog.locator("input[type=file]").set_input_files(SAMPLE)
            dialog.get_by_role("checkbox").check()
            with socket.expect_event("framereceived", predicate=is_description, timeout=40_000) as described:
                dialog.get_by_role("button", name="Add and identify garment", exact=True).click()
            item = json.loads(described.value)["description"]
            attributes = {field: item[field] for field in ("name", "category", "color", "pattern", "silhouette")}
            expect(cards).to_have_count(initial + 1)
            uploaded = page.locator("[data-ref-id][aria-pressed=true]")
            uploaded_id = uploaded.get_attribute("data-ref-id")
            assert uploaded_id == item["id"] and all(attributes.values())
            assert any(word in attributes["pattern"].lower() for word in ("check", "gingham", "plaid"))
            dossier = page.locator(".gm-dossier")
            for field in ("name", "category", "color", "pattern", "silhouette"):
                expect(dossier).to_contain_text(attributes[field])

            page.wait_for_function("studioProbe.nativeBytes > 5000 && performance.now() - studioProbe.lastOutput > 950")
            with page.expect_response(image_response("reference"), timeout=110_000) as reference:
                page.evaluate("wav => studioProbe.say(wav)", voice)
            assert reference.value.ok, f"Reference generation returned HTTP {reference.value.status}."
            generated_image = reference.value.json()
            assert generated_image["model"] == "gemini-nano-banana-2.1"
            assert any("corduroy" in instruction.lower() for instruction in reference_actions)
            expect(cards).to_have_count(initial + 2)
            selected = page.locator("[data-ref-id][aria-pressed=true]")
            generated_id = selected.get_attribute("data-ref-id")
            assert generated_id and generated_id != uploaded_id
            generated = page.locator(f'[data-ref-id="{generated_id}"]')
            assert generated.locator("img").get_attribute("src") == generated_image["image"]
            page.locator(f'[data-ref-id="{uploaded_id}"]').click()
            generated.click()
            expect(generated).to_have_attribute("aria-pressed", "true")

            with page.expect_response(image_response("try_on"), timeout=100_000) as try_on:
                page.get_by_role("button", name="Try on", exact=True).click()
            assert try_on.value.ok, f"Try-on returned HTTP {try_on.value.status}."
            fitted = try_on.value.json()
            assert fitted["model"] == "virtual-try-on-001"
            page.get_by_role("button", name="Refine this look", exact=True).wait_for()
            assert page.locator(".gm-history img").first.get_attribute("src") == fitted["image"]
            assert page.evaluate("studioProbe.nativeBytes > 0 && studioProbe.inputBytes > 0")
            assert not page_errors
            print(json.dumps({"uploaded": attributes, "referenceMs": generated_image["latencyMs"],
                              "tryOnMs": fitted["latencyMs"], "liveModel": page.evaluate("studioProbe.model")}))
        finally:
            try:
                if end.is_visible():
                    end.click()
                    page.wait_for_function("studioProbe.tracks.every(track => track.readyState === 'ended')")
            finally:
                context.close()
                browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("url", help="Cloud Run service origin")
    parser.add_argument("--speech-dir", required=True, type=Path, help="Directory containing newgarment.wav")
    parser.add_argument("--channel", default="chromium", help="Playwright Chromium channel (e.g. msedge)")
    arguments = parser.parse_args()
    check(arguments.url, arguments.speech_dir, arguments.channel)
