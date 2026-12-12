# Run CHROMA with Google providers

Use your own project, network and server-side credentials for this mode. The submission used the Gemini Developer API for Live and Application Default Credentials (ADC) for Vertex image inference. The archive exercises the offline workflow and the unconfigured Live gate. Current provider access, quota and latency depend on your account. The original deployment measurements are available in the [submitted README](https://github.com/Divsonar/chroma-fitting-room/blob/v4.0.0/README.md).

| Capability | Model in this revision | Access required |
| --- | --- | --- |
| Native audio/video and function calls | `gemini-4-live` | A Developer API key with access to this exact Live model. Alternatively choose `GEMINI_PROVIDER=vertex`, set a project and a supported Live location, and configure ADC with prediction access in that location. The archived submission used the Developer API path. |
| Try on an existing garment | `virtual-try-on-001` | Vertex AI in `asia-southeast1`, a billing-enabled project, prediction permissions and quota. |
| Generate a garment reference or edit an outfit | `gemini-nano-banana-2.1` | Vertex AI’s `global` endpoint using ADC and a supported project with capacity. |
| Optional bounded A/B decision | `gemini-decision-1` | Gemini Developer API access for the separately configured Decisions key. Disabled by default. |

These IDs and image locations are explicit in the source. Verify your account’s model access and quotas before starting a paid session. Provider availability can change after an event. A configuration check is local and does not validate keys with Google. [Live API](https://ai.google.dev/gemini-api/docs/live) · [Virtual Try-On](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/vto/virtual-try-on-001) · [Gemini image generation](https://ai.google.dev/gemini-api/docs/image-generation) · [Decisions codelab](https://codelabs.developers.google.com/getting-started-with-gemini-decisions-api)

## Local server with your credentials

Install CPython **3.14.7** and Bun **1.4.4**. The pinned native dependencies have wheels for Windows x64, Linux x64 and ARM64, and Apple Silicon. On an Intel Mac use Docker Desktop's Linux image. Create a virtual environment and a private settings file from the repo root.

| Shell | Create and activate the environment | Copy the example |
| --- | --- | --- |
| macOS or Linux shell | `python3.14 -m venv .venv` then `. .venv/bin/activate` | `cp .env.example .env` |
| Windows PowerShell | `py -3.14 -m venv .venv` then `.\.venv\Scripts\Activate.ps1` | `Copy-Item .env.example .env` |

Set `GEMINI_API_KEY` in the ignored `.env` file for Developer Live. For image generation also set `GOOGLE_CLOUD_PROJECT` and obtain ADC for that project, for example with `gcloud auth application-default login`. Use a principal with `aiplatform.endpoints.predict` and the applicable quota-project permissions. For the optional Decisions integration set `CHROMA_ENABLE_DECISIONS=true` and `GEMINI_DECISIONS_API_KEY` only when access has been granted. An empty settings file intentionally leads to the setup page. Never commit credentials. [Google ADC setup](https://cloud.google.com/docs/authentication/provide-credentials-adc)

```sh
python -m pip install --only-binary=:all: --require-hashes -r requirements.txt
cd frontend
bun install --frozen-lockfile
bun --bun run build
cd ..
python -m uvicorn backend.main:app --env-file .env --host 127.0.0.1 --port 8080 --no-access-log --ws-max-size 524288 --ws-max-queue 4
```

Stop the offline Compose instance first if it occupies port 8080. Open the [local Live studio](http://127.0.0.1:8080/?room=live), start a session and review the media consent. Use loopback locally or HTTPS for a remote host. A missing Developer API key gives a setup message before camera or microphone access. A rejected credential, unsupported model or exhausted quota surfaces as a Live or image error. The code keeps the selected provider and model explicit.

For Live under Docker, build with `docker build -t chroma-live .`. Supply a private `.env` file to the container. For image predictions with user ADC on macOS or Linux, the following command mounts the local ADC file read-only. The non-root runtime user must be able to read the mounted file. On Windows use the full path to your own ADC file under `%APPDATA%\gcloud` for `src`. Developer Live audio alone can run without the mount and `GOOGLE_APPLICATION_CREDENTIALS` option.

```sh
docker run --rm -p 127.0.0.1:8080:8080 --env-file .env --mount "type=bind,src=$HOME/.config/gcloud/application_default_credentials.json,dst=/run/chroma-adc.json,readonly" -e GOOGLE_APPLICATION_CREDENTIALS=/run/chroma-adc.json chroma-live
```

## Limits and data handling

By default the server admits three simultaneous Live sessions, allows 12 starts per ten minutes and closes sessions after eight minutes. A short-lived session capability authorizes image requests. The app permits one in-flight image request per session, two per instance, six dispatches per session and 24 per rolling hour. Canceled upstream work can still consume quota. Counters are in memory. For the historical single-instance deployment, use one server worker. The deployment helper remains an optional operator tool. Running the quickstart or verifier performs no deployment. [Runtime settings](../.env.example) · [Cloud Run WebSockets](https://docs.cloud.google.com/run/docs/triggering/websockets)

Media indicators show when camera frames or microphone audio are sent to Google. Fittings require approval or enabled hands-free capture. The relay handles media in memory, and completed image responses carry `private, no-store`. For voice, the session uses sliding-window compression, resumption and native barge-in. For the optional 3D room, face and pose tracking run in the browser. Google’s applicable data terms cover media sent in Live mode.
