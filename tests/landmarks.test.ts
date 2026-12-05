import {expect,test} from "bun:test";
import {faceAnchors,torsoAnchor} from "../frontend/src/ar/landmarks";

type Point={x:number,y:number,z:number,visibility:number};
const point=(x:number,y:number,visibility=1):Point=>({x,y,z:0,visibility});

test("face tilt uses image pixels at both portrait and landscape aspect ratios",()=>{
  for (const ratio of [.65,1.5]){
    const mesh=Array.from({length:478},()=>point(.5,.45));
    mesh[33]=point(.4,.4); mesh[263]=point(.6,.4+.1/ratio);
    mesh[234]=point(.35,.4); mesh[454]=point(.65,.4);
    mesh[10]=point(.5,.3);
    const {face,head}=faceAnchors(mesh,ratio);
    expect(face?.angle).toBeCloseTo(Math.atan(.5),5);
    expect(head?.y).toBe(.3);
    expect(head!.width).toBeGreaterThan(face!.width);
  }
  expect(faceAnchors([],1)).toEqual({face:null,head:null});
});

test("garment deformation follows hip shift and falls back gracefully when hips disappear",()=>{
  const points=Array.from({length:33},()=>point(.5,.5));
  points[11]=point(.65,.3); points[12]=point(.35,.3);
  points[23]=point(.68,.75); points[24]=point(.48,.75);
  const body=torsoAnchor(points,1)!;
  expect(body.hipShift).toBeGreaterThan(.2);
  expect(body.hipRatio).toBeCloseTo(2/3,4);
  points[23].visibility=.2;
  expect(torsoAnchor(points,1)?.hipShift).toBe(0);
  points[11].visibility=.2;
  expect(torsoAnchor(points,1)).toBeNull();
});
