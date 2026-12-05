"""Small indexed surface and GLB writer for CHROMA's original wardrobe.

The exported coordinate system is the wearer's left (+X), up (+Y), front (+Z).
All coordinates are expressed in shoulder widths. No external geometry or DCC
software is required to rebuild the source assets.
"""

from __future__ import annotations

import itertools
import json
import math
import struct
import sys
import zlib
from array import array
from collections import defaultdict
from pathlib import Path
from tempfile import NamedTemporaryFile

TAU = math.tau


def write_asset(path: Path, content: bytes) -> None:
    """A concurrent dev server or cloud build always reads a complete asset."""
    temporary = None
    try:
        with NamedTemporaryFile(dir=path.parent, prefix="." + path.name + ".", delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(content)
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


SPINE = (0, 0, 0, 0), (1.0, 0.0, 0.0, 0.0)
JOINTS = [
    ("Spine", (0.0, 0.0, 0.0), None),
    ("UpperArm.L", (0.50, 0.0, 0.0), 0),
    ("Forearm.L", (0.12, -0.60, 0.015), 1),
    ("UpperArm.R", (-0.50, 0.0, 0.0), 0),
    ("Forearm.R", (-0.12, -0.60, 0.015), 3),
]


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def mul(a, t):
    return tuple(x * t for x in a)


def unit(a):
    return mul(a, 1 / max(1e-12, math.sqrt(sum(x * x for x in a))))


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def clamp(x, low=0.0, high=1.0):
    return max(low, min(high, x))


def mix(a, b, t):
    return a * (1 - t) + b * t


def smooth(t):
    t = clamp(t)
    return t * t * (3 - 2 * t)


def sample(values, t):
    if t <= values[0][0]:
        return values[0][1:]
    for a, b in itertools.pairwise(values):
        if t <= b[0]:
            u = (t - a[0]) / (b[0] - a[0])
            return tuple(mix(x, y, u) for x, y in zip(a[1:], b[1:]))
    return values[-1][1:]


def srgb(color):
    values = [int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v < 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in values]


def woven_normal(size=64):
    """Seamless diagonal twill at two yarn scales, stored inside the GLB."""

    def height(x, y):
        warp = math.sin(TAU * x / 8)
        weft = math.sin(TAU * y / 8)
        diagonal = math.cos(TAU * (x - y) / 16)
        return (
            0.48 * warp * (0.55 + 0.35 * diagonal)
            + 0.43 * weft * (0.55 - 0.35 * diagonal)
            + 0.11 * math.sin(TAU * (x + y) / 4)
        )

    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            n = unit((height(x - 1, y) - height(x + 1, y), height(x, y - 1) - height(x, y + 1), 2.6))
            rows.extend(round(127.5 * (c + 1)) for c in n)

    def chunk(name, data):
        return (
            struct.pack(">I", len(data))
            + name
            + data
            + struct.pack(">I", zlib.crc32(name + data) & 0xFFFFFFFF)
        )

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">2I5B", size, size, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows, 9))
        + chunk(b"IEND", b"")
    )


class Primitive:
    def __init__(self):
        self.p = []
        self.uv = []
        self.j = []
        self.w = []
        self.ix = []

    def vertex(self, pos, uv, skin=SPINE):
        i = len(self.p)
        self.p.append(tuple(pos))
        self.uv.append(uv)
        joints, weights = skin
        self.j.append(tuple(joint if weight else 0 for joint, weight in zip(joints, weights, strict=True)))
        self.w.append(weights)
        return i

    def normals(self):
        normals = [[0.0, 0.0, 0.0] for _ in self.p]
        for k in range(0, len(self.ix), 3):
            a, b, c = self.ix[k : k + 3]
            n = cross(sub(self.p[b], self.p[a]), sub(self.p[c], self.p[a]))
            for i in (a, b, c):
                for axis in range(3):
                    normals[i][axis] += n[axis]
        return [unit(n) if any(abs(v) > 1e-15 for v in n) else (0.0, 0.0, 1.0) for n in normals]


class Model:
    def __init__(self, name, skin=False):
        self.name = name
        self.skin = skin
        self.parts = defaultdict(Primitive)
        self.materials = {}
        self.weave = False

    def material(self, name, color, rough=0.65, metal=0.0, alpha=1.0, fabric=False):
        value = {
            "name": name,
            "doubleSided": True,
            "pbrMetallicRoughness": {
                "baseColorFactor": srgb(color) + [alpha],
                "metallicFactor": metal,
                "roughnessFactor": rough,
            },
        }
        if alpha < 1:
            value.update(alphaMode="BLEND")
        if fabric:
            self.weave = True
            value["normalTexture"] = {"index": 0, "scale": 0.25}
        self.materials[name] = value
        return name

    def surface(self, mat, nu, nv, fn, *, reverse=False, skin=None, uv=None, keep=None):
        p = self.parts[mat]
        start = len(p.p)
        for row in range(nv + 1):
            for col in range(nu + 1):
                u = col / nu
                v = row / nv
                pos = fn(u, v)
                p.vertex(pos, uv(u, v) if uv else (u, v), skin(u, v, pos) if skin else SPINE)
        for row in range(nv):
            for col in range(nu):
                if keep and not keep((col + 0.5) / nu, (row + 0.5) / nv):
                    continue
                a = start + row * (nu + 1) + col
                b = a + 1
                c = a + nu + 1
                d = c + 1
                p.ix.extend((a, c, b, b, c, d) if reverse else (a, b, c, b, d, c))

    def tube(self, mat, points, radius, sides=7, skin=None):
        if len(points) < 2:
            return
        frames = []
        for i, point in enumerate(points):
            t = unit(sub(points[min(len(points) - 1, i + 1)], points[max(0, i - 1)]))
            ref = (0, 0, 1) if abs(t[2]) < 0.94 else (0, 1, 0)
            a = unit(cross(t, ref))
            b = unit(cross(t, a))
            frames.append((point, a, b))

        def ring(u, v):
            idx = round(v * (len(points) - 1))
            p, a, b = frames[idx]
            rr = radius(v) if callable(radius) else radius
            return add(p, add(mul(a, rr * math.cos(u * TAU)), mul(b, rr * math.sin(u * TAU))))

        self.surface(mat, sides, len(points) - 1, ring, skin=skin)

    def ellipsoid(self, mat, center, radii, nu=16, nv=8, skin=None):
        def pt(u, v):
            a = u * TAU
            b = 0.001 + (math.pi - 0.002) * v
            return add(
                center,
                (
                    radii[0] * math.sin(b) * math.cos(a),
                    radii[1] * math.cos(b),
                    radii[2] * math.sin(b) * math.sin(a),
                ),
            )

        self.surface(mat, nu, nv, pt, skin=skin)

    def patch(self, mat, points, thickness=0.004, skin=None, project=None):
        """Triangulate a small curved sewn part in its local XY pattern plane."""
        pp = [tuple(p) for p in points]
        if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pp, pp[1:] + pp[:1])) < 0:
            pp.reverse()

        def turn(a, b, c):
            return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

        faces = []
        ids = list(range(len(pp)))
        while len(ids) > 3:
            for i, b in enumerate(ids):
                a = ids[i - 1]
                c = ids[(i + 1) % len(ids)]
                if turn(pp[a], pp[b], pp[c]) <= 1e-9:
                    continue
                if any(
                    all(turn(pp[x], pp[y], pp[k]) > 1e-9 for x, y in ((a, b), (b, c), (c, a)))
                    for k in ids
                    if k not in (a, b, c)
                ):
                    continue
                faces.append((a, b, c))
                ids.pop(i)
                break
            else:
                raise ValueError("Invalid sewing pattern in " + self.name)
        faces.append(tuple(ids))
        p = self.parts[mat]
        subdivisions = 7 if project else 1

        def vertex(pos, layer):
            x, y, z = pos
            z = project(x, y) if project else z
            point = (x, y, z + layer)
            return p.vertex(point, (x * 6, y * 6), skin(0, 0, point) if skin else SPINE)

        for layer in (0.0, -thickness):
            seen = {}
            for ia, ib, ic in faces:
                a, b, c = pp[ia], pp[ib], pp[ic]
                indices = {}
                for i in range(subdivisions + 1):
                    for j in range(subdivisions + 1 - i):
                        q = i / subdivisions
                        r = j / subdivisions
                        pos = tuple((1 - q - r) * x + q * y + r * z for x, y, z in zip(a, b, c))
                        key = tuple(round(s, 7) for s in pos[:2])
                        if key not in seen:
                            seen[key] = vertex(pos, layer)
                        indices[i, j] = seen[key]
                for i in range(subdivisions):
                    for j in range(subdivisions - i):
                        triangles = [(indices[i, j], indices[i + 1, j], indices[i, j + 1])]
                        if i + j < subdivisions - 1:
                            triangles.append((indices[i + 1, j], indices[i + 1, j + 1], indices[i, j + 1]))
                        for face in triangles:
                            p.ix.extend(face if layer == 0 else reversed(face))
        for a, b in zip(pp, pp[1:] + pp[:1]):
            for j in range(subdivisions):
                q = j / subdivisions
                r = (j + 1) / subdivisions
                left = tuple(mix(x, y, q) for x, y in zip(a, b))
                right = tuple(mix(x, y, r) for x, y in zip(a, b))
                ids = [
                    vertex(k, l) for k, l in [(left, 0), (left, -thickness), (right, 0), (right, -thickness)]
                ]
                p.ix.extend((ids[0], ids[1], ids[2], ids[2], ids[1], ids[3]))

    def write(self, path):
        data = bytearray()
        views = []
        access = []

        def view(raw, target=None):
            data.extend(b"\0" * (-len(data) % 4))
            at = len(data)
            data.extend(raw)
            entry = {"buffer": 0, "byteOffset": at, "byteLength": len(raw)}
            if target:
                entry["target"] = target
            views.append(entry)
            return len(views) - 1

        def accessor(rows, kind, fmt="f", target=34962, bounds=False):
            flat = array(fmt, (c for row in rows for c in row))
            if sys.byteorder != "little":
                flat.byteswap()
            value = {
                "bufferView": view(flat.tobytes(), target),
                "componentType": {"f": 5126, "B": 5121, "H": 5123, "I": 5125}[fmt],
                "count": len(rows),
                "type": kind,
            }
            if bounds:
                value.update(min=[min(col) for col in zip(*rows)], max=[max(col) for col in zip(*rows)])
            access.append(value)
            return len(access) - 1

        mats = list(self.materials)
        nodes = [{"name": self.name, "mesh": 0}]
        prims = []
        doc = {
            "asset": {"version": "2.0", "generator": "CHROMA procedural tailoring workshop"},
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": nodes,
            "materials": list(self.materials.values()),
            "bufferViews": views,
            "accessors": access,
        }
        if self.weave:
            doc["samplers"] = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]
            doc["images"] = [
                {"name": "Twill weave normal", "mimeType": "image/png", "bufferView": view(woven_normal())}
            ]
            doc["textures"] = [{"source": 0, "sampler": 0}]
        for mat, p in self.parts.items():
            attrs = {
                "POSITION": accessor(p.p, "VEC3", bounds=True),
                "NORMAL": accessor(p.normals(), "VEC3"),
                "TEXCOORD_0": accessor(p.uv, "VEC2"),
            }
            if self.skin:
                attrs.update(JOINTS_0=accessor(p.j, "VEC4", "B"), WEIGHTS_0=accessor(p.w, "VEC4"))
            idx = accessor([(i,) for i in p.ix], "SCALAR", "H" if len(p.p) < 65536 else "I", 34963)
            prims.append({"mode": 4, "material": mats.index(mat), "attributes": attrs, "indices": idx})
        doc["meshes"] = [{"name": self.name, "primitives": prims}]
        if self.skin:
            nodes[0]["skin"] = 0
            doc["scenes"][0]["nodes"].append(1)
            world = []
            inverse = []
            rig = [("Head", (0.0, 0.0, 0.0), None)] if self.skin == "head" else JOINTS
            for i, (name, pos, parent) in enumerate(rig):
                n = {"name": name, "translation": list(pos)}
                nodes.append(n)
                if parent is not None:
                    nodes[1 + parent].setdefault("children", []).append(1 + i)
                center = add(world[parent], pos) if parent is not None else pos
                world.append(center)
                inverse.append((1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -center[0], -center[1], -center[2], 1))
            doc["skins"] = [
                {
                    "name": "Head mount" if self.skin == "head" else "Tailoring armature",
                    "joints": list(range(1, len(rig) + 1)),
                    "skeleton": 1,
                    "inverseBindMatrices": accessor(inverse, "MAT4", target=None),
                }
            ]
        doc["buffers"] = [{"byteLength": len(data)}]
        head = json.dumps(doc, separators=(",", ":")).encode()
        head += b" " * (-len(head) % 4)
        data.extend(b"\0" * (-len(data) % 4))
        glb = (
            struct.pack("<4sII", b"glTF", 2, 28 + len(head) + len(data))
            + struct.pack("<I4s", len(head), b"JSON")
            + head
            + struct.pack("<I4s", len(data), b"BIN\0")
            + data
        )
        write_asset(path, glb)
        return sum(len(p.ix) // 3 for p in self.parts.values())
