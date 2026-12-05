"""Offline checks for bounded Google image inputs, provider wire types and HTTP cancellation."""

import asyncio
import base64
import io
import unittest
from collections import deque
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
from fastapi import FastAPI
from google.genai import errors, types
from PIL import Image

from backend import generative_access
from backend.generative import provider
from backend.generative.router import _while_connected, router
from starlette.requests import ClientDisconnect


def jpeg():
    data = io.BytesIO()
    photo = Image.new("RGB", (96, 80), "navy")
    exif = Image.Exif()
    exif[0x010E] = "private test caption"
    photo.save(data, "JPEG", exif=exif)
    return data.getvalue()


def as_url(data):
    return "data:image/jpeg;base64," + base64.b64encode(data).decode()


class GoogleImages(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.starts = patch.object(generative_access, "_starts", deque())
        self.starts.start()
        self.raw = jpeg()
        self.photo = as_url(self.raw)
        self.app = FastAPI()
        self.app.include_router(router)
        self.http = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://mirror")
        self.token = generative_access.start_access()
        self.headers = {"Authorization": "Bearer " + self.token}

    async def asyncTearDown(self):
        generative_access.end_access(self.token)
        self.starts.stop()
        await self.http.aclose()

    def test_images_require_real_decodable_stills_and_strip_metadata(self):
        job = provider.prepare_job({"mode": "try_on", "person": self.photo, "garment": self.photo})
        self.assertNotIn(b"private test caption", job.person)
        self.assertEqual(Image.open(io.BytesIO(job.garment)).size, (96, 80))
        for body in (
            {"mode":"try_on", "person":self.photo}, {"mode":"reference", "description":" "},
            {"mode":"edit","description":"green"}, {"mode":"reference","description":"blue","person":self.photo},
            {"mode":"try_on","person":"https://example.org/photo","garment":self.photo},
            {"mode":"try_on","person":as_url(b"invalid"),"garment":self.photo},
            {"mode":"reference","description":"x" * 601}, {"mode":[]},
        ):
            with self.subTest(keys=list(body)), self.assertRaises(provider.ImageFailure):
                provider.prepare_job(body)

    async def test_dedicated_try_on_uses_one_model_one_person_and_one_garment(self):
        job = provider.prepare_job({"mode":"try_on","person":self.photo,"garment":self.photo})
        client = MagicMock()
        api = client.aio.__aenter__.return_value
        api.models.recontext_image = AsyncMock(return_value=types.RecontextImageResponse(
            generated_images=[types.GeneratedImage(image=types.Image(image_bytes=self.raw))]))
        with patch.object(provider, "_client", return_value=client) as make:
            image, model = await provider.generate(job)
        make.assert_called_once_with("asia-southeast1")
        kwargs = api.models.recontext_image.await_args.kwargs
        self.assertEqual(kwargs["source"].person_image.image_bytes, job.person)
        self.assertEqual(kwargs["source"].product_images[0].product_image.image_bytes, job.garment)
        self.assertEqual(kwargs["config"].number_of_images, 1)
        self.assertEqual(kwargs["model"], model)
        self.assertEqual(model, "virtual-try-on-001")
        self.assertEqual(image, self.photo)
        client.close.assert_called_once()

    async def test_reference_and_edit_use_native_image_parts(self):
        for body, expected_images in (
            ({"mode":"reference","description":"navy linen jacket"}, 0),
            ({"mode":"edit","description":"teal","garment":self.photo}, 1),
            ({"mode":"edit","description":"muted teal","person":self.photo,"garment":self.photo}, 2),
        ):
            with self.subTest(images=expected_images):
                client = MagicMock()
                response = types.GenerateContentResponse(candidates=[types.Candidate(content=types.Content(
                    parts=[types.Part.from_bytes(data=self.raw,mime_type="image/jpeg")]))])
                api = client.aio.__aenter__.return_value
                api.models.generate_content = AsyncMock(return_value=response)
                with patch.object(provider, "_client", return_value=client) as make:
                    image, model = await provider.generate(provider.prepare_job(body))
                make.assert_called_once_with("global")
                kwargs = api.models.generate_content.await_args.kwargs
                self.assertEqual(kwargs["model"], "gemini-nano-banana-2.1")
                self.assertEqual(model, kwargs["model"])
                self.assertEqual(image, self.photo)
                self.assertEqual(len(kwargs["contents"].parts), 1 + expected_images)
                self.assertIn(body["description"], kwargs["contents"].parts[0].text)

    async def test_provider_errors_do_not_expose_vendor_messages_or_inputs(self):
        client = MagicMock()
        api = client.aio.__aenter__.return_value
        api.models.generate_content = AsyncMock(side_effect=errors.ClientError(
            403, {"error":{"status":"PERMISSION_DENIED","message":"internal sensitive test detail"}}))
        with patch.object(provider,"_client",return_value=client), self.assertRaises(provider.ImageFailure) as caught:
            await provider.generate(provider.prepare_job({"mode":"reference","description":"jacket"}))
        self.assertEqual(caught.exception.status, 503)
        self.assertNotIn("sensitive", caught.exception.detail)
        client.close.assert_called_once()

    async def test_authentication_body_limits_and_no_store(self):
        with patch.object(provider, "generate", AsyncMock(return_value=(self.photo, provider.IMAGE_MODEL))) as generate:
            url = "/api/mirror/generate"
            body = {"mode":"reference","description":"satin jacket"}
            self.assertEqual((await self.http.post(url,json=body)).status_code, 401)
            self.assertEqual((await self.http.post(url,json=body,headers={
                **self.headers,"Content-Length":str(provider.MAX_BODY_BYTES+1)})).status_code, 413)
            self.assertEqual((await self.http.post(url,json=body,headers={
                **self.headers,"Sec-Fetch-Site":"cross-site"})).status_code, 403)
            invalid = await self.http.post(url,json={"mode":"edit","person":as_url(b"corrupt"),
                                                    "description":"teal"},headers=self.headers)
            self.assertEqual(invalid.status_code, 422)
            self.assertEqual(len(generative_access._starts), 0)
            generate.assert_not_awaited()
            result = await self.http.post(url,json=body,headers=self.headers)
            self.assertEqual(result.status_code, 200)
            self.assertIn("no-store", result.headers["cache-control"])
            self.assertEqual(result.json()["image"], self.photo)
            self.assertEqual(result.json()["model"], provider.IMAGE_MODEL)
            self.assertGreaterEqual(result.json()["latencyMs"], 0)
            self.assertEqual(len(generative_access._starts), 1)

    async def test_live_disconnect_during_upload_cannot_start_inference(self):
        def expired(_body):
            generative_access.end_access(self.token)
            return provider.ImageJob("reference","shirt",None,None)
        with patch.object(provider,"prepare_job",expired), patch.object(provider,"generate",AsyncMock()) as generate:
            response=await self.http.post("/api/mirror/generate",json={"mode":"reference","description":"shirt"},headers=self.headers)
        self.assertEqual(response.status_code,401)
        self.assertEqual(len(generative_access._starts),0)
        generate.assert_not_awaited()

    async def test_disconnect_cancels_pending_request_and_releases_lease(self):
        started, cancelled = asyncio.Event(), asyncio.Event()
        async def generate(_job):
            started.set()
            try:
                await asyncio.Future()
            finally:
                cancelled.set()
        async def receive():
            await started.wait()
            return {"type":"http.disconnect"}
        with patch.object(provider, "generate", generate), self.assertRaises(ClientDisconnect):
            await _while_connected(SimpleNamespace(receive=receive), provider.ImageJob("reference", "hat", None, None))
        self.assertTrue(cancelled.is_set())
        with patch.object(provider, "generate", AsyncMock(side_effect=provider.ImageFailure(429, "Try later."))):
            response = await self.http.post("/api/mirror/generate",json={"mode":"reference","description":"hat"},headers=self.headers)
            self.assertEqual(response.status_code, 429)
        lease = generative_access.acquire_access(self.token)
        generative_access.release_access(lease)
