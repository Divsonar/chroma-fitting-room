import {expect,test} from "bun:test";
import {faceAnchors,torsoAnchor} from "../frontend/src/ar/landmarks";

type Point={x:number,y:number,z:number,visibility:number};
const point=(x:number,y:number,visibility=1):Point=>({x,y,z:0,visibility});

test("face tilt uses image pixels at both portrait and landscape aspect ratios",()=>{
  for (const ratio of [.65,1.5]){
    const mesh=Array.from({length:478},()=>point(.5,.45));
    mesh[33]=point(.4,.4); mesh[263]=point(.6,.4+.1/ratio);
    mesh[234]=point(.35,.4); mesh[454]=point(.65,.4+.15/ratio);
    mesh[468]=point(.45,.43);mesh[473]=point(.55,.43+.05/ratio);
    mesh[10]=point(.5,.3);mesh[152]=point(.48,.72);
    const {face,head,surface}=faceAnchors(mesh,ratio);
    const [x,y]=face!.axes.right;
    expect(Math.atan2(-y,x)).toBeCloseTo(Math.atan(.5),5);
    expect(head?.y).toBe(.3);
    expect(head!.width).toBeGreaterThan(face!.width);
    expect(surface?.length).toBe(468*3);
  }
  expect(faceAnchors([],1)).toEqual({face:null,head:null});
});

test("garment deformation follows hip shift and falls back gracefully when hips disappear",()=>{
  const points=Array.from({length:33},()=>point(.5,.5));
  points[11]=point(.65,.3); points[12]=point(.35,.3);
  points[23]=point(.68,.75); points[24]=point(.48,.75);
  const body=torsoAnchor(points,1)!;
  expect(body.axes.up[0]).toBeCloseTo(-.08,4);
  expect(body.axes.up[1]).toBeCloseTo(.45,4);
  expect(body.length).toBeCloseTo(Math.hypot(.08,.45),4);
  points[23].visibility=.2;
  points[15].visibility=.12;
  const cropped=torsoAnchor(points,1)!;
  expect(cropped.axes.up[0]).toBeCloseTo(0,4);
  expect(cropped.length).toBeCloseTo(cropped.width*1.24,4);
  expect(cropped.arms?.L.upperVisible).toBe(true);
  expect(cropped.arms?.L.lowerVisible).toBe(false);
  points[11].visibility=.2;
  expect(torsoAnchor(points,1)).toBeNull();
});
