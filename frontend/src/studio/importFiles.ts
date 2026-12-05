import type { StudioSlot } from './contracts';

// The wardrobe accepts self-contained glTF 2 geometry and embedded core PBR textures.
// Validate declared GPU allocations and node references before handing a user file to Three.
type View = { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number };
type Accessor = {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  normalized?: boolean;
  sparse?: unknown;
};
type Primitive = {
  attributes: Record<string, number>;
  indices?: number;
  mode?: number;
  targets?: unknown;
};
type Node = { name?: string; mesh?: number; skin?: number; children?: number[] };
type Model = {
  asset: { version: string };
  buffers: { byteLength: number }[];
  bufferViews: View[];
  accessors: Accessor[];
  nodes: Node[];
  meshes: { primitives: Primitive[] }[];
  skins?: { joints: number[] }[];
  images?: { bufferView: number; mimeType: string }[];
  textures?: unknown[];
  materials?: unknown[];
  animations?: unknown[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  scenes: { nodes?: number[] }[];
  scene?: number;
};
const supportedExtensions = new Set([
  'KHR_materials_clearcoat',
  'KHR_materials_specular',
  'KHR_materials_ior',
  'KHR_materials_sheen',
  'KHR_texture_transform',
]);
const channels: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const bytes: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const index = (n: number | undefined, length: number) =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < length;
const integer = (n: number, min: number, max: number) =>
  Number.isSafeInteger(n) && n >= min && n <= max;
const ensure = (ok: unknown, message: string) => {
  if (!ok) throw new Error(message);
};

function embeddedImage(view: DataView, mime: string) {
  if (
    mime === 'image/png' &&
    view.byteLength >= 24 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(12) === 0x49484452
  )
    return [view.getUint32(16), view.getUint32(20)];
  if (mime === 'image/jpeg' && view.byteLength > 4 && view.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (offset + 9 < view.byteLength && view.getUint8(offset) === 255) {
      while (offset < view.byteLength && view.getUint8(offset) === 255) offset++;
      if (offset + 8 > view.byteLength) break;
      const marker = view.getUint8(offset++),
        size = view.getUint16(offset);
      if ([192, 193, 194].includes(marker))
        return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
      if (size < 2) break;
      offset += size;
    }
  }
  throw new Error('Embed PNG or JPEG textures in the GLB.');
}

export function validateGlb(buffer: ArrayBuffer, slot: StudioSlot) {
  const data = new DataView(buffer);
  ensure(data.byteLength >= 44 && data.byteLength <= 8 * 1024 * 1024, 'Choose a GLB up to 8 MB.');
  ensure(
    data.getUint32(0, true) === 0x46546c67 &&
      data.getUint32(4, true) === 2 &&
      data.getUint32(8, true) === data.byteLength,
    'Choose a complete GLB 2.0 file.',
  );
  const jsonSize = data.getUint32(12, true),
    binHeader = 20 + jsonSize;
  ensure(
    data.getUint32(16, true) === 0x4e4f534a &&
      jsonSize <= 2 * 1024 * 1024 &&
      binHeader + 8 <= data.byteLength,
    'The GLB metadata is incomplete or too large.',
  );
  const binSize = data.getUint32(binHeader, true),
    start = binHeader + 8;
  ensure(
    data.getUint32(binHeader + 4, true) === 0x004e4942 && start + binSize === data.byteLength,
    'Embed all geometry in one GLB binary buffer.',
  );
  const text = new TextDecoder().decode(new Uint8Array(buffer, 20, jsonSize));
  const model: Model = JSON.parse(text, (key, value) => {
    if (key === 'uri')
      throw new Error('Embed textures and buffers inside the GLB. External files are unsupported.');
    return value;
  });
  const list = (a: unknown, max: number) => Array.isArray(a) && a.length <= max;
  ensure(
    model?.asset?.version === '2.0' &&
      list(model.nodes, 600) &&
      list(model.meshes, 256) &&
      model.meshes.length > 0 &&
      list(model.bufferViews, 2048) &&
      list(model.accessors, 2048) &&
      list(model.scenes, 8) &&
      model.scenes.length > 0,
    'This model exceeds the studio scene limits.',
  );
  ensure(
    model.buffers?.length === 1 && integer(model.buffers[0].byteLength, 1, binSize),
    'The geometry buffer is incomplete.',
  );
  ensure(
    [...(model.extensionsUsed || []), ...(model.extensionsRequired || [])].every((v) =>
      supportedExtensions.has(v),
    ),
    'Use an uncompressed core PBR GLB without custom extensions.',
  );
  ensure(
    !model.animations?.length &&
      list(model.materials || [], 128) &&
      list(model.images || [], 12) &&
      list(model.textures || [], 20),
    'Use a rest-pose garment with at most 12 textures.',
  );
  for (const v of model.bufferViews) {
    const off = v.byteOffset ?? 0;
    ensure(
      v.buffer === 0 && integer(off, 0, binSize) && integer(v.byteLength, 1, binSize - off),
      'A buffer view lies outside the file.',
    );
  }
  let decodedBytes = 0;
  for (const a of model.accessors) {
    ensure(
      !a.sparse &&
        index(a.bufferView, model.bufferViews.length) &&
        integer(a.count, 1, 650000) &&
        Object.hasOwn(channels, a.type) &&
        Object.hasOwn(bytes, a.componentType),
      'A geometry accessor is unsupported.',
    );
    const v = model.bufferViews[a.bufferView],
      unit = channels[a.type] * bytes[a.componentType],
      stride = v.byteStride ?? unit;
    ensure(
      integer(stride, unit, 252) &&
        integer(a.byteOffset ?? 0, 0, v.byteLength) &&
        (a.byteOffset ?? 0) + (a.count - 1) * stride + unit <= v.byteLength,
      'A vertex attribute falls outside its embedded buffer.',
    );
    decodedBytes += a.count * unit;
  }
  ensure(decodedBytes <= 32 * 1024 * 1024, 'The decoded mesh is too large for mobile fitting.');
  let pixels = 0;
  for (const img of model.images || []) {
    ensure(index(img.bufferView, model.bufferViews.length), 'An embedded texture is missing.');
    const v = model.bufferViews[img.bufferView],
      image = new DataView(buffer, start + (v.byteOffset ?? 0), v.byteLength);
    const [w, h] = embeddedImage(image, img.mimeType);
    ensure(
      integer(w, 1, 2048) && integer(h, 1, 2048),
      'Reduce embedded textures to 2048 pixels per side.',
    );
    pixels += w * h;
  }
  ensure(pixels <= 12 * 1024 * 1024, 'The total embedded texture size exceeds 12 megapixels.');
  const parents = new Set<number>(),
    complete = new Set<number>(),
    visiting = new Set<number>();
  for (const node of model.nodes) {
    if (node.mesh !== undefined)
      ensure(index(node.mesh, model.meshes.length), 'An object references missing geometry.');
    if (node.skin !== undefined)
      ensure(index(node.skin, model.skins?.length || 0), 'A skin is missing.');
    for (const child of node.children || []) {
      ensure(
        index(child, model.nodes.length) && !parents.has(child),
        'Use a tree of unique GLB nodes.',
      );
      parents.add(child);
    }
  }
  const walk = (i: number) => {
    if (complete.has(i)) return;
    ensure(!visiting.has(i), 'The GLB node hierarchy contains a cycle.');
    visiting.add(i);
    for (const j of model.nodes[i].children || []) walk(j);
    visiting.delete(i);
    complete.add(i);
  };
  model.nodes.forEach((_, i) => walk(i));
  const scene = model.scenes[model.scene ?? 0];
  ensure(
    scene?.nodes?.length && scene.nodes.every((i) => index(i, model.nodes.length)),
    'The default scene is empty.',
  );
  const visible = new Set<number>();
  const include = (i: number) => {
    if (!visible.has(i)) {
      visible.add(i);
      (model.nodes[i].children || []).forEach(include);
    }
  };
  scene.nodes!.forEach(include);
  const binary = new DataView(buffer, start, binSize);
  function component(a: Accessor) {
    const view = model.bufferViews[a.bufferView],
      step = bytes[a.componentType];
    const offset = (view.byteOffset ?? 0) + (a.byteOffset ?? 0),
      stride = view.byteStride ?? channels[a.type] * step;
    return (row: number, column: number) => {
      const location = offset + row * stride + column * step;
      if (a.componentType === 5121) return binary.getUint8(location);
      if (a.componentType === 5123) return binary.getUint16(location, true);
      if (a.componentType === 5125) return binary.getUint32(location, true);
      return binary.getFloat32(location, true);
    };
  }
  function checkWeights(p: Primitive, jointCount: number, count: number) {
    const j = model.accessors[p.attributes.JOINTS_0],
      w = model.accessors[p.attributes.WEIGHTS_0];
    ensure(
      j?.type === 'VEC4' &&
        !j.normalized &&
        [5121, 5123].includes(j.componentType) &&
        j.count === count &&
        w?.type === 'VEC4' &&
        w.count === count &&
        ((w.componentType === 5126 && !w.normalized) ||
          ([5121, 5123].includes(w.componentType) && w.normalized === true)),
      'The garment needs four valid joint indices and weights per vertex.',
    );
    const joint = component(j),
      weight = component(w),
      maximum = w.componentType === 5121 ? 255 : w.componentType === 5123 ? 65535 : 1;
    for (let row = 0; row < count; row++) {
      let sum = 0;
      for (let c = 0; c < 4; c++) {
        const value = weight(row, c);
        ensure(
          joint(row, c) < jointCount && Number.isFinite(value) && value >= 0 && value <= maximum,
          'A garment joint or weight is invalid.',
        );
        sum += value;
      }
      ensure(sum > 0, 'A garment vertex has no skin weights.');
    }
  }
  let vertices = 0,
    primitives = 0,
    drawIndices = 0,
    rigged = false;
  for (const i of visible) {
    const n = model.nodes[i];
    if (n.mesh === undefined) continue;
    const skin = n.skin === undefined ? null : model.skins![n.skin];
    if (skin)
      ensure(
        Array.isArray(skin.joints) &&
          skin.joints.length <= 96 &&
          skin.joints.every((j) => index(j, model.nodes.length)),
        'Use a skin with up to 96 valid joints.',
      );
    const bones = new Map(
      skin?.joints.map((j) => [(model.nodes[j].name || '').replace(/[._]/g, ''), j] as const),
    );
    const sleeve = (side: string) => {
      const upper = bones.get('UpperArm' + side),
        lower = bones.get('Forearm' + side);
      return (
        upper !== undefined && lower !== undefined && model.nodes[upper].children?.includes(lower)
      );
    };
    for (const p of model.meshes[n.mesh].primitives) {
      ensure(
        (p.mode ?? 4) === 4 && !p.targets && index(p.attributes?.POSITION, model.accessors.length),
        'Use triangle meshes in their neutral rest pose.',
      );
      ensure(
        Object.values(p.attributes).every((a) => index(a, model.accessors.length)) &&
          (p.indices === undefined || index(p.indices, model.accessors.length)),
        'A mesh references missing vertex data.',
      );
      const position = model.accessors[p.attributes.POSITION];
      ensure(
        position.type === 'VEC3' && position.componentType === 5126,
        'Use float 3D vertex positions.',
      );
      vertices += position.count;
      primitives++;
      drawIndices += p.indices === undefined ? position.count : model.accessors[p.indices].count;
      ensure(
        vertices <= 160000 && primitives <= 360 && drawIndices <= 960000,
        'Reduce this model to 160,000 vertices, 320,000 triangles and 360 primitives.',
      );
      if (p.indices !== undefined) {
        const a = model.accessors[p.indices];
        ensure(
          a.type === 'SCALAR' && !a.normalized && [5121, 5123, 5125].includes(a.componentType),
          'Use unsigned scalar triangle indices.',
        );
        const read = component(a);
        for (let row = 0; row < a.count; row++)
          ensure(read(row, 0) < position.count, 'A triangle references a missing vertex.');
      }
      if (skin) checkWeights(p, skin.joints.length, position.count);
      if (
        bones.has('Spine') &&
        sleeve('L') &&
        sleeve('R') &&
        p.attributes.JOINTS_0 !== undefined &&
        p.attributes.WEIGHTS_0 !== undefined
      )
        rigged = true;
    }
  }
  ensure(
    vertices >= 3 && vertices <= 160000 && primitives <= 360,
    'Use at most 160,000 vertices and 360 primitives.',
  );
  if (slot === 'top' || slot === 'jacket')
    ensure(
      rigged,
      'Tops and jackets need the CHROMA shoulder and elbow rig. Download a compatible template below.',
    );
  return { vertices, rigged };
}

export async function photoJpeg(file: File) {
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    file.size > 10 * 1024 * 1024
  )
    throw new Error('Choose a JPEG, PNG or WebP photo up to 10 MB.');
  const image = await createImageBitmap(file);
  try {
    if (image.width * image.height > 40000000)
      throw new Error('Reduce the photo to 40 megapixels or less.');
    const scale = Math.min(1, 768 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('This browser could not read the photo.');
    ctx.fillStyle = '#f8f8f8';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.65, 0.4]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length < 210000) return url;
    }
    throw new Error('Crop the photo more closely around the garment.');
  } finally {
    image.close();
  }
}
