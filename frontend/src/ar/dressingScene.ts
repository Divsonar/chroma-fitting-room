import * as THREE from 'three';
import { studioEnvironment } from '../orbit/studio';
import { itemById, type StudioOutfit, type StudioSlot } from '../studio/contracts';
import type { Anchor, FrameAnchors } from './landmarks';
import { disposeWearablePreview, loadWearablePreview } from './wardrobe3d';
import { getSleeves, orientation, retarget, type Sleeves } from './rig';

const slots: StudioSlot[] = ['top', 'jacket', 'hat', 'eyewear'];
export type Timed = { pose: Anchor; seen: number; lost?: number };
export type Tracked = Partial<Record<'face' | 'head' | 'torso', Timed>>;
export type Placement = { iw: number; ih: number; ox: number; oy: number };
const anchors = { top: 'torso', jacket: 'torso', hat: 'head', eyewear: 'face' } as const;
export function visibility(track: Timed | undefined, now: number) {
  // A negative observation fades immediately. Give a slow inference enough
  // time to finish before expiring an otherwise continuously positive track.
  return track
    ? THREE.MathUtils.clamp(1 - (now - (track.lost ?? track.seen + 2100)) / 250, 0, 1)
    : 0;
}
type Instance = {
  key: string;
  mount: THREE.Group;
  model?: THREE.Object3D;
  sleeves: Sleeves;
  hems: THREE.SkinnedMesh[];
  materials: Array<{ m: THREE.Material; opacity: number; transparent: boolean }>;
};

// A canonical lower-body morph keeps hems fitted to measured hips while
// preserving the independent sleeve transforms. Preview/source geometry is
// shared; this GPU morph belongs only to the worn instance.
function garmentFitMorphs(mesh: THREE.SkinnedMesh) {
  const geom = mesh.geometry,
    spine = mesh.skeleton.bones.findIndex((b) => b.name === 'Spine');
  if (spine < 0 || geom.morphAttributes.position?.length) return false;
  const pos = geom.getAttribute('position'),
    weights = geom.getAttribute('skinWeight'),
    joints = geom.getAttribute('skinIndex');
  if (!pos || !weights || !joints) return false;
  const offsets = new Float32Array(pos.count * 3),
    cap = new Float32Array(pos.count * 3),
    underJacket = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    let influence = 0;
    for (let j = 0; j < 4; j++)
      if (joints.getComponent(i, j) === spine) influence += weights.getComponent(i, j);
    const h = THREE.MathUtils.smoothstep(-pos.getY(i), 0.26, 1.08);
    offsets[i * 3] = pos.getX(i) * h * influence;
    // Shoulder landmarks lie inside the deltoid. Give the shoulder fabric a
    // rounded cap above and outside the joint, tapering it before the collar.
    const x = pos.getX(i),
      y = pos.getY(i);
    const shoulder =
      THREE.MathUtils.smoothstep(Math.abs(x), 0.15, 0.29) *
      THREE.MathUtils.smoothstep(y, -0.36, -0.075) *
      (1 - THREE.MathUtils.smoothstep(y, 0.14, 0.27));
    const lateral = THREE.MathUtils.smoothstep(Math.abs(x), 0.3, 0.54);
    cap[i * 3] = Math.sign(x) * shoulder * (0.025 + 0.007 * lateral);
    cap[i * 3 + 1] = shoulder * (0.061 - 0.036 * lateral);
    // Cloth tucked into a jacket has less ease at the side seams, shoulders
    // and sleeves. Contract each sleeve around its own curved bind axis so
    // the compression follows the arm when skinned. Leave the placket and
    // the final cuff free to show through their actual openings.
    const side = THREE.MathUtils.smoothstep(Math.abs(x), 0.18, 0.34);
    const cuff = THREE.MathUtils.smoothstep(y, -1.15, -0.96);
    const along = THREE.MathUtils.clamp(-y / 1.18, 0, 1);
    const armX = Math.sign(x) * (0.455 + 0.239 * along);
    const armZ = 0.015 * along + 0.045 * along * along;
    const sleeve = (1 - influence) * cuff;
    underJacket[i * 3] = -x * side * influence * 0.09 - (x - armX) * sleeve * 0.25;
    underJacket[i * 3 + 1] = -shoulder * 0.047;
    underJacket[i * 3 + 2] = -pos.getZ(i) * side * influence * 0.17
      - (pos.getZ(i) - armZ) * sleeve * 0.28;
  }
  const copy = geom.clone();
  copy.morphTargetsRelative = true;
  copy.morphAttributes.position = [
    new THREE.Float32BufferAttribute(offsets, 3),
    new THREE.Float32BufferAttribute(cap, 3),
    new THREE.Float32BufferAttribute(underJacket, 3),
  ];
  mesh.geometry = copy;
  mesh.updateMorphTargets();
  return true;
}
export class DressingScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private world = new THREE.Group();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 50000);
  private environment: THREE.WebGLRenderTarget;
  private occlusion = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      side: THREE.DoubleSide,
    }),
  );
  private points = new THREE.BufferAttribute(new Float32Array(468 * 3), 3).setUsage(
    THREE.DynamicDrawUsage,
  );
  private neck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.78, 1, 1, 28),
    this.occlusion.material,
  );
  private wrists = [
    new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), this.occlusion.material),
    new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), this.occlusion.material),
  ];
  private instances = new Map<StudioSlot, Instance>();
  private w = 1;
  private h = 1;
  private closed = false;
  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.transmissionResolutionScale = 0.3;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.environment = studioEnvironment(this.renderer);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.77;
    this.scene.add(this.world, new THREE.HemisphereLight(0xfffbf1, 0x91a1af, 0.62));
    const key = new THREE.DirectionalLight(0xfff6e8, 1.85);
    key.position.set(-2.2, 2.8, 2);
    const rim = new THREE.DirectionalLight(0xc8ddff, 1.05);
    rim.position.set(2, 0.8, -1);
    this.scene.add(key, rim);
    this.camera.position.z = 15000;
    this.occlusion.geometry.setAttribute('position', this.points);
    this.occlusion.renderOrder = -100;
    this.occlusion.frustumCulled = false;
    this.occlusion.visible = false;
    this.world.add(this.occlusion);
    for (const proxy of [this.neck, ...this.wrists]) {
      proxy.renderOrder = -99;
      proxy.visible = false;
      this.world.add(proxy);
    }
    canvas.dataset.renderer = 'webgl2';
  }
  resize(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.camera.left = -w / 2;
    this.camera.right = w / 2;
    this.camera.top = h / 2;
    this.camera.bottom = -h / 2;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }
  triangles(data: Uint16Array) {
    this.occlusion.geometry.setIndex(new THREE.BufferAttribute(data, 1));
  }
  private release(instance: Instance) {
    instance.mount.removeFromParent();
    for (const mesh of instance.hems) mesh.geometry.dispose();
    if (instance.model) disposeWearablePreview(instance.model);
  }
  private reconcile(outfit: StudioOutfit) {
    for (const slot of slots) {
      const worn = outfit[slot],
        item = worn ? itemById.get(worn.itemId) : undefined;
      const key = item
        ? [
            item.id,
            item.modelUrl,
            item.templateId,
            item.hex,
            item.secondaryHex,
            item.pattern,
            item.finish,
            item.silhouette,
          ].join('|')
        : '';
      const old = this.instances.get(slot);
      if (old?.key === key) continue;
      if (old) {
        this.release(old);
        this.instances.delete(slot);
      }
      if (!item) continue;
      const instance: Instance = {
        key,
        mount: new THREE.Group(),
        sleeves: {},
        materials: [],
        hems: [],
      };
      instance.mount.visible = false;
      this.world.add(instance.mount);
      this.instances.set(slot, instance);
      void loadWearablePreview(item)
        .then((model) => {
          if (this.closed || instance !== this.instances.get(slot)) {
            disposeWearablePreview(model);
            return;
          }
          instance.model = model;
          instance.sleeves = getSleeves(model);
          const materials = new Set<THREE.Material>();
          model.traverse((node) => {
            if (node instanceof THREE.Mesh)
              for (const mat of Array.isArray(node.material) ? node.material : [node.material])
                materials.add(mat);
            if (
              (slot === 'top' || slot === 'jacket') &&
              !item.modelUrl &&
              node instanceof THREE.SkinnedMesh &&
              garmentFitMorphs(node)
            )
              instance.hems.push(node);
          });
          instance.materials = [...materials].map((m) => ({
            m,
            opacity: m.opacity,
            transparent: m.transparent,
          }));
          instance.mount.add(model);
        })
        .catch(() => {
          if (!this.closed && instance === this.instances.get(slot))
            window.dispatchEvent(
              new CustomEvent('chroma:ar-model-error', {
                detail:
                  'This 3D piece could not load. Choose another item or continue with the camera.',
              }),
            );
        });
    }
  }
  draw(
    outfit: StudioOutfit,
    tracks: Tracked,
    surface: FrameAnchors['surface'],
    place: Placement,
    mirrored: boolean,
    now: number,
  ) {
    if (this.closed) return 0;
    this.reconcile(outfit);
    this.world.scale.x = mirrored ? -1 : 1;
    const { iw, ih, ox, oy } = place;
    const faceDepth = (tracks.torso?.pose.width ?? 0.26) * iw * 0.47;
    const mask = this.occlusion;
    const face = tracks.face,
      showFace = face && visibility(face, now) > 0.18;
    mask.visible = !!(surface && showFace && mask.geometry.index);
    if (mask.visible && surface && face) {
      for (let i = 0; i < 468; i++) {
        const j = i * 3;
        this.points.setXYZ(
          i,
          ox + surface[j] * iw - this.w / 2,
          this.h / 2 - oy - surface[j + 1] * ih,
          faceDepth + surface[j + 2] * iw - face.pose.width * iw * 0.072,
        );
      }
      this.points.needsUpdate = true;
    }
    // Back collars and the insides of cuffs should sit behind the camera
    // wearer's neck/wrists. These depth-only volumes reveal the real pixels.
    const torso = tracks.torso,
      bodySeen = torso && visibility(torso, now) > 0.18;
    this.neck.visible = !!(bodySeen && mask.visible && surface && face);
    if (this.neck.visible && torso && surface && face) {
      const span = torso.pose.width * iw,
        chin = 152 * 3;
      const top = new THREE.Vector3(
        ox + surface[chin] * iw - this.w / 2,
        this.h / 2 - oy - surface[chin + 1] * ih,
        span * 0.14,
      );
      const bottom = new THREE.Vector3(
        ox + torso.pose.x * iw - this.w / 2,
        this.h / 2 - oy - torso.pose.y * ih + span * 0.12,
        span * 0.1,
      );
      const axis = top.clone().sub(bottom);
      const radius = face.pose.width * iw * 0.245;
      this.neck.position.copy(bottom).addScaledVector(axis, 0.5);
      this.neck.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize());
      this.neck.scale.set(radius, axis.length(), radius * 0.83);
    }
    for (const [i, side] of (['L', 'R'] as const).entries()) {
      const proxy = this.wrists[i],
        a = torso?.pose,
        arm = a?.arms?.[side];
      proxy.visible = !!(bodySeen && arm?.lowerVisible);
      if (!proxy.visible || !a || !arm) continue;
      const span = a.width * iw,
        dir = new THREE.Vector3(...arm.lower).normalize();
      const offset = new THREE.Vector3(...a.axes.right)
        .multiplyScalar(side === 'L' ? 0.5 : -0.5)
        .add(new THREE.Vector3(...arm.upper))
        .add(new THREE.Vector3(...arm.lower))
        .multiplyScalar(iw);
      proxy.position
        .set(ox + a.x * iw - this.w / 2, this.h / 2 - oy - a.y * ih, 0)
        .add(offset)
        .addScaledVector(dir, 0.032 * span);
      proxy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      proxy.scale.set(span * 0.052, span * 0.105, span * 0.06);
    }
    let drawn = 0,
      rigged = 0;
    for (const slot of slots) {
      const instance = this.instances.get(slot);
      if (!instance) continue;
      const worn = outfit[slot],
        track = tracks[anchors[slot]],
        alpha = visibility(track, now);
      instance.mount.visible = !!(instance.model && track && worn && alpha > 0.004);
      if (!instance.mount.visible || !track || !worn) continue;
      const a = track.pose,
        span = a.width * iw,
        body = anchors[slot] === 'torso';
      const transform = worn.transform,
        scale = span * transform.scale;
      const tall = body
        ? THREE.MathUtils.clamp((a.length ?? a.width * 1.24) / (a.width * 1.24), 0.77, 1.37)
        : 1;
      const ease = body ? (slot === 'jacket' ? 1.18 : 1.16) : 1;
      const rotation = orientation(a.axes);
      instance.mount.scale.set(scale * ease, scale * tall, scale);
      instance.mount.quaternion.copy(rotation);
      const degrees = transform.rotation * (mirrored ? 1 : -1);
      instance.mount.quaternion.premultiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 0, 1),
          (degrees * Math.PI) / 180,
        ),
      );
      const z = body
        ? slot === 'jacket'
          ? span * 0.027
          : 0
        : faceDepth + (slot === 'eyewear' ? span * 0.065 : 0);
      instance.mount.position.set(
        ox + a.x * iw - this.w / 2 + (mirrored ? -1 : 1) * transform.x * span,
        this.h / 2 - oy - a.y * ih - (transform.y + (body ? 0.034 : 0)) * span,
        z,
      );
      if (body) {
        retarget(instance.sleeves, a, rotation, tall, ease * (instance.model?.scale.x ?? 1));
        const fullness = THREE.MathUtils.clamp(
          0.18 + ((a.hipRatio ?? 0.72) - 0.68) * 0.7,
          0.08,
          0.39,
        );
        for (const mesh of instance.hems)
          if (mesh.morphTargetInfluences) {
            const layered = slot === 'top' && !!this.instances.get('jacket')?.model;
            mesh.morphTargetInfluences[0] = layered ? fullness * 0.22 : fullness;
            mesh.morphTargetInfluences[1] = layered ? 0 : 1;
            mesh.morphTargetInfluences[2] = layered ? 1 : 0;
          }
        if (instance.sleeves.L && instance.sleeves.R) rigged++;
      }
      for (const { m, opacity, transparent } of instance.materials) {
        const blended = transparent || alpha < 0.99;
        if (m.transparent !== blended) {
          m.transparent = blended;
          m.needsUpdate = true;
        }
        m.opacity = opacity * alpha;
      }
      drawn++;
    }
    if (drawn) this.renderer.render(this.scene, this.camera);
    else this.renderer.clear();
    this.canvas.dataset.renderedModels = String(drawn);
    this.canvas.dataset.riggedGarments = String(rigged);
    return drawn;
  }
  clear() {
    this.renderer.clear(true, true, true);
  }
  dispose() {
    this.closed = true;
    for (const instance of this.instances.values()) this.release(instance);
    this.instances.clear();
    this.occlusion.geometry.dispose();
    this.occlusion.material.dispose();
    this.neck.geometry.dispose();
    this.wrists.forEach((proxy) => proxy.geometry.dispose());
    this.environment.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
