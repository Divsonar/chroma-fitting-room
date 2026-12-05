import {useCallback, useEffect, useRef, useState, type RefObject} from 'react';
import prepared from '../../../shared/generative-catalog.json';
import type useMirror from '../live/useMirror';
import type {MirrorAction, MirrorAck, MirrorContext} from '../live/generative';
import {cameraPhoto, checkPersonFrame, comparisonPhoto, generateImage, garmentDescription, referencePhoto, referenceTitle, type Garment, type StyledLook} from './photos';
import {useActionCursor, type Activity} from './StudioDetails';

type Mirror = ReturnType<typeof useMirror>;
type Slot = 'A'|'B';
export type View = 'live'|'look'|'wipe';
type Job = {id:number;mode:'try_on'|'reference'|'edit';title:string;started:number;controller:AbortController;cameraBased:boolean};
type Prompt = {id:number;title:string;message:string;allow:string;resolve:(yes:boolean)=>void};
const palette:Garment[] = prepared;
const fail=(message:string):MirrorAck=>({ok:false,message});
const uid=()=>crypto.randomUUID();
const errorText=(e:unknown)=> e instanceof Error ? e.message : 'Something went wrong. Please try again.';
const normalize=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();
const FULL='This wardrobe holds 48 references. Remove a personal reference to make room.';

export function useFittingRoom(mirror:Mirror, video:RefObject<HTMLVideoElement|null>) {
  const [items,setItems]=useState<Garment[]>(palette);
  const [selectedId,setSelectedId]=useState<string|null>(palette[0]?.id || null);
  const [history,setHistory]=useState<StyledLook[]>([]);
  const [currentId,setCurrentId]=useState<string|null>(null);
  const [slots,setSlots]=useState<Record<Slot,string|null>>({A:null,B:null});
  const [compared,setCompared]=useState<string[]>([]);
  const [view,setView]=useState<View>('live');
  const [activity,setActivity]=useState<Activity[]>([]);
  const [notice,setNotice]=useState('');
  const [planPalette,setPlanPalette]=useState<{name:string;hex:string}[]>([]);
  const [job,setJob]=useState<Job|null>(null);
  const inFlight=useRef<Job|null>(null);
  const seq=useRef(0);
  const [prompt,setPrompt]=useState<Prompt|null>(null);
  const confirmation=useRef<Prompt|null>(null);
  const [uploadOpen,setUploadOpen]=useState(false);
  const pendingUpload=useRef<((item:Garment|null)=>void)|null>(null);
  const [analyzing,setAnalyzing]=useState<Set<string>>(new Set());
  const analyzed=useRef(new Set<string>());
  const {travel,trip,complete}=useActionCursor();
  const live=mirror.status==='listening' || mirror.status==='speaking';
  const selected=items.find(i=>i.id===selectedId) || null;
  const current=history.find(i=>i.id===currentId) || null;
  const pick=(id:string)=>document.querySelector(`[data-ref-id="${CSS.escape(id)}"]`);
  const anchor=(id:string)=>document.querySelector(`[data-cursor-target="${id}"]`);
  const latest=useRef({live,token:mirror.generationToken,voice:mirror.voiceCapture,camera:mirror.cameraOn,facing:mirror.facingMode,items,selected,current,history,slots,view});
  latest.current={live,token:mirror.generationToken,voice:mirror.voiceCapture,camera:mirror.cameraOn,facing:mirror.facingMode,items,selected,current,history,slots,view};
  const cancel=useCallback((message='Generation cancelled.')=>{
    seq.current++;
    const active=inFlight.current;
    if(active){active.controller.abort();inFlight.current=null;setJob(null);if(message)setNotice(message);}
  },[]);
  const answer=useCallback((yes:boolean)=>{
    const p=confirmation.current;confirmation.current=null;setPrompt(null);p?.resolve(yes);
  },[]);
  const closeUpload=useCallback(()=>{
    setUploadOpen(false);pendingUpload.current?.(null);pendingUpload.current=null;
  },[]);
  useEffect(()=>{
    if(!live){
      cancel('');answer(false);closeUpload();
    }
  },[live,cancel,answer,closeUpload]);
  useEffect(()=>{if(!mirror.generationToken)cancel('');},[mirror.generationToken,cancel]);
  useEffect(()=>{if(!mirror.cameraOn&&inFlight.current?.cameraBased)cancel('Camera paused. The pending camera look was cancelled.');},[mirror.cameraOn,cancel]);
  useEffect(()=>()=>{seq.current++;inFlight.current?.controller.abort();confirmation.current?.resolve(false);pendingUpload.current?.(null);},[]);
  function select(item:Garment){
    if(item.id!==latest.current.selected?.id)cancel('');
    setSelectedId(item.id);setNotice('');
  }
  function changeView(v:View){setView(v);}
  function activate(look:StyledLook){cancel('');setCurrentId(look.id);changeView('look');}
  function putRef(item:Garment){
    if(latest.current.items.length>=48)throw new Error(FULL);
    const next=[item,...latest.current.items];latest.current.items=next;
    setItems(next);setSelectedId(item.id);return item;
  }
  function removeRef(){
    const item=latest.current.selected;if(!item?.origin)return;
    cancel('');const next=latest.current.items.filter(i=>i.id!==item.id);latest.current.items=next;setItems(next);setSelectedId(next[0]?.id||null);
    setNotice('Removed '+item.name+' from the wardrobe.');
  }
  function confirmCapture(title:string,message:string,signal?:AbortSignal) {
    if(signal?.aborted)return Promise.resolve(false);
    if(latest.current.voice)return Promise.resolve(true);
    answer(false);
    return new Promise<boolean>(resolve=>{
      const abort=()=>{if(confirmation.current===p)answer(false);};
      const p={id:Date.now(),title,message,allow:'Allow this capture',resolve:(yes:boolean)=>{signal?.removeEventListener('abort',abort);resolve(yes);}};
      confirmation.current=p;setPrompt(p);signal?.addEventListener('abort',abort,{once:true});
    });
  }
  async function identify(item:Garment){
    if(!latest.current.live || analyzed.current.has(item.id))return;
    analyzed.current.add(item.id);setAnalyzing(prev=>new Set(prev).add(item.id));
    try{
      const d=await mirror.analyzeReference(item.id,await comparisonPhoto(item.image));
      const identified={...item,name:d.name||item.name,category:d.category||item.category,color:d.color||item.color,description:[d.color,d.pattern,d.silhouette,d.category].filter(Boolean).join(' · ')};
      setItems(prev=>prev.map(i=>i.id===item.id?identified:i));return identified;
    }catch(e){analyzed.current.delete(item.id);setNotice('Reference added. '+errorText(e));}
    finally{setAnalyzing(prev=>{const next=new Set(prev);next.delete(item.id);return next;});}
  }
  function addPhoto(image:string,name:string,origin:'upload'|'camera',share:boolean){
    if(latest.current.items.length>=48){setNotice(FULL);closeUpload();return null;}
    cancel('');const item=putRef({id:uid(),name:name.slice(0,56)||'My garment',category:'Personal reference',color:'',description:'Original garment photo',image,origin});
    setUploadOpen(false);const waiting=pendingUpload.current;pendingUpload.current=null;
    if(share)void identify(item).then(result=>waiting?.(result||item));
    else waiting?.(item);
    return item;
  }
  function snap() {
    if(!latest.current.live || !latest.current.camera)throw new Error('Turn the live camera on before taking a photo.');
    return cameraPhoto(video.current,latest.current.facing==='user');
  }
  function log(role:Activity['role'],text:string,source:string,ok=true){
    setActivity(prev=>[...prev.slice(-15),{id:uid(),role,text,source,time:Date.now(),ok}]);
  }
  async function run(mode:Job['mode'],description:string,reference?:Garment|null,look?:StyledLook|null,signal?:AbortSignal,referenceName?:string):Promise<MirrorAck>{
    const state=latest.current;
    if(!state.live || !state.token)return fail('Start a live session to generate a look.');
    if(signal?.aborted)return fail('The stylist cancelled the action.');
    if(mode==='reference'){
      const normalized=normalize(garmentDescription(description));
      const cached=state.items.find(i=>i.origin==='generated'&&normalize(garmentDescription(i.description))===normalized);
      if(cached){select(cached);setNotice('Selected the existing garment reference.');return {ok:true,itemId:cached.id,message:'Reused the matching session garment reference.'};}
      if(state.items.length>=48){setNotice(FULL);return fail(FULL);}
    }
    if(inFlight.current)return fail('A generation is already in progress. Cancel it first.');
    if(mode==='try_on'&&!reference)return fail('Choose a garment reference first.');
    if(mode!=='try_on'&&!description.trim())return fail('Describe the garment or the change you want.');
    const controller=new AbortController();
    const id=++seq.current;
    const title=mode==='try_on'?'Generating your try-on':mode==='edit'?'Refining your look':'Creating your reference';
    const fresh=mode==='try_on'||(mode==='edit'&&!look);
    const task={id,mode,title,started:Date.now(),controller,cameraBased:fresh};
    setJob(task);inFlight.current=task;setNotice('');
    const cancelAction=()=>{if(inFlight.current?.id===id)cancel('The stylist cancelled the previous request.');};
    signal?.addEventListener('abort',cancelAction,{once:true});
    const timeout=setTimeout(()=>controller.abort(new DOMException('The image service took too long. Please try again.','TimeoutError')),110_000);
    try{
      const capturedAt=fresh?Date.now():look?.time||Date.now();
      const captured=fresh?snap():null;
      if(captured){
        await travel('Fit',document.querySelector('[data-role-home="Fit"]'),anchor('mirror'),'Check frame');
        try{log('Fit',await checkPersonFrame(captured),'Frame check');}
        catch(e){log('Fit',errorText(e),'Frame check',false);throw e;}
      }
      const person=captured || (mode==='edit'?look!.image:undefined);
      const garment=reference&&mode!=='reference'?await referencePhoto(reference.image):undefined;
      if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
      await travel('Direction',document.querySelector('[data-role-home="Direction"]'),anchor('generate'),'Submit');
      if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
      const request=generateImage(state.token,{mode,person,garment,description:description.trim().slice(0,600)||undefined},controller.signal);
      log('Direction',mode==='try_on'?'Submitted the camera still and garment to Virtual Try-On.':mode==='edit'?'Submitted the requested image edit.':'Submitted the garment description.','Image request');
      const generated=await request;
      if(controller.signal.aborted || seq.current!==id || !latest.current.live || (fresh&&!latest.current.camera))return fail('The request was superseded.');
      if(mode==='reference'){
        const item=putRef({id:uid(),name:referenceTitle(description,referenceName),description,category:'Described reference',color:'',image:generated.image,origin:'generated'});
        setNotice('Reference added to your wardrobe.');
        return {ok:true,itemId:item.id,message:'The described reference was generated and selected.'};
      }
      const name=mode==='try_on'?reference!.name:look?look.name.replace(/ · edit$/,'')+' · edit':description.slice(0,54);
      const result:StyledLook={id:uid(),name,image:generated.image,
        original:captured||look!.original,itemId:reference?.id||look?.itemId,previousId:look?.id||state.current?.id,time:capturedAt,generatedAt:Date.now(),model:generated.model,latencyMs:generated.latencyMs,instruction:description};
      setHistory(prev=>{
        const pinned=new Set([latest.current.slots.A,latest.current.slots.B]);
        const next=[result,...prev];return next.filter((entry,index)=>index<12||pinned.has(entry.id));
      });
      setCurrentId(result.id);setView('look');
      return {ok:true,lookId:result.id,itemId:result.itemId,message:'The generated look is ready on the mirror.'};
    }catch(e){
      if(controller.signal.reason?.name==='TimeoutError'){setNotice(controller.signal.reason.message);return fail(controller.signal.reason.message);}
      if(controller.signal.aborted || seq.current!==id)return fail('The browser cancelled this request.');
      const message=errorText(e);setNotice(message);return fail(message);
    }finally{
      clearTimeout(timeout);
      signal?.removeEventListener('abort',cancelAction);
      if(inFlight.current?.id===id){inFlight.current=null;setJob(null);}
    }
  }
  function save(slot:Slot,look:StyledLook|null=latest.current.current):MirrorAck {
    if(!look)return fail('Generate a look first.');
    setSlots(prev=>({...prev,[slot]:look.id}));setNotice('Saved '+look.name+' as look '+slot+'.');
    return {ok:true,lookId:look.id,message:'Saved '+look.name+' as look '+slot+'.'};
  }
  function context():MirrorContext{
    const s=latest.current;return {items:s.items.map(({id,name,category})=>({id,name,category})),looks:s.history.map(({id,name,itemId})=>({id,name,itemId})),
      selectedId:s.selected?.id,activeLookId:s.current?.id,hasReference:!!s.selected,busy:!!inFlight.current,slotA:s.slots.A,slotB:s.slots.B};
  }
  async function execute(a:MirrorAction,signal?:AbortSignal):Promise<MirrorAck>{
    const s=latest.current;
    if(!s.live)return fail('The session has ended.');
    const initialIntent=seq.current;
    const valid=()=>seq.current===initialIntent&&latest.current.live&&!signal?.aborted;
    const changed=()=>fail('The wearer changed the selection or ended the session.');
    const item=a.itemId?s.items.find(i=>i.id===a.itemId):s.selected;
    const look=a.lookId?s.history.find(i=>i.id===a.lookId):s.current;
    const home=document.querySelector(`[data-role-home="${a.role}"]`);
    let ack:MirrorAck;
    try{
      if(a.colorReason){
        await travel('Color',document.querySelector('[data-role-home="Color"]'),item?pick(item.id):anchor('mirror'),'Palette');
        log('Color',a.colorReason,'Gemini Live');if(a.palette?.length)setPlanPalette(a.palette);
      }
      if(a.formReason){
        await travel('Form',document.querySelector('[data-role-home="Form"]'),item?pick(item.id):anchor('mirror'),'Silhouette');
        log('Form',a.formReason,'Gemini Live');
      }
      if(!valid())return changed();
      switch(a.kind){
        case 'select':
          if(!item)return fail('That garment is unavailable.');
          await travel(a.role,home,pick(item.id),'Select');if(!valid())return changed();select(item);ack={ok:true,itemId:item.id,message:'Selected '+item.name+'.'};break;
        case 'reference':
          if(a.referenceSource==='upload'){
            await travel(a.role,home,anchor('add'),'Add a reference');
            if(!valid())return changed();
            const uploaded=await new Promise<Garment|null>(resolve=>{
              const abort=()=>{if(pendingUpload.current===finish)closeUpload();};
              const finish=(v:Garment|null)=>{signal?.removeEventListener('abort',abort);resolve(v);};
              pendingUpload.current=finish;setUploadOpen(true);signal?.addEventListener('abort',abort,{once:true});
            });
            ack=uploaded?{ok:true,itemId:uploaded.id,message:'The wearer added a reference.'}:fail('Reference upload declined.');break;
          }
          if(a.referenceSource==='camera'){
            if(!await confirmCapture('Add the garment in view?','Chroma will capture one camera frame and share it with Gemini to identify the garment.',signal))return fail('Capture declined.');
            await travel(a.role,home,anchor('mirror'),'Capture reference');if(!valid())return changed();const ref=addPhoto(snap(),'Camera garment','camera',true);
            ack=ref?{ok:true,itemId:ref.id,message:'A fresh garment reference was captured.'}:fail(FULL);break;
          }
          await travel(a.role,home,anchor('add'),'Create reference');if(!valid())return changed();ack=await run('reference',a.instruction,undefined,undefined,signal,'referenceName' in a&&typeof a.referenceName==='string'?a.referenceName:undefined);break;
        case 'capture_try_on':
          if(!item)return fail('Please select a garment.');
          if(!await confirmCapture('Try this on?','Send one fresh camera frame and '+item.name+' to Google to generate this look.',signal))return fail('Capture declined.');
          await travel(a.role,pick(item.id)||home,anchor('mirror'),'Try on',item.image);
          if(!valid())return changed();
          setSelectedId(item.id);ack=await run('try_on',a.instruction,item,undefined,signal);break;
        case 'edit':case 'refine':{
          const base=a.lookId?look:a.kind==='refine'?s.current:null;
          if(a.lookId&&!base)return fail('Choose a look still in this session.');
          if(!base&&!await confirmCapture('Style the live camera view?','Send a fresh camera still and the requested changes to Google.',signal))return fail('Capture declined.');
          await travel(a.role,home,anchor('mirror'),'Refine');if(!valid())return changed();ack=await run('edit',a.instruction,a.itemId?item:undefined,base,signal);break;
        }
        case 'save':{
          const slot=a.slot || (!s.slots.A?'A':'B');await travel(a.role,home,anchor('slot-'+slot),'Save '+slot);if(!valid())return changed();ack=save(slot,look||null);break;
        }
        case 'compare':{
          const one=s.history.find(l=>l.id===(a.lookId||s.slots.A)),two=s.history.find(l=>l.id===(a.otherLookId||s.slots.B));
          if(!one||!two||one.id===two.id)return fail('Save two different generated looks to A and B first.');
          await travel(a.role,anchor('slot-A')||home,anchor('slot-B'),'Compare looks');
          const images=await Promise.all([one,two].map(async l=>({id:l.id,data:await comparisonPhoto(l.image)})));
          if(!valid())return changed();
          setCompared([one.id,two.id]);
          ack={ok:true,message:'Comparing both generated looks for the current occasion.',images};break;
        }
        case 'undo':{
          if(!s.current)return fail('The original live view is already selected.');
          const previous=s.history.find(l=>l.id===s.current?.previousId);
          await travel(a.role,home,anchor(previous?'history':'mirror'),previous?'Restore look':'Restore camera');if(!valid())return changed();
          if(previous){activate(previous);ack={ok:true,lookId:previous.id,message:'Restored '+previous.name+'.'};}
          else{cancel('');setCurrentId(null);changeView('live');ack={ok:true,message:'Restored the original live view. The generated look is still in history.'};}
          break;
        }
        default:return fail('This mirror action is unavailable.');
      }
    }catch(e){ack=fail(errorText(e));}
    log(a.role,ack.message,'Gemini Live',ack.ok);
    return ack;
  }
  const handlers=useRef({context,execute});handlers.current={context,execute};
  const lane=useRef<Promise<unknown>>(Promise.resolve());
  useEffect(()=>mirror.bindGenerative({snapshot:()=>handlers.current.context(),execute:(a,signal?:AbortSignal)=>{
    const next=lane.current.then(()=>signal?.aborted?fail('The stylist cancelled the action.'):handlers.current.execute(a,signal));
    lane.current=next.catch(()=>{});return next;
  }}),[mirror.bindGenerative]);
  useEffect(()=>{if(live)mirror.syncGenerative();},[live,mirror.syncGenerative,items,history,selectedId,currentId,slots,job]);
  function compare(){
    if(!live || !slots.A || !slots.B || slots.A===slots.B)return;
    mirror.requestGenerative('Compare saved look A and saved look B for my stated occasion. Use both actual generated images.');
  }
  async function manual(fn:()=>Promise<MirrorAck>){const ack=await fn();if(!ack.ok)setNotice(ack.message);}
  return {items,selected,select,removeRef,current,history,slots,view,changeView,activate,save,job,cancel,run,manual,notice,setNotice,prompt,answer,
    uploadOpen,setUploadOpen,closeUpload,addPhoto,identify,analyzing,snap,compare,live,trip,complete,activity,planPalette,comparisonMatchesSlots:
      !!slots.A&&!!slots.B&&compared.includes(slots.A)&&compared.includes(slots.B),
    clear:()=>{cancel('');setHistory([]);setCurrentId(null);setSlots({A:null,B:null});setView('live');setActivity([]);setPlanPalette([]);setCompared([]);setNotice('Look history cleared.');}};
}
