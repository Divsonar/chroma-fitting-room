import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import {Aperture,Icon} from '../ui/Icons';
import {ActionCursor,RoleActivity,roles,useActionCursor} from '../generative/StudioDetails';
import {readManifest,type DemoManifest,type Sample} from './manifest';
import '../generative/generative.css';
import './offline.css';

type View='original'|'look'|'wipe'|'compare';
type Look={item:Sample;photo:HTMLImageElement};
type Slot='A'|'B';
const studio='/?room=live';

function ReplayPhoto({look,clip}:{look:Look;clip?:number}){
  const host=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    look.photo.alt='Recorded try-on with '+look.item.name;
    host.current!.replaceChildren(look.photo);
    return ()=>look.photo.remove();
  },[look]);
  return <span ref={host} className="demo-photo" style={{clipPath:clip===undefined?undefined:`inset(0 0 0 ${clip}%)`}}/>;
}

function DemoHeader(){
  return <header className="gm-head"><div className="gm-head-inner">
    <a href="/" className="gm-wordmark" aria-label="Chroma home"><Aperture size={30}/>CHROMA</a>
    <nav aria-label="Studio navigation"><span className="gm-nav-current">Offline demo</span>
      <a href={studio}>Open live studio <Icon name="diagonal" size={13}/></a></nav>
  </div></header>;
}

function Replay({manifest}:{manifest:DemoManifest}){
  const [selected,setSelected]=useState(manifest.items[0]);
  const [view,setView]=useState<View>('original'),[wipe,setWipe]=useState(50);
  const [current,setCurrent]=useState<Look|null>(null),[history,setHistory]=useState<Look[]>([]);
  const [slots,setSlots]=useState<Record<Slot,Look|null>>({A:null,B:null});
  const [phase,setPhase]=useState<'idle'|'pending'|'placing'>('idle');
  const [notice,setNotice]=useState(''),[failed,setFailed]=useState(false);
  const active=useRef<AbortController|null>(null);
  const {trip,travel,complete,cancelTravel}=useActionCursor();
  const group=useRef<HTMLDivElement>(null),stage=useRef<HTMLDivElement>(null),frame=useRef<HTMLDivElement>(null);
  useEffect(()=>()=>{active.current?.abort();},[]);
  function cancel(){
    active.current?.abort();active.current=null;cancelTravel();setPhase('idle');
  }
  function choose(item:Sample){
    cancel();setSelected(item);setCurrent(null);setView('original');setNotice('');setFailed(false);
  }
  function show(look:Look){
    cancel();setSelected(look.item);setCurrent(look);setView('look');setWipe(50);setNotice('');setFailed(false);
  }
  async function replay(){
    cancel();setNotice('');setFailed(false);
    const controller=new AbortController();active.current=controller;
    const item=selected;setPhase('pending');
    try{
      const photo=new Image();photo.src=item.result;await photo.decode();
      if(controller.signal.aborted)return;
      setPhase('placing');
      const card=group.current?.querySelector(`[data-ref-id="${CSS.escape(item.id)}"]`)||null;
      const home=group.current?.querySelector('[data-role-home="Direction"]')||null;
      const look={item,photo};
      await travel('Direction',home,stage.current,'Place look',{
        participants:roles,pickup:card,image:item.image,swatch:item.hex,signal:controller.signal,
        onDrop:()=>{
          if(controller.signal.aborted)return;
          flushSync(()=>{
            setCurrent(look);setView('look');setWipe(50);setPhase('idle');
            setHistory(old=>[look,...old.filter(entry=>entry.item.id!==item.id)]);
            setNotice('Recorded look ready. Save it as A or B to compare two pieces.');
          });
        },
      });
    }catch{
      if(!controller.signal.aborted){setFailed(true);setNotice('The saved look could not be opened. Check that the demo assets are present and try again.');}
    }finally{
      if(active.current===controller){active.current=null;setPhase('idle');}
    }
  }
  function save(slot:Slot){
    if(!current)return;
    setSlots(old=>({...old,[slot]:current}));setNotice(`Saved ${current.item.name} as look ${slot}.`);
  }
  async function fullscreen(){
    try{if(document.fullscreenElement)await document.exitFullscreen();else await frame.current?.requestFullscreen();}
    catch{setNotice('Full screen is unavailable in this browser.');}
  }
  const {A,B}=slots,comparable=!!A&&!!B&&A.item.id!==B.item.id;
  const comparing=view==='compare'&&comparable;
  const displayed=comparing?B:view==='original'?null:current;
  const divided=!!displayed&&(view==='wipe'||comparing);
  const heading=phase==='pending'?'Opening the saved image':phase==='placing'?'Placing your look':displayed?.item.name||selected.name;
  const go=(next:View)=>{setView(next);setWipe(50);};
  function compare(){
    if(!comparable)return;
    cancel();go('compare');setNotice('Drag the divider to compare the two saved looks.');
  }
  return <div ref={group} className="gm gm-demo" data-offline-demo data-session-state="offline">
    <DemoHeader/>
    <main className="gm-main">
      <div className="gm-intro demo-intro"><div><div className="gm-kicker"><i/>Offline replay</div><h1>The fitting <em>room.</em></h1></div>
        <p className="demo-intro-note"><Icon name="lock" size={16}/><span>Synthetic wearer · Recorded looks<br/>Camera and microphone off</span></p></div>
      <div className="gm-workspace">
        <aside className="gm-wardrobe" aria-label="Sample wardrobe">
          <div className="gm-section-label"><Icon name="stack" size={13}/>Garment references</div><h2>Wardrobe</h2>
          <div className="gm-rail">{manifest.items.map(item=><button className="gm-piece" key={item.id} data-ref-id={item.id}
            aria-pressed={selected.id===item.id} aria-label={'Select '+item.name} onClick={()=>choose(item)}>
            <span className="gm-product"><img src={item.image} alt=""/>{selected.id===item.id&&<i>✓</i>}</span>
            <span><b>{item.name}</b><small>{item.category}</small></span></button>)}</div>
          <div className="gm-dossier"><div className="gm-section-label">Sample reference · {selected.category}</div>
            <h3>{selected.name}</h3><p>{selected.description}</p></div>
        </aside>
        <section className="gm-mirror" aria-label="Offline fitting mirror">
          <div className="gm-tabs" aria-label="Mirror view">
            <button aria-pressed={view==='original'} onClick={()=>go('original')}>Original wearer</button>
            <button disabled={!current} aria-pressed={view==='look'} onClick={()=>go('look')}>Recorded look</button>
            <button disabled={!current} aria-pressed={view==='wipe'} onClick={()=>go('wipe')}>Before &amp; after</button>
            {comparable&&<button aria-pressed={comparing} onClick={compare}>A / B</button>}
          </div>
          <div className="gm-frame" ref={frame} data-cursor-target="mirror">
            <div className="gm-image-stage" data-cursor-target="mirror-image" ref={stage}>
              {!displayed?<img className="demo-original" src={manifest.original} alt="Original synthetic wearer"/>:
                <div className={'gm-generated'+(view==='look'?' gm-result-reveal':'')} data-look-id={displayed.item.id} key={displayed.item.id}>
                  {divided&&<img src={comparing?A!.item.result:manifest.original} alt={comparing?'Look A with '+A!.item.name:'Original synthetic wearer'}/>}
                  <ReplayPhoto look={displayed} clip={divided?wipe:undefined}/>
                  {divided&&<><div className="gm-divider" style={{left:wipe+'%'}}><span>‹ ›</span></div>
                    <input className="gm-wipe" type="range" min={0} max={100} value={wipe} onChange={e=>setWipe(+e.target.value)}
                      aria-label={comparing?'Look A and B image divider':'Before and after image divider'}/>
                    <span className="gm-image-caption before">{comparing?'A · '+A!.item.name:'Before'}</span>
                    <span className="gm-image-caption after">{comparing?'B · '+B!.item.name:'Recorded look'}</span></>}
                </div>}
              {view==='look'&&current&&<button className="gm-camera miniature demo-inset" aria-label="View original wearer" onClick={()=>go('original')}>
                <img src={manifest.original} alt=""/><span className="gm-mini-label">Original wearer</span></button>}
              <span className="gm-frame-tag">{comparing?'Saved looks · offline':displayed?'Recorded result · offline':'Synthetic original · offline'}</span>
              <button className="gm-expand" aria-label="Toggle full screen" onClick={()=>void fullscreen()}><Icon name="expand" size={16}/></button>
            </div>
            <div className="gm-controls"><span className="gm-signal"><Icon name="cameraOff" size={15}/> Offline replay</span>
              <span className="demo-local-status">Local images only</span></div>
          </div>
          <div className="gm-actionbar" data-generation-phase={phase} data-cursor-target="generate">
            <div><strong>{comparing?'Look A / Look B':heading}</strong><small>{phase==='placing'?'Recorded workflow':displayed?
              'Recorded output · '+displayed.item.model:'Choose a piece and replay its recorded try-on.'}</small></div>
            {phase==='idle'?<button className="gm-primary" onClick={()=>void replay()}><Icon name="play" size={15}/>Replay try-on</button>:
              <button className="gm-outline" onClick={()=>{cancel();setNotice('Replay cancelled.');}}>Cancel replay</button>}
          </div>
          <p className={failed?'gm-error':'gm-notice'} role={failed?'alert':'status'}>{notice}</p>
        </section>
        <aside className="gm-side" aria-label="Replay lookbook">
          <section><div className="gm-section-label"><Icon name="compare" size={13}/>Look memory</div><h2>Lookbook</h2>
            <div className="gm-slots">{(['A','B'] as const).map(slot=><div key={slot} data-cursor-target={'slot-'+slot}>
              <button className={'gm-slot'+(slots[slot]?' filled':'')} disabled={!slots[slot]} aria-label={'View look '+slot} onClick={()=>show(slots[slot]!)}>
                {slots[slot]?<img src={slots[slot]!.item.result} alt={'Saved '+slots[slot]!.item.name}/>:<Icon name="plus" size={18}/>}<b>Look {slot}</b></button>
              <button className="gm-save" disabled={!current||view==='original'||phase!=='idle'||comparing} onClick={()=>save(slot)}>{slots[slot]?'Replace':'Save as'} {slot}</button>
            </div>)}</div>
            <button className="gm-outline gm-compare" disabled={!comparable||phase!=='idle'} onClick={compare}><Icon name="compare" size={15}/>Compare A and B</button>
            {comparing&&<div className="gm-recommendation"><span>Offline comparison</span><p>{manifest.comparison.title}</p>
              <div className="demo-pair">{(['A','B'] as const).map(s=><div key={s}><b>{s} · {slots[s]!.item.name}</b>
                <small>{slots[s]!.item.note||slots[s]!.item.description}</small></div>)}</div>
              <small className="gm-small">{manifest.comparison.reason}</small>
              <div className="gm-swatches" aria-label="Garment colors">{[A,B].map(look=>look?.item.hex&&<span key={look.item.id}>
                <i style={{backgroundColor:look.item.hex}}/><b>{look.item.color}</b><small>{look.item.hex}</small></span>)}
                <em>{manifest.comparison.lighting}</em></div></div>}
          </section>
          <section><div className="gm-section-label"><Icon name="activity" size={13}/>Recorded workflow</div><h2>Styling team</h2><RoleActivity events={[]}/>
            {displayed&&<div className="gm-dossier demo-source"><div className="gm-section-label">Image provenance</div>
              {comparing?<><p>A · {A!.item.source}</p><p>B · {B!.item.source}</p></>:<p>{displayed.item.source}</p>}</div>}</section>
          <section><div className="gm-section-label"><Icon name="stack" size={13}/>This tab</div><div className="gm-row"><h2>Look history</h2>
            {history.length>0&&<button className="gm-text" onClick={()=>{cancel();setHistory([]);setSlots({A:null,B:null});setCurrent(null);setView('original');setNotice('Replay history cleared.');}}>Clear</button>}</div>
            {history.length?<div className="gm-history">{history.map(look=><button key={look.item.id} data-history-id={look.item.id} onClick={()=>show(look)}>
              <img src={look.item.result} alt=""/><span><b>{look.item.name}</b><small>Recorded look</small></span></button>)}</div>:<p className="gm-empty">Replayed looks will appear here.</p>}
          </section>
        </aside>
      </div>
      <footer className="gm-footer"><span>These images were generated earlier. This replay makes no Gemini calls.</span><a href={studio}>Try the live studio <Icon name="diagonal" size={12}/></a></footer>
    </main>
    <ActionCursor trip={trip} complete={complete}/>
  </div>;
}

export default function OfflineMirror(){
  const [manifest,setManifest]=useState<DemoManifest|null>(null),[error,setError]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();setError(false);
    void readManifest(controller.signal).then(value=>{if(!controller.signal.aborted)setManifest(value);})
      .catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>controller.abort();
  },[attempt]);
  if(manifest)return <Replay manifest={manifest}/>;
  return <div className="gm gm-demo" data-offline-demo><DemoHeader/><main className="gm-main demo-gate">
    <div className="gm-kicker">Offline replay</div><h1>{error?'Wardrobe unavailable':'Opening the wardrobe…'}</h1>
    {error&&<><p role="alert">The local sample files could not be read. Start the app from its archive folder and try again.</p>
      <button className="gm-primary" onClick={()=>setAttempt(n=>n+1)}>Retry loading samples</button></>}
  </main></div>;
}
