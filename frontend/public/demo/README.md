# Offline fitting-room photographs

All seven photographs depict synthetic subjects. The base portrait shows the fictional wearer used in the original Chroma demo. The offline room uses these local WebP files and prepared styling notes. Its swatches sample visible pixels in the garment references.

| Wardrobe item | Reference | Fitted result |
| --- | --- | --- |
| Midnight blazer | Chroma's original prepared catalog photograph, also distributed as `/references/midnight-blazer.jpg`. | The first look shown in Chroma's original release film, returned by Google Virtual Try-On (`virtual-try-on-001`). The recorded camera supplied a mirrored frame, so this copy was mirrored back to match the original portrait. |
| Emerald linen blazer | A wardrobe reference produced by `gemini-nano-banana-2.1` during the release verification. The crop preserves the full garment. | The `virtual-try-on-001` response for that reference and the fictional wearer in the recorded release API check. |
| Burgundy check shirt | Chroma's synthetic sample upload, also distributed as `/samples/burgundy-check-shirt.jpg`. | The `virtual-try-on-001` response for the sample shirt and the same fictional wearer from the original provider verification. |

The original portrait also ships as `frontend/src/ui/assets/ar-wearer.webp`. The release outputs retain the framing and garment details from the provider responses. Each file was resized and re-encoded from RGB pixels with image metadata removed. The included comparisons are editorial observations.
