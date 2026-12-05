"""Measure shirt breakthrough on real WebGL fragments, using a local Vite server.

Run with --portrait wearing.webp --jacket blazer.glb --url http://127.0.0.1:5198.
The local portrait is analyzed by the same MediaPipe worker as the live camera.
"""
import argparse
import base64
import json
from pathlib import Path

from playwright.sync_api import sync_playwright


PROBE = """async ({photo, coat}) => {
  const {DressingScene}=await import('/src/ar/dressingScene.ts');
  const {itemById}=await import('/src/studio/contracts.ts');
  const {default: WorkerClass}=await import('/src/ar/landmarks.worker.ts?worker');
  const video=new Image(); video.src=photo; await video.decode();
  const input=document.createElement('canvas'); input.width=640;input.height=Math.round(640*video.height/video.width);
  input.getContext('2d').drawImage(video,0,0,input.width,input.height);
  const worker=new WorkerClass();
  const next=()=>new Promise((resolve,reject)=>{worker.onmessage=e=>resolve(e.data);worker.onerror=reject;});
  const init=next();worker.postMessage({type:'init'});const ready=await init;
  if(ready.type!=='ready')throw Error('Tracking worker unavailable');
  let points;
  for(let i=1;i<6;i++){
    const frame=await createImageBitmap(input),pending=next();
    worker.postMessage({type:'frame',time:200*i,image:frame},[frame]);
    points=(await pending).anchors;
  }
  worker.terminate();
  if(!points.torso)throw Error('No shoulders in test input');
  const blob=await(await fetch(coat)).blob(),local=URL.createObjectURL(blob);
  const photoId='import-checked-shirt',glbId='import-forest-jacket';
  itemById.set(photoId,{...itemById.get('white-shirt'),id:photoId,origin:'photo',templateId:'white-shirt',
    hex:'#8B3A48',secondaryHex:'#F5F5DC',pattern:'checks',silhouette:'regular',finish:'matte'});
  itemById.set(glbId,{...itemById.get('navy-jacket'),id:glbId,origin:'glb',templateId:'navy-jacket',modelUrl:local});
  const canvas=document.createElement('canvas'),w=705,h=Math.round(w*video.height/video.width);
  const scene=new DressingScene(canvas);scene.resize(w,h);scene.triangles(ready.triangles);
  const data=document.createElement('canvas');data.width=w;data.height=h;
  const ctx=data.getContext('2d',{willReadFrequently:true});
  const transform={x:0,y:0,rotation:0,scale:1};
  const top={top:{itemId:photoId,transform}},jacket={jacket:{itemId:glbId,transform}};
  async function take(outfit){
    const expected=Object.keys(outfit).length;
    let rendered=0;
    for(let attempt=0;attempt<140;attempt++){
      const t=performance.now(),tracks={};
      for(const k of ['face','head','torso'])if(points[k])tracks[k]={pose:points[k],seen:t};
      rendered=scene.draw(outfit,tracks,points.surface,{iw:w,ih:h,ox:0,oy:0},true,t);
      if(rendered===expected) break;
      await new Promise(r=>setTimeout(r,35));
    }
    if(rendered!==expected)throw Error('Wearable unavailable');
    ctx.clearRect(0,0,w,h);ctx.drawImage(canvas,0,0);
    return ctx.getImageData(0,0,w,h);
  }
  const alone=await take(top),outer=await take(jacket),paired=await take({...top,...jacket}),restored=await take(top);
  const shoulderY=points.torso.y*h,span=points.torso.width*w,centerX=(1-points.torso.x)*w;
  let covered=0,breakthrough=0,front=0,cuffs=0,restoredDelta=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4,delta=(a,b)=>Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);
    const a=alone.data,b=outer.data,c=paired.data,r=restored.data;
    const across=Math.abs(x-centerX)/span,down=(y-shoulderY)/span;
    if(a[i+3]!==r[i+3]||delta(a,r)>6)restoredDelta++;
    if(across>.20&&down>-.19&&down<.24&&b[i+3]>245){
      covered++;
      if(delta(b,c)>42&&c[i]>c[i+1]*1.12)breakthrough++;
    }
    if(a[i+3]>235&&c[i+3]>235&&c[i]>c[i+1]*1.12&&delta(b,c)>42){
      if(across<.19&&down>.12&&down<.85)front++;
      if(across>.21&&down>.43)cuffs++;
    }
  }
  ctx.clearRect(0,0,w,h);ctx.save();ctx.translate(w,0);ctx.scale(-1,1);ctx.drawImage(video,0,0,w,h);ctx.restore();
  const overlay=document.createElement('canvas');overlay.width=w;overlay.height=h;
  overlay.getContext('2d').putImageData(paired,0,0);ctx.drawImage(overlay,0,0);
  scene.dispose(); URL.revokeObjectURL(local);
  return {covered,breakthrough,front,cuffs,restoredDelta,image:data.toDataURL('image/jpeg',.90).split(',')[1]};
}"""


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--url', required=True)
    parser.add_argument('--portrait', type=Path, required=True)
    parser.add_argument('--jacket', type=Path, required=True)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='msedge', args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        page = browser.new_page()
        page.goto(args.url)
        page.wait_for_load_state('networkidle')
        result = page.evaluate(PROBE, {
            'photo': 'data:image/webp;base64,' + base64.b64encode(args.portrait.read_bytes()).decode(),
            'coat': 'data:model/gltf-binary;base64,' + base64.b64encode(args.jacket.read_bytes()).decode(),
        })
        raster = result.pop('image')
        if args.output:
            args.output.write_bytes(base64.b64decode(raster))
        print(json.dumps(result))
        browser.close()
        assert result['covered'] > 700 and result['breakthrough']/result['covered'] < .015
        assert result['front'] > 120 and result['cuffs'] > 20 and result['restoredDelta'] == 0
