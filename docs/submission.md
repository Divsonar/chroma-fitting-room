# CHROMA · The Live 3D Styling Studio

**Technical Developers track · Best Use of Gemini Audio**

Hold a shirt up to your camera and tell Muse, “Add this shirt to my wardrobe.” CHROMA interprets the garment, fits a wearable 3D template and gives the new piece to the styling team. Ask for a formal dinner look and watch Hue and Form change your moving reflection. Pin two looks to hear what each choice brings to your occasion.

[Open the public studio](https://chroma-fitting-room-191432811171.asia-southeast1.run.app/?room=live) · [Watch the 3D demo with disclosed synthetic input](https://github.com/Divsonar/chroma-fitting-room/releases/download/v3.0.0/chroma-3d-demo.mp4) · [Explore the Style Orbit](https://chroma-fitting-room-191432811171.asia-southeast1.run.app) · [Public MIT source](https://github.com/Divsonar/chroma-fitting-room)

## Try it in a minute

1. Rotate the navy blazer in the Demo Wardrobe to inspect its depth and sleeves. Start the live session, grant camera and microphone access and step back until your shoulders and wrists are visible.
2. Hold up a garment in clear light and say “Add this shirt to my wardrobe.” You can also use **Import garment** to choose a photo, the labeled synthetic sample shirt, or a compatible GLB. Return to your normal framing for the fitting.
3. Try the imported piece, lift an arm and turn. Save A. Say “I’m going to a formal dinner. Put the navy blazer and silver glasses on me.” Save B and ask which look works better.
4. Interrupt Muse to change your brief. Pause the team to adjust fit yourself. Open the cube on a photo import to change the fabric pattern, color or finish.

## What runs live

| Component | Implementation |
| --- | --- |
| Muse, the voice | A bidirectional `gemini-4-live` session receives microphone PCM, selected physical camera frames and outfit state. It returns native speech and calls wardrobe tools. |
| Hue and Form | Two independent, bounded `gemini-decision-1` requests evaluate color and shape. Muse coordinates their visible actions and can make direct edits. Acknowledgements communicate which actions reached the mirror. |
| Try-on | MediaPipe Face Landmarker and Pose Landmarker Lite run in the browser. Three.js renders ten original GLBs with face and head anchors, weighted shoulders and articulated elbows and sleeves. Eye rims, hat brims, collars and fabric surfaces are geometry. |
| New garments | Gemini Live reads the selected photo or physical camera garment and calls a structured tool. The browser fits the nearest original mesh and applies the estimated appearance. Compatible GLBs retain their own embedded geometry and materials locally. |
| A/B memory | Frozen references and the wearer’s brief go to Gemini Decisions. Muse interprets the outcome in the conversation. Weak evidence prompts clarification. |
| Hosting | One HTTPS Cloud Run service in Singapore serves the app, tracker assets and WebSocket relay. Restricted Gemini credentials come from Secret Manager. The service scales to zero. |

The demo uses a synthetic wearer and shopper voice. The viewer-facing app requests permission for the viewer’s own devices. Shape and movement are approximations for visual styling. Fabric drape and product sizing still need an in-person fitting. [Setup, verification and limitations](../README.md)

An independent browser test ran the deployed landmarkers and WebGL renderer against recorded footage of people raising their arms, leaning and turning. It measured wrist, torso and actual skinned cuff movement. A separate real Google session imported two distinct garments, one via voice, and returned 344,642 bytes of native audio. [Verification details](../README.md#verification)

The shoulder regression used the same checked shirt and imported blazer as the film. In the final deployed render the shirt was visible through the front opening and at the cuffs, with zero check-colored pixels across the 5,857 sampled opaque shoulder pixels.

## In the 2:36 film

At **0:33**, the spoken request adds the checked shirt from the camera. Hue asks which colors to emphasize and Form asks about layers. At **0:50**, Muse carries the requested shirt to the wearer after hearing the answer. The browser confirms placement. At **1:25**, the shopper inspects a separately imported forest-green blazer. The shopper interrupts Muse to dress for dinner, and the two saved looks appear together at **2:16**. After clarification, Gemini Decisions recommends B with **0.9221** confidence. The film contains five acknowledged styling plans and preserves the native audio throughout. [Cursor handoff](3d-cursor.jpg) · [Fitted look](3d-studio.jpg) · [A/B result](3d-comparison.jpg)

To try the film’s custom model, download the forest blazer, open **Import garment → 3D model**, choose **Midnight tailored jacket** as the compatible template, and select the file. It appears in the rail as a GLB import. [Download the forest blazer](https://raw.githubusercontent.com/Divsonar/chroma-fitting-room/v3.0.0/docs/forest-dinner-blazer.glb)

Two details illustrate model uncertainty. The optional input transcript shortened “Add this shirt to my wardrobe” to “Add this robe.” The camera import still identified the checked shirt. The palette called the custom forest-green jacket navy. Its embedded material remained green in the mirror.
