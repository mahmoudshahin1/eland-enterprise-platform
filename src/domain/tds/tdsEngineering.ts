/**
 * Cable engineering model used by the Technical Data Sheet (TDS).
 *
 * Logic ported (no UI) from the legacy CostSheet TDS engineering module: layer geometry, standard
 * insulation thickness, approximate electrical data and approximate overall diameter / weight. When the
 * Cable Master holds a real overall diameter or weight, those values win over the estimates.
 */

export type TdsPayload = {
  conductor_material?: string; // 'Copper' | 'Aluminium'
  conductor_class?: string; // 'Solid' | 'Stranded' | 'Flexible'
  cores?: number | string;
  cross_section?: number | string;
  voltage?: string; // e.g. '0.6/1kV'
  voltage_class?: string; // 'L.V' | 'M.V' | 'H.V'
  insulation?: string; // 'XLPE' | 'PVC' | 'EPR' | 'LSHF'
  metal_screen?: string; // 'None' | 'Copper Tape' | 'Copper Wire' | 'Aluminium Tape'
  screen_csa?: number | string;
  armour?: string; // 'None' | 'Steel Wire' | 'Aluminium Wire' | 'Steel Tape' | 'Aluminium Tape'
  sheath?: string; // 'PVC' | 'LSHF' | 'MDPE' | 'HDPE'
  sheath_color?: string;
  standard?: string;
  insulation_thickness?: number | string;
  water_blocking_conductor?: boolean;
  water_blocking_insulation?: boolean;
  water_blocking_screen?: boolean;
  water_blocking_assembly?: boolean;
  water_blocking_sheath?: boolean;
  phase_colors?: string[];
  specifications?: Record<string, unknown>;
};

export const clean = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');

export function canonicalVoltageClass(value: unknown): 'L.V' | 'M.V' | 'H.V' | string {
  const key = clean(value).toUpperCase().replace(/[^A-Z]/g, '');
  if (key === 'LV' || key === 'LOWVOLTAGE') return 'L.V';
  if (key === 'MV' || key === 'MEDIUMVOLTAGE') return 'M.V';
  if (key === 'HV' || key === 'HIGHVOLTAGE' || key === 'EHV') return 'H.V';
  return clean(value);
}

export function num(value: unknown, fallback = 0): number {
  if (value === null || value === undefined) return fallback;
  const s = String(value).replace(/,/g, '').trim();
  const c = Number(s);
  if (s !== '' && Number.isFinite(c)) return c;
  const m = clean(value).replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  return m ? parseFloat(m[0]) : fallback;
}

const rnd = (v: number, d: number) => {
  const k = 10 ** d;
  return Math.round(v * k) / k;
};

export function specValue(payload: TdsPayload, key: string, fallback?: unknown): unknown {
  const direct = (payload as Record<string, unknown>)[key];
  if (direct !== undefined && direct !== null && direct !== '') return direct;
  const s = payload.specifications || {};
  return s[key] !== undefined ? s[key] : fallback;
}

/** Nominal insulation thickness (mm) from the standard tables (IEC 60502-1 / 60502-2, approximated). */
export function standardInsulationThickness(payload: TdsPayload): number | null {
  const vclass = canonicalVoltageClass(payload.voltage_class);
  const voltage = clean(payload.voltage);
  const area = num(payload.cross_section, 0);
  const insulation = clean(payload.insulation);
  if (vclass === 'M.V') {
    const mv: Record<string, number> = { '1.8/3kV': 2.0, '3.6/6kV': 2.5, '6/10kV': 3.4, '8.7/15kV': 4.5, '12/20kV': 5.5, '18/30kV': 8.0 };
    return mv[voltage] ?? null;
  }
  if (vclass !== 'L.V') return null;
  const steps = (table: Array<[number, number]>) => {
    let out = table[0][1];
    for (const [size, t] of table) if (area >= size) out = t;
    return out;
  };
  if (voltage === '0.6/1kV') {
    const xlpe: Array<[number, number]> = [[0, 0.7], [25, 0.9], [50, 1.0], [70, 1.1], [120, 1.2], [150, 1.4], [185, 1.6], [240, 1.7], [300, 1.8], [400, 2.0], [500, 2.2], [630, 2.4], [800, 2.6], [1000, 2.8], [1200, 3.0]];
    const pvc: Array<[number, number]> = [[0, 0.8], [10, 1.0], [25, 1.2], [50, 1.4], [95, 1.6], [150, 1.8], [185, 2.0], [240, 2.2], [300, 2.4], [400, 2.6], [500, 2.8]];
    return steps(insulation === 'PVC' || insulation === 'LSHF' ? pvc : xlpe);
  }
  return steps([[0, 0.6], [1.5, 0.7], [2.5, 0.8], [10, 1.0], [25, 1.2], [50, 1.4], [95, 1.6], [150, 1.8], [185, 2.0], [240, 2.2]]);
}

export interface PhysicalModel {
  conductor_radius: number;
  core_radius: number;
  assembly_radius: number;
  before_sheath_radius: number;
  sheath_thickness: number;
  calculated_outer_diameter: number;
  outer_diameter: number;
  manual_outer_diameter: number;
  core_layers: { conductor_screen: number; mica_tape: number; insulation: number; insulation_screen: number; water_blocking: number };
  collective_layers: Record<string, number>;
}

export function physicalModel(payload: TdsPayload): PhysicalModel {
  const cores = Math.max(1, Math.trunc(num(payload.cores, 1)));
  const area = Math.max(0.5, num(payload.cross_section, 0.5));
  const vclass = canonicalVoltageClass(payload.voltage_class);
  const conductorClass = clean(payload.conductor_class) || 'Stranded';
  const factor = conductorClass === 'Solid' ? 1.0 : conductorClass === 'Flexible' ? 1.12 : 1.07;
  const conductorRadius = Math.sqrt(area / Math.PI) * factor;
  const insulationDefault =
    vclass === 'H.V' ? 8.5 + Math.sqrt(area) * 0.09 : vclass === 'M.V' ? 2.5 + Math.sqrt(area) * 0.06 : 0.72 + Math.sqrt(area) * 0.035;
  const mvhv = vclass === 'M.V' || vclass === 'H.V';
  let conductorScreen = num(specValue(payload, 'conductor_screen_thickness'), 0.0);
  if (specValue(payload, 'conductor_screen', mvhv)) conductorScreen = conductorScreen || Math.max(0.45, Math.min(0.9, conductorRadius * 0.045));
  const mica = specValue(payload, 'mica_tape') ? num(specValue(payload, 'mica_tape_thickness'), 0.0) : 0.0;
  const insulation = num(specValue(payload, 'insulation_thickness'), 0.0) || insulationDefault;
  let insulationScreen = num(specValue(payload, 'insulation_screen_thickness'), 0.0);
  if (specValue(payload, 'insulation_screen', mvhv)) insulationScreen = insulationScreen || Math.max(0.45, Math.min(0.9, conductorRadius * 0.045));
  const coreWater = payload.water_blocking_insulation ? 0.35 : 0.0;
  const coreRadius = conductorRadius + conductorScreen + mica + insulation + insulationScreen + coreWater;
  let packed: number;
  if (cores === 1) packed = coreRadius;
  else if (cores === 2) packed = coreRadius * 2.04;
  else if (cores === 3 || cores === 4) packed = coreRadius * (cores === 3 ? 2.18 : 2.45);
  else {
    const rings = Math.ceil((Math.sqrt(12 * cores - 3) - 3) / 6);
    packed = coreRadius * (1 + 2.08 * Math.max(1, rings));
  }
  const filler = cores === 1 ? coreRadius * 0.01 : Math.max(0.7, coreRadius * 0.12);
  const assembly = packed + filler;
  const armour = clean(payload.armour);
  const screen = clean(payload.metal_screen);
  const has = (k: string) => Boolean(specValue(payload, k));
  const layers: Record<string, number> = {
    assembly_tape: has('assembly_tape') ? num(specValue(payload, 'assembly_tape_thickness'), 0.35) : 0.0,
    assembly_water: payload.water_blocking_assembly ? 0.45 : 0.0,
    metal_screen: screen !== '' && screen !== 'None' ? num(specValue(payload, 'metal_screen_thickness'), Math.max(0.45, Math.min(1.0, assembly * 0.03))) : 0.0,
    screen_water: payload.water_blocking_screen ? 0.4 : 0.0,
    bedding: specValue(payload, 'bedding', armour !== '' && armour !== 'None')
      ? num(specValue(payload, 'bedding_thickness'), Math.max(0.8, Math.min(2.2, assembly * 0.08)))
      : 0.0,
    lead_sheath: has('lead_sheath') ? num(specValue(payload, 'lead_sheath_thickness'), 1.8) : 0.0,
    armour: armour !== '' && armour !== 'None' ? num(specValue(payload, 'armour_thickness'), Math.max(1.0, Math.min(3.0, assembly * 0.11))) : 0.0,
    tape_after_armour: has('tape_after_armour') ? num(specValue(payload, 'tape_after_armour_thickness'), 0.4) : 0.0,
    laminated_aluminium_tape: has('laminated_aluminium_tape') ? num(specValue(payload, 'laminated_aluminium_tape_thickness'), 0.35) : 0.0,
    under_sheath_water: payload.water_blocking_sheath ? 0.45 : 0.0,
  };
  const beforeSheath = assembly + Object.values(layers).reduce((a, b) => a + b, 0);
  const sheath =
    num(specValue(payload, 'outer_sheath_thickness'), 0.0) ||
    Math.min(6, Math.max(armour !== '' && armour !== 'None' ? 1.8 : 1.4, 0.035 * 2 * beforeSheath + 1.0));
  const calculatedOd = 2 * (beforeSheath + sheath);
  const manualOd = num(specValue(payload, 'outer_diameter_manual'), 0.0);
  const collective: Record<string, number> = {};
  Object.entries(layers).forEach(([k, v]) => {
    collective[k] = rnd(v, 4);
  });
  return {
    conductor_radius: rnd(conductorRadius, 4),
    core_radius: rnd(coreRadius, 4),
    assembly_radius: rnd(assembly, 4),
    before_sheath_radius: rnd(beforeSheath, 4),
    sheath_thickness: rnd(sheath, 4),
    calculated_outer_diameter: rnd(calculatedOd, 2),
    outer_diameter: rnd(manualOd || calculatedOd, 2),
    manual_outer_diameter: rnd(manualOd, 2),
    core_layers: { conductor_screen: conductorScreen, mica_tape: mica, insulation, insulation_screen: insulationScreen, water_blocking: coreWater },
    collective_layers: collective,
  };
}

/* ---------------------------------------------------------------- reference data (TDS) */
const UM: Record<string, string> = {
  '0.6/1kV': '1.2', '1.8/3kV': '3.6', '3.6/6kV': '7.2', '6/10kV': '12', '8.7/15kV': '17.5', '12/20kV': '24', '18/30kV': '36',
  '26/45kV': '52', '38/66kV': '72.5', '64/110kV': '123', '76/132kV': '145', '127/220kV': '245',
};

/** "0.6/1kV" → "0.6/1 (1.2) kV"; "300/500V" → "300/500 V". */
export function voltageLabel(voltage: string): string {
  const v = clean(voltage);
  if (/V$/.test(v) && !/kV$/.test(v)) return v.replace(/V$/, ' V');
  const base = v.replace(/kV$/, '');
  return UM[v] ? `${base} (${UM[v]}) kV` : `${base} kV`;
}

const U0_kV = (voltage: string) => num(clean(voltage).split('/')[0], 0) / (/kV$/.test(clean(voltage)) ? 1 : 1000);

// IEC 60228 maximum DC resistance at 20 °C, class 2 (ohm/km)
const R20: Record<'Copper' | 'Aluminium', Record<number, number>> = {
  Copper: { 1.5: 12.1, 2.5: 7.41, 4: 4.61, 6: 3.08, 10: 1.83, 16: 1.15, 25: 0.727, 35: 0.524, 50: 0.387, 70: 0.268, 95: 0.193, 120: 0.153, 150: 0.124, 185: 0.0991, 240: 0.0754, 300: 0.0601, 400: 0.047, 500: 0.0366, 630: 0.0283, 800: 0.0221, 1000: 0.0176, 1200: 0.0151, 1600: 0.0113, 2000: 0.009, 2500: 0.0072 },
  Aluminium: { 10: 3.08, 16: 1.91, 25: 1.2, 35: 0.868, 50: 0.641, 70: 0.443, 95: 0.32, 120: 0.253, 150: 0.206, 185: 0.164, 240: 0.125, 300: 0.1, 400: 0.0778, 500: 0.0605, 630: 0.0469, 800: 0.0367, 1000: 0.0291, 1200: 0.0247, 1600: 0.0186 },
};

export function dcResistance20(material: string, size: number): number {
  const table = R20[material === 'Copper' ? 'Copper' : 'Aluminium'];
  if (table[size] !== undefined) return table[size];
  return ((material === 'Copper' ? 17.241 : 28.264) / size) * 1.03;
}

export interface InsulationData {
  name: string;
  density: number;
  eps: number;
  tand: number;
  tmax: number;
  tsc: number;
}
export const INSULATION: Record<string, InsulationData> = {
  XLPE: { name: 'Cross Linked Polyethylene (XLPE)', density: 0.92, eps: 2.5, tand: 0.001, tmax: 90, tsc: 250 },
  EPR: { name: 'Ethylene Propylene Rubber (EPR)', density: 1.2, eps: 3.0, tand: 0.005, tmax: 90, tsc: 250 },
  PVC: { name: 'Polyvinyl Chloride (PVC)', density: 1.5, eps: 8.0, tand: 0.1, tmax: 70, tsc: 160 },
  LSHF: { name: 'Low Smoke Halogen Free compound (LSHF)', density: 1.5, eps: 4.0, tand: 0.01, tmax: 90, tsc: 250 },
};
export const SHEATH: Record<string, { name: string; long: string; density: number }> = {
  PVC: { name: 'PVC', long: 'Polyvinyl Chloride (PVC)', density: 1.45 },
  LSHF: { name: 'LSHF', long: 'Low Smoke Halogen Free (LSHF)', density: 1.5 },
  MDPE: { name: 'MDPE', long: 'Medium Density Polyethylene (MDPE)', density: 0.94 },
  HDPE: { name: 'HDPE', long: 'High Density Polyethylene (HDPE)', density: 0.95 },
};

/** German-style short designation, e.g. PVC/PVC copper → "NYY", XLPE + copper wire screen + PVC → "N2XSY". */
export function designation(p: TdsPayload): string {
  const ins = clean(p.insulation);
  const screen = clean(p.metal_screen);
  const armour = clean(p.armour);
  const sheath = clean(p.sheath);
  let s = 'N';
  if (clean(p.conductor_material) === 'Aluminium') s += 'A';
  s += ({ XLPE: '2X', PVC: 'Y', EPR: '3G', LSHF: 'H' } as Record<string, string>)[ins] || '';
  if (screen === 'Copper Wire' || screen === 'Copper Tape') s += 'S';
  else if (screen === 'Aluminium Tape') s += 'H';
  if (p.water_blocking_insulation || p.water_blocking_screen || p.water_blocking_assembly) s += '(F)';
  if (armour === 'Steel Wire') s += 'R';
  else if (armour === 'Aluminium Wire') s += 'RA';
  else if (armour === 'Steel Tape' || armour === 'Aluminium Tape') s += 'B';
  s += ({ PVC: 'Y', LSHF: 'H', MDPE: '2Y', HDPE: '2Y' } as Record<string, string>)[sheath] || '';
  return s;
}

export interface TdsLayer {
  label: string;
  text: string;
  key: string;
}

/** Layers from the conductor outwards; the diagram legend numbers them 1..n in this order. */
export function layerList(p: TdsPayload): TdsLayer[] {
  const mat = clean(p.conductor_material) === 'Copper' ? 'Copper' : 'Aluminium';
  const ins = clean(p.insulation);
  const sh = clean(p.sheath);
  const screen = clean(p.metal_screen);
  const armour = clean(p.armour);
  const vclass = canonicalVoltageClass(p.voltage_class);
  const mv = vclass === 'M.V' || vclass === 'H.V';
  const cores = num(p.cores, 1);
  const shape = clean(specValue(p, 'conductor_shape', 'Circular'));
  const cls = clean(p.conductor_class) || 'Stranded';
  const out: TdsLayer[] = [];
  const add = (label: string, text: string, key: string) => out.push({ label, text, key });
  const shapeText = shape === 'Circular' ? (cls === 'Stranded' ? 'Compact circular' : 'Circular') : shape;
  add(`${mat} Conductor`, `${shapeText} ${cls.toLowerCase()} plain ${mat.toLowerCase()} conductor`, 'conductor');
  if (p.water_blocking_conductor) add('Conductor Water Blocking', 'Longitudinal water blocking at the conductor', 'conductor');
  if (specValue(p, 'mica_tape')) add('Mica Tape', 'Mica tape fire barrier over the conductor', 'mica');
  if (specValue(p, 'conductor_screen', mv)) add('Inner Semi Conductor (Conductor Screen)', 'Extruded by semi conducting layer as conductor screen', 'conductorScreen');
  add(`${ins} Insulation`, `${ins} insulated`, 'insulation');
  if (specValue(p, 'insulation_screen', mv)) add('Outer Semi Conductor (Insulation Screen)', 'Extruded by semi conducting layer as insulation screen (bonded type)', 'insulationScreen');
  if (p.water_blocking_insulation) add('S.C.W.B.T (Semi-Conductive Water Blocking Tape)', 'Semi-conductive water blocking tape applied before the screen', 'coreWater');
  if (screen === 'Copper Wire') {
    add('Copper Wires', 'Screened by copper wires', 'screen');
    add('O.H.Copper Tape (Open Helix Copper Tape)', 'Copper wire screen with open helix copper tape', 'screen');
  } else if (screen === 'Copper Tape') add('Copper Tape', 'Screened by copper tape', 'screen');
  else if (screen === 'Aluminium Tape') add('Aluminium Tape', 'Screened by aluminium tape', 'screen');
  if (p.water_blocking_screen) add('N.C.W.B.T (Non-Conductive Water Blocking Tape)', 'Non-conductive water blocking tape applied after the screen', 'screenWater');
  if (cores > 1) add('Laid-up Cores with Fillers', `${cores} cores laid up with fillers`, 'filler');
  if (p.water_blocking_assembly) add('Assembly Water Blocking', 'Water blocking binder around the laid-up cores', 'assemblyWater');
  if (specValue(p, 'assembly_tape')) add('Assembly Tape', 'Assembly binder tape', 'assemblyTape');
  if (specValue(p, 'lead_sheath')) add('Lead Sheath', 'Extruded lead sheath as moisture barrier', 'leadSheath');
  if (specValue(p, 'bedding', armour !== '' && armour !== 'None')) add('Bedding (Inner Covering)', 'Extruded inner covering (bedding)', 'bedding');
  if (armour !== '' && armour !== 'None') add(`${armour} Armour`, `${armour} armour for mechanical protection`, 'armour');
  if (specValue(p, 'tape_after_armour')) add('Binding Tape over Armour', 'Protective binding tape over the armour', 'tapeAfterArmour');
  if (specValue(p, 'laminated_aluminium_tape')) add('Laminated Aluminium Tape', 'Laminated aluminium tape moisture barrier', 'laminatedTape');
  if (p.water_blocking_sheath) add('Water Blocking Tape under Sheath', 'Water blocking layer under the outer sheath', 'underSheath');
  const colour = clean(p.sheath_color) || 'Black';
  add(`${sh} Sheath`, `And extruded by coloured ${(SHEATH[sh] || { long: sh }).long} as an outer sheath (${colour})`, 'sheath');
  return out;
}

/** Approximate bending radius (mm): 15 × OD single core, 12 × OD multicore, rounded to 5 mm. */
export function minimumBendingRadiusMm(outerDiameterMm: number, cores: number): number {
  return Math.round((outerDiameterMm * (cores === 1 ? 15 : 12)) / 5) * 5;
}

export interface TdsEstimate {
  pm: PhysicalModel;
  od: number;
  weight: number;
  bend: number;
}

export function estimate(p: TdsPayload): TdsEstimate {
  const pm = physicalModel(p);
  const cores = Math.max(1, Math.trunc(num(p.cores, 1)));
  const area = num(p.cross_section);
  const rhoC = clean(p.conductor_material) === 'Copper' ? 8.89 : 2.703;
  const ins = INSULATION[clean(p.insulation)] || INSULATION.XLPE;
  const sh = SHEATH[clean(p.sheath)] || SHEATH.PVC;
  const ann = (r1: number, r2: number) => Math.PI * (r2 * r2 - r1 * r1);
  const cl = pm.core_layers;
  const r0 = pm.conductor_radius;
  const r1 = r0 + cl.conductor_screen;
  const rM = r1 + cl.mica_tape;
  const rI = rM + cl.insulation;
  const r2 = rI + cl.insulation_screen;
  const rW = r2 + cl.water_blocking;
  const coreW = area * rhoC * 1.02 + ann(r0, r1) * 1.1 + ann(r1, rM) * 2.0 + ann(rM, rI) * ins.density + ann(rI, r2) * 1.1 + ann(r2, rW) * 0.7;
  let weight = coreW * cores;
  if (cores > 1) weight += Math.max(0, Math.PI * pm.assembly_radius ** 2 - cores * Math.PI * rW ** 2) * 0.9;
  const L = pm.collective_layers;
  let r = pm.assembly_radius;
  const step = (t: number, density: number) => {
    const w = ann(r, r + t) * density;
    r += t;
    return w;
  };
  const screen = clean(p.metal_screen);
  const csa = num(p.screen_csa, 0);
  weight += step(L.assembly_tape, 0.9) + step(L.assembly_water, 0.7);
  if (screen === 'Copper Wire' && csa > 0) {
    weight += csa * 8.89 * 1.02 * (clean(specValue(p, 'metal_screen_arrangement', 'Collective')) === 'Collective' ? 1 : cores);
    r += L.metal_screen;
  } else weight += step(L.metal_screen, screen.startsWith('Alu') ? 2.703 : 8.89);
  weight += step(L.screen_water, 0.7) + step(L.lead_sheath, 11.34) + step(L.bedding, 1.45);
  const armour = clean(p.armour);
  weight += step(L.armour, (armour.startsWith('Alu') ? 2.703 : 7.85) * (armour.includes('Wire') ? 0.8 : 1));
  weight += step(L.tape_after_armour, 0.9) + step(L.laminated_aluminium_tape, 1.3) + step(L.under_sheath_water, 0.7);
  weight += ann(r, r + pm.sheath_thickness) * sh.density;
  const od = pm.outer_diameter;
  return { pm, od, weight: Math.round(weight), bend: minimumBendingRadiusMm(od, cores) };
}

export interface TdsElectrical {
  size: number;
  r20: number;
  rac: number;
  theta: number;
  x: number;
  /** MV/HV only */
  c?: number;
  ic?: number;
  wd?: number;
}

export function electrical(p: TdsPayload): TdsElectrical {
  const mat = clean(p.conductor_material);
  const size = num(p.cross_section);
  const ins = INSULATION[clean(p.insulation)] || INSULATION.XLPE;
  const vclass = canonicalVoltageClass(p.voltage_class);
  const mv = vclass === 'M.V' || vclass === 'H.V';
  const pm = physicalModel(p);
  const cores = Math.max(1, Math.trunc(num(p.cores, 1)));
  const f = 50;
  const theta = ins.tmax;
  const alpha = mat === 'Copper' ? 0.00393 : 0.00403;
  const r20 = dcResistance20(mat, size);
  const rTheta = r20 * (1 + alpha * (theta - 20));
  const ks = clean(specValue(p, 'conductor_shape', 'Circular')) === 'Segmental' ? 0.435 : 1;
  const xs2 = ((8 * Math.PI * f * ks) / (rTheta / 1000)) * 1e-7;
  const ys = (xs2 * xs2) / (192 + 0.8 * xs2 * xs2);
  const rac = rTheta * (1 + ys);
  const cl = pm.core_layers;
  const d = 2 * (pm.conductor_radius + cl.conductor_screen);
  const D = d + 2 * cl.insulation;
  const spacing = cores === 1 ? pm.outer_diameter : 2 * pm.core_radius;
  const x = 0.1445 * Math.log10((2 * spacing) / (2 * pm.conductor_radius)) + 0.0157;
  const out: TdsElectrical = { size, r20, rac, theta, x };
  if (mv) {
    const C = ins.eps / (18 * Math.log(D / d));
    const u0 = U0_kV(p.voltage || '') * 1000;
    out.c = C;
    out.ic = 2 * Math.PI * f * C * 1e-6 * u0;
    out.wd = 3 * 2 * Math.PI * f * C * 1e-6 * u0 * u0 * ins.tand * 1e-3;
  }
  return out;
}
