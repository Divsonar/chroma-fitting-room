// Browser observations for the generative result handoff. Values stay in this tab.
(() => {
  const q = window.dropProbe = { events: [], decoded: new WeakSet(), holdDecode: false };
  const box = (tag) => {
    const rect = tag.getBoundingClientRect();
    return [rect.x, rect.y, rect.width, rect.height].map(Math.round);
  };
  const sample = () => {
    const phase = document.querySelector('[data-generation-phase]')?.dataset.generationPhase;
    if (!phase) return;
    const cursors = [...document.querySelectorAll('.gm-flight[data-action-cursor]')];
    const look = document.querySelector('.gm-generated');
    const img = look?.querySelector('img[alt^="Generated look"]');
    const stage = document.querySelector('[data-cursor-target="mirror-image"]');
    const event = { t: Math.round(performance.now()), phase, look: look?.dataset.lookId || null,
      decoded: !!img && q.decoded.has(img), visible: !!img && img.complete && img.naturalWidth > 0,
      cursors: cursors.map(el => ({role: el.dataset.actionCursor, phase: el.dataset.phase,
        p: box(el), opacity: +getComputedStyle(el).opacity})),
      stage: stage && box(stage),
      frames: window.studioProbe?.sentFrames.length, mic: window.studioProbe?.inputBytes,
      native: window.studioProbe?.nativeBytes };
    const last = q.events.at(-1);
    if (!last || event.phase !== last.phase || event.look !== last.look || event.cursors.length ||
        last.cursors.length || event.t - last.t > 250) q.events.push(event);
  };
  const parse = Response.prototype.json;
  Response.prototype.json = async function(...args) {
    const data = await parse.apply(this, args);
    if (this.url.endsWith('/api/mirror/generate') && typeof data.image === 'string') {
      q.result = data.image;
      q.responseAt = Math.round(performance.now());
    }
    return data;
  };
  const decode = HTMLImageElement.prototype.decode;
  HTMLImageElement.prototype.decode = async function(...args) {
    await decode.apply(this, args);
    if (!q.result || this.src !== q.result) return;
    if (q.holdDecode) await new Promise(resolve => { q.release = resolve; });
    q.decoded.add(this);
    q.decodeAt = Math.round(performance.now());
  };
  const frame = () => { sample(); requestAnimationFrame(frame); };
  window.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(sample).observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['data-generation-phase', 'data-look-id'] });
    requestAnimationFrame(frame);
  });
})();
