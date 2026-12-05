"""Observed image colors while Gemini prepares the recommended styling palette."""

from io import BytesIO

from PIL import Image, UnidentifiedImageError

MAX_JPEG_BYTES = 512 * 1024


def observed_palette(looks: dict[str, bytes]) -> dict | None:
    if set(looks) != {"A", "B"}:
        return None
    if any(not isinstance(image, bytes) or len(image) > MAX_JPEG_BYTES for image in looks.values()):
        return None
    # Equal area per look, independent of original camera dimensions.
    with Image.new("RGB", (96, 48)) as board:
        try:
            for index, slot in enumerate(("A", "B")):
                with Image.open(BytesIO(looks[slot]), formats=("JPEG",)) as image:
                    if image.width * image.height > 2_000_000:
                        return None
                    image.draft("RGB", (96, 96))
                    with image.convert("RGB") as rgb_image:
                        with rgb_image.resize((48, 48), Image.Resampling.BOX) as small:
                            board.paste(small, (index * 48, 0))
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
            return None
        with board.quantize(colors=12) as indexed, indexed.convert("RGB") as reduced:
            histogram = reduced.getcolors(maxcolors=12) or []
    colors = []
    for count, rgb in sorted(histogram, reverse=True):
        if count < 46:  # Ignore colors covering less than one percent of the references.
            break
        if all(sum((a - b) ** 2 for a, b in zip(rgb, other)) > 44 ** 2 for other in colors):
            colors.append(rgb)
        if len(colors) == 4:
            break
    return {
        "type": "palette",
        "colors": [
            {"name": f"Photo shade {n}", "hex": "#%02X%02X%02X" % rgb}
            for n, rgb in enumerate(colors, start=1)
        ],
        "lighting": "Sampled from both photos, including the background. Lighting affects these estimates.",
        "source": "Photo samples",
    } if colors else None
