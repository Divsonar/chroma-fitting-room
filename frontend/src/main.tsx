import { createRoot } from "react-dom/client";

const room = new URLSearchParams(location.search).get("room") === "live" || location.hash === "#fitting-room";
const page = room ? import("./ui/Mirror") : import("./orbit/OrbitPage");
if (room) {
  document.title = "CHROMA — The fitting room";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#f5f0e7");
}
void page.then(({ default: Page }) => createRoot(document.getElementById("root")!).render(<Page />));
