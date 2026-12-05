import * as THREE from 'three';
import { createAccessories } from './accessories';
import { contactShadow, makePearl, studioEnvironment } from './studio';

const radians = THREE.MathUtils.degToRad;
const pearlRadius = 1.76;
const roll = radians(26);
// Two orthogonal directions in the orbital plane. Its major axis climbs to
// the right; its front edge dips toward the viewer and below the pearl.
const major = new THREE.Vector3(Math.cos(roll), Math.sin(roll), 0);
const projection = .425;
const minor = new THREE.Vector3(Math.sin(roll) * projection, -Math.cos(roll) * projection, Math.sqrt(1 - projection ** 2));
const orbitRadius = 3.04;

// Angular station, scale, relative radius, and original product viewing angles.
const stations: Record<string, [number, number, number, number, number, number]> = {
  sunglasses:  [ 92, 1.55, 1.02, 16, -17, -12],
  cap:         [223, 1.29, 1.12, 17, -30, -12],
  earrings:    [265, 1.03, 1.22,  7,  16,   9],
  handbag:     [ 54, 1.29, 1.01,  5, -22,  -9],
  spectacles:  [314, 1.48, 1.13, 18,  11,  -9],
  'bucket-hat':[185, 1.12, 1.03, 19,  15,  14],
  scarf:       [146, 1.24, 1.06, 11,  22, -18],
  watch:       [355, 1.12, 1.03,  5, -17, -22],
};

function positionOnOrbit(target: THREE.Vector3, angle: number, radius: number) {
  return target.copy(major).multiplyScalar(Math.cos(angle) * radius)
    .addScaledVector(minor, Math.sin(angle) * radius);
}

function disposeScene(scene: THREE.Scene) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const maps = new Set<THREE.Texture>();
  scene.traverse(obj => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      geometries.add(obj.geometry);
      for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) materials.add(mat);
    }
  });
  for (const mat of materials) {
    for (const value of Object.values(mat)) if (value instanceof THREE.Texture) maps.add(value);
    mat.dispose();
  }
  geometries.forEach(geo => geo.dispose());
  maps.forEach(map => map.dispose());
}

type MountOptions = { onReady: () => void; onError: () => void };

export function mountOrbit(canvas: HTMLCanvasElement, options: MountOptions): () => void {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: true, premultipliedAlpha: false,
      powerPreference: 'high-performance', stencil: false,
    });
  } catch {
    options.onError();
    return () => {};
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, .13, 60);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const desktopPointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  const events = new AbortController();
  let environment: THREE.WebGLRenderTarget | undefined;
  let shadowLight: THREE.DirectionalLight | undefined;
  let frame = 0;
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    events.abort();
    cancelAnimationFrame(frame);
    delete canvas.dataset.orbitReady;
    delete canvas.dataset.viewReady;
    window.dispatchEvent(new CustomEvent('chroma:orbit-piece', { detail: null }));
    disposeScene(scene);
    shadowLight?.shadow.dispose();
    environment?.dispose();
    renderer.dispose();
  };

  try {
    renderer.setClearColor('#f7faff', 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = .94;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    environment = studioEnvironment(renderer);
    scene.environment = environment.texture;
    scene.environmentIntensity = .9;
    const key = shadowLight = new THREE.DirectionalLight(0xfffbf3, 1.65);
    key.position.set(-4, 6.8, 6.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 20 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.bias = -.00024;
    key.shadow.normalBias = .017;
    key.shadow.radius = 3.5;
    const rim = new THREE.DirectionalLight('#cfdeff', 1.5);
    rim.position.set(4.7, 2.8, -5);
    scene.add(key, rim, new THREE.HemisphereLight('#e9f3ff', '#9fb4d1', .38));

    const mobileLayout = matchMedia('(max-width: 900px) and (orientation: portrait)');
    const pearl = makePearl(pearlRadius, mobileLayout.matches);
    scene.add(pearl, contactShadow());
    const collection = createAccessories();
    const pieces = collection.map((piece, index) => {
      const [theta, scale, radius, pitch, yaw, twist] = stations[piece.id] ?? [index * 45, 1.18, 1, 10, 10, 0];
      const obj = piece.object;
      obj.scale.multiplyScalar(scale);
      obj.traverse(part => {
        if (part instanceof THREE.Mesh) {
          part.userData.orbitPiece = piece;
          part.receiveShadow = true;
        }
      });
      scene.add(obj);
      const lift = ({ earrings: .51, spectacles: .25, sunglasses: .13, cap: .13 } as Record<string, number>)[piece.id] ?? 0;
      return { obj, theta: radians(theta), radius: radius * orbitRadius, lift,
        pitch: radians(pitch), yaw: radians(yaw), twist: radians(twist), phase: index * 1.61 };
    });

    // A single open, hairline guide. The missing segment interrupts the
    // outline so the moving objects provide the silhouette of the orbit.
    const points = Array.from({ length: 210 }, (_, i) =>
      positionOnOrbit(new THREE.Vector3(), radians(13 + i / 209 * 345), orbitRadius));
    const trail = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({
      color: '#557fae', opacity: .31, transparent: true, depthWrite: false, toneMapped: false,
    }));
    scene.add(trail);

    const ray = new THREE.Raycaster();
    const mouse = new THREE.Vector2(-2, -2);
    const pointer = new THREE.Vector2();
    const drift = new THREE.Vector2();
    let x = 0, y = 0, lastPicked = '', dirtyPick = false;
    let width = 1, height = 1, mobile = false;
    let seconds = 0, previous = 0, quality = 1, frames = 0, slow = 0;
    let progress = 0, scroll = 0, lastPickTime = 0;
    let ready = false;
    const paused = () => {
      const override = document.documentElement.dataset.orbitPaused;
      return override === undefined ? motion.matches : override === 'true';
    };
    let stopped = paused();
    const targets = [pearl, ...pieces.map(piece => piece.obj)];
    const readScroll = () => {
      const length = Math.max(1, document.documentElement.scrollHeight - innerHeight);
      scroll = THREE.MathUtils.clamp(scrollY / length, 0, 1);
    };
    readScroll();
    progress = stopped ? 0 : scroll;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      mobile = mobileLayout.matches;
      const maxPixels = mobile ? 700_000 : 1_650_000;
      const dpr = Math.min(devicePixelRatio || 1, mobile ? 1.45 : 1.55, Math.sqrt(maxPixels / (width * height)));
      renderer.setPixelRatio(dpr * quality);
      renderer.setSize(width, height, false);
      renderer.transmissionResolutionScale = mobile ? .36 : .53;
      shadowLight!.shadow.mapSize.setScalar(mobile ? 512 : 1024);
      schedule();
    };
    function schedule() {
      if (!closed && !document.hidden && !frame) frame = requestAnimationFrame(draw);
    }
    function emitPick() {
      let detail = null;
      if (mouse.x >= -1 && desktopPointer.matches && !mobile) {
        ray.setFromCamera(mouse, camera);
        const first = ray.intersectObjects(targets, true)[0];
        const piece = first?.object.userData.orbitPiece;
        if (piece) detail = { name: piece.name, material: piece.material, x, y };
      }
      if (detail || lastPicked) window.dispatchEvent(new CustomEvent('chroma:orbit-piece', { detail }));
      lastPicked = detail?.name ?? '';
      dirtyPick = false;
    }
    function draw(now: number) {
      frame = 0;
      if (closed || document.hidden) return;
      // Use a moderate framerate for an intentionally slow-moving sculpture.
      const delta = previous ? now - previous : 0;
      if (!stopped && delta > 0 && delta < (mobile ? 1000 / 32 : 1000 / 46) - 1) {
        schedule();
        return;
      }
      previous = now;
      const dt = Math.min(.09, delta / 1000);
      if (!stopped) {
        seconds += dt;
        progress = THREE.MathUtils.damp(progress, scroll, 5.6, dt);
        drift.lerp(pointer, 1 - Math.exp(-dt * 2.3));
      }
      const yaw = -progress * 1.35;
      const distance = 15.8;
      const chapterFraming = THREE.MathUtils.smoothstep(progress, .02, .34);
      const centerX = mobile ? .5 : .665 + .015 * chapterFraming;
      const centerY = mobile ? .306 : .487;
      const verticalClearance = height < 520 ? 8.8 : 7.0;
      const worldWidth = mobile ? Math.max(7.7, width / height * 13.9)
        : Math.max(11.1, width / height * verticalClearance) * (1 + .145 * chapterFraming);
      camera.fov = 2 * Math.atan(worldWidth * height / width / (2 * distance)) * 180 / Math.PI;
      camera.setViewOffset(width, height, (0.5 - centerX) * width, (0.5 - centerY) * height, width, height);
      camera.position.set(distance * Math.sin(yaw) + drift.x * .12, .62 + drift.y * .075,
        distance * Math.cos(yaw));
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      pearl.rotation.set(.025, seconds * .018 + progress * .12, -.1);
      for (const piece of pieces) {
        const angle = piece.theta + seconds * .037;
        positionOnOrbit(piece.obj.position, angle, piece.radius);
        piece.obj.position.y += piece.lift;
        piece.obj.rotation.set(
          piece.pitch + .052 * Math.sin(seconds * .21 + piece.phase),
          piece.yaw + yaw * .38 + .13 * Math.sin(seconds * .18 + piece.phase),
          piece.twist + .052 * Math.cos(seconds * .22 + piece.phase), 'YXZ');
      }
      try {
        renderer.render(scene, camera);
      } catch {
        cleanup();
        options.onError();
        return;
      }
      if (!ready) {
        ready = true;
        canvas.dataset.orbitReady = canvas.dataset.viewReady = 'true';
        options.onReady();
      }
      if ((dirtyPick || lastPicked) && (stopped || now - lastPickTime > 90)) {
        emitPick();
        lastPickTime = now;
      }
      if (delta > 75 && delta < 450) slow++;
      if (++frames === 75 && slow > 28 && quality === 1) {
        quality = .78;
        resize();
      }
      if (!stopped) schedule();
    }
    function updateMotion() {
      stopped = paused();
      previous = 0;
      schedule();
    }
    const passive = { passive: true, signal: events.signal };
    window.addEventListener('scroll', readScroll, passive);
    window.addEventListener('resize', resize, passive);
    window.addEventListener('chroma:orbit-motion', updateMotion, passive);
    motion.addEventListener('change', updateMotion, { signal: events.signal });
    document.addEventListener('visibilitychange', () => {
      cancelAnimationFrame(frame);
      previous = frame = 0;
      schedule();
    }, { signal: events.signal });
    window.addEventListener('pointermove', e => {
      if (!desktopPointer.matches) return;
      x = e.clientX;
      y = e.clientY;
      pointer.set(x / width * 2 - 1, 1 - y / height * 2);
      const control = e.target instanceof Element && e.target.closest('a,button,input,nav');
      mouse.set(control || x < width * .33 ? -2 : pointer.x, pointer.y);
      dirtyPick = true;
      schedule();
    }, passive);
    document.addEventListener('pointerleave', () => {
      mouse.x = -2;
      pointer.set(0, 0);
      dirtyPick = true;
      schedule();
    }, passive);
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      cleanup();
      options.onError();
    }, { signal: events.signal });
    resize();
  } catch {
    cleanup();
    options.onError();
  }
  return cleanup;
}
