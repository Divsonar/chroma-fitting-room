import {useEffect, useRef, type RefObject} from 'react';
import type {StudioOutfit, TrackingInfo} from '../studio/contracts';
import {DressingScene,visibility,type Tracked} from './dressingScene';
import {type XYZ, type FrameAnchors, emptyAnchors} from './landmarks';

type Props = {
  video: RefObject<HTMLVideoElement|null>; active:boolean; mirrored:boolean; outfit:StudioOutfit;
  onTracking:(info:TrackingInfo)=>void; onSnapshot:(take:(()=>string|null)|null)=>void;
};
const clamp=(v:number,low:number,high:number)=>Math.max(low,Math.min(high,v));
const noTrack={face:false,torso:false} as const;
function blend(a:XYZ,b:XYZ,t:number):XYZ{
  return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
}
function updateAnchors(previous: Tracked, observed:FrameAnchors, time:number) {
  for (const key of ['face','head','torso'] as const) {
    const fresh=observed[key], old=previous[key];
    if(!fresh){if(old)old.lost??=time;continue;}
    if(old && time-old.seen<440) {
      const speed=clamp((time-old.seen)/145,.38,1);
      const pose={...fresh};
      for(const prop of ['x','y','width'] as const)pose[prop]=old.pose[prop]+(fresh[prop]-old.pose[prop])*speed;
      pose.axes={right:blend(old.pose.axes.right,fresh.axes.right,speed),up:blend(old.pose.axes.up,fresh.axes.up,speed)};
      if(fresh.length && old.pose.length)pose.length=old.pose.length+(fresh.length-old.pose.length)*speed;
      if(fresh.hipRatio && old.pose.hipRatio)pose.hipRatio=old.pose.hipRatio+(fresh.hipRatio-old.pose.hipRatio)*speed;
      if(fresh.arms && old.pose.arms){
        pose.arms={...fresh.arms};
        for(const side of ['L','R'] as const){
          const a=fresh.arms[side],b=old.pose.arms[side];
          pose.arms[side]={...a,
            upper:a.upperVisible&&b.upperVisible?blend(b.upper,a.upper,speed):a.upper,
            lower:a.lowerVisible&&b.lowerVisible?blend(b.lower,a.lower,speed):a.lower};
        }
      }
      previous[key]={pose,seen:time};
    }else previous[key]={pose:fresh,seen:time};
  }
}
export default function ArLayer(props:Props) {
  const canvasRef=useRef<HTMLCanvasElement>(null);
  const current=useRef(props);
  current.current=props;
  const {active,video}=props;
  useEffect(()=>{
    const canvas=canvasRef.current;
    if(!canvas)return;
    if(!active){
      current.current.onTracking({...noTrack,status:'off'});
      current.current.onSnapshot(null);
      return;
    }
    let scene:DressingScene;
    try{scene=new DressingScene(canvas);}
    catch{current.current.onTracking({...noTrack,status:'unavailable'});current.current.onSnapshot(null);return;}
    let closed=false, raf=0, inFlight=false, ready=false, failed=false;
    let lastInput=-Infinity,lastMediaTime=-1,lastPaint=-Infinity,inFlightAt=0;
    let reported='',lastSource:MediaStream|MediaSource|Blob|null=null;
    let tracks:Tracked={};
    let surface:Float32Array|undefined;
    const capture=document.createElement('canvas');
    const captureCtx=capture.getContext('2d',{alpha:false});
    let worker:Worker|undefined;
    const lost=(e:Event)=>{e.preventDefault();if(!closed)unsupported();};
    canvas.addEventListener('webglcontextlost',lost);
    let cssWidth=1,cssHeight=1,contain=false;
    let sourceVersion=0,sentVersion=0;
    function size(){
      const rect=canvas!.getBoundingClientRect();
      cssWidth=Math.max(1,rect.width);cssHeight=Math.max(1,rect.height);
      contain=video.current ? getComputedStyle(video.current).objectFit==='contain':false;
      const dpr=Math.min(devicePixelRatio||1,1.35,920/Math.max(cssWidth,cssHeight));
      scene.resize(Math.max(1,Math.round(cssWidth*dpr)),Math.max(1,Math.round(cssHeight*dpr)));
    }
    function placement(v:HTMLVideoElement,w:number,h:number) {
      const scale=(contain?Math.min:Math.max)(w/v.videoWidth,h/v.videoHeight);
      const iw=v.videoWidth*scale,ih=v.videoHeight*scale;
      return {iw,ih,ox:(w-iw)/2,oy:(h-ih)/2};
    }
    function status(value:TrackingInfo['status'],face=false,torso=false){
      const signature=[value,face,torso].join('/');
      if(signature!==reported && !closed){
        reported=signature;
        current.current.onTracking({status:value,face,torso});
      }
    }
    function unsupported(){
      ready=false;failed=true;inFlight=false;tracks={};surface=undefined;
      if(!closed){scene.clear();for(const k of ['faceX','faceY','hatX','hatY','torsoX','torsoY'])delete canvas!.dataset[k];}
      worker?.terminate();worker=undefined;
      status('unavailable');
    }
    function draw(v:HTMLVideoElement,now:number){
      const w=canvas!.width,h=canvas!.height;
      const place=placement(v,w,h),mirrored=current.current.mirrored;
      for(const k of ['face','head','torso'] as const){
        const key=k==='head'?'hat':k,t=tracks[k];
        if(t && visibility(t,now)>.18){
          const p=t.pose;
          canvas!.dataset[key+'X']=String(clamp((place.ox+(mirrored?1-p.x:p.x)*place.iw)/w,0,1));
          canvas!.dataset[key+'Y']=String(clamp((place.oy+p.y*place.ih+(k==='torso'?p.width*place.iw*.22:0))/h,0,1));
        }else{delete canvas!.dataset[key+'X'];delete canvas!.dataset[key+'Y'];}
      }
      return scene.draw(current.current.outfit,tracks,surface,place,mirrored,now);
    }
    function take() {
      const v=video.current;
      if(closed || !v || v.readyState<2 || !v.videoWidth || !v.videoHeight)return null;
      if(failed || draw(v,performance.now())<Object.keys(current.current.outfit).length)return null;
      const output=document.createElement('canvas');
      const ctx=output.getContext('2d',{alpha:false});
      if(!ctx)return null;
      const sourceSize=Math.max(cssWidth,cssHeight);
      for(const limit of [768,568,400]){
        const scale=Math.min(1,limit/sourceSize);
        const w=output.width=Math.max(1,Math.round(cssWidth*scale));
        const h=output.height=Math.max(1,Math.round(cssHeight*scale));
        const {iw,ih,ox,oy}=placement(v,w,h);
        ctx.fillStyle='#202733';ctx.fillRect(0,0,w,h);
        ctx.save();
        if(current.current.mirrored){ctx.translate(w,0);ctx.scale(-1,1);}
        ctx.drawImage(v,ox,oy,iw,ih);ctx.restore();
        ctx.drawImage(canvas!,0,0,w,h);
        const url=output.toDataURL('image/jpeg',.82);
        if(url.length<210_000)return url;
      }
      return null;
    }
    function tick(now:number){
      if(closed)return;
      raf=requestAnimationFrame(tick);
      if(document.hidden)return;
      const v=video.current;
      if(!v || v.readyState<2 || !v.videoWidth || !v.videoHeight){
        if(tracks.face || tracks.head || tracks.torso){
          tracks={};surface=undefined;scene.clear();
          for(const k of ['faceX','faceY','hatX','hatY','torsoX','torsoY'])delete canvas!.dataset[k];
          if(ready)status('ready');
        }
        return;
      }
      if(v.srcObject!==lastSource){tracks={};sourceVersion++;lastSource=v.srcObject;lastMediaTime=-1;}
      if(now-lastPaint>=30){
        if(!failed){
          try{draw(v,now);}
          catch{unsupported();}
        }
        if(ready)status('ready',visibility(tracks.face,now)>.4,visibility(tracks.torso,now)>.4);
        lastPaint=now;
      }
      if(inFlight && now-inFlightAt>9000){unsupported();return;}
      if(!ready || failed || inFlight || now-lastInput<88 || v.currentTime===lastMediaTime || !captureCtx)return;
      inFlight=true;lastInput=inFlightAt=now;lastMediaTime=v.currentTime;sentVersion=sourceVersion;
      const shrink=Math.min(1,640/Math.max(v.videoWidth,v.videoHeight));
      const w=Math.max(1,Math.round(v.videoWidth*shrink)),h=Math.max(1,Math.round(v.videoHeight*shrink));
      if(capture.width!==w || capture.height!==h){capture.width=w;capture.height=h;}
      captureCtx.drawImage(v,0,0,w,h);
      void createImageBitmap(capture).then(bitmap=>{
        if(closed || !worker){bitmap.close();return;}
        worker.postMessage({type:'frame',image:bitmap,time:now},[bitmap]);
      }).catch(()=>{if(!closed)unsupported();});
    }
    size();
    const observer=new ResizeObserver(size);
    observer.observe(canvas);
    document.addEventListener('fullscreenchange',size);
    current.current.onSnapshot(take);
    status('loading');
    const bootTimeout=setTimeout(()=>{if(!closed&&!ready)unsupported();},65_000);
    try{
      if(!captureCtx || typeof createImageBitmap==='undefined' || typeof OffscreenCanvas==='undefined')throw new Error();
      worker=new Worker(new URL('./landmarks.worker.ts',import.meta.url),{type:'module'});
      worker.onmessage=(event:MessageEvent<{type:string;anchors?:FrameAnchors;triangles?:Uint16Array}>)=>{
        if(closed)return;
        if(event.data.type==='ready'){clearTimeout(bootTimeout);if(event.data.triangles)scene.triangles(event.data.triangles);ready=true;status('ready');}
        else if(event.data.type==='anchors'){
          if(sentVersion===sourceVersion){
            const result=event.data.anchors??emptyAnchors();
            updateAnchors(tracks,result,performance.now());
            if(result.surface)surface=result.surface;
          }
          inFlight=false;
        }else unsupported();
      };
      worker.onerror=unsupported;
      worker.postMessage({type:'init'});
    }catch{unsupported();}
    raf=requestAnimationFrame(tick);
    return ()=>{
      closed=true;clearTimeout(bootTimeout);observer.disconnect();document.removeEventListener('fullscreenchange',size);
      worker?.terminate();cancelAnimationFrame(raf);canvas.removeEventListener('webglcontextlost',lost);scene.dispose();
      for(const k of ['faceX','faceY','hatX','hatY','torsoX','torsoY'])delete canvas.dataset[k];
      current.current.onSnapshot(null);
    };
  },[active,video]);
  return <canvas ref={canvasRef} data-ar-layer="" aria-hidden="true"
    style={{position:'absolute',inset:0,width:'100%',height:'100%',display:active?'block':'none',pointerEvents:'none'}}/>;
}
