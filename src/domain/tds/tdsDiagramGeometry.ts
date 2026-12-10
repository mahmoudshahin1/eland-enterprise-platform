/**
 * Geometry of the Technical Data Sheet diagrams (face-on cross-section and the longitudinal cut-away),
 * as plain shapes. The HTML sheet paints them as SVG and the server paints them into the PDF, so both show
 * the same drawing in the same colours. Ported from the legacy CostSheet cross-section renderer.
 * Input is numbers and fixed material names only; no free text other than the marking brand is used.
 */

import { TDS_PALETTE, TDS_SHEATH_SWATCH } from './tdsPalette';
import type { PhysicalModel, TdsPayload } from './tdsEngineering';
import type { TdsSheet } from './tdsSheetModel';

export interface GradientStop {
  offset: number;
  color: string;
  opacity?: number;
}

/** Radial gradients use fractions of the shape's bounding box, like SVG objectBoundingBox units. */
export type GradientPaint =
  | { kind: 'radial'; id: string; cx: number; cy: number; r: number; stops: GradientStop[] }
  | { kind: 'linear-v'; id: string; stops: GradientStop[] };

export type Paint = string | GradientPaint;

export type DiagramShape =
  | { kind: 'circle'; cx: number; cy: number; r: number; fill: Paint; stroke?: string; strokeWidth?: number; strokeOpacity?: number }
  | { kind: 'ring'; cx: number; cy: number; rInner: number; rOuter: number; fill: string }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; rx: number; fill: Paint }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; fill: Paint; stroke?: string; strokeWidth?: number; strokeOpacity?: number }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; stroke: string; strokeWidth: number; strokeOpacity?: number }
  | { kind: 'text'; x: number; y: number; text: string; fill: string; size: number; weight: number; anchor: 'start' | 'middle'; letterSpacing?: number };

export interface DiagramScene {
  viewBox: { x: number; y: number; width: number; height: number };
  shapes: DiagramShape[];
}

const TAU = Math.PI * 2;

const PHASE: Record<string, string> = {
  Red: '#b3283d', Yellow: '#e0b92a', Blue: '#2a6aa8', Black: '#1b1f23', Brown: '#7a5242', Grey: '#8a9199', Orange: '#d2702c',
  White: '#f3f3ee', Natural: '#efeadb', Green: '#2f7a55', 'Green/Yellow': '#d9bb2c',
};
const DEFAULT_PHASES = ['Red', 'Yellow', 'Blue', 'Black', 'Brown', 'Grey', 'Green/Yellow', 'Orange'];

const radial = (id: string, stops: Array<[number, string]>, cx = 0.38, cy = 0.32, r = 0.75): GradientPaint => ({
  kind: 'radial',
  id,
  cx,
  cy,
  r,
  stops: stops.map(([offset, color]) => ({ offset, color })),
});

const GRADIENTS = {
  copperWire: radial('cu', [[0, '#ffc98a'], [0.55, '#e58a1f'], [1, '#a24f0c']]),
  steelWire: radial('st', [[0, '#e9edf0'], [0.6, '#9aa3aa'], [1, '#5d666d']]),
  sheathShadow: radial('sh', [[0, '#2a2f35'], [0.86, '#2a2f35'], [1, '#0c0e10']], 0.5, 0.5, 0.5),
  whiteInsulation: radial('in', [[0, '#ffffff'], [0.8, '#ffffff'], [1, '#d7d9d4']], 0.5, 0.5, 0.5),
};

const conductorGradient = (copper: boolean): GradientPaint =>
  radial('m', copper ? [[0, '#f0b27a'], [0.6, '#c8742f'], [1, '#8a4a18']] : [[0, '#f4f6f8'], [0.6, '#bfc6cc'], [1, '#7d868e']]);

function packed(count: number, spacing: number): Array<[number, number]> {
  if (count <= 1) return [[0, 0]];
  if (count === 2) return [[-spacing / 2, 0], [spacing / 2, 0]];
  if (count === 3) {
    const r = spacing / Math.sqrt(3);
    return [0, 1, 2].map((i) => [Math.cos(-Math.PI / 2 + (i * TAU) / 3) * r, Math.sin(-Math.PI / 2 + (i * TAU) / 3) * r] as [number, number]);
  }
  if (count === 4) {
    const o = spacing * 0.52;
    return [[o, o], [o, -o], [-o, o], [-o, -o]];
  }
  const cand: Array<[number, number, number, number]> = [[0, 0, 0, 0]];
  const range = Math.max(5, Math.ceil(Math.sqrt(count)) + 1);
  for (let q = -range; q <= range; q++) {
    for (let r = -range; r <= range; r++) {
      if (!q && !r) continue;
      const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
      const y = spacing * (q + r / 2);
      const z = spacing * (Math.sqrt(3) / 2) * r;
      cand.push([y, z, ring, Math.atan2(z, y)]);
    }
  }
  cand.sort((a, b) => a[2] - b[2] || a[3] - b[3]);
  const sel = cand.slice(0, count);
  const my = sel.reduce((s, p) => s + p[0], 0) / count;
  const mz = sel.reduce((s, p) => s + p[1], 0) / count;
  return sel.map((p) => [p[0] - my, p[1] - mz] as [number, number]);
}

function wirePattern(radius: number, area: number, cls: string, cores: number): { pts: Array<[number, number]>; r: number } {
  if (cls === 'Solid') return { pts: [[0, 0]], r: radius * 0.99 };
  let n: number;
  if (cls === 'Flexible') n = area <= 4 ? 2 : area <= 25 ? 3 : area <= 120 ? 5 : 7;
  else n = area <= 6 ? 1 : area <= 25 ? 2 : area <= 95 ? 3 : area <= 300 ? 4 : area <= 630 ? 5 : area <= 1200 ? 6 : 7;
  if (cores > 12) n = Math.min(n, 3);
  const r = radius / (2 * n + 1);
  const pts: Array<[number, number]> = [[0, 0]];
  for (let k = 1; k <= n; k++) {
    const c = 6 * k;
    for (let i = 0; i < c; i++) {
      const a = (i * TAU) / c + (k % 2) * 0.1;
      pts.push([Math.cos(a) * 2 * k * r, Math.sin(a) * 2 * k * r]);
    }
  }
  return { pts, r: r * 0.97 };
}

/** Cross-section shapes centred on (0,0), in mm. `viewRadius` is the half-size of the drawing. */
export function buildCrossSectionShapes(q: TdsPayload, pm: PhysicalModel): { shapes: DiagramShape[]; viewRadius: number } {
  const cores = Math.max(1, Math.trunc(Number(q.cores) || 1));
  const area = Number(q.cross_section) || 1;
  const mv = ['M.V', 'H.V'].includes(String(q.voltage_class));
  const copper = String(q.conductor_material) === 'Copper';
  const cl = pm.core_layers;
  const L = pm.collective_layers || {};
  const R0 = pm.conductor_radius;
  const Rcs = R0 + (cl.conductor_screen || 0);
  const Rm = Rcs + (cl.mica_tape || 0);
  const Ri = Rm + (cl.insulation || 0);
  const Ris = Ri + (cl.insulation_screen || 0);
  const Rc = pm.core_radius;
  const pos = packed(cores, Rc * 2.08);
  const R = pm.assembly_radius || Rc;
  const out = pm.outer_diameter / 2;
  const phases = Array.isArray(q.phase_colors) && q.phase_colors.length ? q.phase_colors : DEFAULT_PHASES;
  const shapes: DiagramShape[] = [];
  const disc = (cx: number, cy: number, r: number, fill: Paint, extra: Partial<Extract<DiagramShape, { kind: 'circle' }>> = {}) => {
    shapes.push({ kind: 'circle', cx, cy, r, fill, ...extra });
  };
  const ring = (r0: number, r1: number, fill: string) => {
    if (r1 - r0 > 0.001) shapes.push({ kind: 'ring', cx: 0, cy: 0, rInner: r0, rOuter: r1, fill });
  };

  const stack: Array<{ r0: number; r1: number; kind: string }> = [];
  let r = R;
  const add = (t: number | undefined, kind: string) => {
    if (t && t > 0.001) {
      stack.push({ r0: r, r1: r + t, kind });
      r += t;
    }
  };
  add(L.assembly_tape, 'tape');
  add(L.assembly_water, 'water');
  add(L.metal_screen, 'screen');
  add(L.screen_water, 'water');
  add(L.lead_sheath, 'lead');
  add(L.bedding, 'black');
  add(L.armour, 'armour');
  add(L.tape_after_armour, 'tape');
  add(L.laminated_aluminium_tape, 'alu');
  add(L.under_sheath_water, 'water');
  const sheathIn = r;
  disc(0, 0, out, GRADIENTS.sheathShadow);
  ring(sheathIn, out, '#14171a');
  const flat: Record<string, string> = { tape: '#d9dcd8', water: '#c9ccc6', lead: '#8d949a', black: '#1b1e21', alu: '#cfd5da' };
  [...stack].reverse().forEach((s) => {
    if (s.kind === 'screen') {
      const mat = String(q.metal_screen);
      ring(s.r0, s.r1, mat === 'Aluminium Tape' ? '#bfc6cc' : '#b9651e');
      if (mat === 'Copper Wire') {
        const rw = Math.max(0.12, (s.r1 - s.r0) * 0.46);
        const rm = (s.r0 + s.r1) / 2;
        const n = Math.min(90, Math.max(12, Math.floor((TAU * rm) / (rw * 2.35))));
        for (let i = 0; i < n; i++) {
          const a = (i * TAU) / n;
          disc(Math.cos(a) * rm, Math.sin(a) * rm, rw, GRADIENTS.copperWire);
        }
      }
    } else if (s.kind === 'armour') {
      ring(s.r0, s.r1, '#3b4147');
      const rw = Math.max(0.3, (s.r1 - s.r0) * 0.48);
      const rm = (s.r0 + s.r1) / 2;
      const n = Math.min(120, Math.max(16, Math.floor((TAU * rm) / (rw * 2.1))));
      for (let i = 0; i < n; i++) {
        const a = (i * TAU) / n;
        disc(Math.cos(a) * rm, Math.sin(a) * rm, rw, GRADIENTS.steelWire);
      }
    } else ring(s.r0, s.r1, flat[s.kind] || '#999999');
  });
  if (cores > 1) disc(0, 0, R, '#3a3f44');
  const wp = wirePattern(R0, area, String(q.conductor_class || 'Stranded'), cores);
  const metal = conductorGradient(copper);
  pos.forEach(([y, z], i) => {
    const name = phases[i] || DEFAULT_PHASES[i % 8];
    const insFill: Paint = mv ? GRADIENTS.whiteInsulation : PHASE[name] || '#888888';
    if (cl.water_blocking > 0 && Rc > Ris) disc(y, z, Rc, '#cfd2cc');
    if (cl.insulation_screen > 0) disc(y, z, Ris, '#15181b');
    disc(y, z, Ri, insFill, mv ? {} : { stroke: '#000000', strokeWidth: 0.08, strokeOpacity: 0.25 });
    if (cl.mica_tape > 0) disc(y, z, Rm, '#e6e0cc');
    if (cl.conductor_screen > 0) disc(y, z, Rcs, '#15181b');
    disc(y, z, R0, '#2b2f33');
    wp.pts.forEach(([dy, dz]) => disc(y + dy, z + dz, wp.r, metal));
  });
  return { shapes, viewRadius: out * 1.04 };
}

export function buildCrossSectionScene(q: TdsPayload, pm: PhysicalModel): DiagramScene {
  const { shapes, viewRadius } = buildCrossSectionShapes(q, pm);
  return { viewBox: { x: -viewRadius, y: -viewRadius, width: 2 * viewRadius, height: 2 * viewRadius }, shapes };
}

export function transformShapes(shapes: DiagramShape[], tx: number, ty: number, scale: number): DiagramShape[] {
  return shapes.map((shape): DiagramShape => {
    switch (shape.kind) {
      case 'circle':
        return {
          ...shape,
          cx: shape.cx * scale + tx,
          cy: shape.cy * scale + ty,
          r: shape.r * scale,
          strokeWidth: shape.strokeWidth === undefined ? undefined : shape.strokeWidth * scale,
        };
      case 'ring':
        return { ...shape, cx: shape.cx * scale + tx, cy: shape.cy * scale + ty, rInner: shape.rInner * scale, rOuter: shape.rOuter * scale };
      case 'rect':
        return { ...shape, x: shape.x * scale + tx, y: shape.y * scale + ty, width: shape.width * scale, height: shape.height * scale, rx: shape.rx * scale };
      case 'ellipse':
        return {
          ...shape,
          cx: shape.cx * scale + tx,
          cy: shape.cy * scale + ty,
          rx: shape.rx * scale,
          ry: shape.ry * scale,
          strokeWidth: shape.strokeWidth === undefined ? undefined : shape.strokeWidth * scale,
        };
      case 'line':
        return { ...shape, x1: shape.x1 * scale + tx, y1: shape.y1 * scale + ty, x2: shape.x2 * scale + tx, y2: shape.y2 * scale + ty, strokeWidth: shape.strokeWidth * scale };
      case 'text':
        return { ...shape, x: shape.x * scale + tx, y: shape.y * scale + ty, size: shape.size * scale };
    }
  });
}

export const HERO_VIEWBOX = { x: 0, y: 0, width: 930, height: 238 } as const;

/** Shade a hex colour: k > 0 lighter, k < 0 darker. */
function shade(hex: string, k: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k)));
  return `#${ch.map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('')}`;
}

/** Vertical gradient that makes a flat band read as a lit cylinder (highlight above the axis, shadow below). */
const cylinderPaint = (id: string, base: string, metal = false): GradientPaint => ({
  kind: 'linear-v',
  id: `cyl${id}${base.replace('#', '')}${metal ? 'm' : ''}`,
  stops: metal
    ? [
        { offset: 0, color: shade(base, -0.35) },
        { offset: 0.18, color: shade(base, 0.55) },
        { offset: 0.32, color: shade(base, 0.2) },
        { offset: 0.7, color: shade(base, -0.25) },
        { offset: 1, color: shade(base, -0.55) },
      ]
    : [
        { offset: 0, color: shade(base, -0.2) },
        { offset: 0.22, color: shade(base, 0.35) },
        { offset: 0.4, color: shade(base, 0.08) },
        { offset: 0.78, color: shade(base, -0.3) },
        { offset: 1, color: shade(base, -0.5) },
      ],
});

const facePaint = (id: string, base: string): GradientPaint => radial(`face${id}${base.replace('#', '')}`, [[0, shade(base, 0.35)], [0.7, shade(base, 0.05)], [1, shade(base, -0.25)]], 0.4, 0.35, 0.8);

interface HeroLayer {
  key: string;
  colour: string;
  metal?: boolean;
  half: number;
  /** Vertical offset of the layer's axis (cores sit off-centre). */
  dy?: number;
}

/**
 * Longitudinal cut-away drawn as a lit 3D cylinder (rc8) with the face-on cross-section on the right and numbered
 * call-outs matching the legend (1 = innermost). Each layer is stripped back a little further than the one above it
 * and shows its elliptical cut face, as in a factory catalogue photo. Proportions come from the cable's own build-up.
 */
export function buildCableHeroScene(sheet: TdsSheet): DiagramScene {
  const p = sheet.payload;
  const pm = sheet.physical;
  const sheathColour = TDS_SHEATH_SWATCH[String(p.sheath_color || 'Black')] || TDS_SHEATH_SWATCH.Black;
  const lv = String(p.voltage_class) === 'L.V';
  const phases = Array.isArray(p.phase_colors) && p.phase_colors.length ? p.phase_colors : DEFAULT_PHASES;
  const has = (key: string) => sheet.layers.some((l) => l.key === key);
  const copper = String(p.conductor_material) !== 'Aluminium';
  const cores = Math.max(1, Math.trunc(Number(p.cores) || 1));
  const outR = Math.max(1, pm.outer_diameter / 2);
  const H = 70; // drawn outer radius
  const k = H / outR;
  const coreR = Math.max(4, Math.min(H * 0.62, (pm.core_radius || outR * 0.4) * k));
  const insHalf = coreR;
  const condHalf = Math.max(2.5, Math.min(insHalf * 0.78, (pm.conductor_radius || coreR * 0.6) * k));
  const L = pm.collective_layers || {};
  const t = (v: number | undefined) => Math.max(0, (v || 0) * k);

  // Collective layers outer → inner with drawn radii from the physical model.
  const collective: HeroLayer[] = [];
  let r = H;
  collective.push({ key: 'sheath', colour: sheathColour, half: r });
  r -= Math.max(3, t(pm.outer_diameter / 2 - (pm.assembly_radius || 0) - (L.armour || 0) - (L.bedding || 0) - (L.metal_screen || 0)) * 0.35);
  if (has('armour')) {
    collective.push({ key: 'armour', colour: '#9aa3aa', metal: true, half: r });
    r -= Math.max(3, t(L.armour));
  }
  if (has('bedding')) {
    collective.push({ key: 'bedding', colour: '#2a2e33', half: r });
    r -= Math.max(2.5, t(L.bedding));
  }
  if (has('screen') && cores > 1) {
    collective.push({ key: 'screen', colour: String(p.metal_screen) === 'Aluminium Tape' ? '#c5ccd2' : '#c8793a', metal: true, half: r });
    r -= Math.max(2, t(L.metal_screen));
  }
  const innerHalf = Math.max(insHalf + 2, r);

  // Cores fan out of the stripped cable: up to 3 drawn, back to front.
  const shown = Math.min(cores, 3);
  const spread = cores === 1 ? [0] : shown === 2 ? [-0.5, 0.5] : [-1, 0, 1];
  const coreDy = spread.map((f) => f * Math.max(0, innerHalf - insHalf) * 0.92);
  const coreSteps: HeroLayer[] = [];
  if (has('screen') && cores === 1) coreSteps.push({ key: 'screen', colour: String(p.metal_screen) === 'Aluminium Tape' ? '#c5ccd2' : '#c8793a', metal: true, half: insHalf * 1.08 });
  coreSteps.push({ key: 'insulation', colour: lv ? PHASE[phases[0]] || '#8f1d2c' : '#ece9df', half: insHalf });
  coreSteps.push({ key: 'conductor', colour: copper ? '#d4834a' : '#c9ced3', metal: true, half: condHalf });

  const x0 = 18;
  const x1 = 690;
  const cy = 104;
  const steps = collective.length + coreSteps.length;
  const span = (x1 - x0 - 40) / steps;
  const endOf = (i: number) => x0 + 40 + span * (i + 1);
  const ell = (half: number) => Math.max(2, half * 0.34);
  const shapes: DiagramShape[] = [];

  // Back end of the cable (left), then the bodies outer → inner, each with its cut face.
  shapes.push({ kind: 'ellipse', cx: x0, cy, rx: ell(H), ry: H, fill: shade(sheathColour, -0.45) });
  let xStart = x0;
  collective.forEach((layer, i) => {
    const xEnd = endOf(i);
    shapes.push({ kind: 'rect', x: xStart, y: cy - layer.half, width: xEnd - xStart, height: 2 * layer.half, rx: 0, fill: cylinderPaint(layer.key, layer.colour, layer.metal) });
    if (layer.key === 'armour') {
      // Helical armour wires: short slanted strokes across the band.
      for (let x = xStart + 4; x < xEnd - 2; x += 5.2) {
        shapes.push({ kind: 'line', x1: x, y1: cy - layer.half + 1, x2: x + 7, y2: cy + layer.half - 1, stroke: '#5d666d', strokeWidth: 0.9, strokeOpacity: 0.55 });
      }
    }
    if (layer.key === 'sheath') {
      const room = xEnd - xStart - 56;
      const size = Math.max(6, Math.min(11, room / Math.max(1, sheet.marking.brand.length * 0.8)));
      shapes.push({ kind: 'text', x: xStart + 22, y: cy + size * 0.36, text: sheet.marking.brand, fill: shade(sheathColour, 0.75), size, weight: 700, anchor: 'start', letterSpacing: size * 0.1 });
    }
    shapes.push({ kind: 'ellipse', cx: xEnd, cy, rx: ell(layer.half), ry: layer.half, fill: facePaint(layer.key, layer.colour), stroke: shade(layer.colour, -0.5), strokeWidth: 0.6, strokeOpacity: 0.6 });
    xStart = xEnd - ell(layer.half) * 0.2;
  });
  if (cores > 1) {
    // Filler core bundle visible inside the last collective face.
    shapes.push({ kind: 'ellipse', cx: xStart, cy, rx: ell(innerHalf), ry: innerHalf, fill: '#3a3f44' });
  }
  const coreStart = xStart;
  // Draw the cores back (top) to front (bottom); each core is stripped in its own steps.
  [...coreDy.keys()].forEach((ci) => {
    const dy = coreDy[ci];
    const colourName = phases[ci] || DEFAULT_PHASES[ci % DEFAULT_PHASES.length];
    let xs = coreStart;
    coreSteps.forEach((step, j) => {
      const xEnd = endOf(collective.length + j) + (cores > 1 ? ci * 6 : 0);
      const colour = step.key === 'insulation' && lv ? PHASE[colourName] || step.colour : step.colour;
      const yc = cy + dy;
      shapes.push({ kind: 'rect', x: xs, y: yc - step.half, width: Math.max(1, xEnd - xs), height: 2 * step.half, rx: 0, fill: cylinderPaint(`${step.key}${ci}`, colour, step.metal) });
      if (step.key === 'conductor') {
        for (let s2 = -2; s2 <= 2; s2++) {
          const yy = yc + (s2 * step.half) / 2.6;
          shapes.push({ kind: 'line', x1: xs + 2, y1: yy, x2: xEnd - 2, y2: yy, stroke: copper ? '#7a3a10' : '#6d757c', strokeWidth: 0.7, strokeOpacity: 0.45 });
        }
      }
      shapes.push({ kind: 'ellipse', cx: xEnd, cy: yc, rx: ell(step.half), ry: step.half, fill: facePaint(`${step.key}${ci}`, colour), stroke: shade(colour, -0.5), strokeWidth: 0.5, strokeOpacity: 0.6 });
      if (step.key === 'conductor') {
        // Strand ends on the conductor face.
        for (let a = 0; a < 7; a++) {
          const ang = (a * Math.PI * 2) / 6;
          const rr = a === 6 ? 0 : step.half * 0.55;
          shapes.push({ kind: 'ellipse', cx: xEnd + Math.cos(ang) * rr * 0.34, cy: yc + Math.sin(ang) * rr, rx: ell(step.half) * 0.36, ry: step.half * 0.36, fill: shade(colour, 0.25), stroke: shade(colour, -0.45), strokeWidth: 0.4 });
        }
      }
      xs = xEnd - ell(step.half) * 0.2;
    });
  });

  // Call-outs: one per legend layer, at the middle of the layer's visible band.
  const numberOf = (key: string): number | null => {
    const last = [...sheet.legend].reverse().find((l) => l.key === key);
    return last ? last.n : null;
  };
  const calloutAt: Array<{ key: string; x: number; yTop: number }> = [];
  collective.forEach((layer, i) => calloutAt.push({ key: layer.key, x: (i === 0 ? x0 + 40 : endOf(i - 1)) + span / 2, yTop: cy + layer.half }));
  coreSteps.forEach((step, j) => {
    if (calloutAt.some((c) => c.key === step.key)) return;
    const front = coreDy[coreDy.length - 1];
    calloutAt.push({ key: step.key, x: endOf(collective.length + j - 1) + span / 2, yTop: cy + front + step.half });
  });
  calloutAt.forEach(({ key, x, yTop }) => {
    const n = numberOf(key);
    if (n == null) return;
    shapes.push({ kind: 'line', x1: x, y1: yTop + 1, x2: x, y2: cy + 104, stroke: '#9aa3ad', strokeWidth: 1 });
    shapes.push({ kind: 'circle', cx: x, cy: cy + 112, r: 10, fill: TDS_PALETTE.blue });
    shapes.push({ kind: 'text', x, y: cy + 116.5, text: String(n), fill: '#ffffff', size: 12, weight: 700, anchor: 'middle' });
  });

  const cross = buildCrossSectionShapes(p, pm);
  shapes.push(...transformShapes(cross.shapes, 838, cy, 80 / cross.viewRadius));
  return { viewBox: { ...HERO_VIEWBOX }, shapes };
}
