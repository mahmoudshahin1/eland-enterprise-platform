/**
 * rc8: engineering estimate of a cable's geometry and weight from its construction (pure).
 *
 * Used when Cable Master has no measured outer diameter / weight yet (a custom design, or a released cable whose
 * weight was never filled): the container study, the drum check and the 3D model then work with realistic numbers
 * instead of a fixed 3 500 / 6 532 kg/km fallback. Measured Cable Master values always win over this estimate.
 *
 * Method (IEC 60502 style build-up, rounded):
 *   conductor Ø = √(4A/π) × fill factor (1.0 solid, 1.10 stranded / compacted, 1.15 flexible)
 *   insulation thickness by voltage and size (LV IEC 60502-1 table, MV 3.4–8.0 mm, HV 11+ mm)
 *   MV/HV: semiconductive screens 0.8 mm each; metallic screen 0.6 mm (tape) / wire layer from the screen CSA
 *   lay-up Ø = core Ø × lay-up factor (1, 2, 2.16, 2.42, 2.70, 3 for 1…6 cores), + bedding 1.0 mm when armoured
 *   armour: SWA wire Ø 1.25–2.5 mm by size, STA / AWA as tape / wire layer
 *   sheath thickness = max(1.4 (1.8 single core), 0.035·D + 1.0) mm
 *   weight = Σ (area × density): Cu 8.89, Al 2.70, XLPE 0.92, PVC 1.40, LSHF 1.50, PE 0.95, EPR 1.30, steel 7.85
 */

export interface CableConstructionInput {
  conductorMaterial?: string | null; // "Copper (Cu)" | "Aluminium (Al)" | "Copper" | "Cu" …
  conductorSize?: string | number | null; // mm²
  cores?: string | number | null;
  conductorClass?: string | null;
  voltage?: string | null; // "600/1000 V (0.6/1 kV)", "6.35/11 kV", "0.6/1 kV" …
  insulation?: string | null;
  screenType?: string | null;
  screenCSA?: string | number | null;
  armour?: string | null;
  sheathing?: string | null;
  bedding?: string | null;
}

export interface CableGeometry {
  conductorMaterial: 'Cu' | 'Al';
  sizeMm2: number;
  cores: number;
  uoKv: number;
  conductorDiameterMm: number;
  semiconMm: number;
  insulationMm: number;
  coreDiameterMm: number;
  metallicScreenMm: number;
  layupDiameterMm: number;
  beddingMm: number;
  armourMm: number;
  sheathMm: number;
  outerDiameterMm: number;
  weightKgKm: number;
  /** Always true: this is an estimate, never a Cable Master value. */
  estimated: true;
}

const DENSITY: Record<string, number> = { XLPE: 0.92, PVC: 1.4, LSHF: 1.5, PE: 0.95, HDPE: 0.95, MDPE: 0.94, EPR: 1.3, NYLON: 1.14 };

const num = (v: unknown): number | null => {
  const m = String(v ?? '').match(/[\d.]+/);
  if (!m) return null;
  const x = Number(m[0]);
  return Number.isFinite(x) && x > 0 ? x : null;
};

/** Phase-to-earth voltage U0 in kV from the usual wordings ("0.6/1 kV", "600/1000 V", "6.35/11 kV", "12/20 kV"). */
export function uoKvOf(voltage: string | null | undefined): number {
  const v = String(voltage || '');
  const kv = v.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*\(?\s*\d*\.?\d*\s*\)?\s*kV/i);
  if (kv) return Number(kv[1]);
  const volt = v.match(/(\d+)\s*\/\s*(\d+)\s*V\b/i);
  if (volt) return Number(volt[1]) / 1000;
  const single = v.match(/(\d+(?:\.\d+)?)\s*kV/i);
  if (single) return Number(single[1]) / 1.73;
  return 0.6;
}

function lvInsulation(size: number, insulation: string): number {
  // IEC 60502-1 nominal XLPE thickness (PVC a little thicker).
  const xlpe = size <= 16 ? 0.7 : size <= 35 ? 0.9 : size <= 50 ? 1.0 : size <= 95 ? 1.1 : size <= 120 ? 1.2 : size <= 150 ? 1.4 : size <= 185 ? 1.6 : size <= 240 ? 1.7 : size <= 300 ? 1.8 : size <= 400 ? 2.0 : 2.2;
  return /PVC/i.test(insulation) ? xlpe + 0.3 : xlpe;
}

function insulationThickness(uo: number, size: number, insulation: string): number {
  if (uo <= 1) return lvInsulation(size, insulation);
  if (uo <= 3.6) return 2.5;
  if (uo <= 6.35) return 3.4;
  if (uo <= 8.7) return 4.5;
  if (uo <= 12) return 5.5;
  if (uo <= 18) return 8.0;
  if (uo <= 26) return 9.0;
  if (uo <= 38) return 11.0;
  return 16.0 + Math.max(0, (uo - 64) * 0.08);
}

const LAYUP = [1, 1, 2, 2.16, 2.42, 2.7, 3.0];

const ring = (innerD: number, t: number) => (Math.PI / 4) * ((innerD + 2 * t) ** 2 - innerD ** 2); // mm²

export function estimateCableGeometry(input: CableConstructionInput): CableGeometry | null {
  const size = num(input.conductorSize);
  if (!size) return null;
  const cores = Math.max(1, Math.min(61, Math.round(num(input.cores) ?? 1)));
  const al = /\bAl\b|alumin/i.test(String(input.conductorMaterial || ''));
  const uo = uoKvOf(input.voltage);
  const insulation = String(input.insulation || 'XLPE');
  const fill = /class\s*1|solid/i.test(String(input.conductorClass || '')) ? 1.0 : /class\s*5|flex/i.test(String(input.conductorClass || '')) ? 1.15 : 1.1;
  const dCond = Math.sqrt((4 * size) / Math.PI) * fill;
  const semicon = uo > 1 ? 0.8 : 0;
  const tIns = insulationThickness(uo, size, insulation);
  const dCore = dCond + 2 * semicon + 2 * tIns + 2 * semicon;
  const screenText = String(input.screenType || '');
  const hasScreen = screenText && !/^none/i.test(screenText);
  const screenCsa = num(input.screenCSA) ?? (hasScreen ? (uo > 1 ? 16 : 0) : 0);
  // Metallic screen per core for single-core MV/HV, collective for multicore LV.
  const screenT = hasScreen ? (/wire/i.test(screenText) ? Math.max(0.5, Math.sqrt(screenCsa / 20)) : 0.2) : 0;
  const dCoreScreened = cores === 1 ? dCore + 2 * screenT : dCore;
  const dLay = dCoreScreened * (LAYUP[Math.min(cores, 6)] ?? Math.sqrt(cores) * 1.15) + (cores > 6 ? 1 : 0);
  const armour = String(input.armour || '');
  const armoured = armour && !/^none/i.test(armour);
  const bedding = armoured || (cores > 1 && hasScreen) ? Math.max(1.0, 0.02 * dLay + 0.6) : cores > 1 ? 0.8 : 0;
  const dBed = dLay + 2 * bedding + (cores > 1 && hasScreen ? 2 * screenT : 0);
  const armourT = !armoured ? 0 : /STA|DSTA|ATA/i.test(armour) ? 1.0 : dBed < 25 ? 1.25 : dBed < 35 ? 1.6 : dBed < 60 ? 2.0 : 2.5;
  const dArm = dBed + 2 * armourT;
  const sheathT = Math.max(cores === 1 ? 1.8 : 1.4, 0.035 * dArm + 1.0);
  const dOuter = dArm + 2 * sheathT;

  // Masses (kg/km = mm² × g/cm³)
  const rhoCond = al ? 2.7 : 8.89;
  const rhoIns = DENSITY[insulation.toUpperCase()] ?? 0.92;
  const rhoSheath = DENSITY[String(input.sheathing || 'PVC').toUpperCase().replace(/\s.*/, '')] ?? 1.4;
  let w = cores * size * rhoCond * 1.02; // lay-length allowance
  w += cores * ring(dCond, tIns + 2 * semicon) * rhoIns;
  if (hasScreen) w += (screenCsa || cores * Math.PI * dCore * screenT) * 8.89 * (cores === 1 ? 1 : 1);
  // fillers / bedding (approx. PVC)
  const fillerArea = Math.max(0, (Math.PI / 4) * dLay ** 2 - cores * (Math.PI / 4) * dCoreScreened ** 2) * 0.35;
  w += fillerArea * 1.4 + ring(dLay, bedding) * 1.4;
  if (armoured) w += ring(dBed, armourT) * 7.85 * (/AWA|ATA/i.test(armour) ? 2.7 / 7.85 : 0.9);
  w += ring(dArm, sheathT) * rhoSheath;

  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    conductorMaterial: al ? 'Al' : 'Cu',
    sizeMm2: size,
    cores,
    uoKv: uo,
    conductorDiameterMm: r1(dCond),
    semiconMm: semicon,
    insulationMm: tIns,
    coreDiameterMm: r1(dCore),
    metallicScreenMm: r1(screenT),
    layupDiameterMm: r1(dLay),
    beddingMm: r1(bedding),
    armourMm: armourT,
    sheathMm: r1(sheathT),
    outerDiameterMm: r1(dOuter),
    weightKgKm: Math.round(w),
    estimated: true,
  };
}

/** Construction read from an inquiry line (configuration payload first, then the description). */
export function constructionFromLine(line: {
  configurationPayload?: Record<string, unknown> | null;
  cableDescription?: string | null;
  conductor?: string | null;
  conductorSize?: string | null;
  voltage?: string | null;
}): CableConstructionInput {
  const p = (line.configurationPayload || {}) as Record<string, unknown>;
  const sel = (p.engineeringSelections || p.selections || p) as Record<string, unknown>;
  const desc = String(line.cableDescription || '');
  const m = desc.match(/(\d+)\s*[xX×]\s*(\d+(?:\.\d+)?)/);
  const pick = (k: string) => (typeof sel[k] === 'string' || typeof sel[k] === 'number' ? String(sel[k]) : null);
  return {
    conductorMaterial: pick('conductorMaterial') || line.conductor || (/^\s*Al\b/i.test(desc) ? 'Al' : 'Cu'),
    conductorSize: pick('conductorSize') || line.conductorSize || (m ? m[2] : null),
    cores: pick('cores') || (m ? m[1] : null),
    conductorClass: pick('conductorClass'),
    voltage: pick('voltage') || line.voltage || (desc.match(/\d+(?:\.\d+)?\/\d+(?:\.\d+)?\s*kV/i)?.[0] ?? null),
    insulation: pick('insulation') || (desc.match(/XLPE|PVC|EPR|LSHF/i)?.[0] ?? 'XLPE'),
    screenType: pick('screenType') || (/CWS|Copper Wire/i.test(desc) ? 'Copper Wire' : /CTS|Copper Tape/i.test(desc) ? 'Copper Tape' : 'None'),
    screenCSA: pick('screenCSA') || (desc.match(/\/(\d+)\s*mm2/i)?.[1] ?? null),
    armour: pick('armour') || (desc.match(/\b(SWA|STA|AWA|DSTA)\b/)?.[0] ?? 'None'),
    sheathing: pick('sheathing') || (desc.match(/\b(LSHF|MDPE|HDPE|PE|PVC)\b(?![\s\S]*\b(LSHF|MDPE|HDPE|PE|PVC)\b)/)?.[0] ?? 'PVC'),
  };
}
