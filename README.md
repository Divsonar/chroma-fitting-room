![CHROMA — Speak your style into existence. A blue Saturn is orbited by eyewear, jewellery and a tailored blazer.](docs/assets/banner.png)

# CHROMA

**Speak your style into existence.** CHROMA was built for people who change their minds while getting dressed. In the original fitting room, a shopper could ask Gemini for a dinner look, interrupt with a different preference, and compare photographs of both outfits. This archive lets you walk through that fitting on your own computer using a synthetic wearer and recorded results. [Watch the original submission film · 2 min 12 sec](https://github.com/Divsonar/chroma-fitting-room/releases/download/v4.0.0/chroma-generative-mirror.mp4)

**JustBuildLah · Technical Developers · Best Use of Gemini Audio**

The submission is tagged `v4.0.0` at `a5c1c93dacd2500c9444523d9c9876c3ef3d1b97`. The release, film, and contemporaneous judge notes identify that revision. The README banner, synchronized cursor reveal, and offline replay came later. [Original release](https://github.com/Divsonar/chroma-fitting-room/releases/tag/v4.0.0) · [Submitted judge notes](https://github.com/Divsonar/chroma-fitting-room/blob/v4.0.0/docs/submission.md) · [Original architecture and provider test results](https://github.com/Divsonar/chroma-fitting-room/blob/v4.0.0/README.md)

## Run the offline fitting room

Install Docker with Compose v2 or newer. On Windows, use Docker Desktop in Linux-container mode. From the repository root, run one command.

```sh
docker compose up --build
```

Open [Style Orbit](http://127.0.0.1:8080/) and choose **Try the offline demo**, or [go directly to the fitting room](http://127.0.0.1:8080/?room=demo). The first build downloads public dependencies and base images. Once built, the service works with the internet disconnected. There is no account, API key, camera, microphone or voice track in the replay. Press Ctrl+C to stop it. To restart offline, run `docker compose up --no-build --pull never`.

1. Select **Midnight blazer** and choose **Replay try-on**. Color, Form, Fit and Direction move after the local result decodes. The look appears when Direction drops it on the mirror.
2. Choose **Before & after** and drag the divider across the synthetic wearer. **Save as A** keeps that result.
3. Pick **Emerald linen blazer** or **Burgundy check shirt**, replay the fitting, and **Save as B**. Choose **Compare A and B** to inspect the two recorded looks, swatches and prepared styling notes.

The waveform and spoken interaction in the submission film came from the original Live session. The offline room replays three fixed fittings and keeps its lookbook in the current tab. Refreshing starts a new session. Included images can change details such as the visible shirt under a blazer. A preview cannot establish physical fit, color under other lighting, or fabric drape. [Fixture provenance](frontend/public/demo/README.md)

![The original generative mirror with the before/after divider and two saved looks on a synthetic wearer.](docs/generative-studio.jpg)

## Run the real integration

The opt-in studio at `/?room=live` uses the original FastAPI WebSocket relay, native Gemini audio, and separately authorized image requests. The historical 3D studio is under `/?room=live&studio=3d`. Both check the local server configuration before opening camera or microphone consent. The default demo has no dependency on the submitted Cloud Run URL. [Live setup, regions, quotas and privacy](docs/live-mode.md)

| Path | Where it runs | Input and output |
| --- | --- | --- |
| Style Orbit and offline fitting | Browser and local static assets | Three bundled garment references, one fictional wearer, three recorded outputs, local A/B controls and cursor choreography |
| Native conversation | Browser → FastAPI → Gemini Live | 16 kHz microphone PCM, JPEG camera frames up to 1 FPS, native 24 kHz audio, interruption and structured actions |
| Fitting and refinement | FastAPI → Vertex AI | A consented still and a garment reference or description produce a labeled image |
| Comparisons | Live session, optionally Gemini Decisions | Saved A/B evidence and the shopper’s stated preference |

## Verify the archive

With Docker running and Python 3.10+ available for the standard-library verification driver, run the following from the repository root. On Windows, `py -3` also works in place of `python`.

```sh
python scripts/verify_archive.py
```

The verifier builds the runtime and test images, runs the Python and Bun suites, and drives Chromium through the production UI with browser and server sharing a loopback-only Docker network namespace. It checks the cursor reveal, both dividers, missing Live credentials and attempted external requests. GitHub Actions runs the same verification. [Dependency and archive verification](docs/archive.md) · [CI](.github/workflows/)

## License and original materials

CHROMA’s code is MIT licensed. The repository includes the original garment assets, local fonts, model bundles and upstream notices. The five original release films remain available on GitHub. [MIT license](LICENSE) · [MediaPipe model sources and notices](frontend/public/tracking/README.md) · [Three.js license](frontend/public/licenses/three.txt) · [Instrument Serif license](frontend/src/ui/assets/InstrumentSerif-LICENSE.txt) · [Release history](https://github.com/Divsonar/chroma-fitting-room/releases)
