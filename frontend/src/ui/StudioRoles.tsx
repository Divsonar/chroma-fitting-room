import { useEffect, useRef } from 'react';
import { itemById, thumbnail, type Role, type StudioAction } from '../studio/contracts';

export const studioRoles = {
  hue: { name: 'Hue', practice: 'Color', color: '#206f70' },
  form: { name: 'Form', practice: 'Fit & shape', color: '#265abd' },
  muse: { name: 'Muse', practice: 'Direction', color: '#8150a5' },
} satisfies Record<Role, {name:string; practice:string; color:string}>;

export function Pointer({ size = 16 }: {size?:number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 20 22" fill="currentColor"><path d="M2.1 1.8 18 12.4l-7.1 1.1-4.3 6.3z" stroke="white" strokeWidth="1.1" strokeLinejoin="round"/></svg>;
}

type Ticket = {planId:string; index:number; action:StudioAction};
type Point = {x:number; y:number};
function center(element: Element | null): Point | null {
  const r = element?.getBoundingClientRect();
  return r && r.width && r.height ? {x:r.left+r.width/2, y:r.top+r.height/2} : null;
}

function trackedPoint(id: string): Point | null {
  const anchor = itemById.get(id)?.anchor;
  const el = document.querySelector<HTMLElement>('[data-ar-layer]');
  if (!anchor || !el) return null;
  const key = anchor === 'head' ? 'hat' : anchor;
  const x = el.dataset[key + 'X'], y = el.dataset[key + 'Y'];
  if (x === undefined || y === undefined || !Number.isFinite(+x) || !Number.isFinite(+y)) return null;
  const r = el.getBoundingClientRect();
  return {x:r.left+r.width*(+x), y:r.top+r.height*(+y)};
}

export function StudioCursor({ticket,finish}:{ticket:Ticket; finish:(id:string,index:number)=>void}) {
  const ref = useRef<HTMLDivElement>(null);
  const callback = useRef(finish);
  callback.current = finish;
  const {planId,index,action} = ticket;
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let handle = 0;
    let started: number | null = null;
    let arrived: number | null = null;
    let revealed = false;
    const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const role = document.querySelector(`[data-role-source="${action.role}"]`);
    function frame(now:number) {
      if (!node) return;
      const item = action.itemId ? document.querySelector<HTMLElement>(`[data-wardrobe-id="${CSS.escape(action.itemId)}"]`) : null;
      if (item && !revealed) {
        const rail = item.closest<HTMLElement>('.wardrobe-grid');
        if (rail && rail.scrollWidth > rail.clientWidth) {
          const delta = item.getBoundingClientRect().left - rail.getBoundingClientRect().left - (rail.clientWidth-item.clientWidth)/2;
          rail.scrollBy({left:delta,behavior:'instant'});
        }
        revealed = true;
      }
      let source: Point|null = center(item || role);
      let target: Point|null;
      if (action.kind === 'palette') target = center(document.querySelector('[data-studio-palette]'));
      else if (action.kind === 'propose') { source = center(role); target = center(item || document.querySelector('[data-objective]')); }
      else {
        target = action.itemId ? trackedPoint(action.itemId) : null;
        if (action.kind === 'remove') {
          const worn=document.getElementById('worn-item') as HTMLSelectElement|null;
          const pickup=target || center(worn?.value===action.itemId ? worn : item);
          target=source; source=pickup;
        }
      }
      if (!source || !target) {
        node.style.visibility = 'hidden'; started = null; arrived = null;
        handle = requestAnimationFrame(frame); return;
      }
      started ??= now;
      const raw = motion ? Math.max(0,Math.min(1,(now-started-200)/1050)) : 1;
      const t = raw*raw*(3-2*raw);
      const bend = motion ? Math.sin(t*Math.PI)*Math.min(50,Math.hypot(target.x-source.x,target.y-source.y)*.12) : 0;
      const x=source.x+(target.x-source.x)*t, y=source.y+(target.y-source.y)*t-bend;
      node.style.transform=`translate3d(${x}px,${y}px,0)`;
      node.style.visibility='visible'; node.dataset.phase = raw===1 ? 'arrived' : raw>0 ? 'moving' : 'pickup';
      if (raw===1) {
        arrived ??= now;
        if (now-arrived >= (motion ? 175 : 80)) { callback.current(planId,index); return; }
      }
      handle=requestAnimationFrame(frame);
    }
    handle=requestAnimationFrame(frame);
    return () => cancelAnimationFrame(handle);
  }, [planId,index,action]);
  const role = studioRoles[action.role];
  return <div ref={ref} className="studio-cursor" data-action-cursor={action.role} data-action-item={action.itemId}
    data-action-kind={action.kind} aria-hidden="true" style={{color:role.color}}>
    {(action.kind==='apply'||action.kind==='remove') && action.itemId && itemById.has(action.itemId) && <img className="carried-item" src={thumbnail(itemById.get(action.itemId)!)} alt=""/>}
    <Pointer size={28}/><span style={{background:role.color}}>{role.name}</span>
  </div>;
}

export function RoleLine({role}:{role:Role}) {
  const details=studioRoles[role];
  return <span className="role-line" data-role-source={role} style={{color:details.color}}><Pointer size={15}/><strong>{details.name}</strong><small>{details.practice}</small></span>;
}
