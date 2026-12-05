# CHROMA

**Find what feels like you.** Try on two real accessories, ask a stylist what changes, and change the occasion mid-conversation. CHROMA keeps the two looks in view while you talk.

[Open the live fitting room](https://chroma-fitting-room-191432811171.asia-southeast1.run.app)

![The CHROMA fitting room on desktop, with an editorial standby image and empty comparison slots](docs/mirror-desktop.png)

## Try the mirror

1. Open the fitting room in a browser with a camera and microphone. Choose **Start live session** and review the consent dialog. For hands-free capture, check **Hands-free snapshots**.
2. Try on the first item. Ask “Which glasses work with this outfit?” and then “Remember this as option A.”
3. Change the item and say “Capture these as B. How do they compare?” The two thumbnails are the frozen references for the comparison. You can also capture each look with its button.
4. Interrupt the spoken answer with “Actually, I'm dressing for a formal dinner.” Check the updated recommendation, color swatches, and lighting note. Use **Save** to keep the snapshots on this browser or **Clear** to remove them.

The standby photograph and sample palette are labeled editorial examples. The public app starts every consultation with browser permission and a new connection to Google. [Mobile view](docs/mirror-mobile.png)

## How it works

```text
Physical camera + microphone
            ↓
React / TypeScript mirror                           User-approved A and B
PCM16 mono at 16 kHz + JPEG at up to 1 fps           in browser memory
            ↓                                               │
            └────────────── same-origin HTTPS/WSS ────────────┘
                                     ↓
                      Cloud Run / FastAPI, Singapore
                        │                       │
                 Gemini Live v1beta       Decisions v1beta
                 gemini-4-live            gemini-decision-1
                        │                       │
               native PCM at 24 kHz       bounded choice and
               plus tool calls            calibrated confidence
                        └───────────┬───────────┘
                          voice, captions, swatches,
                          comparison, occasion
```

**Voice and vision.** An AudioWorklet produces microphone PCM. The browser samples JPEGs from the live video track and sends both through the relay. Gemini generates the voice directly. Web Audio schedules incoming PCM for playback and clears queued speech on an interruption. Optional captions use Gemini’s input and output transcriptions. The model and media formats match Google’s Live documentation. [Gemini 4 Live](https://aistudio.google.com/docs/models/gemini-4-live) · [Live API specifications](https://aistudio.google.com/docs/live-api)

**Visual memory.** Each capture is associated with a named slot. The relay sends the labeled reference images with the comparison and reapplies the user’s occasion and preferences after reconnect. Sliding-window compression, resumption handles and GoAway handling keep the consultation going. Opaque, short-lived resume tickets are local to the Cloud Run process. [Google session management](https://aistudio.google.com/docs/live-api/session-management)

**Styling and decisions.** Live can request a snapshot, record preferences, suggest a palette and compare two looks. With Decisions enabled, CHROMA sends both frozen JPEGs and the wearer’s brief in one request with four questions. The first asks whether A, B, both or insufficient evidence best fits the brief. A score below 0.70 prompts clarification. The other questions ask for a coordinating palette, a base color and an accent. The board shows suggestions that reach 0.60 and labels their source. The hex values represent approximate styling colors. The board can also display labeled samples from the pinned photos and a palette refined by Live. A blocking tool passes the current decision to Live for the spoken explanation. If Decisions is unavailable, Live can give a visual recommendation without a score. [Gemini Decisions API](https://aistudio.google.com/docs/decisions-api) · [Live tool behavior](https://aistudio.google.com/docs/live-api/tools#async-function-calling)

**Google Cloud.** The single container serves the frontend and the Python WebSocket backend in `asia-southeast1`. Both model calls use the Gemini Developer API associated with the hackathon project. An authenticated Vertex request for `gemini-4-live` in `us-central1` was rejected. Google’s launch announcement describes enterprise access as forthcoming. [Google launch announcement](https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-4-live-gemini-4-live-translate/) · [Cloud Run WebSockets](https://docs.cloud.google.com/run/docs/triggering/websockets)

## Run locally

Use Python 3.14 and Bun 1.4.4. A free port on localhost supports browser media permissions. To open the app from a phone, serve it over HTTPS.

```sh
python -m venv .venv
# macOS/Linux
source .venv/bin/activate
# Windows PowerShell
# .\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
cp .env.example .env
```

Add a project-bound Gemini API key to `GEMINI_API_KEY` in the local `.env`. The example keeps Decisions off. To turn it on, set `CHROMA_ENABLE_DECISIONS=true` and configure `GEMINI_DECISIONS_API_KEY` with a Developer API key that can call `gemini-decision-1`.

```sh
cd frontend
bun install --frozen-lockfile
bun --bun run build
cd ..
python -m uvicorn backend.main:app --env-file .env --host 127.0.0.1 --port 8080 --no-access-log --ws-max-size 524288 --ws-max-queue 4
```

Open [the local mirror](http://127.0.0.1:8080). The backend serves the production bundle. For frontend development, leave it running and use `bun run dev` in `frontend/`. The Vite server proxies the same WebSocket route to port 8080.

## Deploy to an existing Google Cloud project

Use an existing billing-enabled project. The examples below use a POSIX shell and require the Google Cloud CLI plus permissions to enable services, manage the named identities, deploy from source and grant access to the application secret. Use a new set of CHROMA resource names in a clean project, or reuse the existing CHROMA resources on redeploy.

```sh
export PROJECT_ID="your-existing-project-id"
export PROJECT_NUMBER="your-existing-project-number"
gcloud auth login
gcloud projects describe "$PROJECT_ID" --format='value(projectId,projectNumber)'
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com iam.googleapis.com secretmanager.googleapis.com apikeys.googleapis.com generativelanguage.googleapis.com --project="$PROJECT_ID"

gcloud iam service-accounts create chroma-runtime --project="$PROJECT_ID"
gcloud iam service-accounts create chroma-build --project="$PROJECT_ID"
gcloud iam service-accounts create chroma-gemini --project="$PROJECT_ID"
gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:chroma-build@$PROJECT_ID.iam.gserviceaccount.com" --role=roles/run.builder

python -m scripts.store_gemini_secret --project "$PROJECT_ID" --key-id chroma-fitting-room-live --secret chroma-fitting-room-live --create-for "chroma-gemini@$PROJECT_ID.iam.gserviceaccount.com"
gcloud secrets add-iam-policy-binding chroma-fitting-room-live --project="$PROJECT_ID" --member="serviceAccount:chroma-runtime@$PROJECT_ID.iam.gserviceaccount.com" --role=roles/secretmanager.secretAccessor
python -m scripts.probe_live --provider developer --project "$PROJECT_ID" --secret chroma-fitting-room-live
python -m scripts.deploy --project "$PROJECT_ID" --project-number "$PROJECT_NUMBER" --secret chroma-fitting-room-live:1 --decisions-secret chroma-fitting-room-live:1
```

The deploy script verifies the project number before changing the service. Omit `--decisions-secret` for Live alone. The runtime identity reads one secret. The Gemini authorization key belongs to a separate role-free identity and is restricted to the Generative Language API. The build identity holds the Cloud Run Builder role. [Google service identity](https://docs.cloud.google.com/run/docs/securing/service-identity) · [Google API key guidance](https://docs.cloud.google.com/docs/authentication/api-keys-best-practices)

The public deployment scales from zero to one instance, allows eight concurrent HTTP requests per instance and three simultaneous Live consultations. A session lasts up to eight minutes, within Cloud Run’s ten-minute request timeout. The relay bounds JPEGs, PCM ingress, new sessions, comparison actions and Decisions calls. These controls bound throughput. Project billing, quotas and model availability still apply.

## Privacy and limits

- The browser shows when it is transmitting. Mute stops microphone packets and the camera control stops frame transmission. Ending the session releases the media tracks.
- CHROMA keeps media in memory and omits request payloads from logs. Saving explicitly keeps the two snapshots in local browser storage. Starting a later session with saved looks sends those references to Google again.
- Google processes live streams and the selected comparison images under the project’s API terms. Session resumption involves upstream session state. [Gemini API terms](https://ai.google.dev/gemini-api/terms)
- Camera exposure, white balance, distance and fabric reflectance affect color estimates. Swatches are approximate. The stylist can request better light, a different angle, or a clearer preference.
- Browser support for switching cameras depends on the device. A restarted Cloud Run process can invalidate its resume ticket. Start another session to restore the displayed references.

## Verification

These checks used the Singapore deployment on December 5, 2026. Browser tests used synthetic camera and microphone inputs. Spoken replies in the deployed tests came from Gemini.

| Check | Observed result |
| --- | --- |
| Frontend type check and production build | Passed |
| Python regression tests | 23 passed |
| Public Cloud Run | HTTPS app and health route accessible without sign-in |
| Native Live, direct | Received 19,202 bytes of 24 kHz PCM, peak amplitude 16,147 |
| Native Live, through Cloud Run | Received 24,002 bytes of PCM, peak amplitude 15,959 |
| Release browser soak, revision `00005-mr9` | 188.02 s on one WebSocket, 180 JPEG frames spanning 187.919 s, maximum frame gap 1.088 s, 6,024,960 input PCM bytes and 951,366 bytes of native output delivered in 100 Web Audio buffers. Gemini recalled the shapes and occasion after minute two |
| Confidence and explanation | A repeated request with an unchanged brief and confidence 0.4799 elicited a clarification. After the shopper specified delicate round frames, Decisions selected B at 0.9792. The spoken recommendation and four displayed model swatches matched the new brief |
| Deployed interruption and capture | Both looks captured by voice. In a separate native session, five interruption events stopped 22 queued playback buffers |
| Deployed memory and recovery | In a separate 187.06 s continuous run, the stylist identified the two earlier frame shapes and the dinner occasion after minute two. After a forced WebSocket reconnect, the thumbnails matched byte-for-byte and Gemini correctly recalled rectangular A, round B, and the formal dinner |
| Decisions API | A real request comparing two synthetic eyewear diagrams chose A with confidence 0.951758693888482 |
| Decisions palette preflight | Comparing two synthetic eyewear portraits returned B at 0.9405 and an ivory, camel and soft-gold palette at 0.9045. The separate accent question supported soft gold at 0.8733 |
| Controlled Edge soak | 185.0 s, 176 JPEG frames, 5,920,000 input PCM bytes. Used synthetic capture devices and a scripted provider to exercise reconnect, cancellation and local saves deterministically |
| Repeatable native network soak | 185.0 s on a single socket, 180 JPEGs and 5,920,000 PCM input bytes. Google returned 314,880 bytes of non-silent audio chunks after the occasion changed at 145 s |

Run the Python suite with `python -m unittest discover -s tests`. For the controlled browser journey, build the frontend, install `playwright==1.65.3` and Microsoft Edge, then run `python -m tests.browser_journey --seconds 185`. The provider double runs inside the test process. Production uses the Google SDK.

For an independent real-provider network test, run `python -m tests.native_soak --url https://YOUR-CHROMA-SERVICE` with the project requirements installed. This uses project quota. It sends synthetic frames and paced microphone packets for 185 seconds and requires a non-silent native response to a new occasion after minute two.

To record a private session on Windows, install Playwright and its FFmpeg component (`python -m playwright install ffmpeg`) and run `python -m scripts.record_demo https://YOUR-CHROMA-SERVICE`. The local recorder opens Edge, asks which tab to share and requests microphone access. Select the fitting room tab and include its audio. It mixes the wearer and the actual Gemini output, caps the take below three minutes, and writes to the Git-ignored `recordings/` directory.

## Credits

Built for JustBuildLah with Gemini 4, Technical Developers track and Gemini Audio. The standby portrait is generated editorial artwork. Instrument Serif is bundled under its accompanying SIL Open Font License. Application code is available under the [MIT license](LICENSE).
