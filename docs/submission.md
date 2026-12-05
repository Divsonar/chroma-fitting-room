# CHROMA · The Live AR Styling Studio

**Technical Developers track · Best Use of Gemini Audio**

An outfit that works for an afternoon gallery visit might feel different at dinner. In CHROMA, say where you’re going, watch the stylists change your reflection and interrupt them when your plans change. Pin both looks to hear the trade-off in the context of your own brief.

[Open the public studio](https://chroma-fitting-room-191432811171.asia-southeast1.run.app/?room=live) · [Watch the 1:41 synthetic-input demo](https://github.com/Divsonar/chroma-fitting-room/releases/download/v2.0.0/chroma-ar-demo.mp4) · [Explore the Style Orbit](https://chroma-fitting-room-191432811171.asia-southeast1.run.app) · [Public MIT source](https://github.com/Divsonar/chroma-fitting-room)

## Try it in a minute

1. Start the session and allow camera and microphone access. Step back enough to show your shoulders.
2. Say “I’m going to a formal dinner. Ask Hue and Form to put together a virtual outfit.” Their cursors pick actual catalog pieces and carry them to tracked anchors. Move a little to see the outfit follow.
3. Save A. Ask “Actually, let’s go casual. Put the sand chore jacket and cobalt acetate frames on me.” Save B. Ask which look works better for the new occasion.
4. Interrupt Muse while it speaks. You can also pause the stylists, manually remove or adjust one piece, and undo the change.

## What runs live

| Component | Implementation |
| --- | --- |
| Muse, the voice | A bidirectional `gemini-4-live` session receives microphone PCM, selected physical camera frames and outfit state. It returns native speech and calls wardrobe tools. |
| Hue and Form | Two independent, bounded `gemini-decision-1` requests evaluate color and shape. Muse coordinates their visible actions and can make direct edits. Acknowledgements communicate which actions reached the mirror. |
| Try-on | MediaPipe Face Landmarker and Pose Landmarker Lite run in the browser. Nine original pieces use tracked face, forehead or torso anchors. Composited snapshots identify their virtual layers. |
| A/B memory | Frozen references and the wearer’s brief go to Gemini Decisions. Muse interprets the outcome in the conversation. Weak evidence prompts clarification. |
| Hosting | One HTTPS Cloud Run service in Singapore serves the app, tracker assets and WebSocket relay. Restricted Gemini credentials come from Secret Manager. The service scales to zero. |

The demo uses a moving synthetic wearer and synthesized shopper speech. The deployed app requests permission for the viewer’s own devices. Garments provide an approximate frontal styling preview. Physical fabric behavior and product sizing still need an in-person fitting. [Setup, verification and limitations](../README.md)

Release `00015-qas` passed a 188-second browser session on one WebSocket. The test observed eight native interruptions and restored both snapshots and the virtual outfit after a forced reconnect. When a decision remains uncertain, the consistency check can delay a spoken reply. One measured follow-up took about 13 seconds. The single-container service runs in Singapore.

## In the recording

At **0:28**, Hue carries the sky poplin shirt from the wardrobe onto the tracked torso. Form places the cobalt frames. At **0:44**, the shopper interrupts Muse and changes the occasion. At **1:18**, the board shows both saved composites, a coordinated palette and the recommendation for B. Gemini Decisions returned 0.9591 confidence for the formal dinner. [Cursor and shirt](ar-studio.jpg) · [Final A/B board](ar-comparison.jpg)
