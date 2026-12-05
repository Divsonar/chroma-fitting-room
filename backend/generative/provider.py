"""Google image inference with inline, in-memory media and runtime ADC."""

import asyncio
import base64
import binascii
import io
import os
from dataclasses import dataclass

import httpx
from google import genai
from google.auth.exceptions import GoogleAuthError
from google.genai import errors, types
from PIL import Image, ImageOps, UnidentifiedImageError


VTO_MODEL = "virtual-try-on-001"
IMAGE_MODEL = "gemini-nano-banana-2.1"
VTO_REGION = "asia-southeast1"
IMAGE_REGION = "global"
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_BODY_BYTES = 2 * ((MAX_IMAGE_BYTES + 2) // 3 * 4) + 4000
MAX_PIXELS = 8_000_000
MODES = {"try_on", "reference", "edit"}


class ImageFailure(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


@dataclass(frozen=True)
class ImageJob:
    mode: str
    description: str
    person: bytes | None
    garment: bytes | None


def _clean_photo(url: str) -> bytes:
    if not isinstance(url, str):
        raise ImageFailure(422, "Choose a JPEG or PNG image.")
    header, separator, data = url.partition(",")
    formats = {"data:image/jpeg;base64": "JPEG", "data:image/png;base64": "PNG"}
    if not separator or header not in formats:
        raise ImageFailure(422, "Choose a JPEG or PNG image.")
    if len(data) > ((MAX_IMAGE_BYTES + 2) // 3) * 4:
        raise ImageFailure(413, "Crop the photo or choose an image smaller than 5 MB.")
    try:
        raw = base64.b64decode(data, validate=True)
        if len(raw) > MAX_IMAGE_BYTES:
            raise ImageFailure(413, "Crop the photo or choose an image smaller than 5 MB.")
        with Image.open(io.BytesIO(raw), formats=[formats[header]]) as source:
            w, h = source.size
            if min(w, h) < 48 or w * h > MAX_PIXELS:
                raise ImageFailure(422, "Use a clear photo between 48 pixels per side and 8 megapixels.")
            if getattr(source, "n_frames", 1) != 1:
                raise ImageFailure(422, "Choose a single still photo.")
            source.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
            image = ImageOps.exif_transpose(source).convert("RGBA")
            result = Image.new("RGB", image.size, "#f6f3ea")
            result.paste(image, mask=image.getchannel("A"))
            output = io.BytesIO()
            result.save(output, format="JPEG", quality=90)
            return output.getvalue()
    except (UnidentifiedImageError, ValueError, OSError, binascii.Error, Image.DecompressionBombError):
        raise ImageFailure(422, "That photo could not be opened. Choose a clear JPEG or PNG.") from None


def prepare_job(body: object) -> ImageJob:
    if not isinstance(body, dict) or body.keys() - {"mode", "person", "garment", "description"}:
        raise ImageFailure(422, "Use a supported mirror image request.")
    mode = body.get("mode")
    if not isinstance(mode, str) or mode not in MODES:
        raise ImageFailure(422, "Choose try-on, a garment reference, or an edit.")
    description = body.get("description", "")
    if not isinstance(description, str) or len(description) > 600:
        raise ImageFailure(422, "Describe the garment or change in 600 characters or fewer.")
    description = description.strip()
    person, garment = body.get("person"), body.get("garment")
    if mode == "try_on" and (not person or not garment):
        raise ImageFailure(422, "Choose a person photo and one garment to try on.")
    if mode == "reference" and (person is not None or garment is not None):
        raise ImageFailure(422, "Describe the new garment without attaching a photo.")
    if mode == "edit" and not (person or garment):
        raise ImageFailure(422, "Choose the look or garment you want to edit.")
    if mode != "try_on" and not description:
        raise ImageFailure(422, "Describe the garment or the change you want.")
    return ImageJob(mode, description, _clean_photo(person) if person is not None else None,
                    _clean_photo(garment) if garment is not None else None)


def _client(region: str):
    project = os.getenv("GOOGLE_CLOUD_PROJECT")
    if not project:
        raise ImageFailure(503, "The host needs to configure the Google Cloud image project.")
    return genai.Client(
        vertexai=True, project=project, location=region,
        http_options=types.HttpOptions(api_version="v1", timeout=70_000,
                                       retry_options=types.HttpRetryOptions(attempts=1)),
    )


def _edit_prompt(job: ImageJob) -> str:
    if job.mode == "reference":
        task = ("Create a realistic product photograph of one garment or accessory from the shopper's "
                "description. Show the complete item clearly on a plain neutral studio background, "
                "with its fabric, cut and color visible. No person, lettering or collage.")
    elif job.person:
        task = ("Edit the clothes or accessories in this fitting-room portrait. Preserve the original "
                "person's face, skin tone, proportions, pose, framing, lighting and background. "
                "Make only the requested wardrobe change. Keep the wearer fully clothed. "
                "If a second image is supplied, use that garment's cut, texture and details.")
    else:
        task = ("Edit the garment in the supplied product photo. Preserve the cut, material, details "
                "and background unless the shopper requests changes to those garment features. "
                "Show one finished garment reference without a person.")
    return task + "\nReturn one image. Shopper's garment request: " + job.description


def _native_image(raw: bytes | None) -> str:
    if not raw:
        raise ImageFailure(422, "Google could not return an image. Try a clearer garment or a different styling request.")
    if len(raw) > 10 * 1024 * 1024:
        raise ImageFailure(502, "Google returned an oversized image. Try a simpler garment reference.")
    try:
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as image:
            mime = Image.MIME[image.format]
            if image.width * image.height > 16_000_000:
                raise ValueError
            image.verify()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise ImageFailure(502, "Google returned an unreadable image. Please try again.") from None
    return f"data:{mime};base64," + base64.b64encode(raw).decode("ascii")


async def generate(job: ImageJob) -> tuple[str, str]:
    is_try_on = job.mode == "try_on"
    model = VTO_MODEL if is_try_on else IMAGE_MODEL
    try:
        # Scope the clients to this request. Cancelling the coroutine closes the
        # active network stream, including when the wearer leaves the session.
        client = _client(VTO_REGION if is_try_on else IMAGE_REGION)
        try:
            async with client.aio as api:
                if is_try_on:
                    result = await api.models.recontext_image(
                        model=model,
                        source=types.RecontextImageSource(
                            person_image=types.Image(image_bytes=job.person),
                            product_images=[types.ProductImage(product_image=types.Image(image_bytes=job.garment))],
                        ),
                        config=types.RecontextImageConfig(number_of_images=1, output_mime_type="image/jpeg"),
                    )
                    first = next(iter(result.generated_images or []), None)
                    raw = first.image.image_bytes if first and first.image else None
                else:
                    parts = [types.Part.from_text(text=_edit_prompt(job))]
                    for photo in (job.person, job.garment):
                        if photo:
                            parts.append(types.Part.from_bytes(data=photo, mime_type="image/jpeg"))
                    result = await api.models.generate_content(
                        model=model, contents=types.Content(role="user", parts=parts),
                        config=types.GenerateContentConfig(response_modalities=["IMAGE"]),
                    )
                    raw = next((p.inline_data.data for c in result.candidates or []
                                if c.content for p in c.content.parts or []
                                if not p.thought and p.inline_data and p.inline_data.data), None)
        finally:
            client.close()
    except errors.APIError as exc:
        if exc.code == 429:
            raise ImageFailure(429, "Google's image service is busy or its quota is reached. Try again later.") from None
        if exc.code in (401, 403, 404):
            raise ImageFailure(503, "This Google image model is unavailable to the host project.") from None
        if exc.code in (400, 422):
            raise ImageFailure(422, "Google could not process that styling request. Try a clear, fully clothed photo and one visible garment.") from None
        raise ImageFailure(502, "Google's image service could not finish this look. Please try again.") from None
    except (TimeoutError, httpx.TimeoutException):
        raise ImageFailure(504, "The image took too long to generate. Please try again.") from None
    except GoogleAuthError:
        raise ImageFailure(503, "The host needs to reconnect its Google Cloud image permissions.") from None
    except httpx.HTTPError:
        raise ImageFailure(502, "The Google image connection was interrupted. Please try again.") from None
    return await asyncio.to_thread(_native_image, raw), model
