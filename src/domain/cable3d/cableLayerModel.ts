/**
 * rc8: one parametric layer model of a power cable, used by the interactive 3D view (Cable Studio, Build via
 * parameters, TDS viewer) and by the 3D-style drawing in the TDS PDF. It is built from the construction values
 * (conductor, size, cores, voltage, insulation, screen, armour, sheath, colours) with the IEC 60502 build-up of
 * `estimateCableGeometry`, so every cable — existing or new — gets its own model, and the model follows every change.
 */
import { estimateCableGeometry, type CableGeometry } from '../cableGeometryEstimate';

export interface Cable3DInput {
  conductorMaterial?: string | null;
  conductorSize?: string | number | null;
  cores?: string | number | null;
  conductorClass?: string | null;
  voltage?: string | null;
  insulation?: string | null;
  screenType?: string | null;
  armour?: string | null;
  sheathing?: string | null;
  sheathingColor?: string | null;
  coreColors?: Array<string | null | undefined> | null;
}

export type LayerKind = 'conductor' | 'semicon' | 'insulation' | 'screen-tape' | 'screen-wires' | 'filler' | 'bedding' | 'armour-wires' | 'armour-tape' | 'braid' | 'sheath';

export interface CoreModel {
  /** Centre of the core, mm, from the cable axis. */
  y: number;
  z: number;
  conductorR: number;
  /** Conductor screen (semicon) outer radius; equals conductorR when there is none. */
  innerSemiR: number;
  insulationR: number;
  /** Insulation screen (semicon) outer radius; equals insulationR when there is none. */
  outerSemiR: number;
  /** Individual metallic screen (single-core MV) outer radius; equals outerSemiR when there is none. */
  screenR: number;
  colour: string;
  colourName: string;
  strands: Array<[number, number]>;
  strandR: number;
}

export interface CollectiveLayer {
  key: string;
  kind: LayerKind;
  label: string;
  rInner: number;
  rOuter: number;
  colour: string;
  metal?: 'copper' | 'aluminium' | 'steel';
  wireR?: number;
  wireCount?: number;
}

export interface Cable3DModel {
  geometry: CableGeometry;
  outerR: number;
  conductorMetal: 'Cu' | 'Al';
  coreScreen: 'none' | 'tape' | 'wires';
  mv: boolean;
  cores: CoreModel[];
  /** Layers around the laid-up cores, inner → outer (filler, collective screen, bedding, armour, sheath). */
  layers: CollectiveLayer[];
  /** Short labels inner → outer for call-outs. */
  legend: Array<{ key: string; label: string }>;
}

const COLOUR: Record<string, string> = {
  brown: '#7a4a2a',
  black: '#1d2125',
  grey: '#8a9199',
  gray: '#8a9199',
  blue: '#2f6fc0',
  'green/yellow': '#c9b227',
  'green-yellow': '#c9b227',
  green: '#2f7a55',
  yellow: '#e0b92a',
  red: '#b3283d',
  orange: '#e0702c',
  white: '#f1f1ec',
  natural: '#ece8d8',
  violet: '#6a4c9c',
  purple: '#6a4c9c',
  pink: '#d8879f',
};

export const SHEATH_COLOUR: Record<string, string> = {
  black: '#202428',
  red: '#b52a2a',
  orange: '#e8622c',
  blue: '#1f5fa8',
  grey: '#80878f',
  gray: '#80878f',
  green: '#2e7d4a',
  yellow: '#e0b92a',
  white: '#ecece6',
  violet: '#6a4c9c',
  brown: '#6b4a32',
};

/** IEC 60445 core colours for low-voltage cables. */
const IEC_LV: Record<number, string[]> = {
  1: ['Black'],
  2: ['Brown', 'Blue'],
  3: ['Brown', 'Black', 'Grey'],
  4: ['Brown', 'Black', 'Grey', 'Blue'],
  5: ['Green/Yellow', 'Brown', 'Black', 'Grey', 'Blue'],
};

const TAU = Math.PI * 2;

export function colourHex(name: string | null | undefined, fallback = '#8a9199'): string {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return fallback;
  if (COLOUR[key]) return COLOUR[key];
  const hit = Object.keys(COLOUR).find((k) => key.includes(k));
  return hit ? COLOUR[hit] : fallback;
}

export function sheathHex(name: string | null | undefined): string {
  const key = String(name || 'black').trim().toLowerCase();
  const hit = Object.keys(SHEATH_COLOUR).find((k) => key.includes(k));
  return hit ? SHEATH_COLOUR[hit] : SHEATH_COLOUR.black;
}

/** Centres of `n` touching circles of radius `r` laid up around the axis. */
export function layupCentres(n: number, r: number): Array<[number, number]> {
  if (n <= 1) return [[0, 0]];
  if (n === 2) return [[-r, 0], [r, 0]];
  if (n <= 6) {
    const R = r / Math.sin(Math.PI / n);
    return Array.from({ length: n }, (_, i) => {
      const a = Math.PI / 2 + (i * TAU) / n;
      return [Math.cos(a) * R, Math.sin(a) * R] as [number, number];
    });
  }
  // 7+ cores: one in the centre, the rest in rings.
  const out: Array<[number, number]> = [[0, 0]];
  let ring = 1;
  while (out.length < n) {
    const count = Math.min(n - out.length, 6 * ring);
    const R = 2 * r * ring;
    for (let i = 0; i < count; i++) {
      const a = (i * TAU) / count;
      out.push([Math.cos(a) * R, Math.sin(a) * R]);
    }
    ring += 1;
  }
  return out;
}

/** Strand centres inside a conductor of radius R (class 1 solid = one wire). */
export function strandPattern(R: number, sizeMm2: number, conductorClass: string): { pts: Array<[number, number]>; r: number } {
  if (/class\s*1|solid/i.test(conductorClass) || sizeMm2 <= 1.5) return { pts: [[0, 0]], r: R };
  const layers = sizeMm2 <= 10 ? 1 : sizeMm2 <= 35 ? 2 : sizeMm2 <= 150 ? 3 : 4;
  const r = R / (2 * layers + 1);
  const pts: Array<[number, number]> = [[0, 0]];
  for (let k = 1; k <= layers; k++) {
    const c = 6 * k;
    for (let i = 0; i < c; i++) {
      const a = (i * TAU) / c + (k % 2) * (Math.PI / c);
      pts.push([Math.cos(a) * 2 * k * r, Math.sin(a) * 2 * k * r]);
    }
  }
  return { pts, r: r * 0.98 };
}

export function buildCable3DModel(input: Cable3DInput): Cable3DModel | null {
  const g = estimateCableGeometry({
    conductorMaterial: input.conductorMaterial,
    conductorSize: input.conductorSize,
    cores: input.cores,
    conductorClass: input.conductorClass,
    voltage: input.voltage,
    insulation: input.insulation,
    screenType: input.screenType,
    armour: input.armour,
    sheathing: input.sheathing,
  });
  if (!g) return null;
  const mv = g.uoKv > 1;
  const n = g.cores;
  const conductorR = g.conductorDiameterMm / 2;
  const innerSemiR = conductorR + g.semiconMm;
  const insulationR = innerSemiR + g.insulationMm;
  const outerSemiR = insulationR + g.semiconMm;
  const screenText = String(input.screenType || '');
  const hasScreen = Boolean(screenText) && !/^none/i.test(screenText);
  const coreScreen: Cable3DModel['coreScreen'] = !hasScreen ? 'none' : /wire/i.test(screenText) ? 'wires' : 'tape';
  const perCoreScreen = hasScreen && (n === 1 || mv);
  const screenR = perCoreScreen ? outerSemiR + g.metallicScreenMm : outerSemiR;
  const coreOuterR = screenR;

  const centres = layupCentres(n, coreOuterR * 1.01);
  const names = (() => {
    const chosen = (input.coreColors || []).map((c) => String(c || '').trim()).filter(Boolean);
    if (chosen.length >= n) return chosen.slice(0, n);
    if (mv) return Array.from({ length: n }, () => 'Natural');
    const iec = IEC_LV[n] || Array.from({ length: n }, (_, i) => (i === 0 ? 'Green/Yellow' : 'Black'));
    return iec.map((c, i) => chosen[i] || c);
  })();
  const sp = strandPattern(conductorR, g.sizeMm2, String(input.conductorClass || ''));
  const cores: CoreModel[] = centres.map(([y, z], i) => ({
    y,
    z,
    conductorR,
    innerSemiR,
    insulationR,
    outerSemiR,
    screenR,
    colour: mv ? '#ece8d8' : colourHex(names[i]),
    colourName: names[i] || '',
    strands: sp.pts,
    strandR: sp.r,
  }));

  const layupR = n === 1 ? coreOuterR : Math.max(...centres.map(([y, z]) => Math.hypot(y, z))) + coreOuterR;
  const layers: CollectiveLayer[] = [];
  let r = layupR;
  const push = (l: Omit<CollectiveLayer, 'rInner'>) => {
    layers.push({ ...l, rInner: r });
    r = l.rOuter;
  };
  if (n > 1) {
    // Fillers make the laid-up cores round; drawn as a filler body up to the lay-up circle.
    layers.push({ key: 'filler', kind: 'filler', label: 'Fillers', rInner: 0, rOuter: layupR, colour: '#3a3f44' });
  }
  if (hasScreen && !perCoreScreen) {
    push({
      key: 'screen',
      kind: coreScreen === 'wires' ? 'screen-wires' : 'screen-tape',
      label: coreScreen === 'wires' ? 'Copper wire screen' : 'Copper tape screen',
      rOuter: r + Math.max(0.2, g.metallicScreenMm),
      colour: '#c4773a',
      metal: 'copper',
    });
  }
  const armour = String(input.armour || '');
  const armoured = Boolean(armour) && !/^none/i.test(armour);
  if (g.beddingMm > 0) push({ key: 'bedding', kind: 'bedding', label: armoured ? 'Bedding' : 'Inner sheath', rOuter: r + g.beddingMm, colour: '#2a2e33' });
  if (armoured) {
    const steel = !/AWA|ATA|alum/i.test(armour);
    const tape = /STA|DSTA|ATA|tape/i.test(armour);
    const braid = /braid|GSWB|SWB/i.test(armour);
    const t = g.armourMm || 1.25;
    const rMid = r + t / 2;
    const wireR = t / 2;
    push({
      key: 'armour',
      kind: braid ? 'braid' : tape ? 'armour-tape' : 'armour-wires',
      label: braid ? 'Wire braid' : tape ? `${steel ? 'Steel' : 'Aluminium'} tape armour` : `${steel ? 'Steel' : 'Aluminium'} wire armour`,
      rOuter: r + t,
      colour: steel ? '#9aa3aa' : '#c9ced3',
      metal: steel ? 'steel' : 'aluminium',
      wireR,
      wireCount: tape ? undefined : Math.max(12, Math.min(160, Math.floor((TAU * rMid) / (2 * wireR * 1.04)))),
    });
  }
  push({ key: 'sheath', kind: 'sheath', label: `${String(input.sheathing || 'PVC').replace(/\s*\(.*\)/, '')} outer sheath`, rOuter: r + g.sheathMm, colour: sheathHex(input.sheathingColor) });

  const insulationName = String(input.insulation || 'XLPE').replace(/\s*\(.*\)/, '');
  const legend: Cable3DModel['legend'] = [
    { key: 'conductor', label: `${g.conductorMaterial === 'Al' ? 'Aluminium' : 'Copper'} conductor ${g.sizeMm2} mm²` },
    ...(mv ? [{ key: 'semicon', label: 'Conductor screen (semiconductive)' }] : []),
    { key: 'insulation', label: `${insulationName} insulation ${g.insulationMm} mm` },
    ...(mv ? [{ key: 'semicon-out', label: 'Insulation screen (semiconductive)' }] : []),
    ...(perCoreScreen ? [{ key: 'core-screen', label: coreScreen === 'wires' ? 'Copper wire screen' : 'Copper tape screen' }] : []),
    ...layers.map((l) => ({ key: l.key, label: l.label })),
  ];

  return {
    geometry: g,
    outerR: r,
    conductorMetal: g.conductorMaterial,
    coreScreen: perCoreScreen ? coreScreen : 'none',
    mv,
    cores,
    layers,
    legend,
  };
}

/** TDS payload (snake_case engineering fields) → 3D input, so the TDS viewer shows the same cable in 3D. */
export function cable3DInputFromTds(p: {
  conductor_material?: string;
  conductor_class?: string;
  cores?: number | string;
  cross_section?: number | string;
  voltage?: string;
  insulation?: string;
  metal_screen?: string;
  armour?: string;
  sheath?: string;
  sheath_color?: string;
  phase_colors?: string[];
}): Cable3DInput {
  const armour = String(p.armour || '');
  const armourCode = /none/i.test(armour) || !armour
    ? 'None'
    : /steel\s*wire/i.test(armour)
      ? 'SWA'
      : /alumin\w*\s*wire/i.test(armour)
        ? 'AWA'
        : /steel\s*tape/i.test(armour)
          ? 'STA'
          : /alumin\w*\s*tape/i.test(armour)
            ? 'ATA'
            : armour;
  return {
    conductorMaterial: p.conductor_material,
    conductorClass: p.conductor_class,
    cores: p.cores,
    conductorSize: p.cross_section,
    voltage: p.voltage,
    insulation: p.insulation,
    screenType: p.metal_screen,
    armour: armourCode,
    sheathing: p.sheath,
    sheathingColor: p.sheath_color,
    // Same core colours as the TDS drawing (its default phase colours when the sheet names none).
    coreColors: p.phase_colors && p.phase_colors.length ? p.phase_colors : ['Red', 'Yellow', 'Blue', 'Black', 'Brown', 'Grey', 'Green/Yellow', 'Orange'],
  };
}
