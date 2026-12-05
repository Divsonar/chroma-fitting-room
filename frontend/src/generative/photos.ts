export type Garment = {
  id: string; name: string; category: string; color: string; description: string; image: string;
  origin?: 'upload' | 'camera' | 'generated';
};
export type StyledLook = {
  id: string; name: string; image: string; original: string; itemId?: string; previousId?:string;
  time: number; generatedAt: number; model: string; latencyMs: number; instruction?: string;
};
export type GenerationMode = 'try_on' | 'reference' | 'edit';
type GenerateInput = {mode: GenerationMode; person?: string; garment?: string; description?: string};
export type GeneratedImage = {image: string; decoded: HTMLImageElement; model: string; latencyMs: number};

export function garmentDescription(value:string) {
  return value.trim().replace(/^(?:(?:please|could you|can you)\s+)*(?:generate|create|make|design|draw|add)\s+(?:(?:me|a|an|another|new|the|garment|wardrobe|product|studio|photographic)\s+)*(?:reference(?: image)?|image|photo(?:graph)?)(?:\s+(?:for|of|showing|depicting))?\s*[:,-]?\s*/i,'')
    .replace(/^(?:a|an|the)\s+/i,'').replace(/[.?!]+$/,'').trim();
}

export function referenceTitle(description:string,provided?:string) {
  const label=(provided?.trim() || garmentDescription(description).split(/\s+(?:with|featuring|that has|against)\s+|[.;\n]/i)[0]).trim();
  const words=label.split(/\s+/);
  let short='';
  for(const word of words){if(short&&(short+' '+word).length>58)break;short+=(short?' ':'')+word;}
  short=short.slice(0,68).trim()||'Described garment';
  return short[0].toLocaleUpperCase()+short.slice(1);
}

function renderImage(source: CanvasImageSource, width: number, height: number, limit: number, flip = false, quality = .88) {
  if (!width || !height) throw new Error('Wait for a clear camera frame.');
  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not prepare the photo.');
  ctx.fillStyle = '#f4f1e9';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (flip) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

export function cameraPhoto(video: HTMLVideoElement | null, mirrored: boolean) {
  if (!video || video.readyState < 2 || !video.videoWidth) throw new Error('Turn on the camera and wait for a clear frame.');
  return renderImage(video, video.videoWidth, video.videoHeight, 1024, mirrored);
}

export async function checkPersonFrame(jpeg: string) {
  const image=await loadImage(jpeg);
  if(Math.min(image.naturalWidth,image.naturalHeight)<144||Math.max(image.naturalWidth,image.naturalHeight)<280){
    throw new Error('The camera frame is too small. Switch to a higher resolution camera and try again.');
  }
  const sampler=document.createElement('canvas');sampler.width=48;sampler.height=48;
  const context=sampler.getContext('2d',{willReadFrequently:true});
  if(!context)throw new Error('The browser could not check the camera frame.');
  context.drawImage(image,image.naturalWidth*.12,image.naturalHeight*.08,image.naturalWidth*.76,image.naturalHeight*.84,0,0,48,48);
  const pixels=context.getImageData(0,0,48,48).data, luminance=[];
  for(let i=0;i<pixels.length;i+=4)luminance.push(.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2]);
  luminance.sort((a,b)=>a-b);
  const low=luminance[Math.floor(luminance.length*.05)],high=luminance[Math.floor(luminance.length*.95)];
  if(high<32)throw new Error('The frame is too dark. Face a light source, then capture another frame.');
  if(low>237)throw new Error('The frame is washed out. Move away from the glare, then capture another frame.');
  if(high-low<13)throw new Error('The frame has too little visible detail. Check the lens and step into view, then try again.');
  return image.naturalWidth+' × '+image.naturalHeight+' frame · exposure checked';
}

async function loadImage(url: string) {
  const image = new Image();
  image.src = url;
  try { await image.decode(); }
  catch { throw new Error('This image could not be opened. Choose a JPEG, PNG or WebP.'); }
  return image;
}

export async function uploadPhoto(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('Choose a JPEG, PNG or WebP under 12 MB.');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    return renderImage(image, image.naturalWidth, image.naturalHeight, 1024);
  } finally { URL.revokeObjectURL(url); }
}

export async function referencePhoto(url: string) {
  const image = await loadImage(url);
  return renderImage(image, image.naturalWidth, image.naturalHeight, 1024);
}

export async function comparisonPhoto(url: string) {
  const image = await loadImage(url);
  for (const px of [576, 448, 320, 224]) {
    const jpeg = renderImage(image, image.naturalWidth, image.naturalHeight, px, false, .76);
    if (jpeg.length <= 150_000) return jpeg;
  }
  throw new Error('This comparison image could not be resized.');
}

export async function generateImage(token: string, input: GenerateInput, signal: AbortSignal): Promise<GeneratedImage> {
  const submit = () => fetch('/api/mirror/generate', {
    method:'POST', cache:'no-store', signal,
    headers:{'Content-Type':'application/json', Authorization:'Bearer '+token},
    body:JSON.stringify(input),
  });
  let response = await submit();
  // A just-cancelled request may still be releasing the server's per-session slot.
  // Only 409 is safe to retry: admission rejected it before model dispatch.
  for (const delay of [180, 350, 700, 1200]) {
    if (response.status !== 409) break;
    await response.body?.cancel();
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
      signal.addEventListener('abort', abort, {once:true});
    });
    response = await submit();
  }
  let data;
  try { data = await response.json(); }
  catch { throw new Error('The image service could not finish this request. Please try again.'); }
  if (!response.ok) {
    const detail = typeof data.detail === 'string' ? data.detail : typeof data.error === 'string' ? data.error : '';
    throw new Error(detail || (response.status === 429 ? 'The image service is busy. Please try again shortly.' : 'Generation could not finish. Please try again.'));
  }
  if (!/^data:image\/(jpeg|png|webp);base64,/i.test(data.image || '')) throw new Error('The image service returned an unreadable result.');
  const decoded = await loadImage(data.image);
  signal.throwIfAborted();
  return {image:data.image, decoded, model:String(data.model || 'Google image model'), latencyMs:Math.max(0, Number(data.latencyMs) || 0)};
}
