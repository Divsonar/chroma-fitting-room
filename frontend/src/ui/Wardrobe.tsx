import { useEffect, useRef, useState } from 'react';
import { catalog, itemById, thumbnail, type CatalogItem, type StudioOutfit, type StudioSlot, type Transform } from '../studio/contracts';
import { Icon } from './Icons';

const filters = ['All','Frames','Hats','Clothing'] as const;
const group: Record<StudioSlot,typeof filters[number]> = {eyewear:'Frames',hat:'Hats',top:'Clothing',jacket:'Clothing'};
const dimensions: {key:keyof Transform; label:string; min:number; max:number; step:number}[] = [
  {key:'scale', label:'Scale', min:.65, max:1.45, step:.025},
  {key:'x', label:'Horizontal', min:-.35, max:.35, step:.01},
  {key:'y', label:'Vertical', min:-.35, max:.35, step:.01},
  {key:'rotation', label:'Rotation', min:-25, max:25, step:1},
];

type Props = {
  outfit:StudioOutfit; live:boolean; activeId?:string; apply:(id:string)=>void;
  remove:(id:string)=>void; adjust:(id:string,patch:Partial<Transform>)=>void;
  imports:CatalogItem[]; onImport:()=>void; onInspect:(item:CatalogItem)=>void;
};

export function Wardrobe({outfit,live,activeId,apply,remove,adjust,imports,onImport,onInspect}:Props) {
  const [filter,setFilter]=useState<typeof filters[number]>('All');
  const [editing,setEditing]=useState('');
  const importCount=useRef(imports.length);
  useEffect(()=>{
    if(imports.length>importCount.current)setFilter('All');
    importCount.current=imports.length;
  },[imports.length]);
  const worn=Object.values(outfit);
  const selected=worn.find(e=>e.itemId===editing) || worn.at(-1);
  useEffect(() => {
    const active = activeId && itemById.get(activeId);
    if(active && filter!=='All' && group[active.slot]!==filter) setFilter('All');
    if(active && outfit[active.slot]?.itemId===active.id) setEditing(active.id);
  },[activeId,filter,outfit]);
  return <aside className="wardrobe-rail" aria-label="Virtual wardrobe">
    <div className="rail-title"><div className="eyebrow"><Icon name="cube" size={13}/>Prebuilt 3D collection</div><h2>Demo Wardrobe</h2></div>
    <button className="wardrobe-import" type="button" onClick={onImport}><Icon name="plus" size={16}/>Import garment</button>
    <div className="wardrobe-tabs" aria-label="Filter wardrobe">{filters.map(k=><button key={k} type="button" aria-pressed={filter===k} onClick={()=>setFilter(k)}>{k}</button>)}</div>
    <div className="wardrobe-grid">{[...imports.slice().reverse(),...catalog].filter(a=>filter==='All'||group[a.slot]===filter||a.id===activeId).map(item=>{
      const applied=outfit[item.slot]?.itemId===item.id;
      return <div className="piece-entry" key={item.id} data-item-origin={item.origin||'prebuilt'}><button type="button" className={'wardrobe-tile'+(applied?' is-worn':'')+(activeId===item.id?' is-selected':'')}
        data-wardrobe-id={item.id} aria-pressed={applied} aria-label={(live?(applied?'Adjust ':'Try '):'Inspect ')+item.name}
        title={item.name+' · '+item.material}
        onClick={()=>{if(!live){onInspect(item);return;}setEditing(item.id);if(!applied)apply(item.id);else document.getElementById('studio-fit')?.scrollIntoView({block:'nearest'});}}>
        <span className="tile-image"><img src={thumbnail(item)} alt=""/>{applied && <span className="tile-check" aria-hidden="true">✓</span>}</span>
        <span className="tile-name">{item.name}</span><small>{item.origin==='glb'&&item.color==='Original'?'Embedded material':<><i style={{background:item.hex}}/>{item.color}</>}</small>
        {item.origin&&<small className="import-origin">{item.origin==='glb'?'GLB import':'Photo import'}</small>}
      </button><button type="button" className="piece-inspect" aria-label={'View '+item.name+' in 3D'} title="View in 3D" onClick={()=>onInspect(item)}><Icon name="cube" size={14}/></button></div>;
    })}</div>
    {worn.length>0 && <section className="fit-controls" id="studio-fit"><div className="section-eyebrow"><span className="eyebrow"><Icon name="edit" size={13}/>Adjust fit</span><span className="count">{worn.length} worn</span></div>
      <label className="visually-hidden" htmlFor="worn-item">Worn item to adjust</label>
      <select id="worn-item" value={selected?.itemId} onChange={e=>setEditing(e.target.value)}>{worn.map(w=><option key={w.itemId} data-worn-item={w.itemId} value={w.itemId}>{itemById.get(w.itemId)?.name}</option>)}</select>
      {selected && <>{dimensions.map(d=><label className="transform-slider" key={d.key}><span>{d.label}</span>
        <input type="range" aria-label={d.label+' of '+itemById.get(selected.itemId)?.name} min={d.min} max={d.max} step={d.step} value={selected.transform[d.key]}
          disabled={!live} onChange={e=>adjust(selected.itemId,{[d.key]:Number(e.target.value)})}/>
        <output>{d.key==='rotation'?`${Math.round(selected.transform[d.key])}°`:`${Math.round(selected.transform[d.key]*100)}%`}</output></label>)}
        <button type="button" className="remove-item" disabled={!live} onClick={()=>remove(selected.itemId)}><Icon name="close" size={12}/>Remove item</button></>}
    </section>}
  </aside>;
}
