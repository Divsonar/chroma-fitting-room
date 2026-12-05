# CHROMA · The generative fitting mirror

**JustBuildLah · Technical Developers · Best Use of Gemini Audio**

A shopping decision often changes mid-sentence. CHROMA lets a wearer speak naturally, see a photo of a proposed outfit and refine it while the live camera and conversation continue. [Try the mirror](https://chroma-fitting-room-191432811171.asia-southeast1.run.app/?room=live) · [Public source](https://github.com/Divsonar/chroma-fitting-room)

The 2-minute 12-second film uses a synthetic wearer and shopper voice. The fitting plays in real time from the public Cloud Run application, including both image waits and the interruption. The navy try-on took 11.9 seconds and the ivory edit took 12.6 seconds. [Watch the submission film](https://github.com/Divsonar/chroma-fitting-room/releases/download/v4.0.0/chroma-generative-mirror.mp4)

## A fitting in three requests

1. **“I’m dressing for a formal dinner. Try the midnight blazer on me.”** Start a live session and approve a still capture. Color and Form can propose details, Fit checks the input and Direction can request a real image job.
2. **“Actually, make that blazer ivory linen with dark buttons.”** Save the first look to A and the refined look to B. Move the divider to inspect the garment change against the original capture.
3. **“Which look is darker and more traditional for the dinner?”** Both saved images and the spoken preference go to the comparison. In the film, the wearer interrupts the answer, asks for one sentence, then asks to restore the navy blazer.

The initial wardrobe has four prepared garment references. You can upload your own or ask Gemini to create a new garment reference. The generated look is labeled and timestamped. The camera remains available throughout.

## What judges hear and see

The voice is native Gemini 4 Live audio from a bidirectional session. The four labeled cursors represent application actions coordinated by that session. Vertex AI runs Virtual Try-On in Singapore for a person and garment pair. Gemini image generation at the global endpoint creates references and edits outfits. The application serves both pathways from the same Cloud Run container. Results depend on what the camera can see and are approximate styling previews.

[Architecture, privacy, run instructions and test results](../README.md)
