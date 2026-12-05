import { useEffect, useRef, useState } from 'react';
import type { CatalogItem } from '../studio/contracts';
import { previewScene } from './modelPreview';

export default function WearableView({ item }: { item: CatalogItem }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    draw = useRef<((a: number, p: number) => void) | null>(null);
  const pose = useRef({ yaw: -0.19, pitch: 0.03, x: 0, y: 0, drag: false });
  const [status, setStatus] = useState('Loading model…');
  useEffect(() => {
    const el = canvas.current!;
    let active = true,
      viewer: ReturnType<typeof previewScene> | undefined;
    setStatus('Loading model…');
    try {
      viewer = previewScene(el, 720, 470);
      draw.current = viewer.draw;
      void viewer
        .load(item)
        .then(() => {
          if (active) setStatus('');
        })
        .catch(() => {
          if (active) setStatus('This model could not be opened in 3D.');
        });
    } catch {
      setStatus('A WebGL-capable browser is needed to inspect this model.');
    }
    return () => {
      active = false;
      draw.current = null;
      viewer?.dispose();
    };
  }, [item]);
  return (
    <div className="garment-view">
      <canvas
        ref={canvas}
        aria-label={'Rotate ' + item.name + ' in 3D'}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          Object.assign(pose.current, { drag: true, x: e.clientX, y: e.clientY });
        }}
        onLostPointerCapture={() => (pose.current.drag = false)}
        onPointerMove={(e) => {
          const p = pose.current;
          if (!p.drag) return;
          p.yaw += (e.clientX - p.x) * 0.012;
          p.pitch = Math.max(-0.65, Math.min(0.65, p.pitch + (e.clientY - p.y) * 0.009));
          p.x = e.clientX;
          p.y = e.clientY;
          draw.current?.(p.yaw, p.pitch);
        }}
        onKeyDown={(e) => {
          if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return;
          e.preventDefault();
          pose.current.yaw += e.key === 'ArrowRight' ? 0.24 : -0.24;
          draw.current?.(pose.current.yaw, pose.current.pitch);
        }}
      />
      <span>{status || 'Drag to rotate · left and right arrow keys'}</span>
    </div>
  );
}
