import {lazy,Suspense,useEffect,useState} from 'react';
import {Aperture,Icon} from './Icons';
import '../generative/generative.css';
import '../demo/offline.css';

const LegacyStudio = lazy(() => import('./LegacyStudio'));
const GenerativeMirror = lazy(() => import('../generative/GenerativeMirror'));
type LiveStatus={available:boolean;message:string};
const setup='Start the CHROMA backend with GEMINI_API_KEY or configured Vertex AI credentials, then check again.';

export default function Mirror() {
  const [status,setStatus]=useState<LiveStatus|null>(null),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    let mounted=true;
    const timeout=window.setTimeout(()=>controller.abort(),6000);
    async function check(){
      try{
        const response=await fetch('/api/live/status',{signal:controller.signal,redirect:'error',cache:'no-store'});
        if(!response.ok)throw new Error();
        const data=await response.json();
        if(typeof data.available!=='boolean')throw new Error();
        if(mounted)setStatus({available:data.available,message:typeof data.message==='string'&&data.message.trim()?data.message:setup});
      }catch{if(mounted)setStatus({available:false,message:setup});}
      finally{clearTimeout(timeout);}
    }
    void check();
    return ()=>{mounted=false;controller.abort();clearTimeout(timeout);};
  },[attempt]);
  if(status?.available){
    const legacy=new URLSearchParams(location.search).get('studio')==='3d';
    return <Suspense fallback={<main aria-busy="true">Opening the fitting room…</main>}>{legacy?<LegacyStudio/>:<GenerativeMirror/>}</Suspense>;
  }
  return <div className="gm" data-live-setup data-live-status={status?'unavailable':'checking'}>
    <header className="gm-head"><div className="gm-head-inner"><a href="/" className="gm-wordmark" aria-label="Chroma home"><Aperture size={30}/>CHROMA</a></div></header>
    <main className="gm-main demo-gate"><div className="gm-kicker"><i/>Live studio</div>
      <h1>{status?'Live setup required':'Checking live setup…'}</h1>
      {status&&<p role="status">{status.message}</p>}
      <div className="demo-gate-actions"><a className="gm-primary" href="/?room=demo">Open offline demo <Icon name="arrow" size={15}/></a>
        {status&&<button className="gm-outline" onClick={()=>{setStatus(null);setAttempt(n=>n+1);}}>Check live setup again</button>}</div>
    </main></div>;
}
