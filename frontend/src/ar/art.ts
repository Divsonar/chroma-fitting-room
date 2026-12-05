// Original transparent vector garments. The same artwork is rasterized by the
// camera compositor and displayed in the wardrobe at its native aspect ratio.
function svg(width: number, height: number, content: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`)}`;
}

function frames(metal: boolean) {
  const edge = metal ? 5 : 15;
  const lens = metal ? 'M26 21 Q52 10 91 17 Q120 20 122 39 Q121 67 99 77 Q74 87 51 75 Q31 65 26 36Z'
    : 'M20 21 Q66 14 116 22 Q126 25 121 44 L112 64 Q106 77 84 78 Q52 80 37 67 Q24 54 20 21Z';
  const glass = metal ? '#cfebff' : '#31567d';
  const half = `<path d="${lens}" fill="url(#glass)" stroke="#18273d" stroke-opacity=".34" stroke-width="${edge+2}"/>
    <path d="${lens}" fill="none" stroke="url(#rim)" stroke-linejoin="round" stroke-width="${edge}"/>
    <path d="M31 22 Q69 14 109 22" fill="none" stroke="#f4f8ff" opacity=".68" stroke-width="1.8"/>
    <path d="M43 31 Q57 26 73 26" fill="none" stroke="#fff" stroke-linecap="round" opacity=".38" stroke-width="2"/>
    <path d="M6 22 L23 23" stroke="url(#rim)" stroke-width="${metal?5:11}" stroke-linecap="round"/>
    <ellipse cx="20" cy="25" rx="2.7" ry="1.6" fill="#c7d9e9"/>`;
  return svg(300,91,`<defs><linearGradient id="rim" x2=".4" y2="1" gradientUnits="objectBoundingBox">
    <stop stop-color="${metal?'#596c7a':'#263d8c'}"/><stop offset=".16" stop-color="${metal?'#eaf2ef':'#4464b9'}"/><stop offset=".47" stop-color="${metal?'#7d8d96':'#1d367c'}"/><stop offset=".79" stop-color="${metal?'#dbe5e5':'#192e68'}"/><stop offset="1" stop-color="${metal?'#61737d':'#101e45'}"/></linearGradient>
    <linearGradient id="glass" x2=".35" y2="1"><stop stop-color="${glass}" stop-opacity="${metal?.15:.5}"/><stop offset=".58" stop-color="${glass}" stop-opacity="${metal?.04:.29}"/><stop offset="1" stop-color="#b0d7ef" stop-opacity="${metal?.14:.34}"/></linearGradient></defs>
    <g transform="translate(2 0) scale(1.12 1)">${half}</g><g transform="translate(298 0) scale(-1.12 1)">${half}</g>
    <path d="M138 34 Q150 23 162 34" fill="none" stroke="url(#rim)" stroke-width="${metal?4.5:9}" stroke-linecap="round"/>
    ${metal?'<g fill="#d7c9ad" opacity=".67"><ellipse cx="137" cy="47" rx="3.2" ry="6" transform="rotate(16 137 47)"/><ellipse cx="163" cy="47" rx="3.2" ry="6" transform="rotate(-16 163 47)"/></g>':''}`);
}

const weave = '<pattern id="weave" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M0 0L5 5 M-1 4L1 6" stroke="white" opacity=".17" stroke-width=".65"/><path d="M4 0L0 4" stroke="#172a36" opacity=".13" stroke-width=".55"/></pattern>';
function fabric(light: string, main: string, shade: string) {
  return `<linearGradient id="cloth" x1="0" y1=".2" x2="1" y2=".8"><stop stop-color="${shade}"/><stop offset=".17" stop-color="${main}"/><stop offset=".36" stop-color="${light}"/><stop offset=".62" stop-color="${main}"/><stop offset=".79" stop-color="${light}"/><stop offset="1" stop-color="${shade}"/></linearGradient>${weave}`;
}
function stitched(path: string, light: string, width = 1) {
  return `<path d="${path}" fill="none" stroke="${light}" stroke-width="${width}" stroke-linecap="round" stroke-dasharray="2.8 2.2"/>`;
}

function hat(bucket: boolean) {
  if (bucket) {
    const crown='M61 84 L76 34 Q79 18 106 14 Q151 7 193 18 Q206 21 212 37 L232 85 Q152 106 61 84Z';
    const brim='M60 78 Q142 103 234 79 L269 124 Q253 143 203 137 Q151 143 94 137 Q46 137 21 124Z';
    return svg(290,150,`<defs>${fabric('#f6efe1','#d7cbb7','#ae9b80')}</defs>
      <path d="${crown}" fill="url(#cloth)" stroke="#b8a78d"/><path d="${crown}" fill="url(#weave)"/>
      <path d="M71 73Q153 96 223 74L232 87Q147 109 59 86Z" fill="#bfad91"/>
      <path d="${brim}" fill="url(#cloth)" stroke="#b6a68e"/><path d="${brim}" fill="url(#weave)"/>
      ${[0,1,2,3,4].map(i=>stitched(`M${53-5.4*i} ${90+7*i} Q146 ${113+7*i} ${242+5.3*i} ${92+7*i}`,'#ad9c83')).join('')}
      ${stitched('M79 34Q145 13 207 35 M100 24Q94 56 91 75','#c2b39e')}`);
  }
  const crown='M30 109 Q34 80 41 64 Q54 21 103 12 Q149 0 192 15 Q245 35 253 94 L253 114 Q140 128 30 109Z';
  const bill='M36 107 Q139 90 245 105 Q267 107 278 126 Q278 135 255 135 Q225 125 191 125 Q130 124 62 141 Q33 147 18 139 Q11 135 17 126Z';
  return svg(290,151,`<defs>${fabric('#4e627a','#2d405b','#192a40')}</defs>
    <path d="${crown}" fill="url(#cloth)" stroke="#23344b" stroke-width="2"/><path d="${crown}" fill="url(#weave)"/>
    ${stitched('M143 11Q139 49 144 100 M141 11Q85 27 70 104 M151 12Q201 31 215 101','#a1b1be')}
    <ellipse cx="145" cy="10" rx="9" ry="4.5" fill="#2b3d53"/><g fill="#1c303e" stroke="#a5adab" stroke-width="1"><circle cx="92" cy="44" r="2.6"/><circle cx="199" cy="44" r="2.6"/></g>
    <path d="M125 71l11-11 8 8 9-9 12 12" fill="none" stroke="#d1d8d5" stroke-width="3" stroke-linecap="round"/>
    <path d="${bill}" fill="url(#cloth)" stroke="#1e3146" stroke-width="1.5"/><path d="${bill}" fill="url(#weave)"/>
    ${stitched('M20 132Q84 104 164 110T272 128 M29 136Q100 113 169 115T269 131','#8d9eae')}`);
}

function garment(kind: 'knit'|'shirt'|'tee'|'blazer'|'chore', colors: [string,string,string]) {
  const [light,main,shade]=colors;
  const jacket=kind==='blazer'||kind==='chore', short=kind==='tee';
  const body=short
    ? 'M149 22 Q164 43 200 45 Q236 43 251 22 L314 37 Q335 40 345 60 L391 121 L347 160 L311 126 Q304 207 321 337 Q211 352 79 337 Q94 216 88 126 L53 160 L9 121 L55 60 Q66 40 86 37Z'
    : `M149 22 Q165 46 200 45 Q236 43 251 22 L315 34 Q343 37 352 59 Q365 120 392 327 L350 338 Q329 270 310 178 Q311 275 322 360 ${jacket?'L215 367 L207 304 L194 367 L77 360':'Q211 375 78 360'} Q91 264 89 178 Q71 262 50 338 L8 327 Q35 120 48 59 Q56 37 85 34Z`;
  const contour = `<path d="${body}" fill="url(#cloth)" stroke="${shade}" stroke-width="1.8" stroke-linejoin="round"/><path d="${body}" fill="url(#weave)"/>`;
  const folds = `<g fill="${shade}" opacity=".25"><path d="M75 66 Q95 109 86 178 Q106 136 110 156 Q103 112 75 66Z"/><path d="M326 68 Q304 116 310 176 Q287 129 293 111Z"/><path d="M117 178 Q103 230 105 283 L119 218Z"/><path d="M280 185 Q294 274 300 304 Q280 276 278 232Z"/></g>`;
  const seams=stitched('M91 46Q115 105 89 153 M309 46Q286 105 311 153',light,1.1);
  let details='';
  if(kind==='knit'){
    details=`<defs><pattern id="rib" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M1 0V4" stroke="${shade}" stroke-width="1" opacity=".51"/></pattern></defs>
      <path d="${body}" fill="url(#rib)" opacity=".64"/><path d="M149 23 Q165 45 200 45 Q234 45 251 23 L260 26 Q242 65 200 65 Q158 63 140 26Z" fill="${main}" stroke="${shade}" stroke-width="1.1"/>
      ${stitched('M146 27Q198 94 254 27',shade,2.2)}<path d="M79 343Q200 355 320 343L322 359Q205 376 79 360Z" fill="url(#rib)"/>`;
  } else if(kind==='tee'){
    details=`<path d="M147 22 Q165 50 200 52 Q234 51 253 22 L262 26 Q245 66 200 66 Q156 65 138 26Z" fill="${shade}"/>
      ${stitched('M142 27Q198 96 258 27 M12 118L55 153 M389 118L346 153 M83 329Q200 345 317 329',light)}`;
  } else if(kind==='shirt'){
    details=`<path d="M197 46L205 46 207 362 197 362Z" fill="${light}" stroke="${shade}" stroke-width=".8"/>
      <g fill="${light}" stroke="${shade}" stroke-width="1.2"><path d="M149 21Q168 36 199 42L175 80 138 31Z"/><path d="M251 21Q230 38 200 42L222 80 262 31Z"/></g>
      <path d="M240 117L287 114 285 154 263 165 241 155Z" fill="${main}" stroke="${shade}" stroke-width=".9"/>
      ${[80,120,160,200,240,280,320].map(y=>`<circle cx="201" cy="${y}" r="2.6" fill="#eceddb" stroke="${shade}" stroke-width=".85"/>`).join('')}
      ${stitched('M242 120L284 118 M10 308L53 322 M347 322L389 309 M84 350Q199 365 317 349',light)}`;
  } else if(kind==='blazer') {
    // The inner V is a real opening, so a chosen top remains visible.
    details=`<g fill="${light}" stroke="${shade}" stroke-width="1.4"><path d="M145 23L120 53 139 66 123 76 200 205 160 49Z"/><path d="M255 23L280 53 260 66 276 76 200 205 239 49Z"/></g>
      <path d="M200 204Q211 258 208 310" fill="none" stroke="${shade}" stroke-width="1.5"/>
      <g fill="${shade}"><circle cx="205" cy="226" r="4"/><circle cx="208" cy="269" r="4"/></g>
      <g fill="${main}" stroke="${shade}" stroke-width="1.1"><path d="M103 234L157 239 155 248 101 243Z"/><path d="M245 239L299 233 300 242 246 248Z"/><path d="M246 109L285 102 286 107 248 115Z"/></g>
      ${stitched('M124 76L198 204 M275 76L202 204 M144 24L121 52 M254 25L278 52',light)}`;
  } else {
    details=`<path d="M149 20L130 34 155 69 178 51 199 49Z M251 20L270 34 246 69 224 51 201 49Z" fill="${light}" stroke="${shade}" stroke-width="1.6"/>
      <path d="M163 54L193 144 195 360 M237 54L209 144 208 360" fill="none" stroke="${shade}" stroke-width="3"/>
      <g fill="${main}" stroke="${shade}" stroke-width="1.4"><path d="M105 216L162 221 160 280 Q124 291 102 275Z"/><path d="M238 221L294 215 297 274 Q276 289 240 281Z"/><path d="M245 100L287 97 289 148 267 158 245 150Z"/></g>
      ${[154,196,238,280,322].map(y=>`<circle cx="202" cy="${y}" r="4.3" fill="#5b503d" stroke="#af9871" stroke-width="1.2"/>`).join('')}
      ${stitched('M108 220L159 225 M241 225L291 220 M248 105L285 102 M13 308L52 318 M350 318L387 307',light,1.5)}`;
  }
  const mask=jacket?`<mask id="opening"><rect width="400" height="380" fill="white"/><path d="${kind==='chore'?'M151 18L199 139 249 18Z':'M145 18L200 200 254 18Z'}" fill="black"/></mask>`:'';
  return svg(400,short?350:374,`<defs>${fabric(light,main,shade)}${mask}</defs><g${jacket?' mask="url(#opening)"':''}>${contour}${folds}${seams}</g>${details}`);
}

const artwork: Record<string, string> = {
  'cobalt-frames':frames(false), 'silver-frames':frames(true),
  'navy-cap':hat(false), 'ivory-bucket':hat(true),
  'ivory-knit':garment('knit',['#fff7e6','#dfd2b9','#ad997c']),
  'sky-shirt':garment('shirt',['#c9dfeb','#9abbd1','#63869e']),
  'pine-tee':garment('tee',['#688370','#49665a','#2c473b']),
  'navy-jacket':garment('blazer',['#526375','#34475e','#1c2c40']),
  'sand-jacket':garment('chore',['#e2cfb5','#c1a98a','#8c735e']),
};
export function assetUrl(id: string): string { return artwork[id] ?? ''; }
