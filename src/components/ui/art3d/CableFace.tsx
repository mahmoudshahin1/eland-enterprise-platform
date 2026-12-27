import React from 'react';

/** The design's cross-section of a cable, drawn from the words of its description (cores, metal, screen, armour, sheath). */
const CORE = ['#8b4a2b', '#22303f', '#8f9aa6', '#2a6fd0', '#5f9f3f', '#c9a227'];

export function faceShape(description: string | null | undefined) {
  const t = String(description ?? '');
  const size = t.match(/(?<![\d./])(\d{1,2})\s*[xX×]\s*\d/);
  const screened = /\b(CWS|CTS|screen(ed)?)\b/i.test(t);
  return {
    cores: Math.min(Math.max(Number(size?.[1] ?? 1), 1), 19),
    aluminium: /\bAl(uminium)?\b/.test(t),
    armoured: /\b(SWA|AWA|STA|ATA|armou?red)\b/i.test(t),
    screened,
    sheath: screened ? '#b23a2f' : /\bLS(H|0|Z)/i.test(t) ? '#c96a2b' : '#22303f',
  };
}

export const CableFace: React.FC<{ description?: string | null; size?: number }> = ({ description, size = 40 }) => {
  const x = faceShape(description);
  const dots: React.ReactNode[] = [];
  const c = (cx: number, cy: number, r: number, fill: string) => dots.push(<circle key={dots.length} cx={cx.toFixed(1)} cy={cy.toFixed(1)} r={r.toFixed(1)} fill={fill} />);
  const turn = (i: number, n: number, from = 0) => from + (i / n) * 2 * Math.PI;
  const [light, dark] = x.aluminium ? ['#c9d1d9', '#9aa6b2'] : ['#d98a55', '#a85b2c'];
  c(50, 50, 48, x.sheath);
  c(50, 50, 43, '#eef2f6');
  let r = 42;
  if (x.armoured) {
    c(50, 50, r, '#5d6b79');
    for (let i = 0; i < 34; i += 1) c(50 + (r - 3) * Math.cos(turn(i, 34)), 50 + (r - 3) * Math.sin(turn(i, 34)), 3.1, '#cfd7df');
    r -= 7;
    c(50, 50, r, '#24313f');
    r -= 2.5;
    c(50, 50, r, '#e4e9ee');
  }
  if (x.screened) {
    c(50, 50, r, '#c97a45');
    r -= 3;
    c(50, 50, r, '#2b3642');
    r -= 2;
  }
  const core = (cx: number, cy: number, cr: number, colour: string) => {
    c(cx, cy, cr, colour);
    if (x.screened) c(cx, cy, cr * 0.93, '#f3ede2');
    const metal = cr * (x.screened ? 0.62 : 0.72);
    c(cx, cy, metal, dark);
    if (metal <= 5) return c(cx, cy, metal * 0.7, light);
    const s = metal * 0.29;
    for (const [d, n] of [[0, 1], [metal * 0.56, 6], ...(metal > 16 ? [[metal * 0.83, 13]] : [])]) {
      for (let i = 0; i < n; i += 1) c(cx + d * Math.cos(turn(i, n)), cy + d * Math.sin(turn(i, n)), metal > 16 ? s * 0.62 : s, light);
    }
  };
  const place = (n: number, dist: number, cr: number, from: number) => {
    for (let i = 0; i < n; i += 1) core(50 + dist * Math.cos(turn(i, n, from)), 50 + dist * Math.sin(turn(i, n, from)), cr, x.cores > 5 ? '#f4f6f8' : CORE[i % 6]);
  };
  if (x.cores === 1) core(50, 50, r - 1, x.screened ? '#d8c9ae' : '#f1e6cf');
  else if (x.cores <= 5) {
    const s = Math.sin(Math.PI / x.cores);
    const cr = (r * s) / (1 + s);
    place(x.cores, r - cr, cr * 0.97, -Math.PI / 2 + (x.cores === 4 ? 0.785 : 0));
  } else if (x.cores <= 8) {
    place(1, 0, r * 0.3, 0);
    place(7, r * 0.68, r * 0.28, 0);
  } else if (x.cores <= 12) {
    place(3, r * 0.27, r * 0.23, 0);
    place(9, r * 0.75, r * 0.23, 0.2);
  } else {
    place(1, 0, r * 0.18, 0);
    place(6, r * 0.4, r * 0.18, 0);
    place(12, r * 0.8, r * 0.18, 0.1);
  }
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="flex-none" aria-hidden="true" data-testid="cable-face">
      {dots}
    </svg>
  );
};
