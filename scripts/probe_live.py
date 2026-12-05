"""Open an actual Live session and require a native PCM audio reply."""

import argparse
import asyncio
import os
import re
import subprocess
from array import array
from contextlib import suppress

from google import genai
from google.genai import types
from google.oauth2.credentials import Credentials

from backend.live.provider import MODEL, live_config


async def probe(args):
    cli_env = {**os.environ, "CLOUDSDK_CORE_DISABLE_FILE_LOGGING": "True"}
    if args.provider == "vertex":
        credentials = None
        if args.cli_credentials:
            token = subprocess.check_output(
                [args.gcloud, "auth", "print-access-token"], text=True, env=cli_env
            ).strip()
            credentials = Credentials(token, quota_project_id=args.project)
        client = genai.Client(vertexai=True, credentials=credentials, project=args.project, location=args.location)
    else:
        if args.secret:
            key = subprocess.check_output([
                args.gcloud, "secrets", "versions", "access", "latest",
                "--secret", args.secret, "--project", args.project
            ], text=True, env=cli_env).strip()
        else:
            key = os.environ["GEMINI_API_KEY"]
        client = genai.Client(vertexai=False, api_key=key, http_options=types.HttpOptions(
            api_version="v1beta", base_url="https://generativelanguage.googleapis.com"
        ))
    try:
        async with asyncio.timeout(35):
            async with client.aio.live.connect(model=MODEL, config=live_config()) as session:
                await session.send_client_content(turns=types.Content(
                    role="user", parts=[types.Part(text="Say hello in one short sentence.")]
                ), turn_complete=True)
                audio_bytes = 0
                peak = 0
                async for msg in session.receive():
                    if msg.server_content and msg.server_content.model_turn:
                        for part in msg.server_content.model_turn.parts or []:
                            blob = part.inline_data
                            if blob and blob.data and (blob.mime_type or "").startswith("audio/pcm"):
                                audio_bytes += len(blob.data)
                                peak = max(peak, max((abs(v) for v in array("h", blob.data)), default=0))
                                if audio_bytes >= 12_000 and peak > 128:
                                    print(f"{MODEL} replied via {args.provider}: {audio_bytes} bytes, {blob.mime_type}, peak {peak}")
                                    return
                raise RuntimeError("Turn ended without native audio")
    finally:
        with suppress(Exception):
            await client.aio.aclose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=["vertex", "developer"], required=True)
    parser.add_argument("--project", required=True)
    parser.add_argument("--location", default="us-central1")
    parser.add_argument("--secret", help="Secret Manager key name for the Developer API")
    parser.add_argument("--cli-credentials", action="store_true", help="Use the signed-in CLI identity for the Vertex probe")
    parser.add_argument("--gcloud", default="gcloud")
    options = parser.parse_args()
    try:
        asyncio.run(probe(options))
    except Exception as exc:
        # Never dump client objects, headers or credentials.
        close = getattr(exc, "rcvd", None)
        detail = getattr(close, "reason", "") or getattr(exc, "message", "")
        if not detail and isinstance(getattr(exc, "details", None), str):
            detail = exc.details
        code = getattr(close, "code", None) or getattr(exc, "code", None) or type(exc).__name__
        response = getattr(exc, "response", None)
        if response is not None and hasattr(response, "status_code"):
            code = response.status_code
            body = getattr(response, "body", b"")
            if isinstance(body, (bytes, bytearray)):
                detail = body.decode(errors="replace") or detail
        detail = re.sub(r"(?:AQ\.|AIza|ya29\.)[\w.\-]+", "[redacted]", str(detail or type(exc).__name__))
        print(f"Live probe failed ({code}): {detail[:900]}")
        raise SystemExit(1)
