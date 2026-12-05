"""Photograph the exported GLBs in Three.js, then bend and verify every garment.

Prerequisites: installed frontend dependencies, Pillow, Playwright and Chromium
or Microsoft Edge. Example: python scripts/render_wardrobe.py --channel msedge
"""

import argparse
import asyncio
import base64
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from threading import Thread

from PIL import Image, ImageDraw
from playwright.async_api import async_playwright
from wardrobe_mesh import write_asset

ROOT = Path(__file__).resolve().parents[1]
FRONT = ROOT / "frontend"
ASSETS = FRONT / "public/wardrobe"
HTML = """<!doctype html><style>html,body{margin:0;overflow:hidden}canvas{display:block}</style>
<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
<script type="module">
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const draw=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});draw.setSize(520,520,false);draw.setClearColor(0x000000,0);draw.outputColorSpace=T.SRGBColorSpace;draw.toneMapping=T.ACESFilmicToneMapping;draw.toneMappingExposure=1.03;document.body.append(draw.domElement);
const scene=new T.Scene(),cam=new T.OrthographicCamera(-1,1,1,-1,.01,100),pm=new T.PMREMGenerator(draw),room=new RoomEnvironment(),env=pm.fromScene(room,.037);scene.environment=env.texture;scene.environmentIntensity=.58;
const sky=new T.HemisphereLight(0xeaf4ff,0x7e8091,1.0);scene.add(sky);
const key=new T.DirectionalLight(0xfff6e8,2.03);key.position.set(-2.2,3.5,3.4);scene.add(key);
const soft=new T.DirectionalLight(0xc4d9ff,.64);soft.position.set(2.1,1,-1);scene.add(soft);
const loader=new GLTFLoader();let model;
function photo(id,view){
  const wearable=id.includes('shirt')||id.includes('jacket')||id.includes('knit')||id.includes('tee');
  const eyes=id.includes('frames');const dir= view==='side'?[1,.15,.24]:view==='back'?[.43,.23,-1]:view==='front'?[0,.037,1]:wearable?[.30,.155,1]:eyes?[.47,.32,1]:[.6,.48,1];
  model.updateMatrixWorld(true);const bounds=new T.Box3().setFromObject(model,true),center=bounds.getCenter(new T.Vector3());
  cam.position.copy(center).add(new T.Vector3(...dir).normalize().multiplyScalar(5));cam.lookAt(center);cam.updateMatrixWorld();
  let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
  const v=new T.Vector3();model.traverse(o=>{if(!o.isMesh)return;const pos=o.geometry.attributes.position;for(let i=0;i<pos.count;i++){o.getVertexPosition(i,v);v.applyMatrix4(o.matrixWorld).applyMatrix4(cam.matrixWorldInverse);xmin=Math.min(xmin,v.x);xmax=Math.max(xmax,v.x);ymin=Math.min(ymin,v.y);ymax=Math.max(ymax,v.y);}});
  const extent=Math.max(xmax-xmin,ymax-ymin)*.55,cx=(xmin+xmax)*.5,cy=(ymin+ymax)*.5;cam.left=cx-extent;cam.right=cx+extent;cam.top=cy+extent;cam.bottom=cy-extent;cam.updateProjectionMatrix();draw.render(scene,cam);return draw.domElement.toDataURL('image/png');
}
window.product=async id=>{
  if(model){scene.remove(model);model.traverse(o=>{o.geometry?.dispose();const ms=Array.isArray(o.material)?o.material:[o.material];ms.forEach(m=>m?.dispose());});}
  const g=await loader.loadAsync('/wardrobe-model/'+id+'.glb');model=g.scene;scene.add(model);model.updateMatrixWorld(true);
  const meshes=[],bones=[];model.traverse(o=>{if(o.isMesh)meshes.push(o);if(o.isBone)bones.push(o);});
  const garment=bones.length>1;const box=new T.Box3().setFromObject(model,true);const result={thumb:photo(id,'catalog'),stats:{id,meshCount:meshes.length,triangles:meshes.reduce((n,o)=>n+(o.geometry.index?.count||o.geometry.attributes.position.count)/3,0),bones:bones.map(b=>({runtime:b.name,authored:b.userData.name})),bounds:[box.min.toArray(),box.max.toArray()],skinMotion:0,spineDrift:0}};
  if(garment){
    result.front=photo(id,'front');result.side=photo(id,'side');result.back=photo(id,'back');
    const names=['Spine','UpperArm.L','Forearm.L','UpperArm.R','Forearm.R'];const joint=n=>bones.find(b=>b.userData.name===n||b.name===n||b.name===n.replaceAll('.',''));
    if(!names.every(n=>joint(n)))throw new Error('Missing bind joint '+id);
    const sampled=[]; const v=new T.Vector3();let weighted=0;
    for(const mesh of meshes){if(!mesh.isSkinnedMesh)throw new Error('Primitive lacks weights: '+id);
      const geom=mesh.geometry,attrs=geom.attributes;
      for(let i=0;i<attrs.position.count;i+=7){const rest=mesh.getVertexPosition(i,v).clone();sampled.push([mesh,i,rest]);const sum=attrs.skinWeight.getX(i)+attrs.skinWeight.getY(i)+attrs.skinWeight.getZ(i)+attrs.skinWeight.getW(i);if(Math.abs(sum-1)>.0001)throw new Error('Non-normalized blend');if(attrs.skinWeight.getY(i)>0)weighted++;}}
    joint('UpperArm.L').rotation.z=.70;joint('Forearm.L').rotation.z=.31;model.updateMatrixWorld(true);meshes.forEach(o=>o.skeleton.update());
    for(const [mesh,i,rest] of sampled){const delta=mesh.getVertexPosition(i,v).distanceTo(rest);result.stats.skinMotion=Math.max(delta,result.stats.skinMotion);if(Math.abs(rest.x)<.12)result.stats.spineDrift=Math.max(delta,result.stats.spineDrift);}
    if(!weighted||result.stats.skinMotion<.14||result.stats.spineDrift>.025)throw new Error('Skin test failed: '+JSON.stringify(result.stats));result.bent=photo(id,'front');
  }else{
    if(bones.length!==1||bones[0].name!=='Head'||meshes.some(o=>!o.isSkinnedMesh))throw new Error('Missing rigid Head mount');
    if(id.includes('frames')&&Math.abs((box.max.x-box.min.x)-1)>.001)throw new Error('Wrong eyewear fit width');
    const mesh=meshes[0],v=new T.Vector3(),a=mesh.getVertexPosition(0,v).clone();bones[0].position.x=.2;model.updateMatrixWorld(true);mesh.skeleton.update();result.stats.skinMotion=mesh.getVertexPosition(0,v).distanceTo(a);
    if(Math.abs(result.stats.skinMotion-.2)>.001)throw new Error('Head-weight test failed');
  }
  return result;
};
</script>"""


class Server(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            raw = HTML.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        elif self.path.startswith("/wardrobe-model/"):
            name = self.path.removeprefix("/wardrobe-model/")
            if name not in self.server.allowed:
                self.send_error(404)
                return
            data = (self.server.assets / name).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "model/gltf-binary")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            super().do_GET()

    def log_message(self, *args):
        pass


def image(data):
    return Image.open(BytesIO(base64.b64decode(data.split(",", 1)[1]))).convert("RGBA")


async def render(args):
    output = args.diagnostics
    output.mkdir(parents=True, exist_ok=True)
    assets = args.model_dir
    stats = []
    items = args.items or [p.stem for p in sorted(assets.glob("*.glb"))]
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Server, directory=FRONT))
    server.assets = assets
    server.allowed = {p.name for p in assets.glob("*.glb")}
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(channel=args.channel, headless=True)
            try:
                page = await browser.new_page(viewport={"width": 520, "height": 520})
                page.on("pageerror", lambda error: print("Renderer:", error, flush=True))
                await page.goto(f"http://127.0.0.1:{server.server_port}/")
                await page.wait_for_function('typeof product === "function"')
                for item in items:
                    product = await page.evaluate("id=>product(id)", item)
                    pic = image(product["thumb"])
                    bounds = pic.getchannel("A").point(lambda n: 255 if n > 8 else 0).getbbox()
                    assert (
                        bounds
                        and all(c > 0 for c in bounds[:2])
                        and bounds[2] < pic.width
                        and bounds[3] < pic.height
                    ), bounds
                    pic = pic.crop(
                        (
                            max(0, bounds[0] - 8),
                            max(0, bounds[1] - 8),
                            min(pic.width, bounds[2] + 8),
                            min(pic.height, bounds[3] + 8),
                        )
                    )
                    pic.thumbnail((448, 448))
                    encoded = BytesIO()
                    pic.save(encoded, format="WEBP", quality=94, method=6)
                    write_asset(assets / (item + ".webp"), encoded.getvalue())
                    for view in ("front", "side", "back", "bent"):
                        if view in product:
                            image(product[view]).save(output / f"{item}-{view}.png")
                    stats.append(product["stats"])
                    print(
                        item,
                        product["stats"]["triangles"],
                        "triangles; sleeve movement",
                        round(product["stats"]["skinMotion"], 3),
                        flush=True,
                    )
            finally:
                await browser.close()
    finally:
        server.shutdown()
        server.server_close()
    (output / "skin-checks.json").write_text(json.dumps(stats, indent=2), encoding="utf8")
    sheet = Image.new("RGB", (5 * 230, ((len(items) + 4) // 5) * 250), "#e8eff6")
    d = ImageDraw.Draw(sheet)
    for n, item in enumerate(items):
        im = Image.open(assets / (item + ".webp")).convert("RGBA")
        im.thumbnail((205, 203))
        x = (n % 5) * 230
        y = (n // 5) * 250
        sheet.paste(im, (x + (230 - im.width) // 2, y + (213 - im.height) // 2), im)
        d.text((x + 10, y + 220), item, fill="#1e354c")
    sheet.save(output / "catalog.jpg", quality=92)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("items", nargs="*")
    p.add_argument("--channel", default=None)
    p.add_argument("--model-dir", type=Path, default=ASSETS)
    p.add_argument("--diagnostics", type=Path, default=ROOT / "artifacts/wardrobe")
    asyncio.run(render(p.parse_args()))
