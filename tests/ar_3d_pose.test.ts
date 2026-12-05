import {expect,test} from 'bun:test';
import {Bone,Group,Vector3} from '../frontend/node_modules/three/build/three.module.js';
import {getSleeves,orientation,retarget} from '../frontend/src/ar/rig';
import {torsoAnchor,type Joint} from '../frontend/src/ar/landmarks';

const point=(x:number,y:number,z=0):Joint=>({x,y,z,visibility:1});
const neutral={right:[1,0,0],up:[0,1,0]} as const;
test('full 3D shoulder span survives an oblique camera view',()=>{
  const landmarks=Array.from({length:33},()=>point(.5,.5));
  const world=Array.from({length:33},()=>point(0,0));
  landmarks[11]=point(.55,.3);landmarks[12]=point(.45,.3);
  landmarks[23]=point(.54,.6);landmarks[24]=point(.46,.6);
  world[11]=point(.1,-.3,-.16);world[12]=point(-.1,-.3,.16);
  world[23]=point(.08,.3,-.08);world[24]=point(-.08,.3,.08);
  const pose=torsoAnchor(landmarks,1,world)!;
  expect(pose.width).toBeGreaterThan(.17);
  expect(pose.axes.right[2]).toBeGreaterThan(.14);
  expect(pose.x).toBeCloseTo(.5);
  const forward=new Vector3(0,0,1).applyQuaternion(orientation(pose.axes));
  expect(Math.abs(forward.x)).toBeGreaterThan(.72);
});
test('raised shoulder and bent elbow independently move a weighted cuff endpoint',()=>{
  const root=new Group(),spine=new Bone(),upper=new Bone(),fore=new Bone();
  spine.name='Spine';upper.name='UpperArmL';fore.name='ForearmL';
  upper.position.set(.5,0,0);fore.position.set(.12,-.60,.015);
  root.add(spine);spine.add(upper);upper.add(fore);
  const axes={right:[...neutral.right],up:[...neutral.up]} as Parameters<typeof orientation>[0];
  const q=orientation(axes);
  const arm={upper:[0,.62,0],lower:[-.54,0,.08],upperVisible:true,lowerVisible:true} as const;
  retarget(getSleeves(root),{x:.5,y:.3,width:1,axes,arms:{L:{...arm,upper:[...arm.upper],lower:[...arm.lower]},
      R:{...arm,upper:[...arm.upper],lower:[...arm.lower]}}},q,1);
  root.updateMatrixWorld(true);
  const elbow=fore.localToWorld(new Vector3());
  const wrist=fore.localToWorld(new Vector3(.08,-.56,.045));
  expect(elbow.y).toBeCloseTo(.62,3);
  expect(wrist.y).toBeCloseTo(elbow.y,3);
  expect(wrist.x).toBeCloseTo(elbow.x-.54,3);
  expect(wrist.z).toBeCloseTo(.08,3);
});
