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
  | { kind: 'circle'; cx: number; cy: number; r: number; fill: Paint; stroke?: string; strokeWidth?: number; strokeOpacity?: number; opacity?: number }
  | { kind: 'ring'; cx: number; cy: number; rInner: number; rOuter: number; fill: string }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; rx: number; fill: Paint }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; fill: Paint; stroke?: string; strokeWidth?: number; strokeOpacity?: number; opacity?: number }
  /** Polyline through `points` (closed and filled when `closed`), stroked with round caps and joins. */
  | { kind: 'path'; points: Array<[number, number]>; closed?: boolean; fill?: Paint; stroke?: string; strokeWidth?: number; strokeOpacity?: number }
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
      case 'path':
        return {
          ...shape,
          points: shape.points.map(([x, y]) => [x * scale + tx, y * scale + ty] as [number, number]),
          strokeWidth: shape.strokeWidth === undefined ? undefined : shape.strokeWidth * scale,
        };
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

const idOf = (prefix: string, base: string) => `${prefix}${base.replace('#', '')}`;

/** Vertical gradient that makes a band read as a lit cylinder (light from above, shadow underneath). */
const cylinderPaint = (base: string, metal: boolean): GradientPaint => ({
  kind: 'linear-v',
  id: idOf(metal ? 'cym' : 'cyl', base),
  stops: metal
    ? [
        { offset: 0, color: shade(base, -0.3) },
        { offset: 0.12, color: shade(base, 0.35) },
        { offset: 0.24, color: shade(base, 0.7) },
        { offset: 0.38, color: shade(base, 0.15) },
        { offset: 0.72, color: shade(base, -0.28) },
        { offset: 0.9, color: shade(base, -0.5) },
        { offset: 1, color: shade(base, -0.3) },
      ]
    : [
        { offset: 0, color: shade(base, -0.25) },
        { offset: 0.16, color: shade(base, 0.22) },
        { offset: 0.42, color: shade(base, 0.04) },
        { offset: 0.8, color: shade(base, -0.32) },
        { offset: 0.93, color: shade(base, -0.5) },
        { offset: 1, color: shade(base, -0.36) },
      ],
});

/** Specular streak and soft lower shadow laid over a layer's body (white and black with opacity). */
const sheenPaint = (strength: number): GradientPaint => ({
  kind: 'linear-v',
  id: `sheen${Math.round(strength * 100)}`,
  stops: [
    { offset: 0, color: '#ffffff', opacity: 0 },
    { offset: 0.13, color: '#ffffff', opacity: 0 },
    { offset: 0.21, color: '#ffffff', opacity: 0.55 * strength },
    { offset: 0.3, color: '#ffffff', opacity: 0 },
    { offset: 0.62, color: '#000000', opacity: 0 },
    { offset: 0.92, color: '#000000', opacity: 0.3 * strength + 0.05 },
    { offset: 1, color: '#000000', opacity: 0.12 },
  ],
});

/** Cut face of a layer: lighter, matte, lit from the upper left. */
const cutFacePaint = (base: string): GradientPaint =>
  radial(idOf('cut', base), [[0, shade(base, 0.42)], [0.65, shade(base, 0.12)], [1, shade(base, -0.22)]], 0.35, 0.3, 0.85);

type HeroTexture = 'plain' | 'matte' | 'strands' | 'armourWires' | 'screenWires' | 'openTape' | 'tape';

interface HeroStep {
  n: number[];
  key: string;
  colour: string;
  metal: boolean;
  texture: HeroTexture;
  /** Real outer radius in mm, from the physical model. */
  radius: number;
  /** Drawn radius (view units). */
  drawn: number;
}

/** Points of the visible (front) half of a cross-section circle at axial position `x`, from angle `t0` to `t1`. */
function frontArc(x: number, cy: number, r: number, rx: number, t0: number, t1: number, steps = 12): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const t = t0 + ((t1 - t0) * i) / steps;
    pts.push([x - rx * Math.sin(t), cy - r * Math.cos(t)]);
  }
  return pts;
}

/**
 * Helical elements (wires, strands or tape edges) on the visible half of a cylinder between axial positions xs and
 * xe. Angle t runs over the front half (0 = top, π/2 = facing the viewer, π = bottom); a point at axial position a
 * projects to (a − rx·sin t, cy − r·cos t), so the elements curve with the surface and end on the cut faces.
 */
function helices(xs: number, xe: number, cy: number, r: number, rx: number, pitch: number, count: number, phase = 0): Array<Array<[number, number]>> {
  const out: Array<Array<[number, number]>> = [];
  const spacing = pitch / count;
  for (let a0 = xs - pitch / 2 + (phase % 1) * spacing; a0 < xe; a0 += spacing) {
    const t0 = Math.max(0, ((xs - a0) * 2 * Math.PI) / pitch);
    const t1 = Math.min(Math.PI, ((xe - a0) * 2 * Math.PI) / pitch);
    if (t1 - t0 < 0.05) continue;
    const pts: Array<[number, number]> = [];
    const steps = Math.max(4, Math.ceil((t1 - t0) * 4.5));
    for (let i = 0; i <= steps; i++) {
      const t = t0 + ((t1 - t0) * i) / steps;
      const ax = a0 + (pitch * t) / (2 * Math.PI);
      pts.push([ax - rx * Math.sin(t), cy - r * Math.cos(t)]);
    }
    out.push(pts);
  }
  return out;
}

const KEY_COLOURS: Record<string, string> = {
  mica: '#d9cfa8',
  conductorScreen: '#1d2024',
  insulationScreen: '#1d2024',
  coreWater: '#2f3236',
  screenWater: '#dedbd0',
  filler: '#50565c',
  assemblyWater: '#d9d6cb',
  assemblyTape: '#d7dad6',
  leadSheath: '#8d949a',
  bedding: '#2a2e33',
  tapeAfterArmour: '#d9dcd8',
  laminatedTape: '#cfd5da',
  underSheath: '#d8d6cc',
};

/**
 * Longitudinal cut-away drawn as a lit 3D cable with the face-on cross-section on the right and numbered call-outs
 * matching the legend (1 = innermost). Every legend layer is its own step: stripped back a little further than the
 * layer above it, with its cut face, its texture (stranded conductor, screen wires and open-helix tape, armour
 * wires, tapes) and a specular sheen. Multi-core cables fan out up to three cores from the laid-up assembly.
 * Proportions come from the cable's own build-up (thin layers are widened just enough to be seen).
 */
export function buildCableHeroScene(sheet: TdsSheet): DiagramScene {
  const p = sheet.payload;
  const pm = sheet.physical;
  const sheathColour = TDS_SHEATH_SWATCH[String(p.sheath_color || 'Black')] || TDS_SHEATH_SWATCH.Black;
  const lv = String(p.voltage_class) === 'L.V';
  const phases = Array.isArray(p.phase_colors) && p.phase_colors.length ? p.phase_colors : DEFAULT_PHASES;
  const copper = String(p.conductor_material) !== 'Aluminium';
  const solid = String(p.conductor_class) === 'Solid';
  const cores = Math.max(1, Math.trunc(Number(p.cores) || 1));
  const area = Number(p.cross_section) || 1;
  const screenMat = String(p.metal_screen || '');
  const armourMat = String(p.armour || '');
  const outR = Math.max(1, pm.outer_diameter / 2);
  const cl = pm.core_layers;
  const L = pm.collective_layers || {};

  // Real radii (mm) of the core build-up and of the collective layers.
  const R0 = pm.conductor_radius;
  const coreRadii: Record<string, number> = {};
  coreRadii.conductor = R0;
  coreRadii.conductorScreen = R0 + (cl.conductor_screen || 0);
  coreRadii.mica = coreRadii.conductorScreen + (cl.mica_tape || 0);
  coreRadii.insulation = coreRadii.mica + (cl.insulation || 0);
  coreRadii.insulationScreen = coreRadii.insulation + (cl.insulation_screen || 0);
  coreRadii.coreWater = pm.core_radius;
  let rr = cores > 1 ? pm.assembly_radius || pm.core_radius : pm.core_radius;
  const collectiveRadii: Record<string, number> = { filler: rr };
  const grow = (key: string, t: number | undefined) => {
    rr += t || 0;
    collectiveRadii[key] = rr;
  };
  grow('assemblyTape', L.assembly_tape);
  grow('assemblyWater', L.assembly_water);
  grow('screen', L.metal_screen);
  grow('screenWater', L.screen_water);
  grow('leadSheath', L.lead_sheath);
  grow('bedding', L.bedding);
  grow('armour', L.armour);
  grow('tapeAfterArmour', L.tape_after_armour);
  grow('laminatedTape', L.laminated_aluminium_tape);
  grow('underSheath', L.under_sheath_water);
  collectiveRadii.sheath = outR;

  // Legend layers before "Laid-up Cores" belong to each core; the rest are collective.
  const fillerIndex = sheet.legend.findIndex((l) => l.key === 'filler');
  const coreLevel = (index: number) => cores > 1 && fillerIndex >= 0 && index < fillerIndex;
  const styleOf = (key: string, label: string): Pick<HeroStep, 'colour' | 'metal' | 'texture'> => {
    if (key === 'conductor') return { colour: copper ? '#c97a3d' : '#bfc5cb', metal: true, texture: solid ? 'plain' : 'strands' };
    if (key === 'insulation') return { colour: lv ? PHASE[phases[0]] || '#8f1d2c' : '#ebe7dc', metal: false, texture: 'plain' };
    if (key === 'sheath') return { colour: sheathColour, metal: false, texture: 'plain' };
    if (key === 'screen') {
      if (/helix/i.test(label)) return { colour: '#cf8a4c', metal: true, texture: 'openTape' };
      if (screenMat === 'Copper Wire') return { colour: '#c8793a', metal: true, texture: 'screenWires' };
      return { colour: screenMat === 'Aluminium Tape' ? '#c5ccd2' : '#cf8446', metal: true, texture: 'tape' };
    }
    if (key === 'armour') {
      const alu = /alu/i.test(armourMat);
      return { colour: alu ? '#cdd3d8' : '#a3abb2', metal: true, texture: /wire/i.test(armourMat) ? 'armourWires' : 'tape' };
    }
    if (key === 'filler') return { colour: KEY_COLOURS.filler, metal: false, texture: 'matte' };
    if (key === 'leadSheath') return { colour: KEY_COLOURS.leadSheath, metal: true, texture: 'plain' };
    const tape = ['assemblyTape', 'assemblyWater', 'screenWater', 'tapeAfterArmour', 'laminatedTape', 'underSheath', 'coreWater', 'mica'].includes(key);
    return { colour: KEY_COLOURS[key] || '#9aa0a6', metal: key === 'laminatedTape', texture: tape ? 'tape' : 'plain' };
  };

  // Steps, outermost first; repeated keys (conductor water blocking, wires + open-helix tape) stay distinct layers
  // except the conductor, whose water blocking is part of the same step.
  const coreSteps: HeroStep[] = [];
  const collectiveSteps: HeroStep[] = [];
  sheet.legend.forEach((layer, index) => {
    const list = cores === 1 ? (layer.key in coreRadii ? coreSteps : collectiveSteps) : coreLevel(index) ? coreSteps : collectiveSteps;
    const prev = list[list.length - 1];
    if (layer.key === 'conductor' && prev && prev.key === 'conductor') {
      prev.n.push(layer.n);
      return;
    }
    let radius = (layer.key in coreRadii && list === coreSteps ? coreRadii[layer.key] : collectiveRadii[layer.key]) ?? rr;
    if (layer.key === 'screen' && list === coreSteps) radius = coreRadii.insulationScreen + (L.metal_screen || 0);
    if (layer.key === 'screenWater' && list === coreSteps) radius = coreRadii.insulationScreen + (L.metal_screen || 0) + (L.screen_water || 0);
    list.push({ n: [layer.n], key: layer.key, radius, drawn: 0, ...styleOf(layer.key, layer.label) });
  });
  // Copper wires sit under the open-helix tape: the tape is drawn as the outer of the two.
  [coreSteps, collectiveSteps].forEach((list) => {
    const tapeIdx = list.findIndex((s) => s.texture === 'openTape');
    const wireIdx = list.findIndex((s) => s.texture === 'screenWires');
    if (tapeIdx >= 0 && wireIdx >= 0) list[tapeIdx].radius = Math.max(list[tapeIdx].radius, list[wireIdx].radius) + 0.15;
  });
  coreSteps.reverse();
  collectiveSteps.reverse();
  // A single-core cable is one chain from the sheath to the conductor.
  const chainA = cores === 1 ? [...collectiveSteps, ...coreSteps] : collectiveSteps;
  const chainB = cores === 1 ? [] : coreSteps;

  // Drawn radii: true proportions, with each layer at least `min` below the one around it.
  const H = 70;
  const k = H / outR;
  const fit = (chain: HeroStep[], outer: number, min: number, floor: number) => {
    let prev = outer + min;
    chain.forEach((step, i) => {
      const left = chain.length - 1 - i;
      const real = Math.min(step.radius * k, outer);
      step.drawn = Math.max(floor + left * min * 0.55, Math.min(real, prev - min));
      prev = step.drawn;
    });
  };
  fit(chainA, H, 3.4, cores === 1 ? 6 : 24);
  const fillerDrawn = chainA.length ? chainA[chainA.length - 1].drawn : H;
  const shown = Math.min(cores, 3);
  const coreScale = cores > 1 ? Math.min(0.5, coreRadii.coreWater / Math.max(1e-6, pm.assembly_radius || outR)) : 1;
  const coreOuter = Math.max(8, Math.min(fillerDrawn * (shown === 1 ? 0.7 : 0.48), fillerDrawn * coreScale * 1.05));
  fit(chainB, coreOuter, 2.2, 3);

  const shapes: DiagramShape[] = [];
  const cy = 100;
  const x0 = 24; // leaves room for the far-end curve of the outer sheath (H × ratio)
  const x1 = 700;
  const ratio = 0.3;
  const total = chainA.length + chainB.length;
  const markingRoom = 120;
  const span = (x1 - x0 - markingRoom) / Math.max(1, total);
  const stagger = cores > 1 ? 9 : 0;

  // Floor shadow under the whole cable.
  const shadowEnd = x1 + (shown - 1) * stagger;
  for (let i = 0; i < 4; i++) {
    shapes.push({ kind: 'ellipse', cx: (x0 + shadowEnd) / 2 + 6, cy: cy + H + 9, rx: (shadowEnd - x0) / 2 + 18 - i * 10, ry: 6 - i * 1.3, fill: '#0b1a2e', opacity: 0.035 });
  }

  const anchors: Array<{ n: number[]; x: number; y: number }> = [];

  /** One layer: body (with the far end or emergence curve on its left), texture, sheen, cut face. */
  const drawStep = (step: HeroStep, xs: number, xe: number, yc: number, isOuterEnd: boolean) => {
    const r = step.drawn;
    const rx = r * ratio;
    const body: Array<[number, number]> = [[xs, yc - r], [xe, yc - r], [xe, yc + r], [xs, yc + r], ...frontArc(xs, yc, r, rx, Math.PI, 0, 16)];
    shapes.push({ kind: 'path', points: body, closed: true, fill: cylinderPaint(step.colour, step.metal) });
    const dark = shade(step.colour, -0.55);
    const light = shade(step.colour, 0.6);
    const wires = (pitch: number, width: number, gap: number, colour: string, phase = 0) => {
      const beta = Math.atan((2 * Math.PI * r) / pitch);
      const count = Math.max(6, Math.round((pitch * Math.sin(beta)) / (width * gap)));
      // Wires sit on the surface: their centre line runs a little inside the outline so they only just bulge it.
      const rw = Math.max(1, r - width * 0.4);
      helices(xs, xe, yc, rw, rx * (rw / r), pitch, count, phase).forEach((pts) => {
        shapes.push({ kind: 'path', points: pts, stroke: shade(colour, -0.5), strokeWidth: width * 1.08 });
        shapes.push({ kind: 'path', points: pts, stroke: colour, strokeWidth: width * 0.82 });
        shapes.push({ kind: 'path', points: pts.map(([x, y]) => [x - width * 0.12, y - width * 0.16] as [number, number]), stroke: shade(colour, 0.65), strokeWidth: width * 0.26, strokeOpacity: 0.9 });
      });
    };
    switch (step.texture) {
      case 'strands': {
        const layersOfWire = area <= 6 ? 1 : area <= 25 ? 2 : area <= 95 ? 3 : area <= 300 ? 4 : 5;
        const w = Math.max(1.4, (2 * r) / (2 * layersOfWire + 1) / 1.6);
        wires(2 * Math.PI * r * 0.95, w, 1.02, step.colour);
        break;
      }
      case 'armourWires':
        wires(2 * Math.PI * r * 1.3, 3.4, 1.0, step.colour);
        break;
      case 'screenWires':
        wires(2 * Math.PI * r * 1.7, 1.5, 1.9, step.colour);
        break;
      case 'openTape': {
        wires(2 * Math.PI * r * 1.7, 1.5, 1.9, '#c8793a');
        // Open-helix copper tape over the wires.
        const tw = Math.min(6.4, 2 + r * 0.16);
        const rt = Math.max(1, r - tw / 2);
        const pitch = 2 * Math.PI * r * 0.62;
        helices(xs, xe, yc, rt, rx * (rt / r), pitch, 2).forEach((pts) => {
          shapes.push({ kind: 'path', points: pts, stroke: shade(step.colour, -0.45), strokeWidth: tw + 1 });
          shapes.push({ kind: 'path', points: pts, stroke: step.colour, strokeWidth: tw });
          shapes.push({ kind: 'path', points: pts.map(([x, y]) => [x - tw * 0.12, y - tw * 0.18] as [number, number]), stroke: shade(step.colour, 0.6), strokeWidth: tw * 0.25, strokeOpacity: 0.8 });
        });
        break;
      }
      case 'tape': {
        // Overlapping helical tape: a dark edge and a bright lip on every turn.
        const pitch = 2 * Math.PI * r * 0.8;
        helices(xs, xe, yc, r, rx, pitch, Math.max(4, Math.round(pitch / 15))).forEach((pts) => {
          shapes.push({ kind: 'path', points: pts, stroke: dark, strokeWidth: 0.9, strokeOpacity: 0.55 });
          shapes.push({ kind: 'path', points: pts.map(([x, y]) => [x + 1.1, y] as [number, number]), stroke: light, strokeWidth: 0.7, strokeOpacity: 0.6 });
        });
        break;
      }
      default:
        break;
    }
    const strength = step.texture === 'matte' ? 0.25 : step.metal ? 0.9 : 0.75;
    shapes.push({ kind: 'path', points: body, closed: true, fill: sheenPaint(strength) });
    if (isOuterEnd && step.key === 'sheath') {
      const size = Math.max(6, Math.min(10, (xe - xs - 70) / Math.max(1, sheet.marking.brand.length * 0.78)));
      shapes.push({ kind: 'text', x: xs + 30, y: yc - r * 0.28 + size * 0.36, text: sheet.marking.brand, fill: shade(sheathColour, 0.72), size, weight: 700, anchor: 'start', letterSpacing: size * 0.12 });
    }
    // Cut face, with wire ends or strand ends where the layer has them.
    shapes.push({ kind: 'ellipse', cx: xe, cy: yc, rx, ry: r, fill: cutFacePaint(step.colour), stroke: shade(step.colour, -0.55), strokeWidth: 0.6, strokeOpacity: 0.7 });
    const ringOfEnds = (dotR: number, count: number, rMid: number, colour: string) => {
      for (let i = 0; i < count; i++) {
        const t = (i * 2 * Math.PI) / count;
        // Flat fills keep the file small: a dark rim and a lit centre read as a round wire end.
        const ex = xe - rx * (rMid / r) * Math.sin(t);
        const ey = yc - rMid * Math.cos(t);
        shapes.push({ kind: 'ellipse', cx: ex, cy: ey, rx: dotR * ratio * 1.6, ry: dotR, fill: shade(colour, 0.15), stroke: shade(colour, -0.5), strokeWidth: dotR * 0.3 });
        shapes.push({ kind: 'ellipse', cx: ex - dotR * 0.12, cy: ey - dotR * 0.25, rx: dotR * ratio * 0.7, ry: dotR * 0.4, fill: shade(colour, 0.65) });
      }
    };
    if (step.texture === 'armourWires') ringOfEnds(1.7, Math.round((2 * Math.PI * (r - 1.8)) / 3.6), r - 1.8, step.colour);
    if (step.texture === 'screenWires') ringOfEnds(0.75, Math.round((2 * Math.PI * (r - 0.8)) / 3.2), r - 0.8, step.colour);
    if (step.texture === 'strands') {
      const wp = wirePattern(r * 0.94, area, String(p.conductor_class || 'Stranded'), 1);
      wp.pts.forEach(([dy, dz]) =>
        shapes.push({ kind: 'ellipse', cx: xe + dz * ratio, cy: yc + dy, rx: wp.r * ratio * 1.25, ry: wp.r, fill: shade(step.colour, 0.28), stroke: shade(step.colour, -0.5), strokeWidth: 0.3 })
      );
    }
  };

  // Collective layers (or the whole single-core chain), outermost first.
  let xs = x0;
  chainA.forEach((step, i) => {
    const xe = x0 + markingRoom + span * (i + 1);
    drawStep(step, xs, xe, cy, i === 0);
    anchors.push({ n: step.n, x: i === 0 ? xs + (xe - xs) * 0.82 : (xs + xe) / 2, y: cy + step.drawn * 0.62 });
    xs = xe;
  });

  // Cores fan out of the laid-up assembly, drawn back (top) to front (bottom).
  if (chainB.length) {
    const room = Math.max(0, fillerDrawn - chainB[0].drawn);
    const spread = shown === 1 ? [0] : shown === 2 ? [-0.55, 0.55] : [-1, 0, 1];
    const coreXs = xs;
    spread.forEach((f, ci) => {
      const yc = cy + f * room * 0.86;
      const colourName = phases[ci] || DEFAULT_PHASES[ci % DEFAULT_PHASES.length];
      let cx = coreXs;
      chainB.forEach((step, j) => {
        const xe = coreXs + span * (j + 1) + ci * stagger;
        const own = step.key === 'insulation' && lv ? { ...step, colour: PHASE[colourName] || step.colour } : step;
        drawStep(own, cx, xe, yc, false);
        if (ci === spread.length - 1) anchors.push({ n: step.n, x: (cx + xe) / 2 + step.drawn * ratio * 0.2, y: yc + step.drawn * 0.6 });
        cx = xe;
      });
    });
  }

  // Call-outs: a pin on the layer, a leader down to a numbered disc; discs are spread so they never touch.
  const discY = cy + H + 34;
  const items = anchors.flatMap((a) => a.n.map((n, i) => ({ n, ax: a.x + i * 6, ay: a.y }))).sort((a, b) => a.ax - b.ax);
  const gapMin = 23;
  const xsDisc = items.map((it) => it.ax);
  for (let pass = 0; pass < 40; pass++) {
    for (let i = 1; i < xsDisc.length; i++) {
      const d = xsDisc[i] - xsDisc[i - 1];
      if (d < gapMin) {
        xsDisc[i - 1] -= (gapMin - d) / 2;
        xsDisc[i] += (gapMin - d) / 2;
      }
    }
  }
  items.forEach((it, i) => {
    const dx = xsDisc[i];
    const bend = cy + H + 16;
    shapes.push({ kind: 'line', x1: it.ax, y1: it.ay, x2: it.ax, y2: bend, stroke: '#7d8a99', strokeWidth: 0.9 });
    shapes.push({ kind: 'line', x1: it.ax, y1: bend, x2: dx, y2: discY - 10, stroke: '#7d8a99', strokeWidth: 0.9 });
    shapes.push({ kind: 'circle', cx: it.ax, cy: it.ay, r: 2.4, fill: '#ffffff', stroke: TDS_PALETTE.blue, strokeWidth: 1.2 });
    shapes.push({ kind: 'circle', cx: dx, cy: discY, r: 10, fill: TDS_PALETTE.blue });
    shapes.push({ kind: 'text', x: dx, y: discY + 4.5, text: String(it.n), fill: '#ffffff', size: 12, weight: 700, anchor: 'middle' });
  });

  // Face-on cross-section on the right, on a soft shadow.
  const cross = buildCrossSectionShapes(p, pm);
  const csX = 838;
  for (let i = 0; i < 2; i++) shapes.push({ kind: 'circle', cx: csX + 2.5, cy: cy + 3.5, r: 81.5 - i, fill: '#0b1a2e', opacity: 0.09 });
  shapes.push(...transformShapes(cross.shapes, csX, cy, 80 / cross.viewRadius));
  return { viewBox: { ...HERO_VIEWBOX }, shapes };
}
