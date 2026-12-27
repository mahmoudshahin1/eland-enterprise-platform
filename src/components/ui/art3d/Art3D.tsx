import React, { useEffect, useMemo, useRef } from 'react';
import A3 from './engine';

export type ArtKind = 'cable' | 'ship' | 'drums';

/** Where each drawing starts before it settles, and how far it follows the pointer. */
const FROM = -0.4;
const REACH = 0.2;

/**
 * A 3D drawing of the design (the cable, the containers, the drums) for a page head. It turns into place when first
 * shown and turns a little after the pointer over it. Nothing moves for a person who asked for less motion.
 */
export const Art3D: React.FC<{ kind: ArtKind; className?: string }> = ({ kind, className = '' }) => {
  const box = useRef<HTMLSpanElement>(null);
  const view = useMemo(() => A3.view(kind), [kind]);

  useEffect(() => {
    const host = box.current;
    const svg = host?.querySelector('svg');
    if (!host || !svg || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !window.requestAnimationFrame) return;
    let y = FROM;
    let p = 0;
    let ty = 0;
    let tp = 0;
    let frame = 0;
    const step = () => {
      y += (ty - y) * 0.09;
      p += (tp - p) * 0.09;
      const still = Math.abs(ty - y) < 0.004 && Math.abs(tp - p) < 0.004;
      svg.innerHTML = A3.inner(view, still ? ty : y, still ? tp : p, !still);
      frame = still ? 0 : requestAnimationFrame(step);
    };
    const go = () => { frame ||= requestAnimationFrame(step); };
    const move = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      ty = (((e.clientX - r.left) / r.width) * 2 - 1) * REACH;
      tp = (((e.clientY - r.top) / r.height) * 2 - 1) * -0.05;
      go();
    };
    const leave = () => { ty = 0; tp = 0; go(); };
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    go();
    return () => {
      cancelAnimationFrame(frame);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
    };
  }, [view]);

  return (
    <span ref={box} className={`eq-art ${className}`.trim()} aria-hidden="true">
      <svg viewBox={view.vb.join(' ')} dangerouslySetInnerHTML={{ __html: A3.inner(view, view.y, view.p, false) }} />
    </span>
  );
};
