# Local tracking models

CHROMA serves the following unmodified Google MediaPipe task bundles from its own origin. Their pinned download URLs and SHA-256 digests identify the exact files used here.

| Bundle | Official download | SHA-256 |
| --- | --- | --- |
| Face Landmarker, float16 v1 | [Download face_landmarker.task](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) | `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` |
| Pose Landmarker Lite, float16 v1 | [Download pose_landmarker_lite.task](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task) | `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a` |

Google’s Face Mesh V2 model card describes 478 facial landmarks and identifies Google’s Geng Yan and Ivan Grishchenko as authors. Google’s BlazePose GHUM 3D model card describes 33 body landmarks and credits Valentin Bazarevsky, Ivan Grishchenko and Eduard Gabriel Bazavan. Both cards specify Apache License 2.0. [Face Mesh V2 model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf) · [BlazePose GHUM 3D model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20BlazePose%20GHUM%203D.pdf)

The build takes its JavaScript loader and WebAssembly runtime from the version of `@mediapipe/tasks-vision` pinned in the frontend lockfile. The package’s original license and third-party notices accompany the models. [License](LICENSE.txt) · [Notices](NOTICE.txt)
