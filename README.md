![CHROMA — Speak your style into existence. Built at JustBuildLah · Gemini 4 · Google Cloud. A blue Saturn is orbited by glasses, a hat, a silver hoop and a tailored blazer.](docs/assets/banner.png)

# CHROMA

**Speak your style into existence.** Ask for an outfit, see a photograph of yourself wearing it, then change your mind aloud. CHROMA keeps the camera and native Gemini conversation open while the image develops. A generated look appears beside a live view of the wearer.

[Open the generative mirror](https://chroma-fitting-room-191432811171.asia-southeast1.run.app/?room=live) · [Watch the demo](https://github.com/Divsonar/chroma-fitting-room/releases/download/v4.0.0/chroma-generative-mirror.mp4) · [Explore the Style Orbit](https://chroma-fitting-room-191432811171.asia-southeast1.run.app/) · [Judge notes](docs/submission.md)

![Before-and-after divider, live camera inset and both generated dinner looks on the public Cloud Run service, using a synthetic wearer](docs/generative-studio.jpg)

## Try a fitting

1. Choose **Start live session**, review the media notice and allow the camera and microphone. Frame your upper body in even light. Enable hands-free snapshots to authorize captures when you ask for a fitting. You can also approve each capture individually.
2. Say **“I’m going to a formal dinner. Try the midnight blazer on me.”** The stylists can select from the prepared wardrobe, use a garment photo you upload, or create a reference from a description such as **“A cream oversized linen blazer with dark buttons.”**
3. Inspect the labeled generated still. Switch to **Before & after** and move the divider to see the change against the original capture. The separate live view lets you keep speaking and moving.
4. Save the first look as A. Say **“Make that blazer ivory linen with dark buttons.”** Save the second result as B and ask which better suits the evening. The lookbook lets you revisit results during the session.

## What runs where

| Component | Implementation |
| --- | --- |
| Conversation | The browser sends mic PCM and selected JPEG camera frames to the FastAPI WebSocket relay. The Gemini Developer API runs `gemini-4-live` and returns native 24 kHz audio, captions and structured tool calls. The relay supports interruption, sliding-window compression and session resumption. |
| Styling team | Color, Form, Fit and Direction are roles coordinated through the Live session. A cursor follows an actual wardrobe action, frame check or image request. The browser confirms outcomes and supplies the current wardrobe and look IDs. |
| Garment try-on | Application Default Credentials authorize `virtual-try-on-001` on Vertex AI in Singapore. One consented person image and one garment reference produce a photo preview. |
| Described clothing and edits | Vertex AI runs `gemini-nano-banana-2.1` at the global endpoint. A description can become a wardrobe reference. An image-conditioned edit can change the garment’s color, cut or combination. |
| A/B | A requested comparison supplies both session looks as labeled evidence. Gemini Live discusses the result. The optional Decisions integration uses `gemini-decision-1` through the Developer API with separately configured access. |
| Hosting | One Cloud Run container in `asia-southeast1` serves the React app, image endpoints and Live WebSocket. Pulled credentials stay on the server. |

The generative mirror keeps one HTTP image job separate from the browser’s Live socket. A short-lived bearer authorizes image requests only during an admitted Live session. The existing eight-minute session deadline and session-start limits apply. The server allows two simultaneous image jobs across the instance, one per session, six dispatched jobs per session and 24 per rolling hour by default. Reconnecting preserves the session allowance. In-memory hourly counters reset when the instance restarts. Google quotas and available capacity still apply.

Google documents the Singapore Virtual Try-On endpoint as supporting standard pay-as-you-go capacity. Both the dedicated try-on model and the Gemini image model returned images in this hackathon project. [Virtual Try-On model](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/vto/virtual-try-on-001) · [Virtual Try-On request schema](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/capabilities/generate-virtual-try-on-images) · [Gemini image editing](https://ai.google.dev/gemini-api/docs/image-generation) · [Gemini Live tools](https://ai.google.dev/gemini-api/docs/live-tools)

## Garments and privacy

The four prepared references are original synthetic studio photographs. They depict a midnight navy worsted blazer, pale blue poplin shirt, tobacco canvas chore jacket and ivory ribbed crewneck. The shared art direction was a full, front-facing garment on a neutral seamless background with soft daylight, clear seams and no wearer or branding. The built-in image-generation tool prepared these catalog assets during development. User-requested garment references and all try-ons run on the Google models above. [Reference images](frontend/public/references) · [Catalog and garment descriptions](shared/generative-catalog.json)

The media indicator shows what is being transmitted. Mute and camera controls stop the corresponding Live input. A fitting submits a still only on an authorized action. Generated previews include the capture time. The backend processes media in memory, excludes payloads from application logs and returns private, non-cacheable image responses. The browser can cancel a request and discards superseded results. A Google request already dispatched can count toward quota even if the browser cancels it. Ending a session releases the media tracks.

Lighting, occlusion and framing can change the result. In the submission film, both blazers leave the wearer and setting recognizable but change the visible charcoal underlayer to white. Image edits can also change facial or garment details. Real sizing, fabric feel, drape and product fidelity need an in-person fitting. Google’s API data terms apply to submitted media. [Gemini API terms](https://ai.google.dev/gemini-api/terms) · [Google Cloud service terms](https://cloud.google.com/terms/service-terms)

## Run locally

Use Python 3.14, Bun 1.4.4 and an existing Google Cloud project with the required model access. The backend needs a server-side Gemini Live key and ADC with the `aiplatform.endpoints.predict` permission on the image project.

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
gcloud auth application-default login
```

On Windows, activate the environment with `.\.venv\Scripts\Activate.ps1`. Set `GEMINI_API_KEY` and `GOOGLE_CLOUD_PROJECT` in the local environment file. Enable Decisions only if the project has access and supply its server-side credential. Build and start the app from the repository root.

```sh
cd frontend
bun install --frozen-lockfile
bun --bun run build
cd ..
python -m uvicorn backend.main:app --env-file .env --host 127.0.0.1 --port 8080 --no-access-log --ws-max-size 524288 --ws-max-queue 4
```

Open the [local fitting room](http://127.0.0.1:8080/?room=live). The Vite development server proxies both `/api` and `/ws` to the backend on port 8080.

## Deploy and test

The included deployment script checks the supplied project number, uses the existing build and runtime service accounts, and configures Cloud Run with zero minimum instances, one maximum instance, concurrency eight and a ten-minute request timeout. Keep one instance and one ASGI worker for the in-memory Live tickets, image capabilities and limits. The runtime needs access to the specified Secret Manager secret and a custom role containing only `aiplatform.endpoints.predict` for image requests. The existing builder uses Cloud Run Builder. [Cloud Run identity](https://docs.cloud.google.com/run/docs/securing/service-identity) · [WebSocket hosting](https://docs.cloud.google.com/run/docs/triggering/websockets)

```sh
python -m scripts.deploy --project "$PROJECT_ID" --project-number "$PROJECT_NUMBER" --secret "$LIVE_SECRET_VERSION"
python -m unittest discover -s tests
bun test tests
```

Pass `--decisions-secret "$DECISIONS_SECRET_VERSION"` when that integration is enabled. Secret arguments are Secret Manager references, such as `name:version`. Browser and provider journeys that use a live project are opt-in. Offline suites exercise the relay, session access and image endpoint without spending model quota.

## Verification

The test wearer and shopper voice were synthetic. The deployed tests exercised the browser permission flow, media tracks, native Gemini audio, real Google image responses and actual wardrobe controls.

![Three real Cloud Run responses showing a generated emerald blazer, the synthetic wearer in the blazer, and a navy refinement](docs/generative-sequence.jpg)

| Check | Observed result |
| --- | --- |
| Upload and garment interpretation | Gemini identified the supplied burgundy-and-white gingham, checked pattern and long-sleeved button-down silhouette. The wardrobe retained the original uploaded image. |
| Create and wear a new garment | A spoken request produced a moss-green cropped corduroy jacket with brass buttons. The generated reference took 18.3 seconds. Selecting it again and fitting it to a new frame took 7.4 seconds. Camera and microphone packets continued during both calls. |
| Arbitrary combination | On an empty look history, a fresh camera still and a description produced a sage cardigan and knotted ochre neckerchief in 16.1 seconds. The global Gemini image model used the submitted portrait without a garment template. |
| Talk while a tool is pending | With an image-action receipt deliberately held open, the same native session answered a new spoken question about gold accents and navy. The probe received 263,040 bytes of native PCM before releasing the receipt. |
| Spoken comparison criteria | With the two dinner looks and the explicit preference for a darker, more traditional outfit, Gemini Decisions selected the navy blazer with 93.62% confidence. The final board arrived in 2.75 seconds and native speech began 0.59 seconds later. These figures describe that single recorded test. |
| Authorization and media handling | An unauthorized caller received HTTP 401 before the session and after it ended. Successful image responses used `private, no-store`. The browser released both media tracks on end. |
| Error handling | Offline tests exercised unsupported inputs, provider quota failures, cancellation, old results arriving late, a reconnect during an active job, dark frames and denied camera permission. |

The final build passed 75 Python tests and 19 Bun tests. The A/B regression verifies that a new comparison criterion reaches both Gemini Decisions and the spoken comparison, even when the wearer keeps the same two photos. Desktop and mobile browser checks covered the independent live thumbnail, comparison divider, camera permissions, undo and viewport overflow. The original 3D room also passed its scripted-peer permission, interruption and session-resumption journey.

The filmed consultation ran for 185 seconds on one WebSocket on the public URL, with 177 camera frames, 5,957,120 input PCM bytes and 1,858,088 native output bytes. Camera and microphone input continued during the 11.9-second navy blazer fitting and the 12.6-second ivory edit. Gemini Decisions chose navy for a darker, more traditional dinner look at 78% confidence. The wearer interrupted the spoken explanation and restored the navy look by voice. The 2-minute 12-second submission film shows the fitting at its original speed and ends before the idle portion of the connection test.

[Mobile fitting room before camera consent](docs/generative-mobile.jpg)

To reproduce the optional deployed wardrobe journey, install Playwright and a Chromium browser. Supply an external shopper WAV named `newgarment.wav` requesting a new jacket. This opt-in test consumes one reference generation and one try-on. [Browser test and exact inputs](tests/generative_wardrobe_journey.py)

```sh
python tests/generative_wardrobe_journey.py https://YOUR-SERVICE.run.app --speech-dir /path/to/wavs
```

## Style Orbit and the 3D studio

The homepage features the original blue orbital sculpture, eight procedural accessories and the repaired ecru cap. The earlier local 3D wardrobe is available from the session guide. [Style Orbit](https://chroma-fitting-room-191432811171.asia-southeast1.run.app/) · [Optional 3D studio](https://chroma-fitting-room-191432811171.asia-southeast1.run.app/?room=live&studio=3d) · [3D architecture and prior verification](https://github.com/Divsonar/chroma-fitting-room/blob/5041e8795459aea775cebe0f46a5e894862d856c/README.md) · [MIT license](LICENSE)
