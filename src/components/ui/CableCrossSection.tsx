import React from 'react';

/** A layer of the cable, from the centre outwards. */
export interface CrossSectionLayer {
  key: string;
  label: string;
  /** Relative thickness; the drawing scales all layers to fit. */
  weight: number;
  fill: string;
  stroke?: string;
}

const COPPER = '#c97b3c';
const ALUMINIUM = '#b7bcc2';
const SHEATH_COLOURS: Record<string, string> = {
  BLACK: '#2b2b2b', ORANGE: '#f05335', RED: '#c62828', BLUE: '#0050a2', GREEN: '#2e7d32', YELLOW: '#f2c230', GREY: '#8a8f96', GRAY: '#8a8f96', WHITE: '#f1f1f1',
};
const has = (v: string | null | undefined, ...words: string[]) => !!v && words.some((w) => v.toUpperCase().includes(w));

/** Layers derived from a cable's construction words (conductor, insulation, screen, armour, sheath, colour). */
export function layersFromConstruction(c: {
  conductor?: string | null;
  insulation?: string | null;
  screen?: string | null;
  armour?: string | null;
  sheath?: string | null;
  sheathColour?: string | null;
  cores?: string | null;
}): CrossSectionLayer[] {
  const layers: CrossSectionLayer[] = [];
  layers.push({ key: 'conductor', label: `Conductor${c.conductor ? ` (${c.conductor})` : ''}`, weight: 5, fill: has(c.conductor, 'AL') ? ALUMINIUM : COPPER });
  layers.push({ key: 'insulation', label: `Insulation${c.insulation ? ` (${c.insulation})` : ''}`, weight: 1.6, fill: '#e9e4d8' });
  const multiCore = Number(String(c.cores || '1').split(/[x×+]/i)[0]) > 1;
  if (multiCore) layers.push({ key: 'bedding', label: 'Inner sheath / bedding', weight: 0.9, fill: '#d7dde4' });
  if (c.screen && !has(c.screen, 'NONE', 'NO')) layers.push({ key: 'screen', label: `Screen (${c.screen})`, weight: 0.5, fill: COPPER, stroke: '#8d5527' });
  if (c.armour && !has(c.armour, 'NONE', 'NO', 'UNARM')) layers.push({ key: 'armour', label: `Armour (${c.armour})`, weight: 0.9, fill: '#9aa3ad', stroke: '#5f6870' });
  const colour = SHEATH_COLOURS[String(c.sheathColour || 'BLACK').trim().toUpperCase()] || '#2b2b2b';
  layers.push({ key: 'sheath', label: `Outer sheath${c.sheath ? ` (${c.sheath})` : ''}${c.sheathColour ? `, ${c.sheathColour}` : ''}`, weight: 1.3, fill: colour });
  return layers;
}

/**
 * Schematic cross-section: concentric layers drawn in order (not to scale), with the conductor
 * shown as stranded wires. Used by the Technical Office workbench and the customer Cable Studio.
 */
export function CableCrossSection({ layers, size = 220, title = 'Cable cross-section', showLegend = true }: { layers: CrossSectionLayer[]; size?: number; title?: string; showLegend?: boolean }) {
  const r = size / 2 - 4;
  const total = layers.reduce((s, l) => s + l.weight, 0) || 1;
  let acc = 0;
  const rings = layers.map((l) => {
    acc += l.weight;
    return { ...l, outer: (acc / total) * r };
  });
  const core = rings[0];
  const strands: Array<{ x: number; y: number }> = [];
  if (core) {
    const sr = core.outer / 3.2;
    strands.push({ x: 0, y: 0 });
    for (let i = 0; i < 6; i += 1) strands.push({ x: Math.cos((i * Math.PI) / 3) * sr * 2, y: Math.sin((i * Math.PI) / 3) * sr * 2 });
  }
  return (
    <figure className="flex flex-col items-center gap-2 m-0">
      <svg width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} role="img" aria-label={title}>
        {[...rings].reverse().map((ring) => (
          <circle key={ring.key} r={ring.outer} fill={ring.fill} stroke={ring.stroke || 'rgba(0,0,0,0.18)'} strokeWidth={1} />
        ))}
        {core
          ? strands.map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={core.outer / 3.4} fill="none" stroke="rgba(0,0,0,0.25)" strokeWidth={1} />)
          : null}
      </svg>
      {showLegend ? (
        <figcaption className="w-full">
          <ul className="flex flex-col gap-1 text-[13px]">
            {layers.map((l) => (
              <li key={l.key} className="flex items-center gap-2">
                <span aria-hidden className="inline-block w-3 h-3 border border-black/20" style={{ background: l.fill }} />
                {l.label}
              </li>
            ))}
          </ul>
          <p className="eq-muted mt-1">Layers drawn in order; not to scale.</p>
        </figcaption>
      ) : null}
    </figure>
  );
}
