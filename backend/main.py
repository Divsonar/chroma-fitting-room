from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from backend.generative.router import router as image_router
from backend.live.router import router
from backend.live.provider import configuration_error


app = FastAPI(title="CHROMA", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)
app.include_router(image_router)


@app.middleware("http")
async def browser_permissions(request: Request, call_next):
    response = await call_next(request)
    response.headers["Permissions-Policy"] = "camera=(self), microphone=(self), geolocation=()"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    return response


@app.get("/api/health")
async def health():
    return {"service": "chroma", "status": "ok"}


@app.get("/api/live/status")
async def live_status():
    error = configuration_error()
    return {"available": error is None, "message": error or "Live provider settings are present."}


dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True), name="mirror")
