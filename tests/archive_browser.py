"""Smoke-test the built archive against a running unconfigured Chroma server.

    python -m playwright install chromium
    python -m tests.archive_browser --origin http://127.0.0.1:8080

Only the server under test may be contacted. No credentials or media devices
are required. Pass --channel msedge or --executable-path to use another Chromium.
"""
import argparse
import json
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import expect, sync_playwright


def authority(url):
    parsed = urlsplit(url)
    return parsed.scheme, parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80)


def image_paths(container):
    return container.locator("img").evaluate_all(
        "images=>images.filter(i=>i.complete&&i.naturalWidth>0).map(i=>new URL(i.currentSrc).pathname)"
    )


PROBE = """
const probe = window.archiveProbe = {media: [], travel: [], paths: [], previousPhase: '', frame: 0};
probe.observe = (path, hold) => {
  probe.travel=[]; probe.paths=[]; probe.previousPhase='';
  probe.look={path, hold, pendingFrames:0, premature:false};
};
const decode = HTMLImageElement.prototype.decode;
HTMLImageElement.prototype.decode = async function(...args) {
  await decode.apply(this, args);
  const look=probe.look;
  if (!look || new URL(this.src).pathname!==look.path) return;
  look.photo=this;
  if (look.hold) await new Promise(resolve=>{look.release=resolve;});
  look.released=true;
};
if (window.MediaDevices) {
  for (const name of ['getUserMedia', 'getDisplayMedia', 'enumerateDevices']) {
    if (!(name in MediaDevices.prototype)) continue;
    Object.defineProperty(MediaDevices.prototype, name, {configurable:true, value() {
      archiveProbe.media.push(name);
      return Promise.reject(new DOMException('No devices in the archive smoke test', 'NotAllowedError'));
    }});
  }
}
document.addEventListener('DOMContentLoaded', () => {
  function sampleDrop() {
    const look=probe.look;
    if (!look) return;
    const cursor=document.querySelector('.gm-flight[data-action-cursor="Direction"]');
    const img=document.querySelector('.gm-generated .demo-photo img');
    if (!look.released && (document.querySelector('.gm-flight') || img)) look.premature=true;
    if (cursor?.dataset.phase==='drop' && +getComputedStyle(cursor).opacity>0 && !look.drop) {
      look.drop=probe.frame;
    }
    if (img && !look.reveal && img.complete && img.naturalWidth && img.getBoundingClientRect().width>0) {
      look.reveal=probe.frame;
      look.sameNode=look.photo===img;
    }
  }
  new MutationObserver(sampleDrop).observe(document.body,{subtree:true,childList:true,attributes:true,
    attributeFilter:['data-phase','data-generation-phase','data-look-id']});
  const watch = () => {
    probe.frame++;
    sampleDrop();
    const phase = document.querySelector('[data-generation-phase]')?.dataset.generationPhase;
    if (phase==='pending' && probe.look && !probe.look.released) probe.look.pendingFrames++;
    if (phase && phase !== archiveProbe.previousPhase) {
      archiveProbe.paths.push(phase);
      archiveProbe.previousPhase = phase;
    }
    for (const cursor of document.querySelectorAll('.gm-flight[data-action-cursor]')) {
      if (getComputedStyle(cursor).opacity === '0') continue;
      const box = cursor.getBoundingClientRect();
      archiveProbe.travel.push({role:cursor.dataset.actionCursor, x:box.x, y:box.y});
    }
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
});
"""


def hold_result(page, path):
    page.evaluate("path=>archiveProbe.observe(path,true)", path)
    page.get_by_role("button", name="Replay try-on", exact=True).click()
    page.wait_for_function("archiveProbe.look.release && archiveProbe.look.pendingFrames >= 3")
    expect(page.locator("[data-generation-phase=pending]")).to_be_visible()
    expect(page.locator(".gm-flight,.gm-generated")).to_have_count(0)
    assert not page.evaluate("archiveProbe.look.premature")


def exercise_divider(slider, overlay):
    expect(slider).to_be_visible()
    slider.focus()
    for key, endpoint in (("Home", "0"), ("End", "100")):
        slider.press(key)
        assert slider.input_value() == endpoint
        expect(overlay).to_have_css("clip-path", f"inset(0px 0px 0px {endpoint}%)")


def run(origin, channel, executable):
    target = authority(origin)
    external, api, sockets, errors, media = [], [], [], [], []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=channel, executable_path=executable, headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 970}, service_workers="block",
                                      reduced_motion="no-preference", permissions=[])
        context.add_init_script(PROBE)

        def network(route):
            url = route.request.url
            if authority(url) != target:
                external.append(urlsplit(url).hostname)
                route.abort()
                return
            if urlsplit(url).path.startswith("/api/"):
                api.append((route.request.method, urlsplit(url).path))
            route.continue_()

        def refuse_socket(socket):
            sockets.append(urlsplit(socket.url).path)
            socket.close(code=1000)

        context.route("**/*", network)
        context.route_web_socket("**/*", refuse_socket)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_default_timeout(12_000)
        try:
            page.goto(origin, wait_until="domcontentloaded")
            demo_link = page.get_by_role("link", name="Try the offline demo", exact=True).first
            expect(demo_link).to_be_visible()
            media.extend(page.evaluate("archiveProbe.media"))
            with page.expect_response(lambda response: urlsplit(response.url).path == "/demo/manifest.json") as loaded:
                demo_link.click()
            manifest = loaded.value.json()
            expect(page.locator("[data-offline-demo]")).to_be_visible()
            assert len(manifest["items"]) >= 2
            assert "room=demo" in page.url
            cards = page.locator("[data-ref-id]")
            expect(cards).to_have_count(len(manifest["items"]))
            for item in manifest["items"]:
                src = page.locator(f'[data-ref-id="{item["id"]}"] img').get_attribute("src")
                assert urlsplit(urljoin(origin, src)).path == item["image"]
            original = manifest["original"]
            mirror = page.locator('[data-cursor-target="mirror-image"]')
            expect(mirror.locator(f'img[src="{original}"]').first).to_be_visible()

            first, second = manifest["items"][:2]
            # The underlying browser decode has already succeeded. Releasing the cancelled
            # continuation must leave the original on the mirror without saving a result.
            hold_result(page, first["result"])
            page.get_by_role("button", name="Cancel replay").click()
            page.evaluate("archiveProbe.look.release()")
            page.evaluate("() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))")
            expect(page.locator("[data-generation-phase=idle]")).to_be_visible()
            expect(page.locator(".gm-flight,.gm-generated,[data-history-id]")).to_have_count(0)
            offsets = []
            for slot, item in (("A", first), ("B", second)):
                card = page.get_by_role("button", name="Select " + item["name"], exact=True)
                card.click()
                expect(card).to_have_attribute("aria-pressed", "true")
                hold_result(page, item["result"])
                page.evaluate("archiveProbe.look.release()")
                result = mirror.locator(".gm-generated[data-look-id]")
                expect(result.locator(f'img[src="{item["result"]}"]')).to_be_visible()
                assert item["result"] in image_paths(result)
                expect(page.locator(".gm-flight")).to_have_count(0)
                trace = page.evaluate("({points:archiveProbe.travel, stages:archiveProbe.paths})")
                assert "placing" in trace["stages"], trace["stages"]
                motion = [point for point in trace["points"] if point["role"] == "Direction"]
                assert {"Direction", "Color", "Form", "Fit"} <= {point["role"] for point in trace["points"]}
                assert motion and max(point["x"] for point in motion) - min(point["x"] for point in motion) > 25
                timing = page.evaluate("""()=>{const q=archiveProbe.look;
                    return {drop:q.drop,reveal:q.reveal,adopted:q.sameNode,premature:q.premature};}""")
                assert timing["adopted"] and not timing["premature"], timing
                assert timing["drop"] <= timing["reveal"] <= timing["drop"] + 1, timing
                offsets.append(timing["reveal"] - timing["drop"])
                page.get_by_role("button", name=f"Save as {slot}", exact=True).click()

            page.get_by_role("button", name="Before & after", exact=True).click()
            slider = page.get_by_role("slider", name="Before and after image divider")
            assert {original, second["result"]} <= set(image_paths(mirror))
            exercise_divider(slider, mirror.locator(".demo-photo"))
            page.get_by_role("button", name="Compare A and B", exact=True).click()
            comparison = page.locator(".gm-recommendation")
            expect(comparison).to_be_visible()
            pair_slider = page.get_by_role("slider", name="Look A and B image divider")
            exercise_divider(pair_slider, mirror.locator(".demo-photo"))
            for item in (first, second):
                expect(comparison).to_contain_text(item["name"])
                assert item["result"] in image_paths(mirror)
            for item in manifest["items"][2:]:
                page.get_by_role("button", name="Select " + item["name"], exact=True).click()
                page.get_by_role("button", name="Replay try-on", exact=True).click()
                result = mirror.locator(".gm-generated[data-look-id]")
                expect(result.locator(f'img[src="{item["result"]}"]')).to_be_visible()
                assert item["result"] in image_paths(result)
            expect(page.locator("[data-history-id]")).to_have_count(len(manifest["items"]))
            media.extend(page.evaluate("archiveProbe.media"))
            assert not api, f"Demo tried API endpoints: {api}"

            # The optional live mode must diagnose absent credentials before requesting devices.
            with page.expect_response(lambda response: urlsplit(response.url).path == "/api/live/status") as checked:
                page.get_by_role("link", name="Open live studio").click()
            assert checked.value.ok and checked.value.json()["available"] is False, "Run against an unconfigured server."
            expect(page.get_by_text("GEMINI_API_KEY", exact=False).first).to_be_visible()
            media.extend(page.evaluate("archiveProbe.media"))
            assert api == [("GET", "/api/live/status")], api
            assert not external and not sockets and not media and not errors, (external, sockets, media, errors)
            print(json.dumps({"result": "passed", "wardrobe": len(manifest["items"]),
                              "displayed": [item["id"] for item in manifest["items"]], "compared": [first["id"], second["id"]],
                              "externalRequests": len(external), "websockets": len(sockets), "mediaRequests": len(media),
                              "demoApiCalls": 0, "unconfiguredLive": True, "dropToRevealFrames": offsets}))
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--origin", default="http://127.0.0.1:8080")
    browser = cli.add_mutually_exclusive_group()
    browser.add_argument("--channel", help="Installed Chromium distribution, for example msedge or chrome.")
    browser.add_argument("--executable-path", help="Path to a compatible Chromium executable.")
    args = cli.parse_args()
    run(args.origin.rstrip("/") + "/", args.channel, args.executable_path)
