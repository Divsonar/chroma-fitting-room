import { lazy, Suspense, useEffect, useRef, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import useMirror from '../live/useMirror';
import useStudio from '../studio/useStudio';
import { itemById, type CatalogItem, type Role } from '../studio/contracts';
import { getFrame } from '../live/media';
import { GarmentImport, AppearanceEditor } from './GarmentImport';
import { Aperture, Icon } from './Icons';
import { Pointer, RoleLine, StudioCursor, studioRoles } from './StudioRoles';
import { Wardrobe } from './Wardrobe';
import './mirror.css';

type LayerProps = ComponentProps<typeof import('../ar/ArLayer').default>;
function UnavailableLayer({onTracking,onSnapshot}:LayerProps) {
  useEffect(()=>{onTracking({face:false,torso:false,status:'unavailable'});onSnapshot(null);},[onTracking,onSnapshot]);
  return null;
}
const ArLayer = lazy<ComponentType<LayerProps>>(()=>import('../ar/ArLayer').catch(()=>({default:UnavailableLayer})));
const WearableView = lazy(()=>import('./WearableView'));

const studioStudy = new URL('./assets/ar-wearer.webp', import.meta.url).href;
const studioPalette = [
  { name: 'Ink', hex: '#23232F' }, { name: 'Charcoal', hex: '#43444D' },
  { name: 'Taupe', hex: '#59514F' }, { name: 'Pewter', hex: '#9EA4A8' },
];
const prompts = [
  'Style me for a relaxed gallery opening.',
  'Add this shirt to my wardrobe.',
  'Actually, I’m going to a formal dinner.',
];
const statusText = {
  idle: 'On standby', requesting: 'Waiting for permission', connecting: 'Connecting to Gemini',
  listening: 'Listening', speaking: 'Chroma is speaking', reconnecting: 'Reconnecting',
  ended: 'Session ended', error: 'Session unavailable',
};
type Slot = 'A' | 'B';
type ModalName = 'consent' | 'guide' | 'clear' | 'occasion' | 'import' | 'inspect' | 'appearance' | null;

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={ref} className="ch-dialog" aria-labelledby="ch-dialog-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) {
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
    } }}>
    <div className="dialog-top"><Aperture size={32}/><button aria-label="Close dialog" onClick={onClose} className="icon-control"><Icon name="close"/></button></div>
    <h2 id="ch-dialog-title">{title}</h2>{children}
  </dialog>;
}

function Waveform({ level }: { level: number }) {
  const amplitudes = [3, 6, 10, 5, 13, 17, 7, 11, 18, 9, 13, 6, 11, 16, 8, 5, 9, 5, 3];
  return <span className="waveform" aria-hidden="true">{amplitudes.map((amp, index) =>
    <i key={index} style={{height: (2 + amp * Math.min(1, Math.max(0, level) * 2)) + 'px'}}/>
  )}</span>;
}

function IconButton({ name, label, onClick, pressed, disabled }: { name: string; label: string; onClick: () => void; pressed?: boolean; disabled?: boolean }) {
  return <button type="button" className="icon-control" onClick={onClick} disabled={disabled}
    aria-label={label} aria-pressed={pressed} title={label}><Icon name={name} size={18}/></button>;
}

function Swatches({colors}:{colors:{name:string;hex:string}[]}) {
  return <div className="palette">{colors.map((color,index)=><div className="color-chip" key={color.hex+index}>
    <span style={{backgroundColor:/^#[0-9a-f]{6}$/i.test(color.hex)?color.hex:'transparent'}}/><strong>{color.name}</strong><small>{color.hex.toUpperCase()}</small>
  </div>)}</div>;
}

export default function Mirror() {
  const mirror = useMirror();
  const studio = useStudio(mirror);
  const { status, looks, stream } = mirror;
  const live = status === 'listening' || status === 'speaking';
  const inSession = live || status === 'connecting' || status === 'requesting' || status === 'reconnecting';
  const hasVideo = !!stream && mirror.cameraOn && inSession;
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [modal, setModal] = useState<ModalName>(null);
  const [detailId,setDetailId] = useState('');
  const detail = itemById.get(detailId);
  const pendingImport = useRef(false);
  const previewed = useRef(new WeakSet<CatalogItem>());
  const [voiceCapture, setVoiceCapture] = useState(false);
  const [notice, setNotice] = useState('');
  const [promptIndex, setPromptIndex] = useState(0);
  const [occasionInput, setOccasionInput] = useState('');
  const [brief,setBrief] = useState('');
  const [sentBrief,setSentBrief] = useState('');
  const [full, setFull] = useState(false);
  const count = Number(!!looks.A) + Number(!!looks.B);
  const fromStudio = studio.palette.length > 0 && !mirror.palette.length;
  const palette = fromStudio ? studio.palette : mirror.palette.length ? mirror.palette : inSession ? [] : studioPalette;
  const editorial = !fromStudio && !mirror.palette.length && !inSession;
  const recentActivity = studio.activity.slice(-5).reverse();
  const latestPalette=studio.activity.slice().reverse().find(a=>a.kind==='palette');
  const paletteSource = fromStudio ? latestPalette?.source || 'Gemini Live' : mirror.paletteSource ?? 'Gemini Live';
  const party = ['hue','form','muse'] as Role[];
  const fitState=studio.tracking.status === 'unavailable' ? 'Tracking unavailable. Physical styling is available.' : studio.tracking.status === 'loading' ? 'Starting local tracking…' : !mirror.cameraOn ? 'Camera paused' : studio.tracking.face && studio.tracking.torso ? 'Face and shoulders tracked' : studio.tracking.face ? 'Face tracked · show shoulders for clothing' : studio.tracking.torso ? 'Shoulders tracked · face the camera for eyewear' : 'Center your face and shoulders';

  useEffect(() => {
    const element = video.current!;
    element.srcObject = stream;
    if (stream) void element.play().catch(() => {});
    return () => { element.srcObject = null; };
  }, [stream]);
  useEffect(() => {
    const update = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timeout);
  }, [notice]);

  useEffect(()=>{
    void import('../ar/wardrobe3d').then(m=>m.preloadDemoWardrobe()).catch(()=>{});
    const report=(event:Event)=>setNotice((event as CustomEvent<string>).detail || 'This model could not be displayed.');
    window.addEventListener('chroma:ar-model-error',report);
    return ()=>window.removeEventListener('chroma:ar-model-error',report);
  },[]);
  useEffect(()=>{
    for(const item of studio.imports){
      if(item.previewUrl || previewed.current.has(item)) continue;
      previewed.current.add(item);
      void import('./modelPreview').then(module=>module.renderThumbnail(item)).then(url=>{
        if(url) studio.setImportPreview(item.id,item,url);
      }).catch(()=>{});
    }
  },[studio.imports,studio.setImportPreview]);
  useEffect(()=>{
    if(pendingImport.current && live){pendingImport.current=false;setModal('import');}
    if(status==='error'||status==='ended') pendingImport.current=false;
  },[live,status]);
  function begin() {
    setVoiceCapture(false);
    setNotice('');
    setModal('consent');
  }
  function start() {
    setModal(null);
    void mirror.start({voiceCapture}).catch(() => setNotice('The session could not start. Check camera and microphone access and try again.'));
  }
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (stage.current?.requestFullscreen) await stage.current.requestFullscreen();
      else setNotice('Full-screen mode is unavailable in this browser.');
    } catch { setNotice('Full-screen mode is unavailable in this browser.'); }
  }
  function save() {
    setNotice(mirror.saveLooks() ? 'Looks saved on this device.' : 'Your browser could not save these looks.');
  }
  function openOccasion() {
    setOccasionInput(mirror.occasion);
    setModal('occasion');
  }
  function submitBrief(e: React.FormEvent) {
    e.preventDefault();
    const next=brief.trim();
    if (!next || !live || studio.paused) return;
    studio.request(next); setSentBrief(next); setBrief('');
  }
  const stateLabel = live && mirror.muted && status === 'listening' ? 'Microphone muted' : statusText[status];
  const transmission = !live ? (inSession ? 'Connecting' : 'Camera off')
    : mirror.cameraOn ? (mirror.muted ? 'Sharing camera' : 'Sharing camera + mic') : mirror.muted ? 'Sharing paused' : 'Sharing mic only';

  return <div className="chroma" data-studio-live={live} data-studio-revision={studio.revision}>
    <header className="masthead"><div className="mast-inner">
      <a className="wordmark" href="/" aria-label="Chroma home"><Aperture size={33}/>CHROMA</a>
      <nav aria-label="Studio navigation"><a className="nav-current" href="#fitting-room" aria-current="page"><span/>Fitting room</a>
        <button onClick={() => setModal('guide')}>Session guide <Icon name="diagonal" size={13}/></button></nav>
    </div></header>
    <main id="fitting-room">
      <div className="intro"><div><div className="eyebrow intro-label"><i/>Live 3D fitting room</div>
        <h1>The styling <em>studio.</em></h1></div>
        <div className="intro-note"><Icon name="audio" size={18}/><span>Powered by <strong>Gemini Live</strong></span></div>
      </div>
      <div className="workbench">
        <Wardrobe outfit={studio.outfit} live={live} apply={studio.applyItem} remove={studio.removeItem} adjust={studio.adjustItem} activeId={studio.activeAction?.action.itemId}
          imports={studio.imports} onInspect={item=>{setDetailId(item.id);setModal('inspect');}} onImport={()=>{
            if(live)setModal('import');else {pendingImport.current=true;if(!inSession)begin();}
          }}/>
        <div className="mirror-column">
          <div className="team-strip"><div className="team-members" aria-label="Styling roles">{party.map(role=><RoleLine key={role} role={role}/>)}</div>
            <div className="direction-tools"><button type="button" aria-label={studio.paused?'Resume agents':'Pause agents'} aria-pressed={studio.paused} onClick={studio.togglePause} disabled={!live}><Icon name={studio.paused?'play':'pause'} size={13}/>{studio.paused?'Resume':'Pause'}</button>
            <button type="button" aria-label="Undo last change" title="Undo last change" onClick={studio.undo} disabled={!live||!studio.canUndo}><Icon name="undo" size={15}/><span>Undo</span></button></div></div>
          <div ref={stage} className={'mirror-frame' + (full ? ' is-full' : '')}>
            <section className="stage" aria-label="Fitting room mirror">
              {!inSession && <img className="studio-image" src={studioStudy} alt="Synthetic studio portrait of a woman in a charcoal top" fetchPriority="high"/>}
              <video ref={video} playsInline muted autoPlay aria-label="Your live camera preview"
                className={'camera-view' + (hasVideo ? ' visible' : '') + (mirror.facingMode === 'user' ? ' reflected' : '')}/>
              {hasVideo && <Suspense fallback={null}><ArLayer video={video} active={hasVideo && live} mirrored={mirror.facingMode==='user'} outfit={studio.outfit} onTracking={studio.setTracking} onSnapshot={studio.registerSnapshot}/></Suspense>}
              {!inSession && <div aria-hidden="true" className="image-shade"/>}
              <div className="stage-top"><span className={'transmission' + (live && (mirror.cameraOn || !mirror.muted) ? ' transmitting' : '')}><i/>{transmission}</span>
                {document.fullscreenEnabled && <button type="button" onClick={() => void toggleFullscreen()} className="full-control" title={full ? 'Exit full screen' : 'Full screen'} aria-label={full ? 'Exit full screen' : 'Full screen'}><Icon name="expand" size={17}/></button>}
              </div>
              {!inSession ? <div className="welcome">
                <span className="photo-label"><span/>Synthetic studio preview</span>
                <h2>Find what feels<br/><em>like you.</em></h2>
                <button type="button" className="start-button" onClick={begin}><Icon name="audio" size={18}/>Start live session<Icon name="arrow" size={17}/></button>
              </div> : (!hasVideo && <div className="camera-paused"><Aperture size={45}/><p>{live ? 'Your camera is paused' : stateLabel}</p></div>)}
              {inSession && mirror.captions && mirror.caption && <div className="caption">{mirror.caption}</div>}
              {live && <span className="tracking-tag" data-tracking-status={studio.tracking.status}><i className={studio.tracking.face||studio.tracking.torso?'tracking-good':''}/>{fitState}</span>}
            </section>
            <div className="control-bar"><div className="session-state" role="status"><span className={'status-dot' + (live ? ' active' : '')}/>{stateLabel}</div>
              {inSession && <Waveform level={mirror.level}/>}
              <div className="media-controls">
                <IconButton name={mirror.muted || !inSession ? 'micOff' : 'mic'} label={mirror.muted ? 'Unmute microphone' : 'Mute microphone'} pressed={!mirror.muted && live} disabled={!live} onClick={mirror.toggleMute}/>
                <IconButton name={hasVideo ? 'camera' : 'cameraOff'} label={hasVideo ? 'Turn camera off' : 'Turn camera on'} pressed={hasVideo} disabled={!live} onClick={mirror.toggleCamera}/>
                <IconButton name="cc" label={mirror.captions ? 'Hide captions' : 'Show captions'} pressed={mirror.captions} onClick={mirror.toggleCaptions}/>
                {mirror.canSwitchCamera && live && <IconButton name="switch" label="Switch camera" onClick={mirror.switchCamera}/>}
                {inSession && <button className="end-button" type="button" onClick={mirror.end}><Icon name="stop" size={14}/> End</button>}
              </div>
            </div>
          </div>
          {mirror.error && <p className="session-error" role="alert">{mirror.error}</p>}
          <form onSubmit={submitBrief} className="objective-form" data-objective><label className="eyebrow" htmlFor="style-objective"><Icon name="edit" size={13}/>Style objective</label>
            <div><input id="style-objective" maxLength={160} value={brief} onChange={e=>setBrief(e.target.value)} placeholder="What are you dressing for?" autoComplete="off"/>
            <button type="submit" disabled={!live||studio.paused||!brief.trim()} aria-label="Style this look"><Icon name="arrow" size={17}/></button></div></form>
          <div className="prompt-strip"><span className="prompt-icon"><Icon name="audio" size={19}/></span>
            <div><span className="eyebrow">{sentBrief?'Your brief':'Try saying'}</span><p>“{sentBrief || prompts[promptIndex]}”</p></div>
            <button type="button" onClick={() => {setSentBrief('');setPromptIndex((promptIndex + 1) % prompts.length);}} className="next-prompt" title="Next suggestion" aria-label="Next suggestion"><Icon name="arrow" size={17}/></button>
          </div>
          <p className="local-note"><Icon name="lock" size={12}/>Virtual fit is approximate. Face and shoulder tracking runs on this device.</p>
        </div>
        <aside className={'notes'+(mirror.choice?' has-comparison':'')} aria-label="Styling notes">
          <section className="look-section"><div className="section-eyebrow"><span className="eyebrow"><Icon name="stack" size={14}/>Look memory</span><span className="count">{count} / 2</span></div>
            <h2>Lookbook</h2><p className="section-description">Keep two looks side by side.</p>
            <div className="look-grid">{(['A','B'] as Slot[]).map(slot => <button key={slot} type="button"
              title={live ? (looks[slot] ? 'Replace look ' : 'Capture look ') + slot : 'Start a live session to capture looks'}
              aria-label={(looks[slot] ? 'Replace look ' : 'Capture look ') + slot} disabled={!live || !hasVideo} onClick={() => mirror.capture(slot)}
              className={'look-slot' + (looks[slot] ? ' filled' : '')}>
              {looks[slot] && <img src={looks[slot].image} alt={looks[slot].label || 'Captured look ' + slot}/>}
              <span className="slot-label">Look {slot}</span>{looks[slot] && <span className="look-mode">{looks[slot].mode==='composite'?'Virtual outfit':'Camera photo'}</span>}<span className="slot-plus"><Icon name="plus" size={18}/></span>
            </button>)}</div>
            {count > 0 && <div className="look-actions"><button type="button" className="small-button" disabled={!live || count < 2 || mirror.comparisonPending} onClick={mirror.compare}><Icon name="compare" size={14}/>{mirror.comparisonPending ? 'Comparing…' : 'Compare'}</button>
              <button type="button" className="text-action" onClick={save}><Icon name="save" size={14}/>Save</button>
              <button type="button" className="text-action" onClick={() => setModal('clear')}>Clear</button></div>}
          </section>
          <section className="palette-section" data-studio-palette><div className="section-eyebrow"><span className="eyebrow"><Icon name="light" size={14}/>Color notes</span>
            {(editorial || palette.length > 0) && <span className="sample-tag">{editorial ? 'Studio sample' : paletteSource}</span>}</div>
            <h2>{fromStudio?'Wardrobe palette':editorial?'Your palette':'Stylist palette'}</h2>
            {palette.length ? <><Swatches colors={palette}/><p className="palette-context">{editorial ? 'Colors from the studio preview. Your own palette appears during a session.' : fromStudio ? 'Catalog colors for the virtual outfit.' : 'Approximate colors in the current light. ' + mirror.lighting}</p></>
              : <p className="section-description">{mirror.lighting || 'Show your outfit and ask which colors work together.'}</p>}
            {!!studio.palette.length && !fromStudio && <details className="wardrobe-palette"><summary>Wardrobe palette <span>{latestPalette?.source || 'Gemini Live'}</span></summary><Swatches colors={studio.palette}/><p className="palette-context">Catalog colors for the virtual outfit.</p></details>}
          </section>
          <section className="activity-section"><div className="section-eyebrow"><span className="eyebrow"><Icon name="activity" size={14}/>Studio activity</span>{studio.paused && <span className="sample-tag">Paused</span>}</div>
            <h2>In the studio</h2>
            {studio.activity.length ? <ol className="activity-log" aria-live="polite">{recentActivity.map((entry,i)=>{
              const role=studioRoles[entry.role]; const item=entry.itemId && itemById.get(entry.itemId);
              return <li key={i} data-role-event={entry.role} data-event-kind={entry.kind}><span className="log-pointer" style={{color:role.color}}><Pointer size={15}/></span>
                <div><strong style={{color:role.color}}>{role.name}</strong><span className="event-action">{({apply:'Applied',adjust:'Adjusted',remove:'Removed',propose:'Proposed',palette:'Palette'} as Record<string,string>)[entry.kind] || entry.kind}{item?' · '+item.name:''}</span>
                <p>{entry.rationale}</p>{entry.source && <small>{entry.source}{typeof entry.confidence==='number'?` · ${Math.round(entry.confidence*100)}% confidence`:''}</small>}
                {item && entry.kind==='propose' && studio.outfit[item.slot]?.itemId!==item.id && <button type="button" className="text-action" disabled={!live} onClick={()=>studio.applyItem(item.id)}>Try this item <Icon name="arrow" size={12}/></button>}</div></li>;
            })}</ol>:<p className="section-description">Your team’s choices appear here during a session.</p>}
            {studio.notice && <p className="agent-notice" role="status">{studio.notice}</p>}
          </section>
          <section className="stylist-section"><div className="section-eyebrow"><span className="eyebrow"><Icon name="spark" size={15}/>Stylist’s note</span>
            {live && <button className="text-action" type="button" onClick={openOccasion}><Icon name="edit" size={13}/>Occasion</button>}</div>
            {mirror.occasion && <p className="occasion">For {mirror.occasion}</p>}
            <p className={'stylist-note' + (mirror.recommendation ? ' has-note' : '')}>{mirror.recommendation || 'Your stylist’s observations will appear here as you explore.'}</p>
            {mirror.choice && <p className="choice">{mirror.choice === 'insufficient' ? 'More detail needed' : mirror.choice === 'both' ? 'Both looks work' : 'Recommended · Look ' + mirror.choice}</p>}
            {mirror.source === 'Gemini Live' && mirror.choice && <p className="confidence">Gemini Live</p>}
            {mirror.source === 'Gemini Decisions' && mirror.confidence !== null && Number.isFinite(mirror.confidence) && <p className="confidence">Gemini Decisions · {Math.round(mirror.confidence * 100)}% confidence{mirror.evaluatedChoice ? ' for ' + mirror.evaluatedChoice : ''}</p>}
          </section>
        </aside>
      </div>
      <footer className="studio-footer"><span><Icon name="lock" size={13}/>Camera and mic start with your permission.</span><span>CHROMA <span className="footer-divider">/</span> FITTING STUDIO</span></footer>
    </main>
    {studio.activeAction && !studio.paused && live && <StudioCursor key={studio.activeAction.planId+'-'+studio.activeAction.index} ticket={studio.activeAction} finish={studio.finishAction}/>}
    {notice && <p className="toast" role="status">{notice}</p>}
    {modal === 'import' && <Modal title="Import a garment" onClose={()=>setModal(null)}>
      <GarmentImport live={live} cameraOn={hasVideo} capture={()=>getFrame(video.current)} photo={studio.importPhoto} model={studio.importGlb} onDone={()=>{setModal(null);setNotice('Garment added to your wardrobe.');}}/>
    </Modal>}
    {modal === 'inspect' && detail && <Modal title={detail.name} onClose={()=>setModal(null)}>
      <div className="model-provenance"><Icon name="cube" size={15}/>{detail.origin==='photo'?'Photo import · fitted template':detail.origin==='glb'?'Imported 3D model':'Demo Wardrobe · original 3D model'}</div>
      <Suspense fallback={<p role="status">Opening 3D model…</p>}><WearableView item={detail}/></Suspense>
      <p>{detail.material} · {detail.color}{detail.origin==='photo'?' · '+detail.pattern:''}</p>
      {detail.origin==='photo'&&live&&<button type="button" className="secondary-action" onClick={()=>setModal('appearance')}>Edit appearance</button>}
      {live&&<button type="button" className="primary-action" onClick={()=>{studio.applyItem(detail.id);setModal(null);}}>Try on <Icon name="arrow" size={15}/></button>}
    </Modal>}
    {modal === 'appearance' && detail && <Modal title="Edit appearance" onClose={()=>setModal(null)}>
      <AppearanceEditor item={detail} save={studio.editImport} onDone={()=>{setModal(null);setNotice('Garment updated.');}}/>
    </Modal>}
    {modal === 'consent' && <Modal title="Step into the mirror." onClose={() => {pendingImport.current=false;setModal(null);}}>
      <p>Chroma sends your microphone audio and sampled camera frames to Google’s Gemini Live so your stylist can see your outfit and speak with you. Face and shoulder tracking runs locally. Your landmarks stay on this device.</p>
      <p>Garment photos you import and displayed A/B looks go to Gemini. Chroma keeps session media in memory. Imported 3D files stay in this browser. Save keeps snapshots on this device.</p>
      <label className="consent-check"><input type="checkbox" checked={voiceCapture} onChange={e => setVoiceCapture(e.target.checked)}/>
        <span><strong>Hands-free snapshots</strong>Let Chroma capture a look when I ask aloud. Otherwise, ask me to confirm each voice request.</span></label>
      <button className="primary-action" onClick={start}><Icon name="camera"/>Continue to camera &amp; mic <Icon name="arrow"/></button>
    </Modal>}
    {modal === 'guide' && <Modal title="Session guide" onClose={() => setModal(null)}>
      <dl className="guide"><dt>Frame your face and shoulders</dt><dd>Start a live session and allow the camera and microphone. Face the camera in even light. Step back until both shoulders are visible to try tops and jackets.</dd>
      <dt>Direct your styling team</dt><dd>Try “Ask Hue and Form to dress me for a gallery opening.” Their labeled cursors carry wardrobe pieces to your mirror. Ask Muse to change a piece, or pause the team and adjust its fit yourself. Undo restores the previous look.</dd>
      <dt>Bring your own garment</dt><dd>Hold one garment in view and say “Add this shirt to my wardrobe.” Or use Import garment for a photo or a compatible GLB. Photo imports borrow the shape of a prebuilt model. Turn or raise your arms to see the fitted preview move.</dd>
      <dt>Keep two looks</dt><dd>Say “Remember this as option A,” change your outfit, then capture B. You can also tap the look slots. Ask which suits your occasion, interrupt to change the brief, and use Save to keep the snapshots on this device.</dd></dl>
      <button className="primary-action" onClick={() => setModal(null)}>Back to fitting room <Icon name="arrow"/></button>
    </Modal>}
    {modal === 'clear' && <Modal title="Clear your looks?" onClose={() => setModal(null)}><p>This removes both looks from the session and any copies saved by Chroma on this device.</p>
      <div className="dialog-actions"><button className="secondary-action" onClick={() => setModal(null)}>Keep looks</button><button className="primary-action" onClick={() => { mirror.clearLooks(); setModal(null); }}>Clear looks</button></div>
    </Modal>}
    {modal === 'occasion' && <Modal title="Dress for the occasion." onClose={() => setModal(null)}>
      <form onSubmit={e => { e.preventDefault(); if (occasionInput.trim()) mirror.setOccasion(occasionInput.trim()); setModal(null); }}><label className="field-label" htmlFor="occasion">Your occasion or styling goal</label>
      <input className="occasion-input" id="occasion" value={occasionInput} onChange={e => setOccasionInput(e.target.value)} placeholder="A formal dinner" maxLength={160} required autoComplete="off"/>
      <button className="primary-action" disabled={!occasionInput.trim()}>Update occasion <Icon name="arrow"/></button></form>
    </Modal>}
    {mirror.pendingCapture && !modal && <Modal title={'Remember look ' + mirror.pendingCapture + '?'} onClose={mirror.declineCapture}>
      <p>Capture the current camera view, including any visible virtual pieces, as look {mirror.pendingCapture} for this comparison.</p>
      <div className="dialog-actions"><button className="secondary-action" onClick={mirror.declineCapture}>Skip</button><button className="primary-action" onClick={mirror.confirmCapture}>Capture look {mirror.pendingCapture}</button></div>
    </Modal>}
  </div>;
}
