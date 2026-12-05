import * as THREE from 'three'
import {
  TAU, extrude, finished, hoop, line, materials, oval, phys, piece,
  pipe, pixels, plaque, surface, vec, type Materials, type Sample,
} from './workshop'

const group = () => new THREE.Group()

function eyeglassOutline(sunglass: boolean) {
  const p = new THREE.Shape()
  if (sunglass) {
    p.moveTo(-0.51, 0.225)
    p.bezierCurveTo(-0.29, 0.287, 0.25, 0.296, 0.53, 0.351)
    p.bezierCurveTo(0.595, 0.353, 0.56, 0.19, 0.515, 0.091)
    p.bezierCurveTo(0.428, -0.235, 0.342, -0.338, 0.105, -0.345)
    p.bezierCurveTo(-0.193, -0.365, -0.382, -0.265, -0.451, -0.103)
    p.bezierCurveTo(-0.523, 0.043, -0.578, 0.183, -0.51, 0.225)
  } else {
    p.moveTo(-0.49, 0.149)
    p.bezierCurveTo(-0.433, 0.346, -0.23, 0.396, 0.058, 0.395)
    p.bezierCurveTo(0.368, 0.408, 0.515, 0.305, 0.511, 0.079)
    p.bezierCurveTo(0.503, -0.177, 0.318, -0.413, 0.018, -0.422)
    p.bezierCurveTo(-0.254, -0.432, -0.475, -0.25, -0.495, -0.042)
    p.bezierCurveTo(-0.511, 0.027, -0.504, 0.097, -0.49, 0.149)
  }
  return p
}

function eyewear(m: Materials, sunglasses: boolean) {
  const out = group()
  const shape = eyeglassOutline(sunglasses)
  const rim = sunglasses ? m.acetate : m.silver
  const cx = sunglasses ? 0.608 : 0.605
  const rimZ = (x: number) => 0.46 - 0.17 * x * x
  for (const sign of [-1, 1]) {
    const eye = (t: number, scaleX = 1, scaleY = 1) => {
      const p = shape.getPointAt(t)
      return new THREE.Vector2(sign * (cx + p.x * scaleX), p.y * scaleY)
    }
    const insetX = sunglasses ? 0.79 : 0.979, insetY = sunglasses ? 0.74 : 0.974
    if (sunglasses) {
      const rimPath = new THREE.Shape(Array.from({ length: 55 }, (_, i) => eye(i / 54)))
      rimPath.holes.push(new THREE.Path(Array.from({ length: 55 }, (_, i) => eye(1 - i / 54, insetX, insetY))))
      const geometry = extrude(rimPath, 0.074, 0.022)
      const pos = geometry.getAttribute('position'), normal = geometry.getAttribute('normal')
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i)
        pos.setZ(i, pos.getZ(i) + rimZ(x))
        const n = vec(normal.getX(i) + 0.34 * x * normal.getZ(i), normal.getY(i), normal.getZ(i)).normalize()
        normal.setXYZ(i, n.x, n.y, n.z)
      }
      piece(out, geometry, rim)
    } else {
      pipe(out, rim, t => { const p = eye(t); return vec(p.x, p.y, rimZ(p.x)) }, 0.0205, 56, true)
    }
    // A biconvex surface meets the groove of the frame. Its changing normal
    // bends the studio reflection across the lens as the viewer moves.
    for (const face of [1, -1]) {
      const geometry = surface(48, 7, (u, v) => {
        const p = eye(face * sign > 0 ? u : 1 - u, insetX, insetY)
        const r = v * 0.9998 + 0.0002
        const x = sign * cx + (p.x - sign * cx) * r
        const z = rimZ(x) + 0.057 * (1 - r * r) + face * (0.009 + 0.014 * (1 - r * r))
        return vec(x, p.y * r, z)
      })
      piece(out, geometry, sunglasses ? m.sunLens : m.clearLens)
    }
    const hingeX = sunglasses ? 1.137 : 1.11, y = sunglasses ? 0.212 : 0.15
    const temple = (u: number, v: number) => {
      const t = v, angle = u * TAU
      const bend = THREE.MathUtils.smoothstep(t, 0.57, 0.925)
      const width = sunglasses ? 0.029 : 0.014
      const height = sunglasses ? 0.049 + 0.031 * (1 - t) : 0.016
      return vec(sign * (hingeX - 0.24 * t * t + 0.035 * Math.sin(Math.PI * t) + width * Math.cos(angle)),
        y - 0.029 * t - 0.185 * bend + height * Math.sin(angle),
        rimZ(hingeX) - 0.02 - 1.41 * t)
    }
    piece(out, surface(12, 25, (u, v) => temple(sign === 1 ? 1 - u : u, v)), rim)
    if (!sunglasses) {
      pipe(out, m.darkAcetate, t => {
        const p = temple(0, 0.66 + t * 0.34)
        p.x -= sign * 0.012
        return p
      }, 0.027, 16)
      line(out, m.steel, [[sign * 0.19, 0.01, 0.415], [sign * 0.139, -0.047, 0.34], [sign * 0.185, -0.09, 0.332]], 0.014)
      oval(out, m.clearLens, [sign * 0.189, -0.098, 0.321], [0.036, 0.095, 0.031]).rotation.z = sign * 0.25
    }
    plaque(out, m.steel, [sign * hingeX, y, rimZ(hingeX) - 0.05], 0.054, sunglasses ? 0.087 : 0.045, 0.15, 0.012, 0.006)
    if (sunglasses) for (const dx of [0, 0.057]) {
      const x = sign * (hingeX - 0.029 - dx)
      oval(out, m.silver, [x, y + 0.036, rimZ(x) + 0.052], [0.019, 0.0125, 0.011])
    }
  }
  line(out, rim, [[-0.154, 0.111, 0.453], [-0.087, 0.173, 0.475], [0, 0.192, 0.483], [0.087, 0.173, 0.475], [0.154, 0.111, 0.453]], sunglasses ? 0.061 : 0.024)
  return out
}

function cap(m: Materials) {
  const out = group()
  const crownSegments = 56
  const crown: Sample = (u, v) => {
    const az = TAU * u, a = 0.006 + (1 - v) * (Math.PI * 0.49)
    const radial = Math.pow(Math.sin(a), 0.88)
    const panel = 1 + 0.009 * Math.cos(6 * az) * Math.sin(a * 2)
    return vec(0.802 * radial * Math.sin(az) * panel,
      0.049 + 0.73 * Math.pow(Math.cos(a), 0.85) - 0.045 * Math.cos(az) * radial,
      -0.115 + 0.787 * radial * Math.cos(az) * panel - 0.088 * v)
  }
  piece(out, surface(crownSegments, 17, crown), m.ivory)
  for (let panel = 0; panel < 6; panel++) {
    const a = (panel + 0.5) / 6
    pipe(out, m.thread, t => crown(a, t), 0.007, 18)
    const eyelet = crown(panel / 6, 0.55)
    const eye = hoop(out, m.thread, [eyelet.x, eyelet.y, eyelet.z], 0.028, 0.0067)
    eye.quaternion.setFromUnitVectors(vec(0, 0, 1), vec(eyelet.x, 0.57, eyelet.z + 0.155).normalize())
  }
  oval(out, m.ivory, [0, 0.792, -0.201], [0.073, 0.048, 0.073])
  const hem = (t: number, h: number) => { const p = crown(t, 0); p.y += h; return p }
  pipe(out, m.thread, t => hem(t, 0.018), 0.012, crownSegments, true)
  pipe(out, m.navy, t => hem(t, -0.009), 0.020, crownSegments, true)

  // Work in the crown's local coordinates. The back of the visor follows
  // the actual polygonal hem, including the straight spans between vertices.
  const halfSpan = 12
  const billSegments = 4 * halfSpan
  const ring = Array.from({ length: crownSegments }, (_, i) => crown(i / crownSegments, 0))
  const attachment = (u: number) => {
    const station = crownSegments + (2 * u - 1) * halfSpan
    const i = Math.floor(station)
    return ring[i % crownSegments].clone().lerp(ring[(i + 1) % crownSegments], station - i)
  }
  const bill: Sample = (u, v) => {
    const seam = attachment(u)
    const angle = (u - 0.5) * Math.PI
    const x = 0.788 * Math.sin(angle), reach = Math.cos(angle)
    // Retain the bill's wide, dipped leading edge. At the temples it rolls
    // back up to the binding instead of dropping away from the crown.
    const drop = -0.028 - 0.167 * (x / 0.79) ** 2
    const y = THREE.MathUtils.lerp(seam.y - 0.012, drop, THREE.MathUtils.smoothstep(reach, 0, 0.36))
    seam.lerp(vec(x, y, 0.107 + 0.999 * reach), v)
    seam.y += 0.028 * Math.sin(Math.PI * v) * reach
    return seam
  }
  piece(out, surface(billSegments, 8, (u, v) => bill(1 - u, v)), m.ivory)
  const underside = (u: number, v: number) => { const p = bill(u, v); p.y -= 0.027; return p }
  piece(out, surface(billSegments, 8, underside), m.navy)
  // Bind the two faces all around the edge, including the two short returns
  // at the temples. These pieces are batched under the same animated cap.
  const edge = (p: THREE.Vector3, depth: number) => { p.y -= 0.027 * depth; return p }
  piece(out, surface(billSegments, 1, (u, depth) => edge(bill(u, 0), depth)), m.navy)
  piece(out, surface(billSegments, 1, (u, depth) => edge(bill(1 - u, 1), depth)), m.thread)
  piece(out, surface(8, 1, (v, depth) => edge(bill(0, 1 - v), depth)), m.thread)
  piece(out, surface(8, 1, (v, depth) => edge(bill(1, v), depth)), m.thread)
  pipe(out, m.thread, t => { const p = bill(t, 1); p.y -= 0.012; return p }, 0.016, 40)
  for (const lane of [0.67, 0.82, 0.92]) pipe(out, m.thread, t => {
    const p = bill(0.015 + t * 0.97, lane); p.y += 0.003; return p
  }, 0.004, 36)
  // Two offset embroidered chevrons follow the cloth across the front panel.
  for (const shift of [-0.035, 0.038]) {
    pipe(out, m.navy, t => {
      const p = crown((t - 0.5) * 0.073 + shift * 0.23, 0.29 + (1 - Math.abs(t * 2 - 1)) * 0.103 + shift)
      p.z += 0.008; return p
    }, 0.014, 14)
  }
  return out
}

function earrings(m: Materials) {
  const out = group()
  for (const sign of [-1, 1]) {
    const jewel = group()
    out.add(jewel)
    // The shell-like hoop grows heavier toward its base and twists in depth.
    const loop: Sample = (u, v) => {
      const a = TAU * u, b = TAU * v
      const thickness = 0.042 + 0.038 * (1 - Math.cos(a)) / 2
      return vec((0.173 + thickness * Math.cos(b)) * Math.sin(a),
        0.27 + (0.226 + thickness * Math.cos(b)) * Math.cos(a),
        0.035 * Math.sin(2 * a) + thickness * Math.sin(b))
    }
    piece(jewel, surface(44, 12, (u, v) => loop(1 - u, v)), m.silver)
    oval(jewel, m.pearl, [0, 0.557, 0.004], [0.081, 0.079, 0.061])
    line(jewel, m.gold, [[0, 0.557, 0.0], [0, 0.557, -0.12], [0, 0.557, -0.178]], 0.011)
    oval(jewel, m.gold, [0, 0.557, -0.111], [0.046, 0.038, 0.019])
    hoop(jewel, m.gold, [0.009, -0.033, 0.012], 0.054, 0.013, 0.65, 1).rotation.y = 0.6
    const drop: Sample = (u, v) => {
      const a = TAU * u, b = 0.005 + (1 - v) * (Math.PI - 0.01)
      const r = Math.sin(b) * (0.133 + 0.038 * (1 - Math.cos(b)))
      const organic = 1 + 0.035 * Math.sin(3 * a + b * 2) * Math.sin(b) + 0.020 * Math.sin(5 * a - b)
      return vec(r * Math.sin(a) * organic + 0.022 * Math.sin(b * 1.5), -0.276 + 0.206 * Math.cos(b), r * Math.cos(a) * 0.82 * organic)
    }
    piece(jewel, surface(32, 18, drop), m.pearl)
    oval(jewel, m.gold, [0.009, -0.086, 0.0], [0.054, 0.036, 0.045])
    jewel.position.set(sign * 0.29, sign * 0.035, sign * 0.056)
    jewel.rotation.set(-0.045, sign * 0.19, sign * 0.12)
  }
  return out
}

function handbag(m: Materials) {
  const out = group()
  const body: Sample = (u, v) => {
    const a = TAU * u, sin = Math.sin(a), cos = Math.cos(a)
    const lowerCorner = 0.054 * (1 - THREE.MathUtils.smoothstep(v, 0, 0.16))
    const w = 0.61 - 0.112 * v + 0.036 * Math.sin(v * Math.PI) - lowerCorner
    const d = 0.199 + 0.023 * Math.sin(Math.PI * v) - 0.052 * v ** 3 - lowerCorner * 0.45
    const x = w * Math.sign(sin) * Math.abs(sin) ** 0.61
    const y = -0.43 + 0.721 * v - 0.031 * v ** 5 * (1 - Math.abs(x / w))
    const gather = 0.008 * Math.cos(x * 30 + v * 2) * THREE.MathUtils.smoothstep(v, 0.58, 1)
    return vec(x, y, (d + gather) * Math.sign(cos) * Math.abs(cos) ** 0.61)
  }
  piece(out, surface(72, 21, body), m.leather)
  for (const h of [0, 1]) {
    const capFace = surface(64, 3, (u, v) => {
      const p = body(h === 1 ? u : 1 - u, h)
      p.x *= 1 - v * 0.999; p.z *= 1 - v * 0.999
      return p
    })
    piece(out, capFace, h ? m.edge : m.leather)
    pipe(out, m.edge, t => body(t, h), h ? 0.014 : 0.009, 64, true)
  }
  for (const az of [0.155, 0.345, 0.655, 0.845]) pipe(out, m.edge, t => body(az, t), 0.012, 22)
  const flap: Sample = (u, v) => {
    const w = 2 * u - 1, x = w * (0.414 + 0.038 * Math.sin(v * Math.PI / 2))
    const lower = -0.108 + 0.2 * Math.abs(w) ** 1.5
    const y = THREE.MathUtils.lerp(lower, 0.258 + 0.02 * w * w, v)
    return vec(x, y, 0.254 - 0.13 * x * x - 0.72 * (y + 0.037) ** 2)
  }
  piece(out, surface(32, 12, flap), m.leather)
  const back = (u: number, v: number) => { const p = flap(1 - u, v); p.z -= 0.016; return p }
  piece(out, surface(24, 7, back), m.edge)
  for (const side of [0, 1]) {
    pipe(out, m.edge, t => flap(side, t), 0.008, 19)
    pipe(out, m.edge, t => flap(t, side), 0.008, 40)
  }
  // A tubular rolled leather handle on each side is attached with four
  // independently modeled D-rings, folded tabs and domed rivets.
  for (const back of [-1, 1]) {
    for (const sign of [-1, 1]) {
      const x = 0.319 * sign
      plaque(out, m.edge, [x, 0.228, back * 0.159], 0.075, 0.14, 0.027, 0.018, 0.009)
      hoop(out, m.gold, [x, 0.313, back * 0.159], 0.042, 0.011, 0.84, 1)
      oval(out, m.gold, [x, 0.21, back * 0.184], [0.014, 0.014, 0.006])
    }
    const handle = (t: number) => {
      const a = Math.PI * t
      return vec(-0.319 * Math.cos(a), 0.347 + 0.389 * Math.sin(a) ** 0.88,
        back * (0.16 + 0.034 * Math.sin(a)))
    }
    pipe(out, m.edge, handle, 0.032, 32)
    pipe(out, m.leather, t => { const p = handle(t); p.z += 0.009 * back; return p }, 0.024, 32)
  }
  plaque(out, m.gold, [0, -0.088, 0.258], 0.148, 0.095, 0.026, 0.015, 0.007)
  plaque(out, m.edge, [0, -0.087, 0.279], 0.077, 0.024, 0.011, 0.008, 0.003)
  oval(out, m.gold, [0, -0.084, 0.29], [0.039, 0.014, 0.009])
  const tag = plaque(out, m.edge, [0.406, 0.128, 0.217], 0.058, 0.159, 0.013, 0.016, 0.005)
  tag.rotation.z = 0.19
  line(out, m.edge, [[0.322, 0.318, 0.176], [0.365, 0.29, 0.20], [0.425, 0.209, 0.216]], 0.009)
  return out
}

function bucketHat(m: Materials) {
  const out = group()
  // A revolved canvas shell bends unevenly at the brim; its rolled edge,
  // contrasting underbrim and rows of topstitching remain visible from below.
  const crown: Sample = (u, v) => {
    const a = TAU * u
    const r = 0.57 - 0.092 * v - 0.030 * THREE.MathUtils.smoothstep(v, 0.87, 1)
    const panel = 1 + 0.008 * Math.cos(6 * a - 0.24) * Math.sin(Math.PI * v)
    return vec(Math.sin(a) * r * panel, 0.005 + 0.475 * v + 0.010 * Math.sin(a * 2) * v, Math.cos(a) * r * panel * 0.92)
  }
  piece(out, surface(54, 13, crown), m.navy)
  piece(out, surface(54, 9, (u, v) => {
    const p = crown(u, 1), r = 1 - 0.9999 * v
    return vec(p.x * r, 0.48 + (p.y - 0.48) * r + 0.018 * Math.sin(Math.PI * v) - 0.014 * v, p.z * r)
  }), m.navy)
  pipe(out, m.navy, t => crown(t, 0.995), 0.013, 56, true)
  const band = (u: number, v: number) => {
    const p = crown(u, 0.036 + 0.174 * v)
    p.x *= 1.011; p.z *= 1.011; return p
  }
  piece(out, surface(56, 4, band), m.blueCanvas)
  for (const b of [0.085, 0.925]) pipe(out, m.navy, t => band(t, b), 0.0065, 58, true)
  const brim: Sample = (u, v) => {
    const a = TAU * u
    const r = 0.565 + (0.26 + 0.035 * Math.cos(a + 0.3)) * v
    const wave = 0.036 * Math.sin(a * 2 + 0.7) + 0.017 * Math.sin(a * 3 - 0.6)
    return vec(r * Math.sin(a), 0.014 - 0.18 * v - 0.027 * Math.sin(v * Math.PI) + wave * v ** 2, r * Math.cos(a) * 0.92)
  }
  piece(out, surface(64, 11, (u, v) => brim(1 - u, v)), m.navy)
  piece(out, surface(64, 7, (u, v) => { const p = brim(u, v); p.y -= 0.022; return p }), m.blueCanvas)
  for (const row of [0.24, 0.43, 0.62, 0.8, 0.93]) pipe(out, m.blueCanvas, t => {
    const p = brim(t, row); p.y += 0.003; return p
  }, 0.0046, 64, true)
  pipe(out, m.navy, t => { const p = brim(t, 1); p.y -= 0.009; return p }, 0.014, 64, true)
  for (const a of [0.245, 0.745]) {
    pipe(out, m.blueCanvas, t => crown(a, t * 0.79 + 0.21), 0.0055, 16)
    for (const delta of [-0.046, 0.046]) {
      const p = crown(a + delta, 0.47)
      const eye = hoop(out, m.steel, [p.x, p.y, p.z], 0.025, 0.007)
      eye.quaternion.setFromUnitVectors(vec(0, 0, 1), vec(p.x, 0.13, p.z).normalize())
    }
  }
  return out
}

function scarf() {
  const out = group()
  // A small original woven border and twill motif travel in the garment's
  // local UVs, including on the back of both free ends.
  const print = pixels(96, (x, y) => {
    const edge = Math.min(x, 95 - x) / 96
    const twill = 1.7 * Math.sin((x + y) * Math.PI / 2)
    let rgb = [99, 149, 192]
    if (edge < 0.064 || (edge > 0.112 && edge < 0.141)) rgb = [24, 53, 96]
    else if (edge > 0.072 && edge < 0.104) rgb = [231, 225, 205]
    else if (edge > 0.165 && edge < 0.183) rgb = [100, 135, 166]
    else if (edge > 0.195) {
      const wave = (y + x * 0.78 + 12 * Math.sin(x / 22)) % 54
      if (wave < 13) rgb = [222, 224, 211]
      if (wave > 15 && wave < 19) rgb = [35, 72, 117]
    }
    return [rgb[0] + twill, rgb[1] + twill, rgb[2] + twill, 255]
  })
  print.colorSpace = THREE.SRGBColorSpace
  const silk = phys('#ffffff', {
    map: print, roughness: 0.61, sheen: 0.65, sheenColor: new THREE.Color('#94acc0'),
    sheenRoughness: 0.72, side: THREE.DoubleSide,
  })
  const hem = phys('#294f7d', { roughness: 0.48, sheen: 0.65, sheenColor: new THREE.Color('#adc5dc') })
  const tail = (side: number) => {
    const fabric: Sample = (u, v) => {
      const w = u * 2 - 1
      const x = side * (0.036 + 0.31 * v + 0.085 * Math.sin(Math.PI * v * (side < 0 ? 1.45 : 1))) - 0.065
      const y = -0.84 * v + (side > 0 ? 0.16 : -0.05) * v
      const width = 0.065 + 0.185 * Math.sin(Math.PI * v * 0.73)
      const twist = side * (0.12 + 0.76 * Math.sin(Math.PI * v))
      return vec(x + w * width * Math.cos(twist),
        y + side * w * width * (0.27 + 0.60 * v * v) - 0.14 * v ** 4 * (1 - Math.abs(w)),
        0.178 + side * 0.04 + 0.09 * Math.sin(Math.PI * v * 1.7 + side * 0.5) + w * width * Math.sin(twist)
          + 0.054 * Math.sin(2.2 * Math.PI * u + 3.7 * v + side * 0.5) * Math.sin(Math.PI * v) ** 0.5)
    }
    piece(out, surface(23, 34, fabric), silk)
    for (const edge of [0, 1]) pipe(out, hem, t => fabric(edge, t), 0.0058, 32)
    pipe(out, hem, t => fabric(t, 1), 0.0055, 24)
  }
  tail(-1); tail(1)
  const loopCenter = new THREE.CatmullRomCurve3([
    vec(-0.07, 0.02, 0.155), vec(-0.37, 0.152, 0.045), vec(-0.486, 0.378, -0.033),
    vec(-0.3, 0.52, -0.151), vec(0.06, 0.532, -0.193), vec(0.389, 0.422, -0.083),
    vec(0.427, 0.237, 0.023), vec(0.206, 0.105, 0.095), vec(-0.061, -0.025, 0.137),
  ])
  const collar: Sample = (u, v) => {
    const center = loopCenter.getPoint(v), tangent = loopCenter.getTangent(v).normalize()
    const lateral = vec(-tangent.y, tangent.x, 0).normalize()
    const normal = new THREE.Vector3().crossVectors(tangent, lateral).normalize()
    const angle = TAU * u + 0.36 * Math.sin(v * TAU)
    const width = 0.068 + 0.039 * Math.sin(Math.PI * v)
    return center.addScaledVector(lateral, width * Math.cos(angle)).addScaledVector(normal, 0.06 * Math.sin(angle) * (1 + 0.10 * Math.cos(angle * 3)))
  }
  piece(out, surface(24, 48, collar), silk)
  const knot = oval(out, silk, [-0.065, 0.004, 0.191], [0.144, 0.1, 0.11])
  knot.rotation.z = -0.58
  for (const offset of [-0.036, 0.047]) {
    pipe(out, hem, t => vec(-0.065 + (t - 0.5) * 0.172 + offset, -0.066 + t * 0.144 - offset * 0.22,
      0.23 + 0.061 * Math.sin(t * Math.PI)), 0.006, 18)
  }
  return out
}

function wristwatch(m: Materials) {
  const out = group()
  // Brushed outer links and polished raised centers wrap around an open
  // wrist-shaped cavity. The dial faces +Z at the front of that loop.
  for (const side of [-1, 1]) {
    for (let link = 0; link < 10; link++) {
      const t = (link + 0.55) / 10, a = 0.54 + t * (Math.PI - 0.55)
      const sin = Math.sin(a), cos = Math.cos(a)
      const y = side * 0.61 * sin, z = -0.176 + 0.365 * cos
      const slope = Math.atan2(-side * 0.365 * sin, 0.61 * cos)
      const length = (Math.PI - 0.55) / 10 * Math.hypot(0.61 * cos, 0.365 * sin) * 0.87
      const width = 0.359 - 0.056 * Math.sin(Math.PI * t / 2)
      const unit = group(); out.add(unit)
      unit.position.set(0, y, z); unit.rotation.x = slope
      for (const x of [-1, 1]) plaque(unit, m.steel, [x * width * 0.348, 0, 0], width * 0.295, length, 0.055, 0.017, 0.008, 2)
      plaque(unit, m.silver, [0, 0.004, 0.012], width * 0.40, length + 0.009, 0.061, 0.017, 0.009, 2)
    }
    for (const x of [-1, 1]) {
      const lug = plaque(out, m.steel, [x * 0.183, side * 0.291, 0.143], 0.083, 0.14, 0.104, 0.027, 0.014)
      lug.rotation.x = -side * 0.21
    }
  }
  plaque(out, m.steel, [0, 0, 0.137], 0.495, 0.611, 0.117, 0.104, 0.028)
  plaque(out, m.silver, [0, 0, 0.209], 0.46, 0.576, 0.034, 0.087, 0.019)
  plaque(out, m.dial, [0, 0, 0.235], 0.393, 0.499, 0.012, 0.068, 0.009)
  const faceEdge = (a: number) => {
    const sx = Math.sin(a), sy = Math.cos(a)
    const radius = 1 / (Math.abs(sx / 0.177) ** 4 + Math.abs(sy / 0.23) ** 4) ** 0.25
    return vec(sx * radius, sy * radius, 0.254)
  }
  for (let i = 0; i < 48; i++) {
    const a = i * TAU / 48, p = faceEdge(a), hour = i % 4 === 0
    const mark = plaque(out, hour ? m.silver : m.steel, [p.x, p.y, p.z], hour ? 0.014 : 0.0045, hour ? 0.049 : 0.014, hour ? 0.005 : 0.002, 0.0015, 0.0009, 1)
    mark.rotation.z = -a
  }
  // Dauphine hands have a raised ridge and taper to a point.
  for (const [angle, length, width] of [[-0.92, 0.119, 0.015], [1.03, 0.177, 0.0105]]) {
    const shape = new THREE.Shape()
    shape.moveTo(0, -0.026); shape.lineTo(width, 0.017); shape.lineTo(0, length); shape.lineTo(-width, 0.017); shape.closePath()
    const h = piece(out, extrude(shape, 0.004, 0.001), m.pearl)
    h.rotation.z = -angle; h.position.z = 0.267
  }
  oval(out, m.silver, [0, 0, 0.278], [0.016, 0.016, 0.007])
  const crown = piece(out, new THREE.CylinderGeometry(0.042, 0.042, 0.055, 22), m.silver)
  crown.position.set(0.283, 0, 0.155); crown.rotation.z = -Math.PI / 2
  for (let i = 0; i < 12; i++) {
    const a = TAU * i / 12, y = 0.041 * Math.sin(a), z = 0.155 + 0.041 * Math.cos(a)
    line(out, m.steel, [[0.265, y, z], [0.277, y, z], [0.304, y, z]], 0.0035, 3)
  }
  oval(out, m.acetate, [0.312, 0, 0.155], [0.014, 0.027, 0.027])
  return out
}

export type OrbitAccessory = { id: string; name: string; material: string; object: THREE.Group }

export function createAccessories(): OrbitAccessory[] {
  const m = materials()
  const collection: [string, string, string, THREE.Group][] = [
    ['sunglasses', 'Sculpted sunglasses', 'Polished cobalt acetate · mineral-blue lenses', eyewear(m, true)],
    ['cap', 'Six-panel cap', 'Ecru cotton twill · embroidered detail', cap(m)],
    ['earrings', 'Baroque pearl drops', 'Pearl · silver · champagne gold', earrings(m)],
    ['handbag', 'Top-handle bag', 'Cornflower leather · gold-tone hardware', handbag(m)],
    ['spectacles', 'Panto spectacles', 'Polished palladium · clear lenses', eyewear(m, false)],
    ['bucket-hat', 'Canvas bucket hat', 'Navy canvas · cornflower grosgrain', bucketHat(m)],
    ['scarf', 'Silk neckerchief', 'Printed silk twill · hand-rolled hem', scarf()],
    ['watch', 'Bracelet watch', 'Brushed steel · midnight enamel', wristwatch(m)],
  ]
  return collection.map(([id, name, material, construction]) => ({ id, name, material, object: finished(construction, name) }))
}
