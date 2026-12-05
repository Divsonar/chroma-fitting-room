import {useEffect, useRef, useState, type FormEvent} from 'react';
import {Icon} from '../ui/Icons';
import {uploadPhoto} from './photos';
import {StudioDialog} from './StudioDetails';

type Props={
  live:boolean;cameraOn:boolean;busy:boolean;onClose:()=>void;
  onAdd:(image:string,name:string,origin:'upload'|'camera',share:boolean)=>void;
  onDescribe:(text:string)=>Promise<{ok:boolean;message:string}>;capture:()=>string;
};
export function ReferencePicker({live,cameraOn,busy,onClose,onAdd,onDescribe,capture}:Props){
  const [tab,setTab]=useState<'upload'|'camera'|'describe'>('upload');
  const [photo,setPhoto]=useState(''),[name,setName]=useState(''),[description,setDescription]=useState('');
  const [error,setError]=useState(''),[reading,setReading]=useState(false),[share,setShare]=useState(true);
  const file=useRef<HTMLInputElement>(null),version=useRef(0);
  useEffect(()=>()=>{version.current++;},[]);
  function switchTab(v:typeof tab){version.current++;setReading(false);setPhoto('');setName('');setError('');setTab(v);}
  async function read(chosen?:File){
    if(!chosen)return;
    const id=++version.current;setReading(true);setError('');
    try{
      const image=await uploadPhoto(chosen);
      if(id===version.current){setPhoto(image);setName(chosen.name.replace(/\.[^.]+$/,'').replace(/[-_]+/g,' ').slice(0,52));}
    }catch(e){if(id===version.current)setError(e instanceof Error?e.message:'Unable to read the image.');}
    finally{if(id===version.current)setReading(false);}
  }
  async function submit(e:FormEvent){
    e.preventDefault();
    if(tab==='describe'){
      setError('');const result=await onDescribe(description.trim());
      if(result.ok)onClose();else setError(result.message);return;
    }
    if(photo)onAdd(photo,name.trim()||'My garment',tab==='camera'?'camera':'upload',live&&share);
  }
  return <StudioDialog title="Add a garment" onClose={onClose}>
    <div className="gm-switcher" aria-label="Reference source">{(['upload','camera','describe'] as const).map((v,i)=><button key={v} aria-pressed={tab===v} onClick={()=>switchTab(v)}>{['Upload','Camera','Describe'][i]}</button>)}</div>
    <form onSubmit={e=>{void submit(e);}}>
      {tab==='describe'?<>
        <label className="gm-field">Describe the garment<textarea value={description} onChange={e=>setDescription(e.target.value)} maxLength={600} placeholder="A cropped ivory jacket with a round collar and pearl buttons" rows={4}/></label>
        <p className="gm-small">Gemini creates a reference image from your description. You can also describe a garment aloud during a session.</p>
        <button className="gm-primary" disabled={!live||busy||!description.trim()}><Icon name="spark"/>{busy?'Generating…':'Generate reference'}</button>
      </>:<>
        <p className="gm-small">{tab==='upload'?'Choose a clear photo of one garment.':'Hold one garment in view, then capture a still.'}</p>
        {photo?<div className="gm-ref-preview"><img src={photo} alt="Selected garment reference"/></div>:
          <button type="button" className="gm-filebox" disabled={tab==='camera'&&(!live||!cameraOn)} onClick={()=>{
            if(tab==='upload'){file.current?.click();return;}
            try{setPhoto(capture());setName('Camera garment');setError('');}catch(e){setError(e instanceof Error?e.message:'Camera unavailable.');}
          }}><Icon name={tab==='upload'?'upload':'camera'} size={27}/><strong>{reading?'Preparing photo…':tab==='upload'?'Choose garment photo':'Capture garment'}</strong>
            <small>{tab==='upload'?'JPEG, PNG or WebP · 12 MB maximum':'Uses the current live camera'}</small></button>}
        <input ref={file} type="file" aria-label="Garment photo" accept="image/jpeg,image/png,image/webp" className="gm-sr" onChange={e=>{void read(e.target.files?.[0]);e.target.value='';}}/>
        {photo&&<label className="gm-field">Wardrobe name<input maxLength={52} value={name} onChange={e=>setName(e.target.value)}/></label>}
        {live&&photo&&<label className="gm-check"><input type="checkbox" checked={share} onChange={e=>setShare(e.target.checked)}/>Let Gemini identify the garment in this photo.</label>}
        <button className="gm-primary" disabled={!photo||reading}>{live&&share?'Add and identify garment':'Add to wardrobe'}<Icon name="arrow"/></button>
      </>}
      {!live&&tab!=='upload'&&<p className="gm-small">Start a live session to use this option.</p>}
      {error&&<p className="gm-error" role="alert">{error}</p>}
    </form>
  </StudioDialog>;
}
