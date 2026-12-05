import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js';
import { catalog, type CatalogItem } from '../studio/contracts';

const originals = new Map<string, Promise<THREE.Group>>();
const owned = new WeakMap<THREE.Object3D, () => void>();
const loader = new GLTFLoader(
  new THREE.LoadingManager().setURLModifier((url) => {
    if (url.startsWith('blob:') || url.startsWith('data:')) return url;
    throw new Error('External model resources are unsupported.');
  }),
);
function releaseSource(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>(),
    materials = new Set<THREE.Material>(),
    textures = new Set<THREE.Texture>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    geometries.add(obj.geometry);
    for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      materials.add(m);
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) textures.add(v);
    }
    if (obj instanceof THREE.SkinnedMesh) obj.skeleton.dispose();
  });
  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  textures.forEach((t) => {
    t.dispose();
    if (t.image instanceof ImageBitmap) t.image.close();
  });
}
async function readModel(url: string) {
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw Error('Wearable model unavailable');
  const scene = (await loader.parseAsync(await response.arrayBuffer(), '')).scene;
  scene.traverse((node) => {
    if (node instanceof THREE.Mesh) node.frustumCulled = false;
  });
  return scene;
}
function builtIn(id: string) {
  if (!catalog.some((item) => item.id === id && !item.origin))
    return Promise.reject(Error('Unknown wardrobe template'));
  if (!originals.has(id)) {
    const request = readModel('/wardrobe/' + encodeURIComponent(id) + '.glb').catch((e) => {
      originals.delete(id);
      throw e;
    });
    originals.set(id, request);
  }
  return originals.get(id)!;
}
export function preloadDemoWardrobe(): Promise<unknown> {
  return Promise.allSettled(catalog.filter((i) => !i.origin).map((i) => builtIn(i.id)));
}
function patternTexture(item: CatalogItem) {
  const { pattern } = item;
  if (!pattern || pattern === 'solid') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const base = new THREE.Color(item.hex);
  const luminance = 0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b;
  const contrasting = base
    .clone()
    .lerp(new THREE.Color(luminance > 0.42 ? '#263447' : '#f1ede3'), luminance > 0.42 ? 0.7 : 0.57);
  const accent = item.secondaryHex || '#' + contrasting.getHexString();
  ctx.fillStyle = item.hex;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = accent;
  if (pattern === 'stripes' || pattern === 'checks') {
    ctx.fillRect(0, 0, 128, 8);
    ctx.fillRect(0, 19, 128, 2);
    if (pattern === 'checks') {
      ctx.fillRect(0, 0, 8, 128);
      ctx.fillRect(19, 0, 2, 128);
    }
  } else if (pattern === 'dots') {
    for (const [x, y] of [
      [32, 32],
      [96, 96],
    ]) {
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, 2 * Math.PI);
      ctx.fill();
    }
  } else if (pattern === 'floral') {
    for (const [cx, cy] of [
      [30, 30],
      [94, 94],
    ])
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.ellipse(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10, 11, 6, a, 0, 2 * Math.PI);
        ctx.fill();
      }
  } else {
    ctx.lineWidth = 6;
    ctx.strokeStyle = accent;
    ctx.beginPath();
    ctx.moveTo(0, 90);
    ctx.lineTo(45, 35);
    ctx.lineTo(76, 77);
    ctx.lineTo(128, 20);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(6, 6);
  texture.flipY = false;
  return texture;
}
export async function loadWearablePreview(item: CatalogItem): Promise<THREE.Object3D> {
  const imported = item.origin === 'glb';
  if (imported && (!item.modelUrl || !item.modelUrl.startsWith('blob:' + location.origin + '/')))
    throw Error('Missing local model');
  const original = imported
    ? await readModel(item.modelUrl!)
    : await builtIn(item.templateId || item.id);
  const root = cloneRig(original);
  const materials = new Map<THREE.Material, THREE.Material>();
  const pattern = item.origin === 'photo' ? patternTexture(item) : null;
  function material(source: THREE.Material) {
    let m = materials.get(source);
    if (m) return m;
    m = source.clone();
    materials.set(source, m);
    if (
      item.origin === 'photo' &&
      m instanceof THREE.MeshStandardMaterial &&
      /fabric|facing|acetate|frame|twill|canvas|wool|metalrim|brim|crown/i.test(source.name)
    ) {
      // A multiply-tinted albedo map would turn cream stripes burgundy.
      // The woven swatch supplies both real textile colors at full brightness.
      m.color.set(pattern ? '#ffffff' : item.hex);
      if (pattern) m.map = pattern;
      m.roughness =
        item.finish === 'glossy'
          ? 0.16
          : item.finish === 'satin'
            ? 0.34
            : item.finish === 'metallic'
              ? 0.25
              : 0.84;
      m.metalness = item.finish === 'metallic' ? 0.76 : 0;
      if (/facing/i.test(source.name)) m.color.multiplyScalar(0.88);
    }
    return m;
  }
  root.traverse((node) => {
    if (node instanceof THREE.Mesh)
      node.material = Array.isArray(node.material)
        ? node.material.map(material)
        : material(node.material);
  });
  if (item.origin === 'photo' && (item.slot === 'top' || item.slot === 'jacket'))
    root.scale.x = item.silhouette === 'relaxed' ? 1.08 : item.silhouette === 'tailored' ? 0.94 : 1;
  owned.set(root, () => {
    root.traverse((node) => {
      if (node instanceof THREE.SkinnedMesh) node.skeleton.dispose();
    });
    materials.forEach((m) => m.dispose());
    pattern?.dispose();
    if (imported) releaseSource(original);
  });
  return root;
}
export function disposeWearablePreview(obj: THREE.Object3D) {
  owned.get(obj)?.();
  owned.delete(obj);
  obj.removeFromParent();
}
