import { createRoot } from "react-dom/client";

const route = new URLSearchParams(location.search).get("room");
const demo = route === "demo" || (!route && location.hash === "#fitting-room");
const room = demo || route === "live";
const page = demo ? import("./demo/OfflineMirror") : room ? import("./ui/Mirror") : import("./orbit/OrbitPage");
if (room) {
  document.title = demo ? "CHROMA — Offline fitting room" : "CHROMA — The fitting room";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#f5f0e7");
}
void page.then(({ default: Page }) => createRoot(document.getElementById("root")!).render(<Page />));
