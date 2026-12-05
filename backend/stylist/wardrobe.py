"""Session-local wardrobe descriptors. Imported files are never persisted here."""

import io
import re
import secrets

from PIL import Image

from .studio import CATALOG


PATTERNS = ("solid", "stripes", "checks", "dots", "floral", "graphic")
FINISHES = ("matte", "satin", "glossy", "metallic")
SILHOUETTES = ("regular", "relaxed", "tailored")
MAX_ITEMS = 8


def request_key(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,48}", value):
        raise ValueError("Use a short wardrobe request ID.")
    return value


def label(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit or not value.isprintable():
        raise ValueError("The wardrobe item needs a short, printable label.")
    return " ".join(value.split())


def hex_color(value):
    if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        raise ValueError("Choose a six-digit color.")
    return value.upper()


def descriptor(raw):
    fields = {"id", "origin", "name", "slot", "anchor", "color", "hex", "secondaryHex", "material", "templateId", "pattern", "finish", "silhouette"}
    if not isinstance(raw, dict) or set(raw) - fields:
        raise ValueError("Only wardrobe metadata can be registered.")
    item_id, origin, template = raw.get("id"), raw.get("origin"), raw.get("templateId")
    if not isinstance(item_id, str) or not re.fullmatch(r"import-[a-z0-9-]{6,48}", item_id):
        raise ValueError("Invalid imported item ID.")
    if origin not in ("photo", "glb") or not isinstance(template, str) or template not in CATALOG:
        raise ValueError("Choose an existing garment template and a supported source.")
    base = CATALOG[template]
    if any(raw.get(key, base[key]) != base[key] for key in ("slot", "anchor")):
        raise ValueError("The item's slot and anchor must match its template.")
    color = hex_color(raw.get("hex", base["hex"]))
    result = {"id": item_id, "origin": origin, "templateId": template, "slot": base["slot"], "anchor": base["anchor"],
              "name": label(raw.get("name", "Imported " + base["slot"]), 64), "color": label(raw.get("color", "Original"), 40),
              "hex": color, "material": label(raw.get("material", "Unspecified finish"), 64)}
    for key, options in (("pattern", PATTERNS), ("finish", FINISHES), ("silhouette", SILHOUETTES)):
        value = raw.get(key, options[0])
        if not isinstance(value, str) or value not in options:
            raise ValueError("Choose a supported " + key + ".")
        result[key] = value
    if raw.get("secondaryHex") is not None:
        second = hex_color(raw["secondaryHex"])
        if result["pattern"] != "solid" and second != color:
            result["secondaryHex"] = second
    return result


def facts(item):
    # Omit all free-text/display labels. These discrete fields may be safely
    # presented beside the allowlisted IDs in Gemini's system context.
    result = {key: item[key] for key in ("id", "origin", "slot", "templateId", "hex", "pattern", "finish", "silhouette")}
    if "secondaryHex" in item:
        result["secondaryHex"] = item["secondaryHex"]
    if item["origin"] == "glb" and item["color"] == "Original":
        # The original textures stay on the device. The picker shows a template
        # default until the wearer supplies an override.
        result.pop("hex")
        result["colorSource"] = "embedded in local model, unknown"
    return result


def image_ok(jpeg):
    try:
        with Image.open(io.BytesIO(jpeg)) as image:
            if image.format != "JPEG" or max(image.size) > 2048 or min(image.size) < 8:
                raise ValueError
            image.draft("RGB", (256, 256))
            image.load()
    except (ValueError, OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Use a JPEG photograph up to 2048 pixels on its longest edge.") from exc


class Wardrobe:
    def __init__(self):
        self.catalog = CATALOG.copy()
        self.version = 0
        self.photo_attempts = 0
        self.changes = 0
        self.receipts = {}
        self.saved_labels = {}

    @property
    def imported(self):
        return [item for key, item in self.catalog.items() if key not in CATALOG]

    def store(self, raw, *, update=False):
        item = descriptor(raw)
        previous = self.catalog.get(item["id"])
        if (update and previous and "secondaryHex" in previous and "secondaryHex" not in raw and
                previous["pattern"] == item["pattern"] and previous["secondaryHex"] != item["hex"]):
            item["secondaryHex"] = previous["secondaryHex"]
        if previous == item:
            return item, False
        if previous is not None and (not update or previous["origin"] != item["origin"] or previous["slot"] != item["slot"]):
            raise ValueError("The item already exists with different metadata.")
        if update and previous is None:
            raise ValueError("That item is not in this session's wardrobe.")
        if not previous and len(self.imported) >= MAX_ITEMS:
            raise ValueError("This session's wardrobe holds up to eight imports.")
        if self.changes >= 64:
            raise ValueError("This session reached its wardrobe edit limit.")
        self.catalog[item["id"]] = item
        self.version += 1
        self.changes += 1
        return item, True

    def restore(self, wardrobe):
        if not isinstance(wardrobe, list) or len(wardrobe) > MAX_ITEMS:
            raise ValueError("Restore at most eight imported items.")
        restored = [descriptor(item) for item in wardrobe]
        keys = {item["id"] for item in restored}
        if len(keys) != len(restored) or len(keys | {item["id"] for item in self.imported}) > MAX_ITEMS:
            raise ValueError("Invalid restored wardrobe.")
        if self.changes + len(keys - self.catalog.keys()) > 64:
            raise ValueError("This session reached its wardrobe edit limit.")
        for item in restored:
            # Browser snapshots can race a disconnect. Keep the ticket's newest version.
            if item["id"] not in self.catalog:
                self.store(item)

    def photo(self, args):
        keys = ("templateId", "name", "color", "hex", "material", "pattern", "finish", "silhouette")
        missing = [key for key in keys if key not in args]
        if missing:
            raise ValueError("Missing garment fields: " + ", ".join(missing) + ".")
        raw = {key: args[key] for key in keys}
        if "secondaryHex" in args:
            raw["secondaryHex"] = args["secondaryHex"]
        return self.store({**raw, "id": "import-" + secrets.token_hex(7), "origin": "photo"})[0]


def import_tool():
    def option(description, options=None):
        return {"type": "STRING", "description": description, **({"enum": list(options)} if options else {})}
    properties = {
        "status": option("Use unclear if no single supported garment or accessory is visible.", ["ready", "unclear"]),
        "requestId": option("Copy the exact supplied request ID for an uploaded still; omit for a wearer's spoken camera import."),
        "reason": option("For unclear, ask for one concrete improvement to the photo."),
        "templateId": option("Closest existing silhouette. Ignore the base template color; the imported color is independent.", CATALOG),
        "name": option("Short visible garment name, e.g. Burgundy striped shirt."),
        "hex": option("Approximate dominant garment color as a six-digit #RRGGBB."),
        "secondaryHex": option("Optional approximate #RRGGBB of a clearly visible second color within a check, stripe or other printed pattern. Omit for solids, uncertain lighting, folds or shadows."),
        "color": option("Short approximate dominant color name."),
        "material": option("Visual surface description only, e.g. woven-looking or smooth. Avoid claiming fiber content."),
        "pattern": option("Principal visible surface pattern.", PATTERNS),
        "finish": option("Closest visible finish.", FINISHES),
        "silhouette": option("Closest visible cut. Describe the garment only.", SILHOUETTES),
    }
    return {"name": "import_garment", "behavior": "BLOCKING",
            "description": "Only when the wearer explicitly wants to add a visible garment to their wardrobe, inspect its photo or current camera view. For ready, supply the garment, dominant color, pattern, finish and silhouette descriptors. Only include secondaryHex when the second pattern color is clear. For unclear, give a reason.",
            "parameters": {"type": "OBJECT", "properties": properties, "required": ["status"]}}
