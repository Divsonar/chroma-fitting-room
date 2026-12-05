export type XYZ = [number,number,number];
export type Joint = {x:number;y:number;z:number;visibility?:number};
export type Axes = {right:XYZ;up:XYZ};
export type Arm = {upper:XYZ; lower:XYZ; upperVisible:boolean; lowerVisible:boolean};
export type Anchor = {x:number;y:number;width:number; axes:Axes; length?:number; hipRatio?:number; arms?:{L:Arm;R:Arm}};
export type FrameAnchors = {face:Anchor|null;head:Anchor|null;torso:Anchor|null;surface?:Float32Array};
export const emptyAnchors=():FrameAnchors=>({face:null,head:null,torso:null});
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v));
const middle=(a:Joint,b:Joint)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2});
const size=(v:XYZ)=>Math.hypot(...v);
const visible=(p:Joint,minimum=.40)=>(p.visibility??1)>=minimum;
function delta(from:Joint,to:Joint,aspect:number):XYZ {
  return [to.x-from.x,(from.y-to.y)*aspect,from.z-to.z];
}

// Unit coordinates run right, up and towards the camera. Face depths already
// use image widths. Each head axis therefore keeps out-of-plane rotation.
export function faceAnchors(mesh:Joint[]|undefined,aspect:number):Pick<FrameAnchors,'face'|'head'|'surface'> {
  if(!mesh || mesh.length<468)return {face:null,head:null};
  const right=delta(mesh[234],mesh[454],aspect),up=delta(mesh[152],mesh[10],aspect);
  const leftEye=mesh[468]??middle(mesh[33],mesh[133]),rightEye=mesh[473]??middle(mesh[362],mesh[263]);
  const origin=middle(leftEye,rightEye);
  const eyeDistance=size(delta(leftEye,rightEye,aspect));
  const width=clamp(eyeDistance/.448,.035,1.6);
  const axes={right,up};
  const face={x:origin.x,y:origin.y,width,axes};
  const head={x:mesh[10].x,y:mesh[10].y,width:clamp(size(right)*1.10,.04,1.75),axes};
  const surface=new Float32Array(468*3);
  for(let n=0;n<468;n++){
    surface[n*3]=mesh[n].x;surface[n*3+1]=mesh[n].y;surface[n*3+2]=origin.z-mesh[n].z;
  }
  return {face,head,surface};
}
export function torsoAnchor(pose:Joint[]|undefined,aspect:number,world?:Joint[]):Anchor|null {
  if(!pose || pose.length<25 || !visible(pose[11],.47) || !visible(pose[12],.47))return null;
  const origin=middle(pose[11],pose[12]),hip=middle(pose[23],pose[24]);
  const reliableHips=visible(pose[23],.46)&&visible(pose[24],.46);
  const shoulder2d=Math.hypot(pose[11].x-pose[12].x,(pose[11].y-pose[12].y)*aspect);
  if(shoulder2d<.023 || shoulder2d>1.6)return null;
  const depth=world&&world.length>=25?world:undefined;
  let worldToImage=1;
  if(depth){
    // A second baseline keeps depth scale stable even when one shoulder
    // almost occludes the other during a profile turn.
    const ws=middle(depth[11],depth[12]),wh=middle(depth[23],depth[24]);
    const realShoulder=Math.hypot(depth[11].x-depth[12].x,depth[11].y-depth[12].y);
    const torso2d=Math.hypot(origin.x-hip.x,(origin.y-hip.y)*aspect);
    const realTorso=Math.hypot(ws.x-wh.x,ws.y-wh.y);
    worldToImage=clamp((shoulder2d+(reliableHips?torso2d:0))/Math.max(.04,realShoulder+(reliableHips?realTorso:0)),.045,4);
  }
  function vector(a:number,b:number):XYZ{
    const d=delta(pose![a],pose![b],aspect);
    if(depth)d[2]=(depth[a].z-depth[b].z)*worldToImage;
    return d;
  }
  const right=vector(12,11),width=size(right);
  const a=vector(23,11),b=vector(24,12);
  const up:XYZ=reliableHips?[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2]:[-right[1],right[0],0];
  const arm=(s:number,e:number,w:number):Arm=>({
    upper:vector(s,e),lower:vector(e,w),
    upperVisible:visible(pose[e],.42),lowerVisible:visible(pose[e],.42)&&visible(pose[w],.40),
  });
  return {x:origin.x,y:origin.y,width,axes:{right,up},
    length:reliableHips?clamp(size(up),width*.82,width*1.95):width*1.24,
    hipRatio:reliableHips?clamp(size(vector(24,23))/width,.48,1.28):.72,
    arms:{L:arm(11,13,15),R:arm(12,14,16)}};
}
