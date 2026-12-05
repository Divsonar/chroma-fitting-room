import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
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

type Trip={key:number;role:RoleName;from:DOMRect;to:DOMRect;label:string;image?:string};
export function useActionCursor() {
  const [trip,setTrip]=useState<Trip|null>(null);
  const counter=useRef(0);
  const finish=useRef<(()=>void)|null>(null);
  const travel=useCallback((role:RoleName,from:Element|null,to:Element|null,label:string,image?:string)=>{
    finish.current?.();
    if(!from || !to) return Promise.resolve();
    return new Promise<void>(resolve=>{
      const key=++counter.current;
      finish.current=()=>{if(counter.current===key){finish.current=null;setTrip(null);}resolve();};
      setTrip({key,role,from:from.getBoundingClientRect(),to:to.getBoundingClientRect(),label,image});
    });
  },[]);
  const complete=useCallback(()=>finish.current?.(),[]);
  useEffect(()=>()=>{const end=finish.current;counter.current++;end?.();},[]);
  return {trip,travel,complete};
}
export function ActionCursor({trip,complete}:{trip:Trip|null;complete:()=>void}) {
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!trip||!ref.current)return;
    const coords=(r:DOMRect)=>[Math.max(5,Math.min(innerWidth-75,r.x+r.width*.46)),Math.max(5,Math.min(innerHeight-28,r.y+r.height*.48))];
    const [sx,sy]=coords(trip.from),[ex,ey]=coords(trip.to);
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const move=ref.current.animate([
      {transform:`translate(${sx}px,${sy}px)`,offset:0},
      {transform:`translate(${sx}px,${sy}px)`,offset:.14},
      {transform:`translate(${ex}px,${ey}px)`,offset:.82},
      {transform:`translate(${ex}px,${ey}px)`,offset:1},
    ],{duration:reduced?80:900,fill:'forwards',easing:'cubic-bezier(.33,.02,.18,1)'});
    move.onfinish=complete;
    return ()=>{move.onfinish=null;move.cancel();};
  },[trip,complete]);
  if(!trip)return null;
  return <div ref={ref} className="gm-flight" data-role={trip.role} data-action-cursor={trip.role} aria-hidden="true">
    {trip.image&&<img src={trip.image} alt=""/>}<CursorGlyph/><strong>{trip.role}</strong><small>{trip.label}</small>
  </div>;
}
