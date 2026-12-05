import {FaceLandmarker, PoseLandmarker} from '@mediapipe/tasks-vision';
import wasmLoader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import wasmBinary from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import {faceAnchors, torsoAnchor} from './landmarks';

let face: FaceLandmarker|null=null, pose: PoseLandmarker|null=null;
let lastPose=-Infinity;
let torso: ReturnType<typeof torsoAnchor>=null;
let headRegion: {x:number;y:number;size:number}|null=null;
const portrait = new OffscreenCanvas(256,256);
const portraitCtx = portrait.getContext('2d');
const settings = { runningMode:'VIDEO' as const, };
const base = (filename:string) => ({
  delegate:'CPU' as const, modelAssetPath:new URL('/tracking/'+filename,self.location.origin).href,
});
// The MediaPipe ESM loader installs a one-use factory on the worker global.
// Each graph needs its own module evaluation; both use the same cached WASM.
const files = (graph:string) => ({
  wasmLoaderPath:new URL(wasmLoader,self.location.href).href+'?graph='+graph,
  wasmBinaryPath:new URL(wasmBinary,self.location.href).href,
});
self.onmessage=async (event: MessageEvent<{type:'init'}|{type:'frame';image:ImageBitmap;time:number}>)=>{
  const message=event.data;
  if(message.type==='init'){
    try {
      face=await FaceLandmarker.createFromOptions(files('face'),{...settings,baseOptions:base('face_landmarker.task'),numFaces:1,
        outputFaceBlendshapes:false,outputFacialTransformationMatrixes:false,minFaceDetectionConfidence:.49});
      pose=await PoseLandmarker.createFromOptions(files('pose'),{...settings,baseOptions:base('pose_landmarker_lite.task'),
        numPoses:1,outputSegmentationMasks:false,minPoseDetectionConfidence:.48});
      const edges=FaceLandmarker.FACE_LANDMARKS_TESSELATION;
      const faces:number[]=[];
      for(let i=0;i+2<edges.length;i+=3)faces.push(edges[i].start,edges[i].end,edges[i+1].end);
      self.postMessage({type:'ready',triangles:new Uint16Array(faces)});
    } catch { face?.close();pose?.close();self.postMessage({type:'unavailable'}); }
    return;
  }
  const {image,time}=message;
  try{
    const ratio=image.height/image.width;
    if(time-lastPose>=105){
      const p=pose?.detectForVideo(image,time);
      const joints=p?.landmarks[0];
      torso=torsoAnchor(joints,ratio,p?.worldLandmarks[0]);
      const nose=joints?.[0];
      headRegion=null;
      if(torso && nose && (nose.visibility??0)>.58){
        // Garments require more distance from the lens than the short-range
        // face detector expects. Pose guides a crop, then the face model still
        // estimates the actual temples, eyes and forehead in that crop.
        const size=Math.min(Math.max(100,torso.width*image.width*1.36),image.width,image.height);
        const x=Math.max(0,Math.min(image.width-size,nose.x*image.width-size*.5));
        const y=Math.max(0,Math.min(image.height-size,nose.y*image.height-size*.55));
        headRegion={x,y,size};
      }
      p?.close();
      lastPose=time;
    }
    let landmarks;
    if(headRegion && portraitCtx){
      const {x,y,size}=headRegion;
      portraitCtx.drawImage(image,x,y,size,size,0,0,256,256);
      landmarks=face?.detectForVideo(portrait,time).faceLandmarks[0]?.map(p=>({
        ...p,x:(x+p.x*size)/image.width,y:(y+p.y*size)/image.height,z:p.z*size/image.width,
      }));
    }else landmarks=face?.detectForVideo(image,time).faceLandmarks[0];
    self.postMessage({type:'anchors',anchors:{...faceAnchors(landmarks,ratio),torso}});
  }catch{self.postMessage({type:'unavailable'});}
  finally{image.close();}
};
