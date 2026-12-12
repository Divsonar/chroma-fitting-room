export type Sample = {
  id:string; name:string; category:string; color:string; description:string;
  image:string; result:string; model:string; source:string; hex?:string; note?:string;
};
export type DemoManifest = {
  version:1; original:string; items:Sample[];
  comparison:{title:string;reason:string;lighting:string};
};

const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object';
const text=(value:unknown):value is string=>typeof value==='string'&&value.trim().length>0;
function localImage(value:unknown):value is string{
  if(!text(value)||!value.startsWith('/demo/'))return false;
  const url=new URL(value,location.origin);
  return url.origin===location.origin&&url.pathname.startsWith('/demo/')&&/\.(webp|jpg|jpeg|png)$/i.test(url.pathname);
}
function sample(value:unknown):value is Sample{
  return record(value)&&['id','name','category','color','description','model','source'].every(k=>text(value[k]))
    &&localImage(value.image)&&localImage(value.result)
    &&(value.hex===undefined||typeof value.hex==='string'&&/^#[\da-f]{6}$/i.test(value.hex))
    &&(value.note===undefined||text(value.note));
}
export async function readManifest(signal:AbortSignal):Promise<DemoManifest>{
  const response=await fetch('/demo/manifest.json',{signal,redirect:'error',credentials:'omit'});
  if(!response.ok)throw new Error('The sample wardrobe could not be loaded.');
  const data:unknown=await response.json();
  if(!record(data)||data.version!==1||!localImage(data.original)||!Array.isArray(data.items)
    ||data.items.length<2||!data.items.every(sample)||new Set(data.items.map(item=>item.id)).size!==data.items.length
    ||!record(data.comparison)||!['title','reason','lighting'].every(key=>text((data.comparison as Record<string,unknown>)[key]))){
    throw new Error('The sample wardrobe is incomplete.');
  }
  return data as DemoManifest;
}
