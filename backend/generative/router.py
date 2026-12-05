"""Authenticated, bounded, in-memory HTTP endpoint for generated mirror images."""

import asyncio
import json
import time

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from starlette.requests import ClientDisconnect

from backend.generative_access import acquire_access, check_access, release_access
from . import provider


router = APIRouter()
_slots = asyncio.Semaphore(2)
_headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}


async def _body(request: Request):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > provider.MAX_BODY_BYTES:
            raise provider.ImageFailure(413, "Choose smaller photos for this look.")
        data.extend(chunk)
    try:
        return json.loads(data)
    except (ValueError, UnicodeError, RecursionError):
        raise provider.ImageFailure(400, "The mirror received an unreadable request.") from None


async def _disconnected(request: Request):
    # Start only after the entire HTTP body has been consumed.
    while (await request.receive())["type"] != "http.disconnect":
        await asyncio.sleep(0)


async def _while_connected(request: Request, job: provider.ImageJob):
    inference = asyncio.create_task(provider.generate(job))
    disconnected = asyncio.create_task(_disconnected(request))
    try:
        done, _ = await asyncio.wait({inference, disconnected}, timeout=75, return_when=asyncio.FIRST_COMPLETED)
        if disconnected in done:
            raise ClientDisconnect
        if inference not in done:
            raise provider.ImageFailure(504, "The image took too long to generate. Please try again.")
        return inference.result()
    finally:
        for task in (inference, disconnected):
            task.cancel()
        await asyncio.gather(inference, disconnected, return_exceptions=True)


@router.post("/api/mirror/generate")
async def generate_image(request: Request):
    auth = request.headers.get("authorization", "")
    scheme, _, token = auth.partition(" ")
    if scheme.lower() != "bearer" or not token or len(token) > 128:
        raise HTTPException(401, "Start a live mirror session before generating an image.", headers=_headers)
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise HTTPException(403, "Open the fitting room to submit an image.", headers=_headers)
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
        raise HTTPException(415, "Send the mirror request as JSON.", headers=_headers)
    length = request.headers.get("content-length")
    if length is not None and (not length.isascii() or not length.isdecimal() or
                               len(length) > 10 or int(length) > provider.MAX_BODY_BYTES):
        raise HTTPException(413, "Choose smaller photos for this look.", headers=_headers)
    check_access(token)
    if _slots.locked():
        raise HTTPException(429, "The fitting room is rendering other looks. Try again shortly.", headers=_headers)
    async with _slots:
        lease = None
        try:
            async with asyncio.timeout(15):
                body = await _body(request)
                job = await asyncio.to_thread(provider.prepare_job, body)
                del body
            # Recheck after upload/decode in case the Live socket ended or
            # another request started. Only a submitted model call uses quota.
            lease = acquire_access(token)
            start = time.monotonic()
            image, model = await _while_connected(request, job)
            return JSONResponse({"image": image, "model": model,
                                 "latencyMs": round((time.monotonic() - start) * 1000)}, headers=_headers)
        except provider.ImageFailure as exc:
            raise HTTPException(exc.status, exc.detail, headers=_headers) from None
        except TimeoutError:
            raise HTTPException(408, "The photo upload timed out. Try a smaller image.", headers=_headers) from None
        except ClientDisconnect:
            return JSONResponse({"detail": "The mirror request was cancelled."}, status_code=499, headers=_headers)
        except HTTPException:
            raise
        except Exception:
            # Never echo upstream messages, URLs, image bytes or raw request
            # data into application errors or Cloud Run logs.
            raise HTTPException(502, "The image service could not finish the request. Try again.", headers=_headers) from None
        finally:
            if lease is not None:
                release_access(lease)
