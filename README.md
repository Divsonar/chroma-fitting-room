# CHROMA

**Find what feels like you.** Hold a shirt up to the camera and say, “Add this shirt to my wardrobe.” Muse reads its appearance, then Hue and Form can dress your moving reflection with a 3D version. Change the occasion mid-sentence, pin two looks and ask why one works better.

[Enter the live 3D studio](https://chroma-fitting-room-191432811171.asia-southeast1.run.app/?room=live) · [Explore the Style Orbit](https://chroma-fitting-room-191432811171.asia-southeast1.run.app) · [Watch the demo](https://github.com/Divsonar/chroma-fitting-room/releases/download/v3.0.0/chroma-3d-demo.mp4) · [Judge notes](docs/submission.md)

![3D wardrobe and fitted mirror in a deployed CHROMA session with a synthetic wearer](docs/3d-studio.jpg)

The **Demo Wardrobe** preloads ten original models, 6.7 MiB of GLBs in total. Inspect any piece in 3D before turning on a camera. In a live session, use the camera, upload a garment photo, or load a compatible GLB. Photo imports use Gemini’s reading of color, pattern and cut to personalize a prebuilt mesh. The garment’s original dimensions and exact construction cannot be recovered from one photograph.

The **2:36 film** uses an original synthetic shopper and synthesized wearer speech. At 0:50, Muse carries the voice-imported checked shirt onto the wearer. Later the shopper interrupts to request a formal dinner look and fits a separately imported forest blazer. The five acknowledged styling plans, fitted look captures and Muse’s native audio were recorded on Cloud Run. [Cursor handoff](docs/3d-cursor.jpg) · [Imported garment inspector](docs/3d-inspector.jpg) · [Two fitted looks](docs/3d-comparison.jpg)

![All ten prebuilt garments and accessories rendered directly from their GLBs](docs/3d-wardrobe.jpg)

## The Style Orbit

![CHROMA’s pearl-blue sphere and eight fashion accessories in the desktop launch view](docs/style-orbit-desktop.jpg)

The homepage is a Three.js sculpture. Eight original procedural accessories orbit a pearl-blue sphere. Scroll through the chapters to change the camera angle, or hover over an accessory on desktop to read its name and material. The motion control pauses the sculpture. A reduced-motion preference starts it at rest. Devices without usable WebGL receive a still captured from the same scene.

The homepage loads its renderer separately. Its fitting-room link opens the mirror directly, where the user can review media permissions and start a Gemini session. [Mobile launch view](docs/style-orbit-mobile.jpg) · [Watch the 23-second scroll-through (MP4)](https://github.com/Divsonar/chroma-fitting-room/releases/download/v1.1.0/style-orbit.mp4)

The eyewear, hats, earrings, handbag, scarf and watch are built in code from original profiles, seams, curved surfaces and hardware. Three.js is distributed under its [MIT license](frontend/public/licenses/three.txt). Visual references included [Lusion’s Oryzo AI](https://lusion.co/projects/oryzo_ai/), [Infinite Passerella](https://lusion.co/projects/infinite_passerella/), [Maxime Heckel’s optical experiments](https://blog.maximeheckel.com/posts/caustics-in-webgl/) and [Gemini at Google DeepMind](https://deepmind.google/models/gemini/).

## Try the studio

1. Choose **Start live session**, review what goes to Google and grant camera/microphone access. For hands-free A/B capture, enable **Hands-free snapshots**. Stand back until the studio sees your face and both shoulders.
2. Hold a garment clearly in view and say “Add this shirt to my wardrobe.” Reselect it from the rail at any time. Say “I’m dressing for a formal dinner. Ask Hue and Form to put a look together.” Watch their cursors carry real selections to tracked anchors. Turn your head or lift an arm to see the pieces follow.
3. Say “Remember this as option A.” Interrupt Muse with “Actually, it’s a casual café. Swap the blazer for the sand chore jacket.” Capture B and ask which suits the new occasion. Both thumbnails include the pieces visible when you captured them.
4. Use the wardrobe to try an item yourself. Adjust its offset, scale or rotation. **Pause** hands you control of further edits, **Undo** restores the previous outfit, and **Save** keeps your A/B snapshots on this device.

You can also compare physical items without wearing virtual pieces. The earlier release shows a dinner comparison using staged camera inputs and real Gemini replies. [Physical-accessory demo, 2:19](https://github.com/Divsonar/chroma-fitting-room/releases/download/v1.0.0/chroma-demo.mp4)

## How it works

```text
Camera ──┬─► Browser worker: Face Landmarker + Pose Landmarker
         │         └─► Three.js / WebGL2: skinned GLBs and depth occlusion
         │                    └─► Consented, composited A/B snapshots
         └─► JPEG ≤1 fps ─┐
Microphone: 16 kHz PCM ──┼─► Same-origin WebSocket · Cloud Run / FastAPI
Outfit revision + slots ─┘          ├─► gemini-4-live: Muse, 24 kHz voice and tools
                                    └─► gemini-decision-1: Hue / Form and A/B
Validated plan ─► labeled cursor ─► visible placement ─► acknowledgement to Muse
```

**Local 3D AR.** Google’s Face Landmarker and Pose Landmarker Lite run in a browser worker. Face landmarks orient eyewear and hats. Shoulders, hips, elbows and wrists drive torso rotation and garment skinning. Three.js renders original volumetric meshes, fitted materials and local face occlusion into a transparent WebGL2 canvas over the camera. The camera and overlay share their crop and reflection transform through resizes. Lost anchors fade. The A/B capture combines the camera and visible 3D pieces and records their catalog IDs. [Tracking model records](frontend/public/tracking/README.md) · [Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js) · [Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js)

**Dynamic imports.** For a photo, Muse sees a selected reference or the garment visible in the consented live camera. Its validated tool call specifies a template, observed color, approximate hex, cut, pattern and material finish. The browser applies those settings to the fitted mesh. The wearer can change the fabric color, pattern, finish and silhouette in the 3D inspector. For a compatible GLB, the browser checks the file before loading its actual geometry and embedded materials. Only the text descriptor crosses the WebSocket. The server assigns or validates session-scoped IDs, which Hue, Form and Muse can reference in subsequent decisions and look comparisons. Each session holds up to eight imports.

**Original wardrobe and GLB compatibility.** The collection contains two pairs of glasses, two hats, ivory and pine tops, sky and white shirts, a navy blazer and a casual chore jacket. The models include closed rims, temple arms, brims, inner fabric surfaces, cuffs and collars as appropriate. Apparel uses five named joints (`Spine`, `UpperArm.L`, `Forearm.L`, `UpperArm.R`, `Forearm.R`). Use the selected template’s rest pose, shoulder span and head anchor as the authoring reference. Import a self-contained GLB 2.0, at most 8 MiB and 160,000 vertices, with embedded core PNG/JPEG textures and neutral rest pose. The importer explains incompatible files before registration. Rebuild the original meshes with `python scripts/build_wardrobe.py`. Generate catalog thumbnails and check joint deformation with `python scripts/render_wardrobe.py --channel msedge`. [Download the compatible white shirt](https://chroma-fitting-room-191432811171.asia-southeast1.run.app/wardrobe/white-shirt.glb) · [Source wardrobe](frontend/public/wardrobe)

**Three roles, one speaking stylist.** Muse is the native Gemini Live session. Its wardrobe tool handles a direct request using allowlisted catalog IDs and bounded transforms. For a broader brief, the relay can ask Hue and Form in parallel. Each gets an independent Gemini Decisions request with a different design question and eligible items. Hue chooses a color piece and a coordinating palette. Form evaluates eyewear, headwear or outerwear. A weak choice prompts clarification. The relay sequences the actions against one outfit revision. The browser acknowledges placement after the cursor reaches its target. Manual edits, tracking loss and interruption can cancel a pending plan. Four team consultations and twenty plan attempts are available per session.

If the garment hides the wearer during a voice import, the studio asks them to step back. It waits up to 20 seconds for the necessary anchor and a fresh camera frame before using a specialist consultation. A new brief, a manual outfit change or a pause cancels the pending fitting.

Passive studio updates use Gemini’s mid-session context API. It receives validated item IDs, bounded transforms, the outfit revision and visibility flags. Conversation, microphone input and explicit requests stay on their usual Live paths. [Live session management](https://aistudio.google.com/docs/live-api/session-management#context-updates)

**Voice and vision.** An AudioWorklet produces microphone PCM. The browser samples JPEGs from the live video track and sends both through the relay. Gemini generates the voice directly. Web Audio schedules incoming PCM for playback and clears queued speech on an interruption. Optional captions use Gemini’s input and output transcriptions. [Gemini 4 Live](https://aistudio.google.com/docs/models/gemini-4-live) · [Live API specifications](https://ai.google.dev/gemini-api/docs/live)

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

- Face and body landmarks stay in the browser. The relay receives two visibility flags, the virtual outfit, microphone audio, selected camera frames and consented A/B stills. Hue and Form may each see one recent physical frame when you request a look. No facial identification or body scoring is performed.
- Garments provide a visual fit preview. Skeletal deformation approximates motion. Cloth weight, body collision, rear views and sizing can differ from the physical garment. Show both shoulders and wrists in even light for the clearest sleeve movement. Landmarks and imported GLB geometry stay on the device.

- The browser shows when it is transmitting. Mute stops microphone packets and the camera control stops frame transmission. Ending the session releases the media tracks.
- CHROMA keeps media in memory and omits request payloads from logs. Saving explicitly keeps the two snapshots in local browser storage. Starting a later session with saved looks sends those references to Google again.
- Google processes live streams and the selected comparison images under the project’s API terms. Session resumption involves upstream session state. [Gemini API terms](https://ai.google.dev/gemini-api/terms)
- The release scan checked staged files and reachable Git history for credential signatures. The public screenshots and demo use the disclosed fictional wearer. Private recording directories, local environment files and credential files are excluded from Git and Cloud Build uploads.
- Camera exposure, white balance, distance and fabric reflectance affect color estimates. Swatches are approximate. The stylist can request better light, a different angle, or a clearer preference.
- When an A/B decision is unresolved, the relay may hold a spoken answer while its transcript is checked for an unsupported winner. In one targeted test, a follow-up about the outfit began playing 12.93 seconds after the wearer finished speaking. The answer identified both pieces and described their color contrast, but omitted their materials.
- The camera can show apparent lens tint. Confirm UV protection, prescription and other optical properties from the product specifications.
- Browser support for switching cameras depends on the device. A restarted Cloud Run process can invalidate its resume ticket. Start another session to restore the displayed references.

## Verification

### 3D wardrobe

These checks ran on December 5, 2026. The Gemini tests used synthetic media. The independent movement tests used two recordings of real people and kept their footage inside the test browser.

| Check | Observation |
| --- | --- |
| Mesh files and offline tests | The official Khronos validator reported zero errors across all ten GLBs. Its 18 shading warnings concern renderer-generated tangent space, and 32 informational notices identify unused UV channels. The generator reproduces the meshes byte-for-byte. The Python suite passed 51 tests and the browser-side Bun suite passed 17 tests. [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator) |
| Browser import and session continuity | On the public judge URL, revision `00020-hol`, Edge ran for 188 seconds on one WebSocket. It sent 180 camera frames and 6,032,640 microphone PCM bytes and received 1,049,288 bytes of native audio. The browser scheduled 117 playback buffers, observed six interruptions, edited a photo garment, imported a local GLB, captured both composites and restored the two items and snapshots after a forced reconnect. Ending the session stopped every test media track. |
| Real voice and photo import | On Cloud Run, Gemini identified a submitted maroon striped shirt in 2.04 seconds. A later spoken request added a different solid green shirt from the camera. Hue selected each new item ID via a genuine Decisions request. The relay returned 344,642 native PCM bytes in that session. |
| Raising arms and leaning | Edge loaded the deployed app and both landmarkers. In 115 inspected frames of the Army power jump on release `00020-hol`, wrist height ranged from −1.34 to +1.57 shoulder widths. A cuff vertex moved 2.48 model units under skinning. The depth buffer and JPEG composites were verified. [Source recording, U.S. Army](https://commons.wikimedia.org/wiki/File:Conditioning_Drill_1-_Power_Jump.webm) |
| Turning | Across 189 rendered frames of the windmill lunge on revision `00018-guw`, the measured torso yaw ranged from −146.36° to −26.88°. The cuff deformed up to 1.90 model units. The test used a cropped, resampled copy of Taco Fleur’s CC BY-SA 4.0 footage. [Source recording and license](https://commons.wikimedia.org/wiki/File:Kettlebell_Windmill_Lunge.webm) |
| Material and mesh inspection | All six photo patterns changed rendered pixels in WebGL. The deployed editor showed the maroon `#6A1B29` and cream `#F5E6CA` returned by Gemini. Changing the stripe color changed the rendered model. Rotating the orbit view changed over 17,600 pixels per tested photo variant. Reimporting a local GLB displayed five skinned meshes. |
| Before camera consent | Edge displayed all ten models at desktop 1440 × 900 and mobile 390 × 844 viewport sizes. Keyboard rotation changed the rendered shirt. Inspecting models and dismissing the import consent dialog opened zero camera streams and zero Gemini sockets. [Mobile inspector](docs/3d-mobile.jpg) |
| Layering regression | A checked shirt showed through the shoulders of a separately imported blazer. A scoped fit adjustment reduced the check-colored pixels in a 5,438-pixel opaque shoulder region from 432 to 2. The open front and cuffs still showed the shirt. Removing the blazer restored the standalone shirt image with zero differing pixels in the controlled comparison. A second run through the final deployed UI found zero breakthroughs across 5,857 sampled shoulder pixels. |
| Resource cleanup and fallback | Two camera toggles and End released all three created WebGL renderers, contexts and tracking workers. With WebGL2 unavailable, the interface explained the limitation and physical-camera capture still produced a JPEG. |

Run `python -m unittest discover -s tests` and `bun test tests` for offline checks. For the public import journey, run `python -m tests.wardrobe_journey --url https://YOUR-SERVICE --speech-dir YOUR-WAV-DIRECTORY`. This test and the opt-in native import test use real Gemini quota. The recorded-motion runner documents its local video setup. [Moving-person test](tests/real_motion_3d.py) · [Real Gemini import test](tests/test_import_live.py)

<details>
<summary>Earlier releases and their verification results</summary>

### Previous 2D studio release

The following measurements refer to the earlier Singapore deployment. Its browser tests used synthetic camera and microphone inputs. Spoken replies came from Gemini.

| AR studio check | Observed result |
| --- | --- |
| Build and unit coverage | Production TypeScript/Vite build, 38 Python tests and six client tests passed. Tests cover both WebSocket protocols, voice recapture, context updates, placement, tracking loss, revision checks, manual control, undo, face tilt and hip deformation. |
| Final release `00015-qas` | The tagged Cloud Run revision ran for 188.0 s on one browser WebSocket, transmitting 180 JPEGs and 6,027,520 input PCM bytes. It returned 1,637,294 native audio bytes. Eight interruptions were observed. After the wearer clarified their preference, Decisions changed from insufficient evidence to B at 0.9516. Reconnection restored the outfit and both snapshots. |
| Public URL after promotion | On the judge URL, “put the silver panto glasses from the wardrobe on my face” applied the glasses. A manual capture and an explicit spoken replacement produced exactly two saved composites. The browser scheduled 88 native playback buffers from 741,126 audio bytes. |
| Live AR consultation, `00011-taj` | One uninterrupted WebSocket for 188.0 s. The browser sent 180 JPEGs and 6,027,520 PCM input bytes, received 1,904,656 native audio bytes, and observed six Gemini interruption events. |
| Voice edits and memory | A broad request reached both specialists. Further voice commands applied silver frames, a sand jacket and cobalt frames. The browser acknowledged four completed plans, retained the exact A/B images and restored its outfit after a forced reconnect. |
| Gallery-to-dinner recording | The 101.48 s film captures all three labeled roles, both looks and 895,686 bytes of native Gemini audio. Interruption arrived about 0.43 s after the new spoken request began. |
| Mobile, permissions and privacy | A 390 × 844 Edge viewport tracked the synthetic face and shoulders across 21% of the mirror width. Denial opened zero relay sockets. Six tracking assets came from the same origin, no landmark coordinates crossed the socket, and both media tracks ended on exit. |
| Tracking failure | The anchors disappeared when the wearer left the image and returned when the wearer reappeared. A test with a failed model-file request kept physical-camera capture available. |
| Backward compatibility | A legacy client on revision `00010-jey` captured two physical looks, received B at 0.9506 from Decisions and played 427,204 bytes of native speech. An offline browser pass also exercised consent, media controls, cancellation and reconnection with the current source. |
| Release candidate `00013-vud` | A manual capture saved the jacket once. A real spoken request added silver frames, and “Remember this outfit as look A” replaced A exactly once. On a mobile viewport, camera pause stopped outbound frames and cleared tracking. Camera resume repainted the glasses and undo restored the removed piece at its previous 1.45× scale. |
| Independent public network soak, `00013-vud` | One connection streamed 180 JPEGs and 5,920,000 PCM input bytes over 185.0 s. Gemini returned 612,002 native audio bytes, including 355,680 non-silent bytes after the occasion changed at 145 s. |
| Full journey on the public judge URL, `00013-vud` | One 188.0 s connection streamed 180 JPEGs and 6,032,640 input PCM bytes and received 1,352,178 native audio bytes. After hearing a clearer preference, Muse recalled the sand chore jacket, cobalt frames and café occasion. Both composited images and the outfit survived reconnect. |

To reproduce the deployed browser journey, install Playwright and Edge, then run the following from the repo root in PowerShell. The fixture uses a fictional portrait, synthesized wearer speech, and the deployment’s real Gemini quota. The harness records aggregate observations and catalog IDs.

```powershell
./tests/studio_voice.ps1 -Directory .tools/ar-qa-audio
python -m tests.studio_journey --url https://YOUR-CHROMA-SERVICE --speech-dir .tools/ar-qa-audio --check-camera-toggle
bun test tests/studio_state.test.ts tests/landmarks.test.ts
```

### Earlier releases

| Check | Observed result |
| --- | --- |
| Frontend type check and production build | Passed |
| Homepage release `00008-yeg` | A 390×844 Edge viewport rendered the deployed sculpture at about 30 frames/s on a Radeon 780M. All five chapters and the fitting-room link worked. Forced WebGL failure showed the captured poster. A local reduced-motion check recorded identical idle frames |
| Homepage to native fitting room | Before consent the staged Cloud Run homepage made zero media capture requests and opened zero Live sockets. After entering the room and granting access, Edge sent two JPEGs and 38,400 mic bytes and played 11 native audio buffers from `gemini-4-live` using synthetic devices |
| Python regression tests in the physical fitting-room release | 23 passed |
| Public Cloud Run | HTTPS app and health route accessible without sign-in |
| Browser permissions on the release | Edge opened live synthetic audio and video tracks on the deployed HTTPS origin. Denying media access produced an on-screen message and opened zero relay sockets |
| Native Live, direct | Received 19,202 bytes of 24 kHz PCM, peak amplitude 16,147 |
| Native Live, through Cloud Run | Received 24,002 bytes of PCM, peak amplitude 15,959 |
| Continuous browser stream on revision `00006-sdx` | 188.01 s on one WebSocket, 179 JPEGs, maximum frame gap 1.069 s and 6,021,120 input PCM bytes. The browser played 1,430,888 bytes of native Gemini audio across 129 buffers. The stylist recalled the gold frames and occasion after minute two |
| Confidence and explanation | A repeated request with an unchanged brief and confidence 0.4799 elicited a clarification. After the shopper specified delicate round frames, Decisions selected B at 0.9792. The spoken recommendation and four displayed model swatches matched the new brief |
| Deployed interruption and capture | The recording shows both looks captured by voice. When the shopper interrupted a spoken description to change the occasion, the browser stopped queued native playback within 378 ms |
| Deployed memory and recovery | After the 188.01 s soak, a forced WebSocket reconnect restored byte-identical thumbnails and the dinner occasion. In a new spoken reply Gemini identified the formal indoor dinner and B’s clear gold frames |
| Portrait comparison on revision `00006-sdx` | Edge displayed **Recommended · Look B** at 0.9190 and a Gemini Decisions palette of ivory `#F4EFE2`, camel `#B58B60` and soft gold `#C3A268` at 0.8289. Gemini’s native voice recommended B for the indoor dinner, explained the clear lenses and fine gold frames, and named all three displayed colors |
| Eyewear advice on revision `00007-cpp` | Asked whether tint establishes UV protection, Gemini said the wearer would need the product specifications. Edge played 35 native audio buffers and sent 21 synthetic camera frames in that session |
| Controlled Edge soak | 185.0 s, 176 JPEG frames, 5,920,000 input PCM bytes. Used synthetic capture devices and a scripted provider to exercise reconnect, cancellation and local saves deterministically |
| Repeatable native network soak on final revision `00007-cpp` | 185.0 s on a single socket, 181 JPEGs and 5,920,000 PCM input bytes. The relay returned 625,924 native audio bytes, including 355,200 bytes of non-silent chunks after the occasion changed at 145 s |

</details>

For the controlled browser journey, build the frontend, install `playwright==1.65.3` and Microsoft Edge, then run `python -m tests.browser_journey --seconds 185`. The provider double runs inside the test process. Production uses the Google SDK.

For an independent real-provider network test, run `python -m tests.native_soak --url https://YOUR-CHROMA-SERVICE` with the project requirements installed. This uses project quota. It sends synthetic frames and paced microphone packets for 185 seconds and requires a non-silent native response to a new occasion after minute two.

To record a private session on Windows, install Playwright and its FFmpeg component (`python -m playwright install ffmpeg`) and run `python -m scripts.record_demo "https://YOUR-CHROMA-SERVICE/?room=live"`. The local recorder opens Edge, asks which tab to share and requests microphone access. Select the fitting room tab and include its audio. It mixes the wearer and the actual Gemini output, caps the take below three minutes, and writes to the Git-ignored `recordings/` directory.

## Credits

Built for JustBuildLah with Gemini 4, Technical Developers track and Gemini Audio. The standby portrait and optional burgundy-check sample photo are original generated artwork. The ten original garment and accessory meshes are authored in Python and ship with their source. Instrument Serif is bundled under its accompanying SIL Open Font License. The project is available under the [MIT license](LICENSE).
