import type { ReactNode } from 'react';

const paths: Record<string, ReactNode> = {
  cube:<><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/></>,
  upload:<><path d="M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4"/></>,
  download:<><path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/></>,
  pause:<><path d="M8 5v14M16 5v14" strokeWidth="3.5"/></>,
  play:<path d="m7 4 13 8-13 8z"/>,
  undo:<path d="m8 5-5 5 5 5m-4-5h10a6 6 0 0 1 6 6v2"/>,
  activity:<path d="M2 12h4l3-7 5 15 3-10 2 2h3"/>,
  arrow: <><path d="M4.5 12h14.3m-5.6-5.6 5.6 5.6-5.6 5.6"/></>,
  diagonal: <><path d="M5 19 18 6M7 6h11v11"/></>,
  camera: <><rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="m16 10 5-3v10l-5-3"/></>,
  cameraOff: <><path d="m3 3 18 18M10 6h3a3 3 0 0 1 3 3v1l5-3v10l-4-2M3 8v7a3 3 0 0 0 3 3h8"/></>,
  mic: <><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 10.5v1a6.5 6.5 0 0 0 13 0v-1M12 18v3m-3.5 0h7"/></>,
  micOff: <><path d="m3 3 18 18M9 5.2a3 3 0 0 1 6 .4V12M9 8.7V12a3 3 0 0 0 4.5 2.6M5.5 10.5v1a6.5 6.5 0 0 0 11.4 4.3M18.5 10.5v1q0 .9-.2 1.8M12 18v3m-3.5 0h7"/></>,
  cc: <><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M10 10a2.5 2.5 0 1 0 0 4m7-4a2.5 2.5 0 1 0 0 4"/></>,
  switch: <><path d="M3 10a9 9 0 0 1 16-4l2 3M21 4v5h-5M21 14a9 9 0 0 1-16 4l-2-3m0 5v-5h5"/></>,
  expand: <><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/></>,
  close: <path d="m5 5 14 14M19 5 5 19"/>,
  plus: <path d="M12 5v14M5 12h14"/>,
  audio: <path d="M3 10v4m3-7v10m3-13v16m3-11v6m3-10v14m3-11v8m3-6v4"/>,
  volume: <><path d="m3 10 4 0 5-4v12l-5-4H3zM15 9c2 1.7 2 4.3 0 6m3-8.5c3.1 3 3.1 8 0 11"/></>,
  lock: <><rect x="4.5" y="10" width="15" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></>,
  save: <><path d="M6 4h12v16l-6-4-6 4z"/></>,
  compare: <><rect x="2.5" y="5" width="8" height="14" rx="1.5"/><rect x="13.5" y="5" width="8" height="14" rx="1.5"/></>,
  edit: <><path d="m4 16-1 5 5-1L20 8l-4-4zm10-10 4 4"/></>,
  light: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.8 4.8l1.5 1.5m11.4 11.4 1.5 1.5m0-14.4-1.5 1.5M6.3 17.7l-1.5 1.5"/></>,
  stop: <rect x="6.5" y="6.5" width="11" height="11" fill="currentColor" stroke="none" rx="2"/>,
  stack: <><path d="m12 3 9 5-9 5-9-5zm-9 9 9 5 9-5M3 16l9 5 9-5"/></>,
  spark: <><path d="M12 2q0 10-9 10 9 0 9 10 0-10 9-10-9 0-9-10Z"/></>,
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

export function Aperture({size = 32}: {size?: number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 36 36" fill="none" stroke="currentColor" strokeWidth="1.55">
    {[0,45,90,135,180,225,270,315].map(angle => <ellipse key={angle} cx="18" cy="10" rx="3.4" ry="7.3" transform={`rotate(${angle} 18 18)`} />)}
  </svg>;
}
