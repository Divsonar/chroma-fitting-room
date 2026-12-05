import {afterEach, expect, spyOn, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {validateGlb} from '../frontend/src/studio/importFiles';
import {SessionWardrobe, importLimit, newImportId} from '../frontend/src/studio/sessionWardrobe';
import {catalog, itemById} from '../frontend/src/studio/contracts';
import type {StudioClientMessage, WardrobeItem} from '../frontend/src/studio/contracts';
import {Studio} from '../frontend/src/studio/useStudio';

Object.defineProperty(globalThis, 'window', {value:globalThis, configurable:true});
function asset(id:string) {
  const file=readFileSync(new URL('../frontend/public/wardrobe/'+id+'.glb',import.meta.url));
  return Uint8Array.from(file).buffer;
}

type Glb = {
  asset:{version:string}; buffers:{uri?:string;byteLength:number}[];
  bufferViews:{byteOffset?:number;byteLength:number}[];
  accessors:{bufferView:number;byteOffset?:number;count:number;type:string;componentType:number}[];
  meshes:{primitives:{attributes:Record<string,number>}[]}[]; skins:{joints:number[]}[];
  nodes:{name?:string;children?:number[]}[];
};
// Re-encode a real wardrobe template as an ordinary export with one specified
// field change. The source GLB remains untouched.
function exportShirt(change:(doc:Glb, binary:Uint8Array)=>void) {
  const src=asset('white-shirt'), view=new DataView(src), n=view.getUint32(12,true);
  const doc:Glb=JSON.parse(new TextDecoder().decode(new Uint8Array(src,20,n)));
  const binary=new Uint8Array(src,28+n).slice();
  change(doc,binary);
  const json=new TextEncoder().encode(JSON.stringify(doc)), pad=(json.length+3)&~3;
  const dst=new ArrayBuffer(pad+binary.length+28), header=new DataView(dst), blob=new Uint8Array(dst);
  for(const [off,value] of [[0,0x46546c67],[4,2],[8,dst.byteLength],[12,pad],[16,0x4e4f534a],[20+pad,binary.length],[24+pad,0x004e4942]])
    header.setUint32(off,value,true);
  blob.fill(32,20,20+pad);blob.set(json,20);blob.set(binary,28+pad);
  return dst;
}

test('all downloadable templates validate in their declared categories',()=>{
  expect(catalog).toHaveLength(10);
  for(const piece of catalog) {
    const result=validateGlb(asset(piece.id),piece.slot);
    expect(result.vertices).toBeGreaterThan(10);
    if(piece.slot==='top'||piece.slot==='jacket')expect(result.rigged).toBe(true);
  }
  expect(()=>validateGlb(asset('silver-frames'),'top')).toThrow();
});

test('incomplete files, external buffers, out-of-range views and oversized files are rejected',()=>{
  expect(()=>validateGlb(asset('white-shirt').slice(0,64),'top')).toThrow();
  expect(()=>validateGlb(new ArrayBuffer(8*1024*1024+1),'eyewear')).toThrow();
  expect(()=>validateGlb(exportShirt(doc=>{doc.buffers[0].uri='models/shirt.bin';}),'top')).toThrow();
  expect(()=>validateGlb(exportShirt(doc=>{doc.bufferViews[0].byteOffset=doc.buffers[0].byteLength;}),'top')).toThrow();
});

test('top exports need four weights and four joint references per vertex',()=>{
  for(const invalid of ['shape','count','component','joint'] as const){
    const exportFile=exportShirt((doc,bytes)=>{
      const attributes=doc.meshes[0].primitives[0].attributes;
      const weights=doc.accessors[attributes.WEIGHTS_0], joints=doc.accessors[attributes.JOINTS_0];
      if(invalid==='shape')weights.type='SCALAR';
      if(invalid==='count')weights.count--;
      if(invalid==='component')joints.componentType=5120;
      if(invalid==='joint'){
        const offset=(doc.bufferViews[joints.bufferView].byteOffset||0)+(joints.byteOffset||0);
        bytes[offset]=doc.skins[0].joints.length;
      }
    });
    expect(()=>validateGlb(exportFile,'top')).toThrow();
  }
});

test('top exports with an unweighted vertex cannot advertise arm tracking',()=>{
  const exported=exportShirt((doc,bytes)=>{
    const weights=doc.accessors[doc.meshes[0].primitives[0].attributes.WEIGHTS_0];
    const offset=(doc.bufferViews[weights.bufferView].byteOffset||0)+(weights.byteOffset||0);
    bytes.fill(0,offset,offset+16);
  });
  expect(()=>validateGlb(exported,'top')).toThrow();
});

test('armature names alone cannot qualify a flattened clothing rig for sleeve tracking',()=>{
  const flattened=exportShirt(doc=>{
    const spine=doc.nodes.find(n=>n.name==='Spine')!, upper=doc.nodes.find(n=>n.name==='UpperArm.L')!;
    const elbow=doc.nodes.findIndex(n=>n.name==='Forearm.L');
    upper.children=upper.children!.filter(i=>i!==elbow);
    spine.children!.push(elbow);
  });
  expect(()=>validateGlb(flattened,'top')).toThrow();
});

function piece(id:string,origin:'glb'|'photo'='photo'):WardrobeItem {
  return {...catalog.find(v=>v.id==='white-shirt')!, id, origin, templateId:'white-shirt',
          pattern:'solid',finish:'matte',silhouette:'regular'};
}
const cleanup:(()=>void)[]=[];
afterEach(()=>{while(cleanup.length)cleanup.pop()!();});
function collection() {
  const sent:StudioClientMessage[]=[], notices:string[]=[];
  const registry=new SessionWardrobe(msg=>sent.push(msg),note=>notices.push(note));
  cleanup.push(()=>registry.clear());
  return {registry,sent,notices};
}

test('GLB registration sends metadata, retains its device URL over reconnect and releases it on end',async()=>{
  const {registry,sent}=collection(), item=piece(newImportId(),'glb');
  const revoke=spyOn(URL,'revokeObjectURL');
  try {
    const result=registry.glb(item,new Blob([asset('white-shirt')]));
    const msg=sent[0];
    if(msg.type!=='wardrobe_register')throw new Error('Expected a GLB registration.');
    expect(msg.item).toEqual(item);
    expect(JSON.stringify(msg)).not.toContain('blob:');
    registry.accept(item,msg.requestId);
    const accepted=await result;
    expect(accepted.modelUrl?.startsWith('blob:')).toBe(true);
    registry.preview(item.id,accepted,'data:image/webp;base64,AAAA');
    expect(registry.sync()).toEqual([item]);
    registry.disconnect();
    expect(registry.list()[0].modelUrl).toBe(accepted.modelUrl);
    const changed={...item,color:'Custom',hex:'#EEDDAA'};
    const edited=registry.edit(changed);
    const update=sent.at(-1)!;
    if(update.type!=='wardrobe_update')throw new Error('Expected a descriptor update.');
    registry.accept(changed,update.requestId);
    expect((await edited).modelUrl).toBe(accepted.modelUrl);
    registry.clear();
    expect(revoke).toHaveBeenCalledWith(accepted.modelUrl!);
    expect(itemById.has(item.id)).toBe(false);
    expect(registry.sync()).toEqual([]);
  } finally {revoke.mockRestore();}
});

test('interrupted GLB reads release unconfirmed device URLs and cannot be silently restored',async()=>{
  const {registry,notices}=collection(), item=piece(newImportId(),'glb');
  const revoke=spyOn(URL,'revokeObjectURL');
  try {
    const pending=registry.glb(item,new Blob(['local file']));
    registry.disconnect();
    await expect(pending).rejects.toThrow(/reconnect/i);
    expect(revoke).toHaveBeenCalledTimes(1);
    registry.accept(item);
    expect(itemById.has(item.id)).toBe(false);
    expect(notices.at(-1)).toMatch(/device/i);
  } finally {revoke.mockRestore();}
});

test('invalid descriptors and a ninth piece cannot alter the active catalog',async()=>{
  const {registry,sent,notices}=collection(), invalid=piece(newImportId());
  for(const bad of [{...invalid,slot:'hat'},{...invalid,hex:'blue'},{...invalid,templateId:'missing'}]){
    registry.accept(bad as WardrobeItem);expect(registry.sync()).toEqual([]);
  }
  for(let i=0;i<importLimit;i++)registry.accept(piece(newImportId()));
  registry.accept(piece(newImportId()));
  expect(registry.list()).toHaveLength(importLimit);
  expect(notices.at(-1)).toMatch(/full/);
  await expect(registry.photo('fixture')).rejects.toThrow(/eight/);
  expect(sent).toEqual([]);
});

test('imports require a live session and fitted imported layers respect tracking loss',async()=>{
  const sent:StudioClientMessage[]=[], model=piece(newImportId());
  const studio=new Studio(msg=>sent.push(msg));cleanup.push(()=>studio.dispose());
  await expect(studio.importPhoto('fixture')).rejects.toThrow(/live session/);
  expect(sent).toEqual([]);
  studio.connected();studio.setTracking({status:'ready',face:true,torso:true});
  studio.receive({type:'wardrobe_item',item:model});
  studio.receive({type:'studio_plan',id:'fit',base:studio.snapshot().revision,actions:[{
    kind:'apply',role:'hue',itemId:model.id,rationale:'Try this imported shirt.'}]});
  studio.setTracking({status:'unavailable',face:false,torso:false});
  studio.finishAction('fit',0);
  expect(studio.snapshot().outfit.top).toBeUndefined();
  expect(sent.at(-1)).toMatchObject({type:'studio_ack',id:'fit',accepted:false});
  studio.ended();
  expect(itemById.has(model.id)).toBe(false);
});
