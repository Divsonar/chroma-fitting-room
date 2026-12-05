import { Bone, Matrix4, Quaternion, Vector3, type Object3D } from 'three';
import type { Anchor, Arm, Axes, XYZ } from './landmarks';

export function orientation(axes: Axes) {
  const x = new Vector3(...axes.right).normalize();
  const z = x
    .clone()
    .cross(new Vector3(...axes.up))
    .normalize();
  const y = z.clone().cross(x).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}

type Chain = { upper: Bone; fore: Bone; shoulder: Vector3; upperRest: Vector3; foreRest: Vector3 };
export type Sleeves = Partial<Record<'L' | 'R', Chain>>;
export function getSleeves(root: Object3D): Sleeves {
  const joints = new Map<string, Bone>();
  root.traverse((node) => {
    if (node instanceof Bone) joints.set(node.name.replace(/[^a-z0-9]/gi, '').toLowerCase(), node);
  });
  const result: Sleeves = {};
  for (const side of ['L', 'R'] as const) {
    const upper = joints.get('upperarm' + side.toLowerCase()),
      fore = joints.get('forearm' + side.toLowerCase());
    if (!upper || !fore || fore.parent !== upper) continue;
    result[side] = {
      upper,
      fore,
      shoulder: upper.position.clone(),
      upperRest: fore.position.clone(),
      foreRest: new Vector3(side === 'L' ? 0.08 : -0.08, -0.56, 0.045),
    };
    upper.matrixAutoUpdate = fore.matrixAutoUpdate = false;
  }
  return result;
}
// Map the bone's actual bind axis onto a measured segment. Only its long
// dimension stretches; wrist and cuff thickness survive a change in reach.
export function segmentMatrix(origin: Vector3, rest: Vector3, measured: Vector3) {
  if (measured.lengthSq() < 1e-8 || rest.lengthSq() < 1e-8)
    return new Matrix4().makeTranslation(origin);
  const a = rest.clone().normalize(),
    b = measured.clone().normalize();
  const gain = Math.max(0.62, Math.min(1.59, measured.length() / rest.length())) - 1;
  const { x, y, z } = a;
  const stretch = new Matrix4().set(
    1 + gain * x * x,
    gain * x * y,
    gain * x * z,
    0,
    gain * x * y,
    1 + gain * y * y,
    gain * y * z,
    0,
    gain * x * z,
    gain * y * z,
    1 + gain * z * z,
    0,
    0,
    0,
    0,
    1,
  );
  const rotation = new Quaternion().setFromUnitVectors(a, b);
  return new Matrix4().makeRotationFromQuaternion(rotation).multiply(stretch).setPosition(origin);
}
function localSegment(v: XYZ, inv: Quaternion, span: number, vertical: number, horizontal: number) {
  const result = new Vector3(...v).multiplyScalar(1 / span).applyQuaternion(inv);
  result.x /= horizontal;
  result.y /= vertical;
  return result;
}
export function retarget(
  sleeves: Sleeves,
  anchor: Anchor,
  rotation: Quaternion,
  vertical: number,
  horizontal = 1,
) {
  const inv = rotation.clone().invert();
  for (const side of ['L', 'R'] as const) {
    const chain = sleeves[side],
      arm: Arm | undefined = anchor.arms?.[side];
    if (!chain) continue;
    const { upper, fore, shoulder, upperRest, foreRest } = chain;
    if (!arm?.upperVisible) {
      upper.matrix.makeTranslation(shoulder);
      fore.matrix.makeTranslation(upperRest);
    } else {
      const upperVector = localSegment(arm.upper, inv, anchor.width, vertical, horizontal);
      // Garment ease expands the shoulder line. Keep the wrist and elbow on
      // their measured points by removing that small pivot shift here.
      upperVector.x += shoulder.x * (1 / horizontal - 1);
      upper.matrix.copy(segmentMatrix(shoulder, upperRest, upperVector));
      if (arm.lowerVisible) {
        const elbow = upperRest.clone().applyMatrix4(upper.matrix);
        const lowerVector = localSegment(arm.lower, inv, anchor.width, vertical, horizontal);
        fore.matrix
          .copy(upper.matrix)
          .invert()
          .multiply(segmentMatrix(elbow, foreRest, lowerVector));
      } else fore.matrix.makeTranslation(upperRest);
    }
    upper.matrixWorldNeedsUpdate = fore.matrixWorldNeedsUpdate = true;
  }
}
