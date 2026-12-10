/**
 * Technical Data Sheet model: maps one Cable Master record onto the sections of the printed sheet.
 *
 * Rules:
 * - The sheet carries NO customer name or customer logo — it is a product document, not a customer document.
 * - Real Cable Master overall diameter / weight always win over the engineering estimate.
 * - The DRAFT notice appears only while the cable is not approved by the Technical Office.
 */

import {
  INSULATION,
  SHEATH,
  canonicalVoltageClass,
  clean,
  designation,
  electrical,
  estimate,
  layerList,
  minimumBendingRadiusMm,
  num,
  physicalModel,
  standardInsulationThickness,
  voltageLabel,
  type PhysicalModel,
  type TdsLayer,
  type TdsPayload,
} from './tdsEngineering';

export interface TdsCableInput {
  materialNumber: string;
  description: string;
  family?: string | null;
  voltage?: string | null;
  conductor?: string | null;
  conductorSize?: string | null;
  cores?: string | null;
  insulation?: string | null;
  screen?: string | null;
  armour?: string | null;
  sheath?: string | null;
  sheathColour?: string | null;
  standard?: string | null;
  /** Real overall diameter (mm) from Cable Master. */
  diameterMm?: number | null;
  /** Real weight (kg/km) from Cable Master. */
  weightKgKm?: number | null;
  approvalStatus?: string | null;
}

export interface TdsOptions {
  issuedOn?: Date;
  revision?: string;
}

/** A cable counts as approved by the Technical Office only with an explicit APPROVED status. */
export function isCableApprovedByTechnicalOffice(approvalStatus: string | null | undefined): boolean {
  const s = String(approvalStatus || '').toUpperCase();
  return s === 'APPROVED' || s === 'APPROVED_MAPPING';
}

const pick = (re: RegExp, ...sources: Array<string | null | undefined>): string | null => {
  for (const src of sources) {
    const m = src ? re.exec(src) : null;
    if (m) return m[1] ?? m[0];
  }
  return null;
};

/** "600/1000 V", "0.6/1 kV", "0.6/1kV (1.2)", "300/500V" → '0.6/1kV' | '0.6/1kV' | '0.6/1kV' | '300/500V'. */
export function normalizeVoltage(...sources: Array<string | null | undefined>): string {
  for (const src of sources) {
    const m = src ? /([\d.]+)\s*\/\s*([\d.]+)\s*(k?V)/i.exec(src) : null;
    if (!m) continue;
    const u0 = Number(m[1]);
    const u = Number(m[2]);
    if (/^k/i.test(m[3])) return `${u0}/${u}kV`;
    return u0 >= 600 ? `${u0 / 1000}/${u / 1000}kV` : `${u0}/${u}V`;
  }
  return '0.6/1kV';
}

function voltageClassOf(voltage: string): 'L.V' | 'M.V' | 'H.V' {
  const m = /([\d.]+)\/([\d.]+)(k?V)/i.exec(voltage);
  if (!m) return 'L.V';
  const uKv = /^k/i.test(m[3]) ? Number(m[2]) : Number(m[2]) / 1000;
  return uKv <= 1 ? 'L.V' : uKv <= 36 ? 'M.V' : 'H.V';
}

export function tdsPayloadFromCable(cable: TdsCableInput): TdsPayload {
  const text = `${cable.description || ''} ${cable.insulation || ''} ${cable.screen || ''} ${cable.armour || ''} ${cable.sheath || ''}`;
  const sizeFromDescription = pick(/\d+\s*[xX]\s*([\d.]+)/, cable.description);
  const size = num(cable.conductorSize, 0) || num(sizeFromDescription, 0) || 1;
  const cores = Math.max(1, Math.trunc(num(cable.cores, 0) || num(pick(/(\d+)\s*[xX]\s*[\d.]+/, cable.description), 1)));
  const voltage = normalizeVoltage(cable.voltage, cable.description);
  const vclass = voltageClassOf(voltage);
  const insulation = (pick(/\b(XLPE|EPR|PVC|LSHF)\b/i, cable.insulation, cable.description) || 'XLPE').toUpperCase();
  const screenText = `${cable.screen || ''} ${cable.description || ''}`;
  const metalScreen = /copper\s*wire|\bCWS\b/i.test(screenText)
    ? 'Copper Wire'
    : /copper\s*tape|\bCTS\b/i.test(screenText)
      ? 'Copper Tape'
      : /alumin\w*\s*tape|\bATS\b/i.test(screenText)
        ? 'Aluminium Tape'
        : 'None';
  const armourText = `${cable.armour || ''} ${cable.description || ''}`;
  const armour = /\b(SWA|GSWB|SWB)\b/i.test(armourText)
    ? 'Steel Wire'
    : /\bAWA\b/i.test(armourText)
      ? 'Aluminium Wire'
      : /\bSTA\b|\bDSTA\b/i.test(armourText)
        ? 'Steel Tape'
        : /\bATA\b/i.test(armourText)
          ? 'Aluminium Tape'
          : 'None';
  // Descriptions read "Cu / <insulation>[/screen] / <sheath> <voltage> …": the sheath is the last material before the voltage.
  const beforeVoltage = String(cable.description || '').split(/\d+(?:\.\d+)?\s*\/\s*\d/)[0];
  const descriptionMaterials = beforeVoltage.match(/\b(LSHF|MDPE|HDPE|PVC|PE)\b/gi) || [];
  const sheathRaw = (pick(/\b(LSHF|MDPE|HDPE|PVC|PE)\b/i, cable.sheath) || descriptionMaterials[descriptionMaterials.length - 1] || 'PVC').toUpperCase();
  const sheath = sheathRaw === 'PE' ? 'MDPE' : sheathRaw;
  const payload: TdsPayload = {
    conductor_material: /alum/i.test(`${cable.conductor || ''} ${cable.description || ''}`) || /^Al\b/i.test(cable.description || '') ? 'Aluminium' : 'Copper',
    conductor_class: 'Stranded',
    cores,
    cross_section: size,
    voltage,
    voltage_class: vclass,
    insulation,
    metal_screen: metalScreen,
    armour,
    sheath,
    sheath_color: clean(cable.sheathColour) || 'Black',
    standard: clean(String(cable.standard || '').replace(/\s*\(.*\)\s*$/, '')) || (vclass === 'L.V' ? 'IEC 60502-1' : vclass === 'M.V' ? 'IEC 60502-2' : 'IEC 60840'),
    specifications: {},
  };
  const thickness = standardInsulationThickness(payload);
  if (thickness) payload.insulation_thickness = thickness;
  if (cable.diameterMm && cable.diameterMm > 0) payload.specifications = { outer_diameter_manual: cable.diameterMm };
  return payload;
}

const CATEGORY: Record<string, string> = { 'L.V': 'LOW VOLTAGE POWER CABLE', 'M.V': 'MEDIUM VOLTAGE POWER CABLE', 'H.V': 'HIGH VOLTAGE POWER CABLE' };
const CLASS_NO: Record<string, string> = { Solid: '1', Stranded: '2', Flexible: '5' };

export interface TdsElectricalRow {
  size: string;
  r20: string;
  rTheta: string;
  reactance: string;
  capacitance: string;
  chargingCurrent: string;
  dielectricLoss: string;
  currentAir: string;
  currentGround: string;
}

export interface TdsSheet {
  documentNumber: string;
  revision: string;
  issued: string;
  materialNumber: string;
  categoryTitle: string;
  designation: string;
  voltageLabel: string;
  keySpecs: string[];
  /** True only while the cable is not approved by the Technical Office. */
  draft: boolean;
  draftNotice: string;
  legend: Array<{ n: number; label: string; key: string }>;
  general: Array<{ label: string; value: string; emphasis?: boolean }>;
  construction: string[];
  tests: string[];
  marking: { brand: string; line1: string; line2: string; meter: string; note: string };
  packing: string[];
  sheathing: { material: string; colour: string; note: string };
  electricalTemps: Array<{ label: string; value: string }>;
  electrical: TdsElectricalRow;
  specification: { coresBySize: string; overallDiameter: string; weight: string; bendingRadius: string; screenCsa: string; packingType: string };
  specificationNotes: string[];
  electricalNote: string;
  preparedBy: string;
  date: string;
  icons: Array<{ key: 'temperature' | 'flame' | 'bend'; title: string; subtitle: string }>;
  /** Geometry for the diagrams (cut-away + cross-section). */
  payload: TdsPayload;
  physical: PhysicalModel;
  layers: TdsLayer[];
}

const fmtDate = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
const dash = '—';
const fmt = (n: number | null | undefined, digits: number) => (n == null || !Number.isFinite(n) ? dash : String(Number(n.toFixed(digits))));

export function buildTdsSheet(cable: TdsCableInput, options: TdsOptions = {}): TdsSheet {
  const issuedOn = options.issuedOn || new Date();
  const payload = tdsPayloadFromCable(cable);
  const vclass = canonicalVoltageClass(payload.voltage_class);
  const mv = vclass === 'M.V' || vclass === 'H.V';
  const cores = Math.max(1, Math.trunc(num(payload.cores, 1)));
  const size = num(payload.cross_section);
  const ins = INSULATION[clean(payload.insulation)] || INSULATION.XLPE;
  const sh = SHEATH[clean(payload.sheath)] || SHEATH.PVC;
  const std = clean(payload.standard);
  const cls = clean(payload.conductor_class) || 'Stranded';
  const mat = clean(payload.conductor_material) === 'Copper' ? 'Copper' : 'Aluminium';
  const matShort = mat === 'Copper' ? 'Cu' : 'Al';
  const screen = clean(payload.metal_screen);
  const armour = clean(payload.armour);
  const colour = clean(payload.sheath_color) || 'Black';
  const layers = layerList(payload);
  const est = estimate(payload);
  const physical = physicalModel(payload);
  const realOd = cable.diameterMm && cable.diameterMm > 0 ? cable.diameterMm : null;
  const realWeight = cable.weightKgKm && cable.weightKgKm > 0 ? cable.weightKgKm : null;
  const od = realOd ?? est.od;
  const weight = realWeight ?? est.weight;
  const bend = minimumBendingRadiusMm(od, cores);
  const elec = electrical(payload);
  const designationText = designation(payload);
  const approved = isCableApprovedByTechnicalOffice(cable.approvalStatus);
  const screenTok = screen === 'Copper Wire' ? 'CWS' : screen === 'Copper Tape' ? 'CTS' : screen === 'Aluminium Tape' ? 'ATS' : '';
  const armourTok = armour === 'Steel Wire' ? 'SWA' : armour === 'Aluminium Wire' ? 'AWA' : armour === 'Steel Tape' ? 'STA' : armour === 'Aluminium Tape' ? 'ATA' : '';
  const shortDescription = `${matShort} / ${[clean(payload.insulation), screenTok, armourTok, clean(payload.sheath)].filter(Boolean).join('/')} ${designationText}`;
  const voltage = voltageLabel(clean(payload.voltage));
  const marking = [matShort.toUpperCase(), clean(payload.insulation), clean(payload.sheath)].join('/');

  const general: TdsSheet['general'] = [
    { label: 'Short Description', value: shortDescription },
    { label: 'Voltage', value: voltage },
    { label: 'Conductor', value: `${cls} Circular${cls === 'Stranded' ? ' Compacted' : ''} ${mat} Conductor according to IEC 60228 Class ${CLASS_NO[cls] || '2'}` },
  ];
  if (mv) {
    general.push({ label: 'Inner Semi Conductor', value: 'Extruded semi-conducting conductor screen' });
    general.push({ label: 'Outer Semi Conductor', value: 'Extruded semi-conducting insulation screen (bonded type)' });
  }
  general.push({ label: 'Insulation / Temperature', value: `${ins.name} according to ${std} / ${ins.tmax}°C` });
  if (screen && screen !== 'None') general.push({ label: 'Screening Type', value: screen });
  if (armour && armour !== 'None') general.push({ label: 'Armour', value: `${armour} armour` });
  general.push({ label: 'Sheathing Material / Color', value: `${sh.name} / ${colour}` });

  const keySpecs = [`${mat} Conductor`, `${clean(payload.insulation)} Insulation`, `${clean(payload.sheath)} Sheath`, std];
  if (screen && screen !== 'None') keySpecs.splice(2, 0, `${screen} Screen`);

  return {
    documentNumber: `TDS-${cable.materialNumber}`,
    revision: options.revision || '00',
    issued: fmtDate(issuedOn),
    materialNumber: cable.materialNumber,
    categoryTitle: CATEGORY[vclass] || CATEGORY['L.V'],
    designation: designationText,
    voltageLabel: voltage,
    keySpecs,
    draft: !approved,
    draftNotice: 'DRAFT — calculated values pending Technical Office review',
    legend: layers.map((layer, index) => ({ n: index + 1, label: layer.label, key: layer.key })),
    general,
    construction: layers.map((layer) => layer.text.replace(/^And extruded by/, 'And extruded by')),
    tests: [
      `Routine tests generally to ${std} are performed on the cables and test certificate will be supplied on request.`,
      'Electrical Resistance of the conductors shall be tested on IEC 60228',
      `Voltage Test: No breakdown of the insulation shall occur. The applied Voltage and duration will be as Per ${std}`,
    ],
    marking: {
      brand: 'ENERGYA POWER CABLES',
      line1: `No. of Cores x Size MM² ${voltage}`,
      line2: `${marking} ${std} ${issuedOn.getFullYear()}`,
      meter: 'Meter Marking',
      note: 'This information shall be written on metallic tag nailed properly to the flange.',
    },
    packing: [
      'Cable shall be supplied in lengths as indicated in technical schedule or wooden or steel reels up to the manufacturer.',
      'Both ends of the cable shall be sealed to prevent the ingress of moisture during transportation and storage.',
      'Each reel shall be marked with type, size and length of cable, and weight.',
    ],
    sheathing: {
      material: sh.name,
      colour,
      note: 'This information shall be written on metallic tag nailed properly to the flange.',
    },
    electricalTemps: [
      { label: 'Maximum conductor operating temperature', value: `${ins.tmax} °C` },
      { label: 'Max. temperature at S.C. For conductor (max 5s)', value: `${ins.tsc} °C` },
      { label: 'Maximum conductor temperature during S.C.C.', value: `${ins.tsc} °C` },
    ],
    electrical: {
      size: `${cores} X ${size}`,
      r20: fmt(elec.r20, 4),
      rTheta: fmt(elec.rac, 3),
      reactance: fmt(elec.x, 3),
      capacitance: fmt(elec.c, 3),
      chargingCurrent: fmt(elec.ic, 3),
      dielectricLoss: fmt(elec.wd, 3),
      currentAir: dash,
      currentGround: dash,
    },
    specification: {
      coresBySize: `${cores} X ${size}`,
      overallDiameter: fmt(od, 1),
      weight: fmt(weight, 0),
      bendingRadius: String(bend),
      screenCsa: dash,
      packingType: 'wooden drum',
    },
    specificationNotes: [
      '* Insulation and sheath thickness will be measured according to related Standard',
      '* The nominal values are provided for reference only, as per the applicable standards, and are not subjected to physical measurements.',
    ],
    electricalNote: '* The above data is approximate and subjected to manufacturing tolerance.',
    preparedBy: 'Energya Technical Office',
    date: fmtDate(issuedOn).replace(/\//g, ' / '),
    icons: [
      { key: 'temperature', title: 'Max. Conductor Operating Temp.', subtitle: `${ins.tmax}°C` },
      { key: 'flame', title: 'Flame Retardant', subtitle: 'IEC 60332-1-2' },
      { key: 'bend', title: 'Min. bending radius', subtitle: 'As per the technical specification' },
    ],
    payload,
    physical,
    layers,
  };
}
