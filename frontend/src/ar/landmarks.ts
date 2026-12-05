export type Anchor = { x: number; y: number; width: number; angle: number; yaw: number;
  length?: number; hipShift?: number; hipRatio?:number };
export type FrameAnchors = { face: Anchor | null; head: Anchor | null; torso: Anchor | null };
type Point = { x: number; y: number; z: number; visibility?: number };
const clamp = (v:number,min:number,max:number) => Math.max(min,Math.min(max,v));
export const emptyAnchors = (): FrameAnchors => ({ face:null, head:null, torso:null });

// Width and length use input-image widths. Centers use normalized image x/y.
// Computing tilt in square pixels preserves angles on portrait and landscape.
function pair(a: Point, b: Point, ratio: number) {
  const [left,right]=a.x<=b.x?[a,b]:[b,a];
  const dx=right.x-left.x, dy=(right.y-left.y)*ratio;
  return { x:(left.x+right.x)/2, y:(left.y+right.y)/2,
    width:Math.hypot(dx,dy), angle:Math.atan2(dy,dx), yaw:0 };
}
export function faceAnchors(mesh: Point[] | undefined, ratio: number) {
  if (!mesh || mesh.length < 468) return {face:null,head:null};
  const eyes=pair(mesh[33],mesh[263],ratio), temples=pair(mesh[234],mesh[454],ratio);
  const brow=mesh[10];
  const yaw=clamp((mesh[1].x-temples.x)/Math.max(.04,temples.width)*2,-.67,.67);
  const width=clamp(Math.max(eyes.width*1.42,temples.width*1.03),.035,1.5);
  const face={...eyes,width,yaw};
  const head={...face,x:brow.x,y:brow.y,width:width*1.19};
  return {face,head};
}
export function torsoAnchor(pose: Point[] | undefined,ratio: number): Anchor|null {
  if (!pose || pose.length<25 || [pose[11],pose[12]].some(p=>(p.visibility??1)<.48)) return null;
  const shoulders=pair(pose[11],pose[12],ratio);
  if (shoulders.width < .045 || shoulders.width>1.6) return null;
  const hip=pair(pose[23],pose[24],ratio);
  const hipSeen=[pose[23],pose[24]].every(p=>(p.visibility??0)>.55);
  const dx=hip.x-shoulders.x,dy=(hip.y-shoulders.y)*ratio;
  const length=hipSeen?Math.hypot(dx,dy):shoulders.width*1.42;
  const hipShift=hipSeen?(dx*Math.cos(shoulders.angle)+dy*Math.sin(shoulders.angle))/shoulders.width:0;
  return {...shoulders,length:clamp(length,shoulders.width*.9,shoulders.width*1.8),
    hipShift:clamp(hipShift,-.48,.48),hipRatio:hipSeen?clamp(hip.width/shoulders.width,.49,1.2):.78};
}
