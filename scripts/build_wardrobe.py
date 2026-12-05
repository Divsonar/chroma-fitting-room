"""Rebuild CHROMA's original GLB wardrobe with Python 3, standard library only.

    python scripts/build_wardrobe.py                 # complete collection
    python scripts/build_wardrobe.py navy-jacket     # individual mesh

After generating meshes, run scripts/render_wardrobe.py to regenerate catalog
photographs from the exported assets and verify their runtime articulation.
"""

import argparse
from pathlib import Path

from wardrobe_garments import FABRICS, garment

ROOT = Path(__file__).resolve().parents[1]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("items", nargs="*")
    p.add_argument("--output", type=Path, default=ROOT / "frontend/public/wardrobe")
    args = p.parse_args()
    collection = [*FABRICS, "cobalt-frames", "silver-frames", "navy-cap", "ivory-bucket"]
    args.output.mkdir(parents=True, exist_ok=True)
    for item in args.items or collection:
        if item not in collection:
            p.error("Unknown catalog item " + item)
        if item in FABRICS:
            model = garment(item)
        else:
            from wardrobe_accessories import accessory

            model = accessory(item)
        path = args.output / (item + ".glb")
        polygons = model.write(path)
        print(f"{item:<16} {polygons:>7,} triangles  {path.stat().st_size:>9,} bytes", flush=True)


if __name__ == "__main__":
    main()
