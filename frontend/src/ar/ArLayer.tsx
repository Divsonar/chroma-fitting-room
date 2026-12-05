import {useEffect, useRef, type RefObject} from 'react';
import type {StudioOutfit, StudioSlot, TrackingInfo} from '../studio/contracts';
import {assetUrl} from './art';
import {type Anchor, type FrameAnchors, emptyAnchors} from './landmarks';

type Props = {
  video: RefObject<HTMLVideoElement|null>; active:boolean; mirrored:boolean; outfit:StudioOutfit;
  onTracking:(info:TrackingInfo)=>void; onSnapshot:(take:(()=>string|null)|null)=>void;
};
type Timed = {pose:Anchor; seen:number; lost?:number};
type Tracked = Partial<Record<keyof FrameAnchors,Timed>>;
const paintOrder: StudioSlot[]=['top','jacket','hat','eyewear'];
const anchorFor = {eyewear:'face',hat:'head',top:'torso',jacket:'torso'} as const;
const clamp = (v:number,low:number,high:number) => Math.max(low,Math.min(high,v));
const noTrack = {face:false,torso:false} as const;
const images = new Map<string,HTMLCanvasElement|null>();
function artwork(id:string) {
  if(!images.has(id)){
    const src=assetUrl(id);
    if(!src)return;
    images.set(id,null);
    const image=new Image();
    image.onload=()=>{
      // SVG is shared with the wardrobe thumbnails. Rasterize it once for the
      // per-frame torso mesh, especially on CPU-backed mobile canvases.
      const raster=document.createElement('canvas');
      raster.width=image.naturalWidth*2;raster.height=image.naturalHeight*2;
      const ctx=raster.getContext('2d');
      if(ctx){ctx.drawImage(image,0,0,raster.width,raster.height);images.set(id,raster);}
    };
    image.src=src;
  }
  return images.get(id);
}
function updateAnchors(previous: Tracked, observed:FrameAnchors, time:number) {
  for (const key of ['face','head','torso'] as const) {
    const fresh=observed[key], old=previous[key];
    if(!fresh){if(old)old.lost??=time;continue;}
    if(old && time-old.seen<440) {
      const speed=clamp((time-old.seen)/145,.38,1);
      const pose={...fresh};
      for(const prop of ['x','y','width','angle','yaw'] as const)
        pose[prop]=old.pose[prop]+(fresh[prop]-old.pose[prop])*speed;
      for(const prop of ['length','hipShift','hipRatio'] as const) {
        const prior=old.pose[prop],next=fresh[prop];
        if(prior!==undefined && next!==undefined)pose[prop]=prior+(next-prior)*speed;
      }
      previous[key]={pose,seen:time};
    }else previous[key]={pose:fresh,seen:time};
  }
}
function visibility(t:Timed|undefined,now:number){
  if(!t)return 0;
  return clamp(1-(now-(t.lost??t.seen+600))/250,0,1);
}

// A soft horizontal mesh follows the pelvis independently of the shoulder
// line. Sheared bands preserve seams while redistributing width through the
// torso. A cropped-out hip falls back to a straight garment silhouette.
function drawGarment(ctx:CanvasRenderingContext2D, art:HTMLCanvasElement,
  width:number,height:number,pose:Anchor,mirrored:boolean,span:number) {
  const hip=(pose.hipShift??0)*span*(mirrored?-1:1);
  const hem=clamp(1+((pose.hipRatio??.78)-.78)*.78,.78,1.25);
  const warp=(v:number)=>{const t=clamp((v-.16)/.73,0,1);return t*t*(3-2*t);};
  const rows=18;
  const strip=height/rows, source=art.height/rows;
  for(let i=0;i<rows;i++){
    const a=warp(i/rows),b=warp((i+1)/rows);
    const shear=(b-a)*hip/strip;
    const localWidth=width*(1+(hem-1)*(a+b)/2);
    const y=height*(i/rows-.19);
    ctx.save();
    ctx.transform(1,0,shear,1,a*hip-shear*y,0);
    ctx.drawImage(art,0,i*source,art.width,source,-localWidth/2,y,localWidth,strip+.32);
    ctx.restore();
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
    const layer=canvas.getContext('2d');
    if(!layer){current.current.onTracking({...noTrack,status:'unavailable'});return;}
    let closed=false, raf=0, inFlight=false, ready=false, failed=false;
    let lastInput=-Infinity,lastMediaTime=-1,lastPaint=-Infinity,inFlightAt=0;
    let reported='',lastSource:MediaStream|MediaSource|Blob|null=null;
    let tracks:Tracked={};
    const capture=document.createElement('canvas');
    const captureCtx=capture.getContext('2d',{alpha:false});
    let worker:Worker|undefined;
    let cssWidth=1,cssHeight=1,contain=false;
    let sourceVersion=0,sentVersion=0;
    function size(){
      const rect=canvas!.getBoundingClientRect();
      cssWidth=Math.max(1,rect.width);cssHeight=Math.max(1,rect.height);
      contain=video.current ? getComputedStyle(video.current).objectFit==='contain':false;
      const dpr=Math.min(devicePixelRatio||1,1.6,1100/Math.max(cssWidth,cssHeight));
      canvas!.width=Math.max(1,Math.round(cssWidth*dpr));
      canvas!.height=Math.max(1,Math.round(cssHeight*dpr));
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
      ready=false;failed=true;inFlight=false;tracks={};
      worker?.terminate();worker=undefined;
      status('unavailable');
    }
    function drawItems(ctx:CanvasRenderingContext2D,w:number,h:number,v:HTMLVideoElement,now:number,metadata:boolean){
      const {iw,ih,ox,oy}=placement(v,w,h);
      const mirrored=current.current.mirrored;
      const screen=(p:Anchor)=>({x:ox+(mirrored?1-p.x:p.x)*iw,y:oy+p.y*ih,span:p.width*iw});
      if(metadata){
        for(const k of ['face','head','torso'] as const){
          const key=k==='head'?'hat':k;
          const t=tracks[k];
          if(t && visibility(t,now)>.18){
            const p=screen(t.pose);
            canvas!.dataset[key+'X']=String(clamp(p.x/w,0,1));
            canvas!.dataset[key+'Y']=String(clamp(p.y/h+(k==='torso'?p.span*.22/h:0),0,1));
          }else{delete canvas!.dataset[key+'X'];delete canvas!.dataset[key+'Y'];}
        }
      }
      let count=0;
      for(const slot of paintOrder) {
        const item=current.current.outfit[slot];
        if(!item)continue;
        const t=tracks[anchorFor[slot]];
        const art=artwork(item.itemId);
        if(!t || !art)continue;
        const opacity=visibility(t,now);
        if(!opacity)continue;
        const {pose}=t,{x,y,span}=screen(pose),manual=item.transform;
        const torso=slot==='top'||slot==='jacket';
        const factor=torso?(slot==='jacket'?1.69:1.60):slot==='hat'?1.16:1.07;
        const sw=span*factor*manual.scale;
        const sh=torso && pose.length
          ? (pose.length*iw*1.16+span*.20)*manual.scale
          : sw*art.height/art.width;
        const angle=(mirrored?-pose.angle:pose.angle)+manual.rotation*Math.PI/180;
        const facing=(mirrored?-1:1)*pose.yaw;
        const pivotY=slot==='eyewear'?.44:slot==='hat'?.74:.19;
        ctx.save();ctx.globalAlpha=opacity;
        ctx.translate(x+manual.x*span,y+manual.y*span);
        ctx.rotate(angle);
        if(torso)drawGarment(ctx,art,sw,sh,pose,mirrored,span*manual.scale);
        else{
          ctx.transform(1-Math.abs(facing)*.12,0,facing*.09,1,0,0);
          ctx.drawImage(art,-sw*.5,-sh*pivotY,sw,sh);
        }
        ctx.restore();count++;
      }
      return count;
    }
    function take() {
      const v=video.current;
      if(closed || !v || v.readyState<2 || !v.videoWidth || !v.videoHeight)return null;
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
        if(drawItems(ctx,w,h,v,performance.now(),false)<Object.keys(current.current.outfit).length) return null;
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
          tracks={};layer!.clearRect(0,0,canvas!.width,canvas!.height);
          for(const k of ['faceX','faceY','hatX','hatY','torsoX','torsoY'])delete canvas!.dataset[k];
          if(ready)status('ready');
        }
        return;
      }
      if(v.srcObject!==lastSource){tracks={};sourceVersion++;lastSource=v.srcObject;lastMediaTime=-1;}
      if(now-lastPaint>=30){
        const w=canvas!.width,h=canvas!.height;
        layer!.clearRect(0,0,w,h);
        drawItems(layer!,w,h,v,now,true);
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
      worker.onmessage=(event:MessageEvent<{type:string;anchors?:FrameAnchors}>)=>{
        if(closed)return;
        if(event.data.type==='ready'){clearTimeout(bootTimeout);ready=true;status('ready');}
        else if(event.data.type==='anchors'){
          if(sentVersion===sourceVersion)updateAnchors(tracks,event.data.anchors??emptyAnchors(),performance.now());
          inFlight=false;
        }else unsupported();
      };
      worker.onerror=unsupported;
      worker.postMessage({type:'init'});
    }catch{unsupported();}
    raf=requestAnimationFrame(tick);
    return ()=>{
      closed=true;clearTimeout(bootTimeout);observer.disconnect();document.removeEventListener('fullscreenchange',size);
      worker?.terminate();cancelAnimationFrame(raf);layer.clearRect(0,0,canvas.width,canvas.height);
      for(const k of ['faceX','faceY','hatX','hatY','torsoX','torsoY'])delete canvas.dataset[k];
      current.current.onSnapshot(null);
    };
  },[active,video]);
  return <canvas ref={canvasRef} data-ar-layer="" aria-hidden="true"
    style={{position:'absolute',inset:0,width:'100%',height:'100%',display:active?'block':'none',pointerEvents:'none'}}/>;
}
