import { useEffect, useRef, useState } from "react";
import { Aperture, Icon } from "../ui/Icons";
import poster from "./assets/orbit-fallback.webp";
import { finishes } from "./palette";
import "./orbit.css";

const roomURL = "/?room=demo";
const pages = [
  { id: "style-orbit", name: "The Style Orbit" },
  { id: "see", name: "See yourself differently" },
  { id: "compare", name: "Compare in the moment" },
  { id: "harmony", name: "Find your harmony" },
  { id: "enter", name: "The fitting room" },
] as const;
const palette = [
  ["Pearl", finishes.pearl], ["Ice", finishes.ice], ["Cornflower", finishes.cornflower],
  ["Cobalt", finishes.cobalt], ["Navy", finishes.navy],
] as const;

function EnterRoom() {
  return <a className="orbit-enter" href={roomURL}>Try the offline demo <Icon name="arrow" size={18}/></a>;
}

function OrbitMark() {
  return <svg width="23" height="18" viewBox="0 0 26 20" fill="none" aria-hidden="true">
    <circle cx="13" cy="10" r="5.3" stroke="currentColor"/>
    <ellipse cx="13" cy="10" rx="12" ry="3.4" transform="rotate(-26 13 10)" stroke="currentColor"/>
  </svg>;
}

function ChapterCopy({ index }: { index: number }) {
  switch (index) {
    case 0: return <>
      <p className="orbit-kicker"><OrbitMark/> The Style Orbit</p>
      <h1>Find what<br/>feels like <em>you.</em></h1>
      <p className="orbit-sr">A pearl-blue sphere is encircled by sunglasses, spectacles, two hats, a scarf, earrings, a handbag and a watch.</p>
      <p className="orbit-deck">A personal stylist that sees, listens and helps you discover your style in real time.</p>
      <EnterRoom/>
    </>;
    case 1: return <>
      <p className="orbit-kicker"><span>01</span> Live styling</p>
      <h2>See yourself<br/><em>differently.</em></h2>
      <p className="orbit-deck">Hold a frame up to the mirror. Gemini sees it with you and talks through the shape, finish and fit with your outfit.</p>
      <div className="orbit-quote"><Icon name="audio" size={23}/><q>How does this pair work?</q></div>
    </>;
    case 2: return <>
      <p className="orbit-kicker"><span>02</span> Look memory</p>
      <h2>Compare in<br/><em>the moment.</em></h2>
      <p className="orbit-deck">Save the first look by voice, then try the second. Both stay in view while you choose a favorite or change the occasion.</p>
      <div className="orbit-quote"><Icon name="compare" size={21}/><q>Remember this as option A.</q></div>
    </>;
    case 3: return <>
      <p className="orbit-kicker"><span>03</span> Color notes</p>
      <h2>Find your<br/><em>harmony.</em></h2>
      <p className="orbit-deck">Start with one color you love. In the fitting room, see which neutrals and accents bring the two looks together.</p>
      <ul className="orbit-swatches" aria-label="Colors of the sculpture">{palette.map(([name, color]) =>
        <li key={name} title={name + " · " + color}><i style={{ backgroundColor: color }}/><span>{name}</span></li>)}</ul>
    </>;
    default: return <>
      <p className="orbit-kicker"><OrbitMark/> The fitting room</p>
      <h2>Try it<br/><em>on.</em></h2>
      <p className="orbit-deck">Bring two pieces you’re choosing between. Your stylist is ready when you are.</p>
      <EnterRoom/>
    </>;
  }
}

export default function OrbitPage() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const story = useRef<HTMLElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"loading" | "live" | "fallback">("loading");
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);

  useEffect(() => {
    let disposed = false;
    let release: (() => void) | undefined;
    const boot = requestAnimationFrame(() => {
      void import("./scene").then(({ mountOrbit }) => {
        if (!disposed && canvas.current) release = mountOrbit(canvas.current, {
          onReady: () => { if (!disposed) setMode("live"); },
          onError: () => { if (!disposed) setMode("fallback"); },
        });
      }).catch(() => { if (!disposed) setMode("fallback"); });
    });
    return () => { disposed = true; cancelAnimationFrame(boot); release?.(); };
  }, []);

  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPaused(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.orbitPaused = String(paused);
    window.dispatchEvent(new Event("chroma:orbit-motion"));
    return () => { delete document.documentElement.dataset.orbitPaused; };
  }, [paused]);

  useEffect(() => {
    const sections = Array.from(story.current?.querySelectorAll<HTMLElement>(".orbit-page") ?? []);
    let pending = 0;
    function update() {
      pending = 0;
      const center = innerHeight / 2;
      let nearest = 0;
      let min = Infinity;
      sections.forEach((section, i) => {
        const rect = section.getBoundingClientRect();
        const offset = Math.abs(rect.top + rect.height / 2 - center) / Math.max(rect.height, innerHeight);
        if (offset < min) { nearest = i; min = offset; }
        section.style.setProperty("--copy-opacity", String(Math.max(0, Math.min(1, (0.68 - offset) / 0.44))));
      });
      setIndex(nearest);
    }
    const request = () => { if (!pending) pending = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request);
    return () => { cancelAnimationFrame(pending); window.removeEventListener("scroll", request); window.removeEventListener("resize", request); };
  }, []);

  useEffect(() => {
    const show = (event: Event) => {
      const tip = tooltip.current;
      if (!tip) return;
      const item = (event as CustomEvent<{name: string; material: string; x: number; y: number} | null>).detail;
      tip.hidden = !item;
      if (item) {
        tip.children[0].textContent = item.name;
        tip.children[1].textContent = item.material;
        tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 10, item.x + 15)) + "px";
        tip.style.top = Math.max(8, Math.min(innerHeight - tip.offsetHeight - 12, item.y + 18)) + "px";
      }
    };
    window.addEventListener("chroma:orbit-piece", show);
    return () => window.removeEventListener("chroma:orbit-piece", show);
  }, []);

  const next = pages[(index + 1) % pages.length];
  return <div className="orbit-home" data-renderer={mode}>
    <a className="orbit-skip" href={roomURL}>Skip to fitting room</a>
    <div className="orbit-stage" aria-hidden="true">
      {mode !== "live" ? <img className="orbit-poster" src={poster} alt="" decoding="async"/> : null}
      <canvas ref={canvas} className="orbit-gl"/>
    </div>
    <header className="orbit-header">
      <a className="orbit-wordmark" href="#style-orbit" aria-label="Chroma home"><Aperture size={29}/>CHROMA</a>
      <nav aria-label="Main navigation"><a href={roomURL}>Offline demo</a><a href="/?room=live">Live studio <Icon name="diagonal" size={12}/></a></nav>
      <span className="orbit-credit"><Icon name="audio" size={16}/> Powered by <b>Gemini</b></span>
    </header>
    <main className="orbit-story" ref={story}>
      {pages.map((page, i) => <section key={page.id} id={page.id} aria-label={page.name} className="orbit-page">
        <div className="orbit-copy"><ChapterCopy index={i}/></div>
      </section>)}
    </main>
    <footer className="orbit-controls">
      <a className="orbit-scroll" href={"#" + next.id}>
        <span className={"orbit-round " + (index === 4 ? "up" : "")}><Icon name="arrow" size={15}/></span>
        {index === 4 ? "Back to start" : index === 0 ? "Scroll to explore" : "Next chapter"}
      </a>
      <nav className="orbit-index" aria-label="Explore chapters">
        <span aria-hidden="true">0{index + 1}</span>
        {pages.map((page, i) => <a key={page.id} href={"#" + page.id} aria-label={page.name}
          aria-current={index === i ? "step" : undefined}><i/></a>)}
        <span aria-hidden="true">05</span>
      </nav>
      {mode === "live" ? <button type="button" className="orbit-motion" aria-label={paused ? "Resume orbit motion" : "Pause orbit motion"} aria-pressed={paused} onClick={() => setPaused(value => !value)}>
        <span className="orbit-round"><svg viewBox="0 0 14 14" width="13" height="13" fill="currentColor" aria-hidden="true">
          {paused ? <path d="M4 2.4 11 7l-7 4.6z"/> : <path d="M3.2 2.6h2.3v8.8H3.2zm5.3 0h2.3v8.8H8.5z"/>}
        </svg></span><span>{paused ? "Resume motion" : "Pause motion"}</span>
      </button> : null}
    </footer>
    <div className="orbit-tooltip" ref={tooltip} hidden aria-hidden="true"><strong/><span/></div>
  </div>;
}
