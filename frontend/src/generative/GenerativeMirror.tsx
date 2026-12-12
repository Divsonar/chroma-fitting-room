import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import useMirror from '../live/useMirror';
import {Aperture,Icon} from '../ui/Icons';
import {useFittingRoom, type View} from './useFittingRoom';
import {ActionCursor,RoleActivity,StudioDialog} from './StudioDetails';
import {ReferencePicker} from './ReferencePicker';
import type {Garment, StyledLook} from './photos';
import './generative.css';

const standby=new URL('../ui/assets/ar-wearer.webp',import.meta.url).href;
const states={idle:'Mirror on standby',requesting:'Waiting for permission',connecting:'Connecting to Gemini',listening:'Listening',speaking:'Chroma is speaking',reconnecting:'Reconnecting',error:'Session unavailable',ended:'Session ended'};
const clock=(n:number)=>new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'}).format(n);
const sourceLabel=(origin:Garment['origin'])=>origin==='upload'?'Uploaded photo':origin==='camera'?'Camera capture':origin==='generated'?'Generated reference':'Prepared reference';
const topViews:[View,string][]=[['live','Live camera'],['look','Generated look'],['wipe','Before & after']];
type Modal='start'|'guide'|'edit'|'clear'|'occasion'|null;

function Control({icon,label,pressed,onClick,disabled}:{icon:string;label:string;pressed?:boolean;onClick:()=>void;disabled?:boolean}){
  return <button type="button" className="gm-icon" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon} size={17}/></button>;
}

function LookPhoto({look,decoded,wipe}:{look:StyledLook;decoded?:HTMLImageElement;wipe?:number}){
  const host=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    const photo=decoded||new Image();
    if(!decoded)photo.src=look.image;
    photo.alt='Generated look with '+look.name;
    host.current!.replaceChildren(photo);
    return ()=>photo.remove();
  },[look,decoded]);
  return <span ref={host} style={{position:'absolute',inset:0,clipPath:wipe===undefined?undefined:`inset(0 0 0 ${wipe}%)`}}/>;
}

export default function GenerativeMirror(){
  const mirror=useMirror(),video=useRef<HTMLVideoElement>(null);
  const f=useFittingRoom(mirror,video);
  const [modal,setModal]=useState<Modal>(null),[handsFree,setHandsFree]=useState(false);
  const [brief,setBrief]=useState(''),[edit,setEdit]=useState(''),[occasion,setOccasion]=useState('');
  const [editBase,setEditBase]=useState<'live'|'result'>('live'),[withReference,setWithReference]=useState(false);
  const [wipe,setWipe]=useState(50),[comparisonRequested,setComparisonRequested]=useState(false);
  const [elapsed,setElapsed]=useState(0);
  const stage=useRef<HTMLDivElement>(null);
  const session=f.live||['connecting','requesting','reconnecting'].includes(mirror.status);
  const camera=!!mirror.stream&&mirror.cameraOn&&session;
  const chooseToFit=f.live&&camera&&!!mirror.generationToken;
  const rendered=f.view!=='live'&&!!f.current;
  const A=f.history.find(l=>l.id===f.slots.A),B=f.history.find(l=>l.id===f.slots.B);
  const stateLabel=mirror.status==='listening'&&mirror.muted?'Microphone muted':states[mirror.status];
  useEffect(()=>{
    const el=video.current;if(!el)return;el.srcObject=mirror.stream;
    if(mirror.stream)void el.play().catch(()=>{});
    return ()=>{el.srcObject=null;};
  },[mirror.stream]);
  useEffect(()=>{
    if(!f.job){setElapsed(0);return;}
    const update=()=>setElapsed(Math.floor((Date.now()-f.job!.started)/1000));
    update();const t=setInterval(update,500);return ()=>clearInterval(t);
  },[f.job]);
  useEffect(()=>{setComparisonRequested(false);},[f.slots.A,f.slots.B,mirror.recommendation,mirror.comparisonPending,mirror.status==='ended']);
  useEffect(()=>{if(!comparisonRequested)return;const t=setTimeout(()=>setComparisonRequested(false),12_000);return ()=>clearTimeout(t);},[comparisonRequested]);
  function begin(){setHandsFree(false);setModal('start');}
  function openEdit(base:'live'|'result'){setEdit('');setEditBase(base);setWithReference(false);setModal('edit');}
  async function start(){setModal(null);try{await mirror.start({voiceCapture:handsFree});}catch{f.setNotice('The session could not start. Check camera and microphone permission.');}}
  async function fullscreen(){try{if(document.fullscreenElement)await document.exitFullscreen();else await stage.current?.requestFullscreen();}catch{f.setNotice('Full screen is unavailable in this browser.');}}
  return <div className="gm" data-generative-mirror data-session-state={mirror.status}>
    <header className="gm-head"><div className="gm-head-inner">
      <a href="/" className="gm-wordmark" aria-label="Chroma home"><Aperture size={30}/>CHROMA</a>
      <nav aria-label="Studio navigation"><span className="gm-nav-current">Fitting room</span><button onClick={()=>setModal('guide')}>Session guide <Icon name="diagonal" size={13}/></button></nav>
    </div></header>
    <main className="gm-main">
      <div className="gm-intro"><div><div className="gm-kicker"><i/>Generative fitting mirror</div><h1>The fitting <em>room.</em></h1></div>
        <div className="gm-live-brand"><Icon name="audio" size={21}/><span>Powered by <b>Gemini Live</b></span></div></div>
      <div className="gm-workspace">
        <aside className="gm-wardrobe" aria-label="Garment wardrobe">
          <div className="gm-section-label"><Icon name="stack" size={13}/>Garment references</div><h2>Wardrobe</h2>
          <button className="gm-outline gm-add" data-cursor-target="add" onClick={()=>f.setUploadOpen(true)}><Icon name="plus" size={16}/>Add a garment</button>
          <div className="gm-rail">{f.items.map(item=><button key={item.id} type="button" data-ref-id={item.id} className="gm-piece" aria-label={(chooseToFit?'Try on ':'Select ')+item.name} aria-pressed={f.selected?.id===item.id} onClick={()=>f.choose(item)}>
            <span className="gm-product"><img src={item.image} alt="" loading="lazy"/>{f.selected?.id===item.id&&<i aria-hidden="true">✓</i>}</span>
            <span><b>{item.name}</b><small>{f.analyzing.has(item.id)?'Identifying…':(chooseToFit?'Try on · ':'')+sourceLabel(item.origin)}</small></span>
          </button>)}</div>
          {f.selected?.origin&&<button className="gm-text gm-remove-reference" onClick={f.removeRef}>Remove selected reference</button>}
          {f.selected&&<div className="gm-dossier"><div className="gm-section-label">{sourceLabel(f.selected.origin)} · {f.selected.category}</div><h3>{f.selected.name}</h3><p>{f.selected.description}</p>
            {f.live&&f.selected.category==='Personal reference'&&!f.analyzing.has(f.selected.id)&&<button className="gm-text" onClick={()=>void f.identify(f.selected!)}>Identify photo with Gemini <Icon name="diagonal" size={13}/></button>}</div>}
        </aside>
        <section className="gm-mirror" aria-label="Fitting mirror">
          <div className="gm-tabs" aria-label="Mirror view">{topViews.map(([v,label])=><button key={v} aria-pressed={f.view===v} disabled={v!=='live'&&!f.current} onClick={()=>f.changeView(v)}>{v==='live'&&<i className={f.live?'gm-light on':'gm-light'}/>} {label}</button>)}</div>
          <div className="gm-frame" ref={stage} data-cursor-target="mirror">
            <div className={'gm-image-stage'+(rendered?' has-result':'')+(camera?' has-camera':'')} data-cursor-target="mirror-image">
              <div className={'gm-camera'+(rendered?' miniature':'')} hidden={rendered&&!camera}>
                <video ref={video} autoPlay playsInline muted aria-label="Your live camera preview" hidden={!camera} style={{transform:mirror.facingMode==='user'?'scaleX(-1)':undefined}}/>
                {!camera&&!rendered&&(session?<div className="gm-camera-off"><Icon name="cameraOff" size={29}/><span>{mirror.status==='requesting'?'Waiting for camera access':'Camera is off'}</span></div>:<img className="gm-standby" src={standby} alt="Studio portrait preview"/>)}
                {rendered&&camera&&<button className="gm-mini-label" onClick={()=>f.changeView('live')}><i/>Live camera</button>}
              </div>
              {rendered&&f.current&&<div key={f.current.id} className={'gm-generated '+(f.view==='wipe'?'is-wipe ':'')+(f.readyLook?.id===f.current.id?'gm-result-reveal':'')} data-look-id={f.current.id}>
                {f.view==='wipe'&&<img src={f.current.original} alt="Original camera still"/>}
                <LookPhoto look={f.current} decoded={f.readyLook?.id===f.current.id?f.readyLook.image:undefined} wipe={f.view==='wipe'?wipe:undefined}/>
                {f.view==='wipe'&&<><div className="gm-divider" style={{left:`${wipe}%`}}><span>‹ ›</span></div><input className="gm-wipe" type="range" min="0" max="100" value={wipe} onChange={e=>setWipe(Number(e.target.value))} aria-label="Before and after image divider"/><span className="gm-image-caption before">Before</span><span className="gm-image-caption after">Generated</span></>}
              </div>}
              <span className="gm-frame-tag">{rendered?'Generated still · captured '+clock(f.current!.time):f.live?(camera?(mirror.muted?'Sharing camera':'Sharing camera + mic'):(mirror.muted?'Sharing paused':'Sharing microphone')):session?'Connecting':'Studio preview'}</span>
              <button type="button" className="gm-expand" aria-label="Toggle full screen" onClick={()=>void fullscreen()}><Icon name="expand" size={16}/></button>
              {mirror.captions&&mirror.caption&&<div className="gm-captions" aria-live="off">{mirror.caption}</div>}
            </div>
            <div className="gm-controls"><span className="gm-signal"><i className={f.live?'gm-light on':'gm-light'}/>{stateLabel}<span className="gm-wave" aria-hidden="true">{[3,7,12,6,15,10,5,13,7,4].map((n,i)=><b key={i} style={{height:`${2+n*Math.min(1,mirror.level*2)}px`}}/>)}</span></span>
              <div>{session&&<><Control icon={mirror.muted?'micOff':'mic'} label={mirror.muted?'Unmute microphone':'Mute microphone'} pressed={!mirror.muted} onClick={mirror.toggleMute}/><Control icon={mirror.cameraOn?'camera':'cameraOff'} label={mirror.cameraOn?'Turn camera off':'Turn camera on'} pressed={mirror.cameraOn} onClick={mirror.toggleCamera}/>
                {mirror.canSwitchCamera&&<Control icon="switch" label="Switch camera" onClick={()=>void mirror.switchCamera()}/>}<Control icon="cc" label="Captions" pressed={mirror.captions} onClick={mirror.toggleCaptions}/><button className="gm-end" onClick={mirror.end}><Icon name="stop" size={12}/>End</button></>}</div>
            </div>
          </div>
          <div className="gm-actionbar" data-cursor-target="generate" data-generation-phase={f.job?.phase||'idle'}>
            <div><strong>{f.job?f.job.title:rendered?f.current!.name:f.selected?.name||'Choose a piece'}</strong><small>{f.job?(f.job.phase==='pending'?`Working · ${elapsed}s`:'Image ready'):rendered?`${f.current!.model} · ${(f.current!.latencyMs/1000).toFixed(1)}s`:'Try-on uses one fresh camera still.'}</small></div>
            {!session?<button className="gm-primary" onClick={begin}><Icon name="play" size={13}/>Start live session</button>:f.job?<button className="gm-outline" onClick={()=>f.cancel()}>Cancel generation</button>:<button className="gm-primary" disabled={!f.live||!camera||!f.selected||!mirror.generationToken} onClick={()=>void f.manual(()=>f.run('try_on','',f.selected))}><Icon name="spark" size={15}/>Try on</button>}
          </div>
          {(session||rendered)&&<div className="gm-look-tools">{session&&<button disabled={!f.live||!camera||!!f.job} onClick={()=>openEdit('live')}><Icon name="spark" size={14}/>Style a camera still</button>}
            {rendered&&f.current&&<><button disabled={!f.live||!!f.job} onClick={()=>openEdit('result')}><Icon name="edit" size={14}/>Refine this look</button><a download={'chroma-'+f.current.id+(f.current.image.startsWith('data:image/jpeg')?'.jpg':'.png')} href={f.current.image}><Icon name="download" size={14}/>Download image</a></>}</div>}
          {mirror.generationError&&<p className="gm-error" role="alert">{mirror.generationError}</p>}
          {mirror.error&&<p className="gm-error" role="alert">{mirror.error}</p>}
          {f.notice&&<p className="gm-notice" role="status">{f.notice}<button aria-label="Dismiss message" onClick={()=>f.setNotice('')}><Icon name="close" size={13}/></button></p>}
          <form className="gm-brief" data-cursor-target="brief" onSubmit={e=>{e.preventDefault();if(brief.trim()&&f.live){mirror.requestGenerative(brief.trim());setBrief('');}}}>
            <label htmlFor="gm-brief" className="gm-section-label"><Icon name="audio" size={13}/>Talk to your stylist</label>
            <div><input id="gm-brief" placeholder={f.live?'Ask aloud, or type a styling request…':'Start a session to speak with your stylist'} value={brief} maxLength={360} onChange={e=>setBrief(e.target.value)} disabled={!f.live}/><button aria-label="Send styling request" disabled={!f.live||!brief.trim()}><Icon name="arrow" size={17}/></button></div>
          </form>
        </section>
        <aside className="gm-side" aria-label="Styling consultation">
          <section><div className="gm-section-label"><Icon name="compare" size={13}/>Look memory</div><h2>Lookbook</h2>
            <div className="gm-slots">{(['A','B'] as const).map(slot=>{const look=slot==='A'?A:B;return <div key={slot} data-cursor-target={'slot-'+slot}>
              <button type="button" className={'gm-slot'+(look?' filled':'')} aria-label={'View look '+slot} disabled={!look} onClick={()=>look&&f.activate(look)}>{look?<img alt={'Saved look '+slot} src={look.image}/>:<Icon name="plus" size={18}/>}<b>Look {slot}</b></button>
              <button className="gm-save" disabled={!f.current} onClick={()=>f.save(slot)}>{look?'Replace':'Save as'} {slot}</button></div>;})}</div>
            <button className="gm-outline gm-compare" data-cursor-target="compare" disabled={!f.live||!A||!B||A.id===B.id||mirror.comparisonPending||comparisonRequested} onClick={()=>{setComparisonRequested(true);f.compare();}}><Icon name="compare" size={15}/>{mirror.comparisonPending||comparisonRequested?'Comparing…':'Compare A and B'}</button>
            {f.comparisonMatchesSlots&&mirror.recommendation&&<div className="gm-recommendation"><span>{mirror.source||'Stylist recommendation'}{mirror.confidence!=null?' · '+Math.round(mirror.confidence*100)+'%'+(mirror.evaluatedChoice?' for '+mirror.evaluatedChoice:''):''}</span><p>{mirror.recommendation}</p></div>}
            {f.comparisonMatchesSlots&&mirror.palette.length>0&&<div className="gm-swatches" aria-label="Suggested palette">{mirror.palette.map((c,i)=><span key={c.hex+i} title={c.name+' '+c.hex}><i style={{backgroundColor:/^#[a-f0-9]{6}$/i.test(c.hex)?c.hex:undefined}}/><b>{c.name}</b><small>{c.hex}</small></span>)}<em>{mirror.lighting||'Approximate camera colors'}</em></div>}
          </section>
          <section><div className="gm-section-label"><Icon name="audio" size={13}/>Live consultation</div><h2>Styling team</h2><RoleActivity events={f.activity}/>
            {f.planPalette.length>0&&<div className="gm-swatches" aria-label="Stylist's proposed palette">{f.planPalette.map((c,i)=><span key={c.hex+i}><i style={{backgroundColor:/^#[a-f0-9]{6}$/i.test(c.hex)?c.hex:undefined}}/><b>{c.name}</b><small>{c.hex}</small></span>)}</div>}</section>
          <section data-cursor-target="history"><div className="gm-section-label"><Icon name="stack" size={13}/>This session</div><div className="gm-row"><h2>Look history</h2>{f.history.length>0&&<button className="gm-text" onClick={()=>setModal('clear')}>Clear</button>}</div>
            {f.history.length?<div className="gm-history">{f.history.map(l=><button key={l.id} data-history-id={l.id} aria-label={'Open '+l.name+' at '+clock(l.time)} onClick={()=>f.activate(l)}><img src={l.image} alt=""/><span><b>{l.name}</b><small>{clock(l.time)}</small></span></button>)}</div>:<p className="gm-empty">Generated looks will appear here.</p>}
          </section>
        </aside>
      </div>
      <footer className="gm-footer"><span>Generated styling previews approximate fabric, fit and color.</span><button onClick={()=>{setOccasion(mirror.occasion);setModal('occasion');}} disabled={!f.live}>{mirror.occasion||'Set occasion'} <Icon name="edit" size={12}/></button></footer>
    </main>
    <ActionCursor trip={f.trip} complete={f.complete}/>
    {modal==='start'&&<StudioDialog title="Start your fitting session" onClose={()=>setModal(null)}><p>Chroma sends microphone audio and camera frames to Google so Gemini can see and speak with you. With the camera on, tapping a wardrobe piece marked Try on sends one fresh still and that garment to Google’s image service.</p>
      <label className="gm-check"><input type="checkbox" checked={handsFree} onChange={e=>setHandsFree(e.target.checked)}/>Allow hands-free snapshots when I ask to capture or try on a look.</label>
      <p className="gm-small">Google processes the selected images. Chroma keeps your lookbook in this tab. Refreshing clears it. You can pause the camera or microphone at any time.</p><button className="gm-primary" onClick={()=>void start()}>Continue to camera <Icon name="arrow"/></button></StudioDialog>}
    {modal==='guide'&&<StudioDialog title="Your fitting session" onClose={()=>setModal(null)}><ol className="gm-guide"><li><strong>Choose a reference.</strong> Use a wardrobe piece, upload a garment photo or describe one to Gemini.</li><li><strong>Try it on.</strong> Face the camera and tap Try on. Compare your fresh still and the generated look with the divider.</li><li><strong>Talk through a change.</strong> Ask your stylist to refine a look or compare two saved versions for your occasion.</li></ol><a className="gm-text" href="/?room=live&studio=3d">Open the 3D fitting studio <Icon name="diagonal" size={14}/></a></StudioDialog>}
    {modal==='edit'&&<StudioDialog title={editBase==='live'?'Style a camera still':'Refine this look'} onClose={()=>setModal(null)}><form onSubmit={e=>{e.preventDefault();setModal(null);void f.manual(()=>f.run('edit',edit,withReference?f.selected:undefined,editBase==='result'?f.current:null));}}>
      <p className="gm-small">{editBase==='live'?'Send one fresh camera frame to Gemini to style an outfit, accessory or several pieces together.':'Edit the selected generated image. The before view keeps the original camera capture.'}</p>
      <label className="gm-field">What would you change?<textarea autoFocus rows={3} value={edit} onChange={e=>setEdit(e.target.value)} maxLength={600} placeholder={editBase==='live'?'Add a pearl necklace and a cropped jacket for dinner':'Keep the silhouette and make the jacket forest green'}/></label>
      {f.selected&&<label className="gm-check"><input type="checkbox" checked={withReference} onChange={e=>setWithReference(e.target.checked)}/>Include {f.selected.name} as a visual reference.</label>}
      <button className="gm-primary" disabled={!edit.trim()||!f.live||!!f.job||(editBase==='live'&&!camera)}>{editBase==='live'?'Capture and generate':'Generate refinement'} <Icon name="arrow"/></button></form></StudioDialog>}
    {modal==='clear'&&<StudioDialog title="Clear this lookbook?" onClose={()=>setModal(null)}><p>This clears generated looks and both saved slots from this tab.</p><button className="gm-primary" onClick={()=>{f.clear();mirror.clearLooks();setModal(null);}}>Clear look history</button></StudioDialog>}
    {modal==='occasion'&&<StudioDialog title="Set the occasion" onClose={()=>setModal(null)}><form onSubmit={e=>{e.preventDefault();mirror.setOccasion(occasion);setModal(null);}}><label className="gm-field">Occasion<input value={occasion} maxLength={160} onChange={e=>setOccasion(e.target.value)} placeholder="Formal dinner"/></label><button className="gm-primary">Save occasion</button></form></StudioDialog>}
    {f.prompt&&<StudioDialog title={f.prompt.title} onClose={()=>f.answer(false)}><p>{f.prompt.message}</p><div className="gm-dialog-buttons"><button className="gm-outline" onClick={()=>f.answer(false)}>Decline</button><button className="gm-primary" onClick={()=>f.answer(true)}>{f.prompt.allow}</button></div></StudioDialog>}
    {f.uploadOpen&&<ReferencePicker live={f.live} cameraOn={camera} busy={!!f.job} onClose={f.closeUpload} capture={f.snap} onAdd={f.addPhoto}
      onDescribe={text=>f.run('reference',text)}/>}
  </div>;
}
