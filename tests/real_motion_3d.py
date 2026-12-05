"""Exercise the shipped WebGL studio with a recorded moving camera.

Pass one local Y4M camera file via --camera. Signaling is a local fixture.
No frames leave loopback. The real MediaPipe worker and Three renderer run.
Requires Playwright, Edge, and a production frontend/dist build.

Motion inputs used for release QA:
https://commons.wikimedia.org/wiki/File:Conditioning_Drill_1-_Power_Jump.webm
U.S. Army, 2018, U.S. public domain. Used the central 1080px crop.
https://commons.wikimedia.org/wiki/File:Kettlebell_Windmill_Lunge.webm
Taco Fleur, CC BY-SA 4.0. Used the portion containing the demonstrator.
Both clips were resampled at 12 fps for the local test camera.
"""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


PROBE = """
window.motionStats={poses:[],draws:[],prev:0,captures:0};
const WorkerClass=Worker;
window.Worker=class extends WorkerClass{
 constructor(...args){super(...args);this.addEventListener('message',e=>{
   const a=e.data.anchors;if(!a?.torso)return;
   const s=a.torso,angle=(a,b)=>Math.atan2(a,b)*180/Math.PI;
   motionStats.poses.push([angle(s.axes.right[2],s.axes.right[0]),angle(s.axes.up[2],s.axes.up[1]),
     a.face?angle(a.face.axes.right[2],a.face.axes.right[0]):null]);
 })}
};
window.__THREE_DEVTOOLS__=new EventTarget();
__THREE_DEVTOOLS__.addEventListener('observe',e=>{
 const renderer=e.detail;if(!renderer.isWebGLRenderer)return;
 const render=renderer.render.bind(renderer);
 renderer.render=(scene,camera)=>{
  render(scene,camera);
  if(renderer.domElement?.dataset?.arLayer===undefined || performance.now()-motionStats.prev<70)return;
  motionStats.prev=performance.now();
  let sample;
  scene.traverse(mesh=>{
   if(sample || !mesh.isSkinnedMesh || !mesh.skeleton || !mesh.parent)return;
   let node=mesh;while(node){if(!node.visible)return;node=node.parent;}
   const bones=mesh.skeleton.bones, lookup=s=>bones.find(b=>b.name.toLowerCase().replace(/[^a-z]/g,'')===s);
   const left=lookup('upperarml'),right=lookup('upperarmr'),wrist=lookup('forearml');
   if(!left||!right||!wrist)return;
   const pos=b=>b.position.clone().setFromMatrixPosition(b.matrixWorld);
   const span=pos(left).distanceTo(pos(right)),shoulder=pos(left);
   const tip=wrist.localToWorld(wrist.position.clone().set(.08,-.56,.045));
   const attr=mesh.geometry.getAttribute('position'),joints=mesh.geometry.getAttribute('skinIndex'),weights=mesh.geometry.getAttribute('skinWeight');
   const k=bones.indexOf(wrist);
   if(mesh.userData.testVertex===undefined){
     let pick=-1, bottom=Infinity;
     for(let n=0;n<attr.count;n++){
       const ji=[joints.getX(n),joints.getY(n),joints.getZ(n),joints.getW(n)];
       const w=[weights.getX(n),weights.getY(n),weights.getZ(n),weights.getW(n)];
       if(ji.some((v,i)=>v===k && w[i]>.55) && attr.getY(n)<bottom){bottom=attr.getY(n);pick=n;}
     }
     mesh.userData.testVertex=pick;
   }
   const i=mesh.userData.testVertex;
   if(i<0)return;
   const rest=tip.clone().fromBufferAttribute(attr,i);
   const vertex=mesh.getVertexPosition(i,tip.clone());
   const delta=rest.distanceTo(vertex);
   sample=[(tip.y-shoulder.y)/span,delta,renderer.info.render.triangles,renderer.getContext().getContextAttributes().depth,
           mesh.geometry.getAttribute('position').count,renderer.getContext() instanceof WebGL2RenderingContext];
  });
  if(sample)motionStats.draws.push(sample);
 };
});
"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_args):
        pass


def check(camera,seconds,url=None):
    root=Path(__file__).resolve().parents[1]
    site=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'frontend/dist')))
    Thread(target=site.serve_forever,daemon=True).start()
    captured=[]
    def relay(ws):
        def receive(raw):
            if not isinstance(raw,str):
                return
            msg=json.loads(raw)
            if msg['type']=='start':
                ws.send(json.dumps({'type':'ready','model':'fixture','resume':'local','resumed':False}))
            if msg['type']=='snapshot' and msg.get('data'):
                captured.append(len(msg['data']))
                ws.send(json.dumps({'type':'snapshot_ack','accepted':True,'id':msg['id'],'slot':msg['slot']}))
        ws.on_message(receive)
    try:
        with sync_playwright() as driver:
            browser=driver.chromium.launch(channel='msedge',args=['--use-fake-device-for-media-stream',
                '--use-file-for-fake-video-capture='+str(camera.resolve()),'--autoplay-policy=no-user-gesture-required',
                '--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--mute-audio'])
            ctx=browser.new_context(permissions=['camera','microphone'],viewport={'width':1040,'height':780},reduced_motion='reduce')
            ctx.add_init_script(PROBE)
            page=ctx.new_page()
            page.route_web_socket('**/ws/live',relay)
            origin=url.rstrip('/') if url else f'http://127.0.0.1:{site.server_port}'
            page.goto(origin+'/?room=live&studio=3d')
            page.get_by_role('button',name='Start live session').click()
            page.get_by_role('button',name='Continue to camera').click()
            tile=page.locator('[data-wardrobe-id="navy-jacket"]')
            for _ in range(4):
                page.wait_for_function("document.querySelector('[data-ar-layer]')?.dataset.torsoX",timeout=70000)
                tile.click()
                if tile.get_attribute('aria-pressed')=='true':
                    break
            page.wait_for_function("document.querySelector('[data-ar-layer]')?.dataset.riggedGarments==='1'",timeout=50000)
            page.wait_for_timeout(seconds*1000)
            for _ in range(3):
                page.get_by_role('button',name='Capture look A').evaluate('(el)=>el.click()')
                page.wait_for_timeout(350)
                if captured:break
            report=page.evaluate("""()=>{const {draws,poses}=motionStats;
             const range=(a,i)=>{const vals=a.map(v=>v[i]).filter(Number.isFinite);return vals.length?[Math.min(...vals),Math.max(...vals)].map(x=>Math.round(x*100)/100):[]};
             return {trackedFrames:poses.length,renderedFrames:draws.length,torsoYawDegrees:range(poses,0),leanDegrees:range(poses,1),
             faceYawDegrees:range(poses,2),wristHeightInShoulderWidths:range(draws,0),cuffVertexBindDisplacement:range(draws,1),
             triangles:range(draws,2),actualWebGL2Depth:draws.some(x=>x[3]&&x[5])}}""")
            report['compositeJpegCharacters']=max(captured,default=0)
            page.get_by_role('button',name='End',exact=True).click()
            browser.close()
            return report
    finally:
        site.shutdown()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--camera',type=Path,required=True)
    parser.add_argument('--url',help='HTTPS site to test with intercepted local-only signaling.')
    parser.add_argument('--seconds',type=int,default=18)
    parser.add_argument('--expect-arm-raise',action='store_true')
    parser.add_argument('--expect-turn',action='store_true')
    args=parser.parse_args()
    result=check(args.camera,args.seconds,args.url)
    print(json.dumps(result,indent=2))
    assert result['actualWebGL2Depth'] and result['renderedFrames']>4 and result['trackedFrames']>4
    assert result['triangles'][1]>500 and result['cuffVertexBindDisplacement'][1]>.12
    assert 0<result['compositeJpegCharacters']<210000
    if args.expect_arm_raise:
        assert result['wristHeightInShoulderWidths'][1]>.5
    if args.expect_turn:
        assert result['torsoYawDegrees'][1]-result['torsoYawDegrees'][0]>18
