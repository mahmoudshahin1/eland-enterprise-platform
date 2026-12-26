import {
  VoltageClassCode,
} from '../types';

// -------------------------------------------------------------
// DEFAULT PRELOADED MASTER VALUES (SEEDED) - 11 STEP TAXONOMY
// -------------------------------------------------------------

// 1. CABLE FAMILY & SUB-TYPES
export const DEFAULT_CABLE_FAMILIES = [
  { code: 'UGC', label: 'UGC Power Cable', desc: 'Underground power cables for buried, duct, trench & tray power distribution (LV, MV, HV, EHV)' },
  { code: 'OHL', label: 'OHL', desc: 'Bare overhead transmission conductors (AAC, AAAC, ACSR)' },
  { code: 'ABC', label: 'ABC', desc: 'Self-supporting insulated Aerial Bundled Cables for aerial distribution' },
  { code: 'SINGLE', label: 'Single Core', desc: 'High ampacity single-conductor power cables across LV/MV/HV/EHV' },
  { code: 'CONTROL', label: 'Signal & Control', desc: 'Multi-core signaling, substation automation & instrumentation cables' },
  { code: 'TELECOM', label: 'Telecom', desc: 'Copper pair/quad, coaxial & telecommunication cables' },
];

// 2. VOLTAGE (Level, U0/U, Um)
export const DEFAULT_VOLTAGE_CLASSES: VoltageClassCode[] = ['LV', 'MV', 'HV', 'EHV'];

export const DEFAULT_STANDARDS = [
  'IEC 60502-1 (0.6/1 kV to 1.8/3 kV)',
  'IEC 60502-2 (6 kV to 30 kV)',
  'IEC 60840 (30 kV to 150 kV)',
  'IEC 62067 (150 kV to 500 kV)',
  'IEC 60228 (Conductor Standards)',
  'BS 5467 (LV XLPE SWA Armoured)',
  'BS 6724 (LV LSHF SWA Armoured)',
  'BS 6622 (MV PVC Armoured)',
  'BS 7835 (MV LSHF Armoured)',
  'SEC 01-TMSS-01 (Saudi Electricity Co)',
  'Saudi Aramco 15-SAMSS-502',
  'EN 50575 (CPR Euroclasses)',
  'IEC 60332-1 / IEC 60332-3 (Flame Retardancy)',
  'IEC 60754 (Halogen Acid Gas)',
  'IEC 61034 (Smoke Density)',
];

// 3. CONDUCTOR (Material, Class, Shape, Compacting, CSA, Core Qty, Water Blocking)
export const DEFAULT_CONDUCTOR_MATERIALS = [
  { code: 'CU', label: 'Copper (Cu)', desc: 'Electrolytic Plain Annealed Copper (IEC 60228 Class 1/2/5)' },
  { code: 'AL', label: 'Aluminium (Al)', desc: 'EC Grade Stranded Aluminium / Aluminium Alloy' },
];

export const DEFAULT_CONDUCTOR_CLASSES = [
  'Class 1 — Solid',
  'Class 2 — Stranded',
  'Class 5 — Flexible',
];

export const DEFAULT_CONDUCTOR_SIZES = [
  '0.5',
  '0.75',
  '1.0',
  '1.5',
  '2.5',
  '4',
  '6',
  '10',
  '16',
  '25',
  '35',
  '50',
  '70',
  '95',
  '120',
  '150',
  '185',
  '240',
  '300',
  '400',
  '500',
  '630',
  '800',
  '1000',
  '1200',
  '1600',
  '2000',
  '2500',
];

export const DEFAULT_CORE_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 19, 24, 27, 30, 37, 48, 61];

// 4. INSULATION (XLPE, PVC, LSHF, EPR)
export const DEFAULT_INSULATIONS = ['XLPE', 'PVC', 'LSHF', 'EPR'];

// 6. SCREENING (None, Copper Tape, Copper Wire, Aluminium Tape, Other)
export const DEFAULT_SCREEN_TYPES = [
  'None',
  'Copper Tape',
  'Copper Wire',
  'Aluminium Tape',
  'Other approved screen',
  'Copper Wire + Equalising Tape',
  'Lead Sheath',
];

// 7. ARMOUR (None, SWA, STA, AWA, ATA)
export const DEFAULT_ARMOUR_TYPES = [
  'None',
  'SWA',
  'STA',
  'AWA',
  'ATA',
  'DSTA',
  'GSWB (Galvanised Steel Wire Braid)',
];

// 8. SHEATH (PVC, PE, LSHF)
export const DEFAULT_SHEATHINGS = [
  'PVC',
  'PE',
  'LSHF',
  'MDPE',
  'HDPE',
  'Polyamide / Nylon',
  'Lead Alloy',
];

export const DEFAULT_SPECIAL_ADDITIVES = [
  'None',
  'UV Resistant (ASTM G154 / ISO 4892)',
  'Flame Retardant (IEC 60332-1 / IEC 60332-3 Category A/B/C)',
  'Low Smoke Zero Halogen (IEC 60754 / IEC 61034)',
  'Oil & Hydrocarbon Resistant (UIC 895 / NEK 606)',
  'Sunlight Resistant (UL 1581)',
  'Substation Grade Anti-Vibration',
  'Low Temperature Resistant (-40°C)',
];

export const DEFAULT_CPR_CLASSES = [
  'N/A',
  'B2ca-s1a,d1,a1',
  'Cca-s1b,d1,a1',
  'Dca-s2,d2,a2',
  'Eca',
  'Fca',
];

// 10. CORE IDENTIFICATION (Core Color, Numbering, Customer-specific)
export const DEFAULT_CORE_COLORS = [
  'Black',
  'Brown',
  'Grey',
  'Blue',
  'Red',
  'Yellow',
  'Green/Yellow',
  'White',
  'Orange',
  'Natural',
  'Numbered',
];

// -------------------------------------------------------------
// LOCAL STORAGE MASTER DATA STORAGE SERVICE
// -------------------------------------------------------------
const STORAGE_KEY_CUSTOM_MASTER = 'energya_v2_custom_master_params';

export function getCustomMasterParams(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CUSTOM_MASTER);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    console.error('Failed to load custom master parameters:', e);
    return {};
  }
}

export function saveCustomMasterParams(params: Record<string, string[]>): void {
  try {
    localStorage.setItem(STORAGE_KEY_CUSTOM_MASTER, JSON.stringify(params));
    window.dispatchEvent(new CustomEvent('v2MasterParametersUpdated', { detail: params }));
  } catch (e) {
    console.error('Failed to save custom master parameters:', e);
  }
}
