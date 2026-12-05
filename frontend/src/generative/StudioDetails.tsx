import {useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Aperture, Icon} from '../ui/Icons';

export type RoleName = 'Color' | 'Form' | 'Fit' | 'Direction';
export const roles: RoleName[] = ['Color','Form','Fit','Direction'];
const roleHints: Record<RoleName,string> = {Color:'Palette',Form:'Silhouette',Fit:'Framing',Direction:'Styling'};

export function StudioDialog({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current!;
    const previous=document.activeElement;
    dialog.showModal();
    return ()=>{dialog.close();if(previous instanceof HTMLElement && previous.isConnected)previous.focus();};
  },[]);
  return <dialog className="gm-dialog" ref={ref} aria-labelledby="gm-dialog-title"
    onCancel={e=>{e.preventDefault();onClose();}}>
    <div className="gm-dialog-head"><Aperture size={28}/><button type="button" className="gm-icon" aria-label="Close dialog" onClick={onClose}><Icon name="close"/></button></div>
    <h2 id="gm-dialog-title">{title}</h2>{children}
  </dialog>;
}

export function CursorGlyph() {
  return <svg viewBox="0 0 22 25" width="17" height="19" fill="currentColor" stroke="white" strokeWidth="1.2" aria-hidden="true">
    <path d="m2 2 17 12-8 .7-4.1 7.6z"/>
  </svg>;
}

export type Activity = {id:string;role:RoleName;text:string;time:number;ok:boolean;source?:string};
export function RoleActivity({events}:{events:Activity[]}) {
  return <div className="gm-team" data-cursor-target="roles">
    <div className="gm-roles">{roles.map(role=><div key={role} className="gm-role" data-role={role} data-role-home={role}>
      <span><CursorGlyph/>{role}</span><small>{roleHints[role]}</small></div>)}</div>
    {events.length>0 && <ol className="gm-log" aria-label="Recent stylist actions">{events.slice(-5).reverse().map(e=><li key={e.id} data-role={e.role}><i/><div><strong>{e.role}{e.source?' · '+e.source:''}</strong><span>{e.text}</span></div></li>)}</ol>}
  </div>;
}

export type TravelOptions = {
  participants?: RoleName[];
  pickup?: Element|null;
  image?: string;
  swatch?: string;
  signal?: AbortSignal;
  onDrop?: ()=>void;
  onFinish?: (dropped:boolean)=>void;
};
type Trip = {
  key:number; role:RoleName; label:string; to:Element;
  lanes:{role:RoleName;home:Element}[]; options:TravelOptions;
};
type Moment = 'drop'|'finish'|'cancel';

export function useActionCursor() {
  const [trip,setTrip]=useState<Trip|null>(null);
  const counter=useRef(0);
  const active=useRef<{key:number; drop:()=>void; finish:()=>void}|null>(null);
  const complete=useCallback((key:number,moment:Moment)=>{
    const pending=active.current;
    if(!pending||pending.key!==key)return;
    if(moment==='drop')pending.drop();
    else pending.finish();
  },[]);
  const cancelTravel=useCallback(()=>active.current?.finish(),[]);
  const mounted=useRef(true);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;cancelTravel();};
  },[cancelTravel]);
  const travel=useCallback((role:RoleName,from:Element|null,to:Element|null,label:string,config:TravelOptions|string={})=>{
    cancelTravel();
    const options=typeof config==='string'?{image:config}:config;
    return new Promise<boolean>((resolve,reject)=>{
      const key=++counter.current;
      let dropped=false;
      function finish(){
        if(active.current?.key!==key)return;
        active.current=null;
        options.signal?.removeEventListener('abort',finish);
        if(mounted.current)setTrip(null);
        try{options.onFinish?.(dropped);resolve(dropped);}catch(error){reject(error);}
      }
      function drop(){
        if(active.current?.key!==key||dropped||options.signal?.aborted)return;
        dropped=true;
        try{options.onDrop?.();}catch(error){dropped=false;reject(error);finish();}
      }
      active.current={key,drop,finish};
      if(options.signal?.aborted||!mounted.current){finish();return;}
      options.signal?.addEventListener('abort',finish,{once:true});
      if(!from?.isConnected||!to?.isConnected){drop();finish();return;}
      const ordered=[...new Set(options.participants||[])].filter(name=>name!==role);
      ordered.push(role);
      const lanes=ordered.map(name=>({
        role:name,home:name===role?from:document.querySelector(`[data-role-home="${name}"]`)||from,
      }));
      setTrip({key,role,to,label,lanes,options});
    });
  },[cancelTravel]);
  return {trip,travel,complete,cancelTravel};
}

type Point={x:number;y:number};
const movement={
  Color:     {label:'Palette',    bend:-.26, dwell:185, pace:550, target:[.27,.57], pickup:[.26,.28]},
  Form:      {label:'Silhouette', bend: .22, dwell:150, pace:585, target:[.71,.45], pickup:[.54,.72]},
  Fit:       {label:'Frame',      bend:-.13, dwell:180, pace:510, target:[.27,.30], pickup:[.30,.73]},
  Direction: {label:'Place',      bend: .14, dwell:165, pace:620, target:[.53,.67], pickup:[.66,.40]},
} satisfies Record<RoleName,{label:string;bend:number;dwell:number;pace:number;target:number[];pickup:number[]}>;
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));

// A scrolled-out shelf or role enters through its real edge. Never scroll the wearer away from the mirror.
function anchorPoint(el:Element,fraction:number[]):Point{
  const r=el.getBoundingClientRect();
  let x=r.left+r.width*fraction[0], y=r.top+r.height*fraction[1];
  for(let p=el.parentElement;p&&p!==document.body;p=p.parentElement){
    const css=getComputedStyle(p);
    if(css.overflowX==='visible'&&css.overflowY==='visible')continue;
    const box=p.getBoundingClientRect();
    if(css.overflowX!=='visible')x=clamp(x,box.left,box.right);
    if(css.overflowY!=='visible')y=clamp(y,box.top,box.bottom);
  }
  if(document.fullscreenElement&&!document.fullscreenElement.contains(el)){
    // The shelf and role homes are outside the top layer in fullscreen.
    if(Math.abs(x-innerWidth/2)/innerWidth>Math.abs(y-innerHeight/2)/innerHeight)x=x<innerWidth/2?0:innerWidth;
    else y=y<innerHeight/2?0:innerHeight;
  }
  return {x:clamp(x,4,innerWidth-6),y:clamp(y,4,innerHeight-6)};
}
// Cubic Bézier in screen space, with asymmetric handles and zero velocity at each intentional stop.
function curve(a:Point,b:Point,progress:number,bend:number):Point{
  const t=progress*progress*(3-2*progress), u=1-t;
  const dx=b.x-a.x,dy=b.y-a.y;
  const size=Math.hypot(dx,dy)||1, arc=clamp(size*bend,-125,125);
  const nx=-dy/size*arc,ny=dx/size*arc;
  const x1=a.x+dx*.19+nx,y1=a.y+dy*.19+ny;
  const x2=a.x+dx*.72+nx*.66,y2=a.y+dy*.72+ny*.66;
  return {x:u*u*u*a.x+3*u*u*t*x1+3*u*t*t*x2+t*t*t*b.x,y:u*u*u*a.y+3*u*u*t*y1+3*u*t*t*y2+t*t*t*b.y};
}
type LabelBox={x:number;y:number;w:number;h:number};
function placeLabel(node:HTMLElement,p:Point,size:LabelBox,corner:number,occupied:LabelBox[]){
  let best:LabelBox|null=null,minOverlap=Infinity;
  // Try the four corners at the pointer first. When several stylists converge
  // on a small card, use the nearest free row without moving any pointer.
  for(let i=0;i<16;i++){
    const dir=(corner+i)%4;
    const row=Math.floor(i/4)*(size.h+4);
    const x=clamp(p.x+(dir%2===0?13:-size.w-7),4,innerWidth-size.w-4);
    const y=clamp(p.y+(dir<2?13+row:-size.h-7-row),4,innerHeight-size.h-4);
    const overlap=occupied.reduce((sum,b)=>sum+
      Math.max(0,Math.min(x+size.w+3,b.x+b.w+3)-Math.max(x,b.x))*
      Math.max(0,Math.min(y+size.h+3,b.y+b.h+3)-Math.max(y,b.y)),0);
    if(overlap<minOverlap){minOverlap=overlap;best={x,y,w:size.w,h:size.h};}
    if(overlap===0)break;
  }
  if(!best)return;
  node.style.transform=`translate(${best.x-p.x}px,${best.y-p.y}px)`;
  occupied.push(best);
}

export function ActionCursor({trip,complete}:{trip:Trip|null;complete:(key:number,moment:Moment)=>void}){
  const root=useRef<HTMLDivElement>(null);
  const [host,setHost]=useState<Element>(()=>document.fullscreenElement||document.body);
  const playback=useRef({key:0,began:0,dropped:false});
  useLayoutEffect(()=>{
    const relocate=()=>setHost(document.fullscreenElement||document.body);
    document.addEventListener('fullscreenchange',relocate);
    return ()=>document.removeEventListener('fullscreenchange',relocate);
  },[]);
  useLayoutEffect(()=>{
    const group=root.current;
    if(!trip||!group)return;
    const team=!!trip.options.participants?.length;
    const pickup=trip.options.pickup;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    const nodes=Array.from(group.querySelectorAll<HTMLElement>('[data-action-cursor]'));
    const lanes=trip.lanes.map(({role,home},i)=>{
      const style=movement[role];
      const start=i*138;
      const arrive=start+(pickup?style.pace:0);
      const leave=arrive+(pickup?style.dwell:0);
      const placed=leave+style.pace+(team?135:0);
      const settles=team&&role===trip.role;
      const end=placed+(settles?160:0);
      const measure=()=>({
        origin:anchorPoint(home,[.12,.25]),
        source:pickup?anchorPoint(pickup,style.pickup):null,
        target:anchorPoint(trip.to,team?style.target:[.48,.5]),
      });
      const tag=nodes[i].querySelector<HTMLElement>('.gm-flight-tag')!;
      const chip=nodes[i].querySelector<HTMLElement>('.gm-flight-image,.gm-flight-swatch');
      return {node:nodes[i],tag,chipSize:chip&&{w:chip.offsetWidth,h:chip.offsetHeight},
        labelSize:{x:0,y:0,w:tag.offsetWidth,h:tag.offsetHeight},corner:roles.indexOf(role),
        style,start,arrive,leave,placed,settles,end,measure,points:measure()};
    });
    const arrival=Math.max(...lanes.map(lane=>lane.end));
    const fade=185;
    if(playback.current.key!==trip.key)playback.current={key:trip.key,began:performance.now(),dropped:false};
    const clock=playback.current;
    let frame=0,dirty=false,finished=false;
    function reposition(){dirty=true;}
    function paint(elapsed:number){
      if(finished)return;
      const instant=reduced.matches||document.hidden;
      const time=instant?arrival+elapsed:elapsed;
      const occupied:LabelBox[]=[];
      const labels:{lane:(typeof lanes)[number];point:Point}[]=[];
      for(const lane of lanes){
        if(dirty)lane.points=lane.measure();
        const {node,start,arrive,leave,placed,settles,end,style}=lane;
        const {origin,source,target}=lane.points;
        const approach=settles?{x:target.x+(target.x>(source||origin).x?5:-5),y:target.y-3}:target;
        let point=origin, phase='waiting';
        if(time>=end){point=target;phase='arrived';}
        else if(time>=placed){
          // Direction steadies the garment, then corrects its last few pixels before releasing it.
          point=curve(approach,target,clamp((time-placed-55)/105,0,1),-.12);phase='settle';
        }
        else if(time>=leave){
          point=curve(source||origin,approach,(time-leave)/(placed-leave),-style.bend);
          phase='carry';
        }else if(source&&time>=arrive){
          const t=(time-arrive)/(leave-arrive);
          const drift=Math.sin(t*Math.PI)*2.3;
          point={x:source.x+drift,y:source.y-drift*.6};phase='pickup';
        }else if(source&&time>=start){
          point=curve(origin,source,(time-start)/(arrive-start),style.bend);phase='approach';
        }
        const x=clamp(point.x,3,innerWidth-4),y=clamp(point.y,3,innerHeight-4);
        node.style.transform=`translate3d(${x}px,${y}px,0)`;
        const reveal=instant?1:clamp((time-start)/115,0,1);
        node.style.opacity=String(reveal*reveal*(3-2*reveal)*clamp(1-(time-arrival)/(instant?75:fade),0,1));
        node.dataset.phase=time>=arrival?'drop':phase;
        if(reveal>0){
          labels.push({lane,point:{x,y}});
          if(lane.chipSize&&phase!=='waiting'&&phase!=='approach'){
            const {w,h}=lane.chipSize;
            occupied.push({x:x-3-w,y:y-2-h,w,h});
          }
        }
      }
      for(const {lane,point} of labels)placeLabel(lane.tag,point,lane.labelSize,lane.corner,occupied);
      dirty=false;
      if(time>=arrival)group!.dataset.phase='drop';
      if(time>=arrival&&!clock.dropped){
        clock.dropped=true;
        complete(trip!.key,'drop');
      }
      if(time>=arrival+(instant?75:fade)){
        finished=true;complete(trip!.key,'finish');
      }
    }
    function tick(now:number){
      paint(now-clock.began);
      if(!finished)frame=requestAnimationFrame(tick);
    }
    function settle(){
      // Even a throttled tab receives its already-decoded result and releases its job.
      paint(arrival+fade+1);
    }
    function visibility(){if(document.hidden)settle();else reposition();}
    function cancel(){finished=true;complete(trip!.key,'cancel');}
    const observer=new ResizeObserver(reposition);
    observer.observe(trip.to);
    if(pickup)observer.observe(pickup);
    window.addEventListener('scroll',reposition,true);
    window.addEventListener('resize',reposition);
    document.addEventListener('visibilitychange',visibility);
    group.addEventListener('animationcancel',cancel);
    const fallback=window.setTimeout(settle,Math.max(0,clock.began+arrival+fade+350-performance.now()));
    frame=requestAnimationFrame(tick);
    return ()=>{
      finished=true;cancelAnimationFrame(frame);clearTimeout(fallback);observer.disconnect();
      window.removeEventListener('scroll',reposition,true);
      window.removeEventListener('resize',reposition);
      document.removeEventListener('visibilitychange',visibility);
      group.removeEventListener('animationcancel',cancel);
    };
  },[trip,complete,host]);
  if(!trip)return null;
  return createPortal(<div ref={root} key={trip.key} className="gm-flights" aria-hidden="true" data-cursor-trip={trip.key}>
    {trip.lanes.map(({role})=>{
      const swatch=role==='Color'&&trip.options.swatch;
      const image=role===trip.role||role==='Form'?trip.options.image:undefined;
      return <div key={role} className="gm-flight" data-role={role} data-action-cursor={role}>
        <CursorGlyph/>
        <span className="gm-flight-tag"><strong>{role}</strong><small>{trip.options.participants?.length?movement[role].label:trip.label}</small></span>
        {swatch?<i className="gm-flight-swatch" style={{backgroundColor:swatch}}/>:
          image?<img className="gm-flight-image" src={image} alt=""/>:null}
      </div>;
    })}
  </div>,host);
}
