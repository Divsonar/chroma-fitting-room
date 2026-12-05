import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp;

// An original linear-light panorama. The broad windows, strip cards, and
// negative fill give curved acetate and polished silver different reflections.
export function studioEnvironment(renderer: THREE.WebGLRenderer) {
  const width = 256, height = 128;
  const pixels = new Float32Array(width * height * 4);
  const direction = new THREE.Vector3();
  const panels = [
    {normal: [-.58, .67, .46], width: .68, height: .13, light: [8.8, 8.45, 8.18]},
    {normal: [-.74, .64, .02], width: .47, height: .45, light: [1.3, 1.27, 1.24]},
    {normal: [0.82, 0.38, -0.35], width: .14, height: .66, light: [2.5, 3.35, 4.65]},
    {normal: [0.08, 0.92, -0.5], width: .57, height: .18, light: [2.4, 2.45, 2.65]},
    {normal: [0.22, -.17, .97], width: .87, height: .35, light: [-.51, -.58, -.68]},
    {normal: [-.74, -.2, -.55], width: .46, height: .77, light: [-.55, -.59, -.65]},
  ].map(panel => {
    const n = new THREE.Vector3(...panel.normal).normalize();
    const tangent = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), n).normalize();
    return { ...panel, n, tangent, up: new THREE.Vector3().crossVectors(n, tangent) };
  });
  for (let y = 0; y < height; y++) {
    const latitude = ((y + .5) / height - .5) * Math.PI;
    for (let x = 0; x < width; x++) {
      const theta = ((x + .5) / width - .5) * Math.PI * 2;
      direction.set(Math.cos(theta) * Math.cos(latitude), Math.sin(latitude), Math.sin(theta) * Math.cos(latitude));
      const sky = (direction.y + 1) * .5;
      const at = (y * width + x) * 4;
      pixels[at] = .19 + .47 * sky;
      pixels[at + 1] = .23 + .49 * sky;
      pixels[at + 2] = .31 + .54 * sky;
      for (const panel of panels) {
        const front = direction.dot(panel.n);
        if (front <= .1) continue;
        const h = Math.abs(direction.dot(panel.tangent) / front) / panel.width;
        const v = Math.abs(direction.dot(panel.up) / front) / panel.height;
        const weight = 1 - THREE.MathUtils.smoothstep(Math.max(h, v), .81, 1.08);
        for (let c = 0; c < 3; c++) pixels[at + c] += panel.light[c] * weight;
      }
      for (let c = 0; c < 3; c++) pixels[at + c] = Math.max(.013, pixels[at + c]);
      pixels[at + 3] = 1;
    }
  }
  const panorama = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType);
  panorama.mapping = THREE.EquirectangularReflectionMapping;
  panorama.needsUpdate = true;
  const generator = new THREE.PMREMGenerator(renderer);
  try {
    return generator.fromEquirectangular(panorama);
  } finally {
    generator.dispose();
    panorama.dispose();
  }
}

// Pigment and relief are sampled on a sphere, so there is no longitudinal
// seam. The irregular spacing follows flows in the nacre, not latitude rings.
function nacreMaps() {
  const width = 768, height = 384;
  const pigment = new Uint8Array(width * height * 4);
  const relief = new Uint8Array(width * height);
  let seed = 31997;
  for (let j = 0; j < height; j++) {
    const phi = (1 - (j + .5) / height) * Math.PI;
    const y = Math.cos(phi), radial = Math.sin(phi);
    for (let i = 0; i < width; i++) {
      const theta = i / width * Math.PI * 2;
      const x = -Math.cos(theta) * radial, z = Math.sin(theta) * radial;
      const flow = y * .95 + x * .195 - z * .12 + .11 * Math.sin(3.35 * x - 1.64 * z + 1.3 * y)
        + .027 * Math.sin(11 * x + 5 * z - 4 * y) + .006 * Math.sin(27 * x - 11 * z);
      const broad = Math.sin(9.4 * flow + 1.3 * Math.sin(2.9 * x - 2.5 * z));
      const folds = Math.pow(.5 + .5 * Math.sin(23 * flow + .8 * Math.sin(5 * x + z)), 8);
      const fine = Math.sin(416 * flow + 5 * Math.sin(7.3 * x - 6.4 * z));
      const shell = clamp(.47 + .31 * y - .1 * x + .115 * broad + .075 * folds, 0, 1);
      const veil = Math.exp(-Math.pow((flow + .12 + .08 * Math.sin(x * 6 + z)) / .041, 2));
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const grain = seed / 4294967296 - .5;
      const sheen = folds * 6 + fine * .85 + grain * 3;
      const idx = j * width + i;
      pigment[idx * 4] = 26 + 153 * shell + 16 * veil + sheen;
      pigment[idx * 4 + 1] = 83 + 132 * shell + 15 * veil + sheen;
      pigment[idx * 4 + 2] = 196 + 54 * shell + 4 * veil + sheen * .6;
      pigment[idx * 4 + 3] = 255;
      relief[idx] = clamp(110 + 51 * folds + 28 * broad + 11 * fine + grain * 28, 0, 255);
    }
  }
  const map = new THREE.DataTexture(pigment, width, height, THREE.RGBAFormat);
  const bump = new THREE.DataTexture(relief, width, height, THREE.RedFormat);
  for (const texture of [map, bump]) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
  }
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, bump };
}

export function makePearl(radius: number, small: boolean) {
  const { map, bump } = nacreMaps();
  const pearl = new THREE.Group();
  pearl.name = 'Blue nacre';
  const geometry = new THREE.SphereGeometry(radius, small ? 64 : 96, small ? 40 : 64);
  const core = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    map, bumpMap: bump, bumpScale: .008, roughness: .41, metalness: .11,
    emissive: '#ffffff', emissiveMap: map, emissiveIntensity: .11,
    envMapIntensity: .71,
  }));
  core.scale.setScalar(.959);
  const shell = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({
    map, bumpMap: bump, bumpScale: .005, roughness: .19, metalness: .085,
    transmission: small ? .32 : .45, thickness: .24, attenuationDistance: 1.6,
    attenuationColor: '#98bff6', ior: 1.47, specularIntensity: .8, envMapIntensity: .8,
    clearcoat: .70, clearcoatRoughness: .11, iridescence: .105,
    iridescenceIOR: 1.32, iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 330,
  }));
  shell.castShadow = shell.receiveShadow = true;
  pearl.add(core, shell);
  return pearl;
}

export function contactShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const ink = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  ink.addColorStop(0, 'rgba(55,85,135,.19)');
  ink.addColorStop(.35, 'rgba(76,111,167,.12)');
  ink.addColorStop(.72, 'rgba(105,151,205,.045)');
  ink.addColorStop(1, 'rgba(143,180,226,0)');
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(8, 4.4), new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, toneMapped: false,
  }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(.15, -2.69, .13);
  return shadow;
}
