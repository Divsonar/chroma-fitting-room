# Archive provenance and verification

The archive branch descends from the submitted generative mirror. It also includes the subsequent README banner and decoded-image cursor fix. The original release was published on 5 December 2026 at 15:43 Singapore time. Its release target and judge notes both identify the same film. GitHub releases preserve the earlier live voice, Orbit and AR demonstrations. [Release and film](https://github.com/Divsonar/chroma-fitting-room/releases/tag/v4.0.0) · [Submitted judge notes](https://github.com/Divsonar/chroma-fitting-room/blob/v4.0.0/docs/submission.md)

| Submitted artifact | Identifier |
| --- | --- |
| Source tag | `v4.0.0` |
| Commit | `a5c1c93dacd2500c9444523d9c9876c3ef3d1b97` |
| Film | `chroma-generative-mirror.mp4` · 7,586,342 bytes · 2 min 12 sec |
| Film SHA-256 | `f5530460b1d85a9eba8a7f412671812fad091455f55b60cba0d92a179b3d22db` |

## Reproduction boundary

Docker pulls pinned base manifests and public packages during the first build. Bun installs the committed lockfile in frozen mode. Pip requires exact versions and file hashes, and checks the resulting environment. The TypeScript/Vite build can run without a network after dependency installation. The container serves the frontend, local model bundles, fonts, fixture manifest and seven synthetic replay images from one origin. Live credentials, private recordings and host dependency caches are outside the build context. [Dockerfile](../Dockerfile) · [Runtime lock](../requirements.txt) · [Browser test lock](../requirements-browser.txt) · [Frontend lock](../frontend/bun.lock)

The verification driver builds the production image and separate test images. The browser runs with no granted camera or microphone permissions. Its tests exercise the actual Style Orbit entry, wardrobe cards, recorded looks, cursor drop, before/after and A/B dividers, and the Live setup view. The app and browser can communicate over loopback after the Docker network is disabled. The quickstart publishes only to the host’s loopback interface. [Verification driver](../scripts/verify_archive.py) · [Browser assertions](../tests/archive_browser.py)

To inspect a checkout and a proposed ZIP for common credential signatures, private artifact paths and sensitive photo tags, install the runtime lock and run the following from the repo root. The scanner reports locations only. It is a companion to reviewing the provenance and visible contents of the images.

```sh
python scripts/audit_archive.py --history
git archive --format=zip --output=chroma-source.zip HEAD
python scripts/audit_archive.py --zip chroma-source.zip
```

## Submitted hosting, checked 12 December 2026

The project was active and its billing association reported disabled. The Cloud Run service record still existed in Singapore, routing 100% to revision `chroma-fitting-room-00031-gen` with a maximum of one instance. The submitted public health URL returned HTTP 500. An existing source bucket contained 161,233,314 bytes. The regional Cloud Run jobs and ongoing Cloud Build lists were empty at inspection time.

Artifact Registry, Secret Manager, and Vertex resource listings were blocked by disabled billing. Compute inventory could not be confirmed. The checks did not expose a billing ledger, outstanding charges or a zero balance. The retained source objects and any remaining registry images or secret versions merit review if billing is restored. No cloud changes were part of this archive. [Google Cloud billing behavior](https://docs.cloud.google.com/billing/docs/how-to/modify-project) · [Artifact Registry pricing](https://cloud.google.com/artifact-registry/pricing)
