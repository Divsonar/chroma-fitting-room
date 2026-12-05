import * as THREE from 'three'
import { finishes } from './palette'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export const TAU = Math.PI * 2
export const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
export type XYZ = [number, number, number]
export type Sample = (u: number, v: number) => THREE.Vector3

export function surface(across: number, along: number, point: Sample) {
  const coordinates: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let row = 0; row <= along; row++) {
    for (let col = 0; col <= across; col++) {
      const u = col / across, v = row / along
      const p = point(u, v)
      coordinates.push(p.x, p.y, p.z)
      uvs.push(u, v)
      if (col === across || row === along) continue
      const a = row * (across + 1) + col, b = a + across + 1
      indices.push(a, a + 1, b, a + 1, b + 1, b)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(coordinates, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

export function phys(color: string, settings: THREE.MeshPhysicalMaterialParameters = {}) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: 0.45, ...settings })
}

export function piece(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material) {
  const item = new THREE.Mesh(geometry, material)
  group.add(item)
  return item
}

export function oval(group: THREE.Group, material: THREE.Material, center: XYZ, radii: XYZ) {
  const geometry = new THREE.SphereGeometry(1, 20, 12)
  const item = piece(group, geometry, material)
  item.scale.set(...radii)
  item.position.set(...center)
  return item
}

export function curve(group: THREE.Group, material: THREE.Material, points: THREE.Vector3[], radius: number, segments = 24, closed = false, sides = 7) {
  const path = new THREE.CatmullRomCurve3(points, closed, 'centripetal')
  return piece(group, new THREE.TubeGeometry(path, segments, radius, sides, closed), material)
}

export function line(group: THREE.Group, material: THREE.Material, points: XYZ[], radius: number, segments = 20) {
  return curve(group, material, points.map(p => vec(...p)), radius, segments)
}

export function samples(count: number, fn: (t: number) => THREE.Vector3, closed = false) {
  return Array.from({ length: closed ? count : count + 1 }, (_, i) => fn(i / count))
}

export function pipe(group: THREE.Group, material: THREE.Material, fn: (t: number) => THREE.Vector3, radius: number, segments = 48, closed = false) {
  return curve(group, material, samples(segments, fn, closed), radius, segments, closed)
}

export function extrude(shape: THREE.Shape, depth: number, bevel: number, segments = 8) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: segments < 4 ? 1 : 3, curveSegments: segments, steps: 1,
  })
  return geometry.translate(0, 0, -depth / 2)
}

export function roundedRect(width: number, height: number, radius: number) {
  const x = width / 2, y = height / 2, r = Math.min(radius, x, y)
  const k = 0.55228475
  const path = new THREE.Shape()
  path.moveTo(-x + r, -y)
  path.lineTo(x - r, -y)
  path.bezierCurveTo(x - r + r * k, -y, x, -y + r - r * k, x, -y + r)
  path.lineTo(x, y - r)
  path.bezierCurveTo(x, y - r + r * k, x - r + r * k, y, x - r, y)
  path.lineTo(-x + r, y)
  path.bezierCurveTo(-x + r - r * k, y, -x, y - r + r * k, -x, y - r)
  path.lineTo(-x, -y + r)
  path.bezierCurveTo(-x, -y + r - r * k, -x + r - r * k, -y, -x + r, -y)
  return path
}

export function plaque(group: THREE.Group, mat: THREE.Material, center: XYZ, width: number, height: number, depth: number, radius: number, bevel: number, precision = 5) {
  const item = piece(group, extrude(roundedRect(width, height, radius), depth, bevel, precision), mat)
  item.position.set(...center)
  return item
}

export function hoop(group: THREE.Group, mat: THREE.Material, center: XYZ, radius: number, wire: number, sx = 1, sy = 1) {
  const item = piece(group, new THREE.TorusGeometry(radius, wire, 8, 40), mat)
  item.position.set(...center)
  item.scale.set(sx, sy, 1)
  return item
}

export function pixels(size: number, rgba: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data.set(rgba(x, y), (size * y + x) * 4)
  const map = new THREE.DataTexture(data, size, size)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

export function materials() {
  const textile = pixels(64, (x, y) => {
    const diagonal = Math.cos((x + y) * Math.PI / 4)
    const stitch = Math.sin(x * Math.PI / 2) * Math.cos(y * Math.PI / 2)
    const value = Math.round(125 + 44 * diagonal + 57 * stitch)
    return [value, value, value, 255]
  })
  textile.repeat.set(4, 3)
  const canvas = (color: string) => phys(color, {
    roughness: 0.81, sheen: 0.65, sheenColor: new THREE.Color('#a9bccf'), sheenRoughness: 0.89,
    bumpMap: textile, bumpScale: 0.002, side: THREE.DoubleSide,
  })
  const polished = (color: string) => phys(color, { metalness: 0.89, roughness: 0.2 })
  return {
    acetate: phys(finishes.cobalt, { roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.11 }),
    darkAcetate: phys('#182b43', { roughness: 0.24, clearcoat: 0.85 }),
    silver: polished('#b2c2ce'), steel: phys('#839bae', { metalness: 0.8, roughness: 0.36 }),
    gold: polished('#d7b886'), pearl: phys(finishes.pearl, { roughness: 0.26, metalness: 0.12, clearcoat: 0.7, iridescence: 0.16, iridescenceIOR: 1.38 }),
    ivory: canvas('#ded2ba'), navy: canvas(finishes.navy), blueCanvas: canvas('#537cb4'), thread: canvas('#bcab91'),
    leather: phys(finishes.cornflower, { roughness: 0.44, clearcoat: 0.24, clearcoatRoughness: 0.48, bumpMap: textile, bumpScale: 0.0006 }),
    edge: phys('#2e5680', { roughness: 0.48, clearcoat: 0.15 }),
    sunLens: phys('#3d76b1', { roughness: 0.095, metalness: 0.06, transmission: 0.48, thickness: 0.06, ior: 1.49, clearcoat: 1 }),
    clearLens: phys(finishes.ice, { roughness: 0.055, transmission: 0.89, thickness: 0.035, ior: 1.49, clearcoat: 1 }),
    dial: phys(finishes.navy, { roughness: 0.32, metalness: 0.38, clearcoat: 0.72 }),
  }
}

export type Materials = ReturnType<typeof materials>

// The construction uses small hardware and seams. Bake transforms and batch by
// finish once so each accessory costs only a handful of draws in the orbit.
export function finished(source: THREE.Group, name: string) {
  source.updateMatrixWorld(true)
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>()
  source.traverse(part => {
    if (!(part instanceof THREE.Mesh)) return
    const geometry: THREE.BufferGeometry = part.geometry
    if (!geometry.index) geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, i) => i))
    geometry.applyMatrix4(part.matrixWorld)
    geometry.clearGroups()
    const material = part.material as THREE.Material
    const batch = batches.get(material) ?? []
    batch.push(geometry)
    batches.set(material, batch)
  })
  const result = new THREE.Group()
  result.name = name
  for (const [material, constituents] of batches) {
    const geometry = mergeGeometries(constituents)
    for (const input of constituents) input.dispose()
    if (!geometry) throw new Error('Accessory geometry could not be assembled')
    const mesh = piece(result, geometry, material)
    mesh.castShadow = !(material instanceof THREE.MeshPhysicalMaterial && material.transmission > 0)
    mesh.receiveShadow = true
  }
  const box = new THREE.Box3().setFromObject(result)
  const center = box.getCenter(new THREE.Vector3())
  const extent = box.getSize(new THREE.Vector3())
  const unit = 1 / Math.max(extent.x, extent.y, extent.z)
  for (const child of result.children) {
    const geometry = (child as THREE.Mesh).geometry
    geometry.translate(-center.x, -center.y, -center.z).scale(unit, unit, unit)
    geometry.computeBoundingSphere()
  }
  return result
}
