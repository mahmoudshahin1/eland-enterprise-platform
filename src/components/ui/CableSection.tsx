import React from 'react';
/** The cable data the drawing reads. Neutral, so that any screen may draw a cable. */
export interface SectionLine {
  description?: string | null;
  cores?: number | string | null;
  conductorMaterial?: string | null;
  voltage?: string | null;
}

const CORE = ['#8b4a2b', '#22303f', '#8f9aa6', '#2a6fd0', '#5f9f3f', '#c9a227'];
const COPPER = ['#d98a55', '#a85b2c'];
const ALUMINIUM = ['#c9d1d9', '#9aa6b2'];

export interface SectionShape {
  cores: number;
  aluminium: boolean;
  armour: boolean;
  screen: boolean;
  pair: boolean;
  sheath: string;
}

/** What the drawing needs, read from the line's own cable data. */
export function sectionShape(line: SectionLine): SectionShape {
  const text = line.description ?? '';
  const pair = /\b\d+\s*[xX×]\s*2\s*[xX×]/.test(text);
  const fromText = text.match(/\b(\d+)\s*[xX×]/);
  const screen = /\b(CWS|CTS)\b/.test(text) || /\b(3\.6|6|8\.7|12|18|26)\/\d+\s*(\(\d+\))?\s*kV/i.test(`${line.voltage ?? ''} ${text}`);
  const cores = Number(pair ? fromText?.[1] : (line.cores ?? fromText?.[1])) || 1;
  return {
    cores,
    aluminium: /^al/i.test(line.conductorMaterial ?? '') || /^\s*Al\b/.test(text),
    armour: /\b(SWA|STA|AWA|SWB)\b/.test(text),
    screen,
    pair,
    sheath: screen ? '#b3261e' : pair ? '#0f5fa8' : '#1d2b3a',
  };
}

/** The cable's cross-section, drawn from its own data as the design draws it. */
export const CableSection: React.FC<{ line: Parameters<typeof sectionShape>[0]; size?: number }> = ({ line, size = 38 }) => {
  const x = sectionShape(line);
  const dots: React.ReactNode[] = [];
  const c = (cx: number, cy: number, r: number, fill: string) => dots.push(<circle key={dots.length} cx={cx.toFixed(1)} cy={cy.toFixed(1)} r={r.toFixed(1)} fill={fill} />);
  const ring = (n: number, dist: number, r: number, fill: string, off = 0, cx = 50, cy = 50) => {
    for (let i = 0; i < n; i++) c(cx + dist * Math.cos(off + (i / n) * 6.283), cy + dist * Math.sin(off + (i / n) * 6.283), r, fill);
  };
  const metal = x.aluminium ? ALUMINIUM : COPPER;
  c(50, 50, 48, x.sheath);
  c(50, 50, 43, '#eef2f6');
  let r = 42;
  if (x.armour) {
    c(50, 50, r, '#5d6b79');
    ring(34, r - 3, 3.1, '#cfd7df');
    r -= 7;
    c(50, 50, r, '#24313f');
    r -= 2.5;
    c(50, 50, r, '#e4e9ee');
  }
  if (x.screen) {
    c(50, 50, r, '#c97a45');
    r -= 3;
    c(50, 50, r, '#2b3642');
    r -= 2;
  }
  const conductor = (cx: number, cy: number, cr: number) => {
    c(cx, cy, cr, metal[1]);
    if (cr <= 5) return c(cx, cy, cr * 0.7, metal[0]);
    const s = cr * 0.29;
    const rings: Array<[number, number]> = [[0, 1], [cr * 0.56, 6], ...(cr > 16 ? [[cr * 0.83, 13] as [number, number]] : [])];
    rings.forEach(([d, n]) => ring(n, d, cr > 16 ? s * 0.62 : s, metal[0], 0, cx, cy));
  };
  const core = (cx: number, cy: number, cr: number, fill: string) => {
    c(cx, cy, cr, fill);
    if (x.screen) c(cx, cy, cr * 0.93, '#f3ede2');
    conductor(cx, cy, cr * (x.screen ? 0.62 : 0.72));
  };
  if (x.cores === 1) core(50, 50, r - 1, x.screen ? '#d8c9ae' : '#f1e6cf');
  else {
    const place = (n: number, dist: number, cr: number, off: number) => {
      for (let i = 0; i < n; i++) {
        const a = off + (i / n) * 6.283;
        const cx = 50 + dist * Math.cos(a);
        const cy = 50 + dist * Math.sin(a);
        if (x.pair) {
          const h = cr * 0.5;
          core(cx - h * Math.sin(a), cy + h * Math.cos(a), h, '#fff');
          core(cx + h * Math.sin(a), cy - h * Math.cos(a), h, '#2a6fd0');
        } else core(cx, cy, cr, x.cores > 5 ? '#f4f6f8' : CORE[i % 6]);
      }
    };
    if (x.cores <= 5) {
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
  }
  return (
    <svg className="shrink-0" viewBox="0 0 100 100" width={size} height={size} role="img" aria-label="Cross-section of the cable">
      {dots}
    </svg>
  );
};
