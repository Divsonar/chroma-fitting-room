import {
  AmbientLight,
  Box3,
  Color,
  DirectionalLight,
  Group,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
  ACESFilmicToneMapping,
  PMREMGenerator,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { disposeWearablePreview, loadWearablePreview } from '../ar/wardrobe3d';
import type { CatalogItem } from '../studio/contracts';

export function previewScene(canvas: HTMLCanvasElement, width: number, height: number) {
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  renderer.setSize(width, height, false);
  renderer.setClearColor(new Color('#f4f7fa'), 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new Scene(),
    pivot = new Group();
  const key = new DirectionalLight(0xffffff, 2.3);
  key.position.set(-2, 4, 4);
  const fill = new DirectionalLight(0xc3d7ef, 1.25);
  fill.position.set(3, 1, 0);
  scene.add(pivot, key, fill, new AmbientLight(0xffffff, 0.65));
  const env = new RoomEnvironment(),
    pmrem = new PMREMGenerator(renderer),
    target = pmrem.fromScene(env, 0.04);
  scene.environment = target.texture;
  scene.environmentIntensity = 0.85;
  pmrem.dispose();
  env.dispose();
  const camera = new PerspectiveCamera(29, width / height, 0.01, 100);
  let stopped = false;
  const clear = () => {
    for (const obj of [...pivot.children]) {
      pivot.remove(obj);
      disposeWearablePreview(obj);
    }
  };
  const draw = (yaw: number, pitch = 0.03) => {
    pivot.rotation.set(pitch, yaw, 0, 'YXZ');
    renderer.render(scene, camera);
  };
  return {
    draw,
    async load(item: CatalogItem) {
      const obj = await loadWearablePreview(item);
      if (stopped) {
        disposeWearablePreview(obj);
        return;
      }
      clear();
      obj.updateMatrixWorld(true);
      const box = new Box3().setFromObject(obj, true),
        center = box.getCenter(new Vector3()),
        size = box.getSize(new Vector3());
      if (!Number.isFinite(size.length()) || size.length() < 0.001) {
        disposeWearablePreview(obj);
        throw new Error('This mesh has no visible geometry.');
      }
      obj.position.sub(center);
      pivot.add(obj);
      const extent = Math.max(size.y, size.x / camera.aspect, size.z * 0.8);
      const distance = (extent * 0.58) / Math.tan((camera.fov * Math.PI) / 360) + size.z * 0.48;
      camera.position.set(0, 0.015 * extent, distance);
      camera.lookAt(0, 0, 0);
      camera.near = Math.max(distance / 200, 0.001);
      camera.far = distance + size.length() * 4;
      camera.updateProjectionMatrix();
      draw(-0.19);
    },
    dispose() {
      stopped = true;
      clear();
      target.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

let queue = Promise.resolve();
let thumbnailScene: ReturnType<typeof previewScene> | undefined;
let scratch: HTMLCanvasElement | undefined;
let expiry = 0;
export function renderThumbnail(item: CatalogItem) {
  const render = queue.then(async () => {
    window.clearTimeout(expiry);
    scratch ??= document.createElement('canvas');
    thumbnailScene ??= previewScene(scratch, 230, 200);
    try {
      await thumbnailScene.load(item);
      return scratch.toDataURL('image/webp', 0.82);
    } finally {
      expiry = window.setTimeout(() => {
        thumbnailScene?.dispose();
        thumbnailScene = undefined;
        scratch = undefined;
      }, 8000);
    }
  });
  queue = render.then(
    () => {},
    () => {},
  );
  return render;
}
