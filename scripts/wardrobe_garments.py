"""Sew six garments around one calibrated blend-skin armature."""

import itertools
from math import asin, cos, exp, pi, sin, sqrt

from wardrobe_mesh import TAU, Model, clamp, mix, sample, smooth

FABRICS = {
    "navy-jacket": ("#273951", "#2d415d", "#53647a", "#172737", "#38382f"),
    "sand-jacket": ("#bba782", "#bdac8d", "#927e5c", "#796c55", "#514339"),
    "white-shirt": ("#f1f1e9", "#e9eae2", "#c7c8bd", "#c9cfca", "#edece4"),
    "sky-shirt": ("#94b8d7", "#a2c4df", "#6f93b0", "#758da4", "#e5e6d9"),
    "ivory-knit": ("#e8dcc5", "#ded1b9", "#cab99b", "#c0b39b", "#bdb29c"),
    "pine-tee": ("#365949", "#365644", "#41624e", "#294536", "#45604e"),
}


def arm_influence(side, t):
    upper = 1 if side > 0 else 3
    lower = upper + 1
    shoulder = smooth((t + 0.025) / 0.21)
    elbow = smooth((t - 0.39) / 0.26)
    return (0, upper, lower, 0), (1 - shoulder, shoulder * (1 - elbow), shoulder * elbow, 0)


def garment(name):
    m = Model(name, skin=True)
    colors = FABRICS[name]
    blazer = name == "navy-jacket"
    chore = name == "sand-jacket"
    jacket = blazer or chore
    knit = name == "ivory-knit"
    tee = name == "pine-tee"
    shirt = name.endswith("shirt")
    main = m.material("MainFabric", colors[0], 0.83, fabric=True)
    facing = m.material("Facing", colors[1], 0.74, fabric=True)
    stitch = m.material("Seam", colors[2], 0.88)
    lining = m.material("Lining", colors[3], 0.74)
    hardware = m.material("Hardware", colors[4], 0.38, 0.07)
    top = 0.115
    length = 1.43 if blazer else 1.38 if chore else 1.42 if shirt else 1.32 if knit else 1.31
    # Half-width, front fullness and back fullness, sampled along a curved block.
    body = [
        (0, 0.168, 0.116, 0.118),
        (0.048, 0.27, 0.137, 0.137),
        (0.103, 0.465, 0.169, 0.171),
        (0.146, 0.489, 0.193, 0.182),
        (0.23, 0.474, 0.209, 0.187),
        (0.34, 0.441, 0.225, 0.191),
        (0.44, 0.422, 0.219, 0.193),
        (0.57, 0.397, 0.21, 0.185),
        (0.74, 0.376, 0.186, 0.163),
        (0.93, 0.362, 0.185, 0.155),
        (1.12, 0.391, 0.205, 0.182),
        (1.35, 0.386, 0.200, 0.179),
        (1.48, 0.378, 0.191, 0.178),
    ]

    def radii(d):
        r, front, back = sample(body, max(0, d))
        if jacket:
            extra = 0.014 + 0.012 * smooth(d / 0.19)
            return r + extra, front + 0.047, back + 0.031
        if knit:
            return r + 0.018, front + 0.013, back + 0.011
        if tee:
            return r + 0.012, front + 0.01, back + 0.008
        return r, front, back

    def gap(d):
        if not jacket:
            return 0.0
        if blazer:
            return sample(
                [
                    (0, 0.135),
                    (0.12, 0.185),
                    (0.28, 0.184),
                    (0.5, 0.125),
                    (0.79, 0.030),
                    (0.94, 0.012),
                    (1.20, 0.045),
                    (1.48, 0.114),
                ],
                d,
            )[0]
        return sample(
            [(0, 0.10), (0.16, 0.139), (0.38, 0.084), (0.72, 0.064), (1.05, 0.069), (1.48, 0.09)], d
        )[0]

    def body_depth(x, d, front=True):
        r, f, b = radii(d)
        t = clamp(x / r, -0.999, 0.999)
        fac = sqrt(max(0.001, 1 - t * t))
        # Front darts, vertical drape and lower-side bias folds. The accent
        # creases are geometry, so specular and diffuse light cross them.
        side = abs(t)
        loose = smooth((d - 0.17) / 0.45)
        drape = sin(t * 17.9 + d * 2.4) * 0.0055 + sin(t * 33.1 - d * 2.5) * 0.0028
        hemfold = 0.009 * cos(t * 17 + d * 2) * smooth((d - 0.80) / 0.52)
        diagonal = 0.013 * exp(-(((d - 0.44 - 0.31 * side) / 0.058) ** 2)) * sin(side * 4)
        for crease, slope in ((0.91, 0.19), (1.055, -0.25)):
            diagonal += 0.009 * exp(-(((d - crease - slope * t) / 0.038) ** 2)) * smooth((side - 0.15) / 0.6)
        if blazer:
            drape *= 0.45
            hemfold *= 0.50
        if knit:
            drape *= 1.25
        return (1 if front else -1) * (
            (f if front else b) * fac**0.79 + (drape + hemfold + diagonal) * fac * loose
        )

    def outer(theta, d, side, inside=0.0):
        r, _, _ = radii(d)
        x = side * r * sin(theta)
        y = top - d
        co = cos(theta)
        y -= max(0, co) ** 3 * 0.085 * (1 - smooth(d / 0.16))
        y += (0.073 if jacket else 0.060) * abs(sin(theta)) ** 0.8 * (1 - smooth((d - 0.12) / 0.30))
        if d > length - 0.19:
            y += 0.023 * max(0, sin(theta)) ** 2 * smooth((d - length + 0.19) / 0.19)
            if shirt:
                y -= 0.025 * abs(co) ** 3 * smooth((d - length + 0.19) / 0.19)
        z = body_depth(x, d, co >= 0)
        return x - inside * side * sin(theta), y, z - inside * co

    def body_skin(u, v, p):
        x, y, _ = p
        w = 0.26 * smooth((abs(x) - 0.32) / 0.15) * (1 - smooth((-0.055 - y) / 0.28))
        return (0, 1 if x > 0 else 3, 0, 0), (1 - w, w, 0, 0)

    def curved_front(x, y, dz=0.009):
        return (x, y, body_depth(x, top - y) + dz)

    def sewn_line(mat, coords, rad=0.0028, dz=0.01):
        points = []
        for a, b in itertools.pairwise(coords):
            for i in range(5):
                points.append(curved_front(mix(a[0], b[0], i / 5), mix(a[1], b[1], i / 5), dz))
        points.append(curved_front(*coords[-1], dz))
        m.tube(mat, points, rad)

    def front_patch(mat, xy, dz=0.014, thickness=0.006):
        def project(x, y):
            return body_depth(x, top - y) + (dz(x, y) if callable(dz) else dz)

        m.patch(mat, [(x, y, project(x, y)) for x, y in xy], thickness, project=project)

    def build_body_panel(side):

        def point(u, v, thick=0.0):
            d = v * length
            ang = asin(clamp(gap(d) / radii(d)[0], 0, 0.94))
            return outer(mix(ang, pi, u), d, side, thick)

        # A side opening under the partly inserted sleeve cap. The dark inner
        # surface and the rolled facing remain visible when the arm is lifted.
        def kept(u, v):
            d = v * length
            return not (0.15 < d < 0.36 and abs(u - 0.50) < 0.086 * sin(pi * (d - 0.15) / 0.21))

        m.surface(
            main, 36, 37, point, reverse=side > 0, skin=body_skin, uv=lambda u, v: (u * 6, v * 8), keep=kept
        )
        m.surface(
            lining,
            22,
            22,
            lambda u, v: point(u, v, 0.009),
            reverse=side < 0,
            skin=body_skin,
            uv=lambda u, v: (u * 6, v * 8),
            keep=kept,
        )
        for edge in [0, 1] if jacket else [1]:
            points = [point(edge, i / 40, 0.001) for i in range(41)]
            m.tube(facing, points, 0.0045)
        hem = [point(i / 40, 1) for i in range(41)]
        m.tube(facing, hem, 0.005)
        stitchline = [
            outer(
                mix(asin(clamp(gap(length - 0.018) / radii(length - 0.018)[0], 0, 0.94)), pi, i / 40),
                length - 0.015,
                side,
            )
            for i in range(41)
        ]
        m.tube(stitch, stitchline, 0.0021)
        if blazer:
            lapel = [
                (0.135, 0.090),
                (0.236, 0.042),
                (0.295, -0.056),
                (0.343, -0.114),
                (0.277, -0.119),
                (0.345, -0.172),
                (0.222, -0.305),
                (0.076, -0.610),
                (0.032, -0.704),
                (0.106, -0.255),
            ]
            xy = [(side * x, y) for x, y in lapel]
            front_patch(facing, xy, lambda x, y: 0.016 + 0.021 * clamp((abs(x) - 0.08) / 0.21), 0.009)
            sewn_line(
                stitch,
                [(side * 0.294, -0.065), (side * 0.333, -0.109), (side * 0.268, -0.115)],
                0.0022,
                0.037,
            )
            # Slanted welt and soft hip flap sit on the outer forepart.
            flap = [
                (side * 0.113, -0.829),
                (side * 0.352, -0.786),
                (side * 0.352, -0.861),
                (side * 0.131, -0.90),
            ]
            front_patch(main, flap, 0.024)
            sewn_line(facing, [flap[0], flap[1]], 0.006, 0.036)
            if side > 0:
                sewn_line(facing, [(0.206, -0.332), (0.344, -0.309)], 0.012, 0.019)
            sewn_line(
                stitch, [(side * 0.243, -0.43), (side * 0.224, -0.74), (side * 0.266, -1.095)], 0.0022, 0.008
            )
        if chore:
            for x, y, w, h in [(0.256, -0.40, 0.153, 0.17), (0.25, -0.918, 0.216, 0.21)]:
                xy = [
                    (side * (x - w / 2), y),
                    (side * (x + w / 2), y + 0.009),
                    (side * (x + w / 2), y - h + 0.025),
                    (side * (x + w / 2 - 0.025), y - h),
                    (side * (x - w / 2 + 0.015), y - h),
                ]
                front_patch(facing, xy, 0.017)
                sewn_line(stitch, xy + [xy[0]], 0.003, 0.023)
                sewn_line(stitch, [xy[0], xy[1]], 0.004, 0.031)
        if shirt and side > 0:
            xy = [(0.149, -0.297), (0.31, -0.284), (0.305, -0.441), (0.222, -0.477), (0.151, -0.441)]
            front_patch(main, xy, 0.011)
            sewn_line(stitch, xy + [xy[0]], 0.0018, 0.014)
        # A visible shoulder seam follows the actual ridge on each side.
        a = [(0.145, 0.062), (0.26, 0.023), (0.378, -0.003), (0.458, -0.041)]
        sewn_line(stitch, [(side * x, y) for x, y in a], 0.0027, 0.008)

    for side in (-1, 1):
        build_body_panel(side)

    # The collar has an outside and an inside, with an open neck aperture.
    def collar(u, v):
        cut = 0.91 if blazer else 0.48 if chore else 0.18 if shirt else 0.0
        a = mix(cut, TAU - cut, u)
        front = max(0, cos(a))
        if tee or knit:
            r = mix(0.159, 0.210, v)
            return r * sin(a), 0.12 - 0.085 * front**3 - 0.024 * v, (0.114 + 0.025 * v) * cos(a)
        r = 0.162 + (0.035 if jacket else 0.011) * v
        return (
            r * sin(a),
            0.095 - 0.068 * front**3 + (0.042 if jacket else 0.064) * v,
            (0.119 + 0.012 * v) * cos(a),
        )

    m.surface(facing, 48, 4, collar, uv=lambda u, v: (u * 4, v))
    m.surface(
        lining,
        36,
        3,
        lambda u, v: tuple((x * 0.97 if i != 1 else x) for i, x in enumerate(collar(u, v))),
        reverse=True,
    )
    m.tube(facing, [collar(i / 48, 1) for i in range(49)], 0.0035)
    if shirt or chore:
        for side in (-1, 1):
            xy = [
                (side * 0.012, 0.047),
                (side * 0.111, 0.107),
                (side * 0.198, 0.071),
                (side * 0.269, -0.017),
                (side * 0.140, -0.131),
                (side * 0.083, -0.047),
            ]
            front_patch(facing, xy, lambda x, y: 0.022 + max(0, -y) * 0.10, 0.007)
            sewn_line(stitch, [xy[3], xy[4], xy[5]], 0.002, 0.030)
    if shirt:
        # Button stand follows the curved shirt front rather than a flat quad.
        m.surface(
            facing,
            3,
            36,
            lambda u, v: curved_front(mix(-0.018, 0.021, u), mix(0.026, top - length + 0.01, v), 0.008),
            reverse=True,
            uv=lambda u, v: (u * 0.2, v * 7),
        )
        for x in (-0.016, 0.019):
            sewn_line(stitch, [(x, 0.015), (x, top - length + 0.016)], 0.0015, 0.012)

    def button(x, y, r, raised=0.025):
        p = curved_front(x, y, raised)
        m.ellipsoid(hardware, p, (r, r, 0.006), 16, 7)
        for s in (-1, 1):
            m.ellipsoid(stitch, (p[0] + r * 0.33 * s, p[1], p[2] + 0.005), (r * 0.12, r * 0.13, 0.0018), 7, 4)

    if shirt:
        for y in (-0.075, -0.227, -0.394, -0.56, -0.726, -0.892, -1.059, -1.212):
            button(0.001, y, 0.012, 0.016)
    if blazer:
        for y in (-0.729, -0.916):
            button(0.039, y, 0.022, 0.031)
    if chore:
        for y in (-0.23, -0.43, -0.63, -0.83, -1.03, -1.20):
            button(0.085, y, 0.019, 0.030)

    def build_sleeve(side):
        # Cloth over the clavicle and rounded deltoid spans the moving joint.
        # Both ends overlap the body/arm surfaces; the arm-side weights increase
        # gradually so that a raised elbow cannot expose a gap to the camera.
        def yoke(u, v):
            a = u * TAU
            x = side * mix(0.148, 0.594 if jacket else 0.575, v)
            top_y = sample(
                [
                    (0, 0.109),
                    (0.18, 0.132),
                    (0.44, 0.119),
                    (0.67, 0.085),
                    (0.82, 0.050),
                    (0.96, -0.005),
                    (1, -0.045),
                ],
                v,
            )[0]
            low = sample([(0, 0.026), (0.20, -0.07), (0.56, -0.18), (0.82, -0.244), (1, -0.085)], v)[0]
            depth = sample(
                [(0, 0.055), (0.18, 0.092), (0.52, 0.144), (0.73, 0.155), (0.89, 0.134), (1, 0.018)], v
            )[0]
            return x, mix(low, top_y, (1 + cos(a)) * 0.5), depth * sin(a) + 0.006

        def yoke_skin(u, v, p):
            w = smooth((v - 0.27) / 0.73) * 0.88
            return (0, 1 if side > 0 else 3, 0, 0), (1 - w, w, 0, 0)

        m.surface(main, 24, 24, yoke, reverse=side < 0, skin=yoke_skin, uv=lambda u, v: (u * 3, v * 2))
        sleeve_length = 0.32 if tee else 0.97 if blazer else 1.0

        def sleeve(u, t, extra=0.0):
            a = u * TAU
            dx = side * (0.454 + 0.239 * t - 0.024 * exp(-((t / 0.11) ** 2)))
            y = 0.021 - 1.18 * t
            z = 0.015 * t + 0.045 * t * t
            rx, rz = sample(
                [
                    (0, 0.004, 0.006),
                    (0.022, 0.052, 0.063),
                    (0.052, 0.089, 0.102),
                    (0.10, 0.122, 0.143),
                    (0.17, 0.137, 0.151),
                    (0.265, 0.132, 0.143),
                    (0.37, 0.114, 0.122),
                    (0.50, 0.105, 0.115),
                    (0.63, 0.103, 0.116),
                    (0.84, 0.085, 0.094),
                    (1, 0.076, 0.085),
                ],
                t,
            )
            crown = smooth(t / 0.13)
            if jacket:
                rx += 0.017 * crown
                rz += 0.021 * crown
            if knit:
                rx += 0.011 * crown
                rz += 0.010 * crown
            ridge = 0.009 * sin(a * 5 - t * 3) * smooth(t / 0.17) * (0.6 + 0.4 * cos(t * 7))
            for mid, ampl in ((0.44, 0.008), (0.53, -0.008), (0.785, 0.006), (0.889, 0.005)):
                ridge += ampl * exp(-(((t - mid - 0.028 * sin(a + side * 0.5)) / 0.024) ** 2))
            radial = (rx + ridge + extra) * cos(a)
            return dx + side * radial, y + 0.175 * radial, z + (rz + ridge + extra) * sin(a)

        def sleeve_skin(u, v, p):
            return arm_influence(side, v * sleeve_length)

        m.surface(
            main,
            24,
            26,
            lambda u, v: sleeve(u, v * sleeve_length),
            reverse=side < 0,
            skin=sleeve_skin,
            uv=lambda u, v: (u * 3, v * 7),
        )
        cuff = 0.095 if shirt or knit or chore else 0.022

        def cuff_point(u, v):
            return sleeve(u, mix(sleeve_length - cuff, sleeve_length, v), 0.0045)

        def cuff_skin(u, v, p):
            return arm_influence(side, mix(sleeve_length - cuff, sleeve_length, v))

        m.surface(
            facing, 26, 4, cuff_point, reverse=side < 0, skin=cuff_skin, uv=lambda u, v: (u * 4, v * 0.75)
        )
        m.surface(
            lining,
            24,
            3,
            lambda u, v: sleeve(u, mix(sleeve_length - 0.085, sleeve_length, v), -0.006),
            reverse=side > 0,
            skin=cuff_skin,
        )
        for end in (sleeve_length - cuff, sleeve_length - 0.002):
            m.tube(
                stitch,
                [sleeve(i / 32, end, 0.0055) for i in range(33)],
                0.0022,
                5,
                skin=lambda u, v, p, t=end: arm_influence(side, t),
            )
        # Inset armhole cap seam and two-piece sleeve seam.
        cap = [
            (
                side * (0.431 + 0.022 * (1 - cos(TAU * i / 40))),
                0.015 - 0.163 * (1 - cos(TAU * i / 40)),
                0.148 * sin(TAU * i / 40),
            )
            for i in range(41)
        ]
        m.tube(facing, cap, 0.0033, 6, skin=lambda u, v, p: arm_influence(side, 0.13))
        seam = [sleeve(0.78, 0.15 + i / 28 * (sleeve_length - 0.15), 0.001) for i in range(29)]
        m.tube(stitch, seam, 0.002, 5, skin=lambda u, v, p: arm_influence(side, clamp(-p[1] / 1.16)))
        if blazer or shirt:
            for index in range(3 if blazer else 1):
                t = sleeve_length - 0.043 - index * 0.035
                p = sleeve(0.13, t, 0.008)
                r = 0.012 if blazer else 0.010
                m.ellipsoid(
                    hardware, p, (r, r, 0.005), 12, 5, skin=lambda u, v, p, t=t: arm_influence(side, t)
                )

    for side in (-1, 1):
        build_sleeve(side)
    return m
