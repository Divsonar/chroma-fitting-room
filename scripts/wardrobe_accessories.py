"""Original hollow headwear, articulated temple hardware and convex lenses."""

from math import cos, pi, sin

from wardrobe_mesh import TAU, Model, add, mix, smooth


def signed_power(x, p):
    return (1 if x >= 0 else -1) * abs(x) ** p


def eyewear(name):
    cobalt = name == "cobalt-frames"
    m = Model(name, skin="head")
    rim = m.material(
        "MainFabric", "#254ba0" if cobalt else "#b4bfca", 0.19 if cobalt else 0.23, 0.0 if cobalt else 0.88
    )
    steel = m.material("Hardware", "#b8bec8", 0.23, 0.90)
    tips = m.material("TempleTips", "#35445c", 0.33)
    glass = m.material("Lens", "#8aa7b3" if cobalt else "#e1edf0", 0.15, 0.03, 0.24 if cobalt else 0.095)
    pad = m.material("NosePad", "#dce4e2", 0.43, 0.06, 0.50)
    cx = 0.247

    def build_lens_and_temple(side):

        def outline(t):
            c = cos(t * TAU)
            s = sin(t * TAU)
            if cobalt:
                return 0.228 * signed_power(c, 0.72) * (1 + 0.12 * s), 0.134 * signed_power(
                    s, 0.74
                ) + 0.018 * c + 0.011 * s * c
            return 0.205 * signed_power(c, 0.9) * (1 + 0.08 * s), 0.163 * signed_power(
                s, 0.96
            ) + 0.012 * c + 0.007 * s * c

        def front(x):
            return 0.012 - 0.16 * x * x

        def rimpoint(t, alpha):
            rx, ry = outline(t)
            a = alpha * TAU
            k = 1 if cobalt else 0.25
            delta = 0.020 * k * cos(a)
            x = side * (cx + rx * (1 + delta / 0.228))
            y = ry * (1 + delta / 0.138)
            z = front(x) + (0.014 if cobalt else 0.006) * sin(a)
            return x, y, z

        m.surface(rim, 64, 10, rimpoint, reverse=side < 0)

        def lens(u, v, face):
            rx, ry = outline(u)
            rr = max(0.001, v)
            shrink = 0.924 if cobalt else 0.989
            x = side * (cx + rx * shrink * rr)
            y = ry * shrink * rr
            return x, y, front(x) + 0.020 * (1 - rr * rr) + face * (0.0027 + 0.0028 * (1 - rr * rr))

        for face in (-1, 1):
            m.surface(glass, 52, 6, lambda u, v, face=face: lens(u, v, face), reverse=face * side > 0)

        def temple(u, t):
            a = TAU * u
            droop = smooth((t - 0.60) / 0.32)
            x = side * (0.471 - 0.069 * t * t + 0.012 * sin(pi * t) + (0.0125 if cobalt else 0.006) * cos(a))
            y = 0.084 - 0.027 * t - 0.105 * droop + (0.022 if cobalt else 0.008) * sin(a)
            return x, y, -0.031 - 0.57 * t

        m.surface(rim, 12, 26, temple, reverse=side < 0)
        if not cobalt:
            m.tube(
                tips,
                [temple(0.5, 0.68 + 0.32 * i / 19) for i in range(20)],
                lambda t: 0.013 * (0.8 + 0.2 * sin(pi * t)),
            )
            m.tube(
                steel,
                [
                    (side * 0.095, 0.036, 0.003),
                    (side * 0.061, -0.004, -0.028),
                    (side * 0.076, -0.039, -0.049),
                ],
                0.006,
                8,
            )
            m.ellipsoid(pad, (side * 0.077, -0.056, -0.055), (0.016, 0.039, 0.013))
        for dx in [0, 0.025] if cobalt else [0]:
            m.ellipsoid(
                steel, (side * (0.461 - dx), 0.103, front(0.46) + 0.018), (0.008, 0.005, 0.003), 12, 6
            )
        m.ellipsoid(steel, (side * 0.46, 0.083, -0.052), (0.022, 0.016, 0.027), 14, 7)

    for side in (-1, 1):
        build_lens_and_temple(side)
    bridge = []
    for i in range(23):
        u = i / 22
        x = mix(-0.073, 0.073, u)
        bridge.append((x, 0.051 + (0.018 if cobalt else 0.030) * sin(pi * u), 0.010 + 0.010 * sin(pi * u)))
    m.tube(rim, bridge, 0.019 if cobalt else 0.0075, 10)
    # The fitting constraint defines one unit as the complete frame width.
    xmax = max(abs(p[0]) for part in m.parts.values() for p in part.p)
    for part in m.parts.values():
        part.p = [tuple(c / (2 * xmax) for c in p) for p in part.p]
    return m


def hat(name):
    cap = name == "navy-cap"
    m = Model(name, skin="head")
    main = m.material("MainFabric", "#263853" if cap else "#e5d9c0", 0.86, fabric=True)
    facing = m.material("Facing", "#314462" if cap else "#d5c7ab", 0.82, fabric=True)
    under = m.material("Lining", "#243146" if cap else "#c7b99e", 0.90, fabric=True)
    thread = m.material("Seam", "#576981" if cap else "#c4b697", 0.83)
    accent = m.material("Embroidery", "#a5b7c4" if cap else "#d4c7a9", 0.80)

    def cap_crown(u, v):
        a = u * TAU
        e = (1 - v) * pi * 0.5
        radius = max(0.002, sin(e)) ** 0.85
        seam = 1 + 0.008 * cos(a * 6) * sin(e * 2)
        fr = cos(a)
        return (
            0.5 * radius * sin(a) * seam,
            0.017 + 0.441 * max(0, cos(e)) ** 0.96 - 0.036 * fr * radius,
            -0.026 - 0.065 * v + 0.489 * radius * fr * seam,
        )

    def bucket_crown(u, v):
        a = u * TAU
        rad = 0.5 - 0.095 * v - 0.021 * smooth((v - 0.81) / 0.19)
        return (
            rad * sin(a) * (1 + 0.006 * cos(a * 6)),
            0.020 + 0.367 * v + 0.012 * sin(a * 2) * v,
            rad * 0.935 * cos(a),
        )

    crown = cap_crown if cap else bucket_crown
    m.surface(main, 54, 18, crown, uv=lambda u, v: (u * 7, 2.5 * v))
    m.surface(
        under,
        42,
        9,
        lambda u, v: tuple(c * (0.978 if i != 1 else 0.986) for i, c in enumerate(crown(u, v))),
        reverse=True,
    )
    if cap:
        # Six independent topstitched panel channels, eyelets, a covered button
        # and a bowed crescent bill with an actual lower surface and rolled lip.
        for panel in range(6):
            u = (panel + 0.5) / 6
            for delta in (-0.0026, 0.0026):
                m.tube(thread, [crown(u + delta, 0.026 + 0.923 * i / 27) for i in range(28)], 0.0017, 5)
            center = crown(panel / 6, 0.62)
            m.ellipsoid(facing, center, (0.012, 0.010, 0.009), 12, 6)
        m.ellipsoid(main, crown(0, 1), (0.030, 0.015, 0.030), 18, 8)

        def bill(u, v):
            a = (u - 0.5) * 2.67
            c = cos(a)
            s = sin(a)
            return (
                s * (0.47 + 0.098 * v),
                -0.010 - 0.095 * v + 0.039 * s * s + 0.022 * c * (1 - v),
                -0.017 + 0.461 * c + 0.386 * v * max(0, c) ** 1.15,
            )

        m.surface(main, 42, 12, bill, uv=lambda u, v: (u * 4, v * 2))
        m.surface(under, 42, 9, lambda u, v: add(bill(u, v), (0, -0.016, 0)), reverse=True)
        m.tube(facing, [add(bill(i / 50, 1), (0, -0.006, 0)) for i in range(51)], 0.008, 8)
        for row in (0.77, 0.85, 0.93):
            m.tube(thread, [add(bill(i / 46, row), (0, 0.002, 0)) for i in range(47)], 0.0018, 5)
        for x in (-0.027, 0.021):
            # Restrained stitched maker's bars on the front panel.
            coords = [(x - 0.027, 0.193, 0.406), (x - 0.002, 0.217, 0.398), (x + 0.023, 0.186, 0.408)]
            m.tube(accent, coords, 0.0055, 7)
    else:

        def top(u, v):
            p = crown(u, 1)
            r = max(0.001, 1 - v)
            return (
                p[0] * r,
                0.389 + 0.011 * cos(v * pi / 2) * sin(u * TAU * 2) + 0.019 * sin(pi * v),
                p[2] * r,
            )

        m.surface(main, 50, 10, top, uv=lambda u, v: (u * 5, v * 2))

        def brim(u, v):
            a = u * TAU
            rad = 0.5 + 0.172 * v + 0.014 * v * v * sin(a * 3 + 0.8)
            return (
                rad * sin(a),
                0.023 - 0.176 * v + 0.036 * sin(a * 2 - 0.24) * v * v + 0.014 * cos(a * 4 + 0.35) * v * v,
                rad * 0.936 * cos(a),
            )

        m.surface(main, 64, 14, brim, reverse=True, uv=lambda u, v: (u * 9, v * 2))
        m.surface(under, 64, 9, lambda u, v: add(brim(u, v), (0, -0.012, 0)))
        m.tube(facing, [add(brim(i / 72, 1), (0, -0.005, 0)) for i in range(73)], 0.0065, 8)
        for row in (0.19, 0.32, 0.45, 0.58, 0.71, 0.84, 0.94):
            m.tube(thread, [add(brim(i / 72, row), (0, 0.002, 0)) for i in range(73)], 0.0018, 5)
        for v in (0.08, 0.162):
            m.tube(facing, [add(crown(i / 60, v), (0, 0.002, 0)) for i in range(61)], 0.0042, 6)
        for panel in range(4):
            m.tube(thread, [crown((panel + 0.5) / 4, 0.16 + 0.82 * i / 19) for i in range(20)], 0.0022, 5)
    # The inner sweatband provides a readable opening from the underside.
    m.surface(
        under,
        52,
        4,
        lambda u, v: (0.480 * sin(TAU * u), 0.004 + 0.064 * v, 0.452 * cos(TAU * u) - (0.026 if cap else 0)),
        reverse=True,
    )
    return m


def accessory(name):
    return eyewear(name) if name.endswith("frames") else hat(name)
