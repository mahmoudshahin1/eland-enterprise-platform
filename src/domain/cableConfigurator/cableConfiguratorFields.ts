/**
 * Cable Technical Parameter Configurator — the governed field catalogue.
 *
 * Ported (logic only) from the legacy OneFlow `public/assets/cablecfg.js` (lines 7-44): the 28 parameters in
 * their legacy order, grouped into the same 7 sections, with the same option lists and the same required set.
 * Pure data: no React, no I/O.
 */

export const CABLE_FAMILIES = ['UGC Power Cable', 'OHL', 'ABC', 'Single Core', 'Signal & Control', 'Telecom'] as const;

export const VOLTAGE_CLASSES = ['LV', 'MV', 'HV', 'EHV'] as const;
export type ConfiguratorVoltageClass = (typeof VOLTAGE_CLASSES)[number];

export const VOLT_BY_CLASS: Readonly<Record<ConfiguratorVoltageClass, readonly string[]>> = {
  LV: ['300/500 V', '450/750 V', '600/1000 V (0.6/1 kV)', '1800/3000 V (1.8/3 kV)'],
  MV: ['3.6/6 kV', '6/10 kV', '6.35/11 kV', '8.7/15 kV', '12/20 kV', '18/30 kV', '20.8/36 kV'],
  HV: ['38/66 kV', '64/110 kV', '76/132 kV', '87/150 kV'],
  EHV: ['127/220 kV', '160/275 kV', '230/400 kV', '290/500 kV'],
};

const STANDARDS = [
  'IEC 60502-1',
  'IEC 60502-2',
  'IEC 60840',
  'IEC 62067',
  'BS 5467',
  'BS 6724',
  'BS 6622',
  'BS 7835',
  'SEC 01-TMSS-01',
  'Saudi Aramco 15-SAMSS-502',
];
const SIZES = [
  '0.5', '0.75', '1.0', '1.5', '2.5', '4', '6', '10', '16', '25', '35', '50', '70', '95', '120', '150', '185', '240',
  '300', '400', '500', '630', '800', '1000', '1200', '1600', '2000', '2500',
];
const CORES = ['1', '2', '3', '4', '5', '6', '7', '8', '10', '12', '16', '19', '24', '27', '30', '37', '48', '61'];
const YES_NO = ['No', 'Yes'];

/** Colours a single core can carry. */
export const CORE_COLOURS = [
  'Black', 'Brown', 'Grey', 'Blue', 'Red', 'Yellow', 'Green/Yellow', 'White', 'Orange', 'Natural', 'Numbered',
] as const;

/** Standard IEC core identification, pre-filled when the number of cores changes (1 to 5 cores). */
export const STD_COLORS: Readonly<Record<number, readonly string[]>> = {
  1: ['Black'],
  2: ['Brown', 'Blue'],
  3: ['Brown', 'Black', 'Grey'],
  4: ['Brown', 'Black', 'Grey', 'Blue'],
  5: ['Brown', 'Black', 'Grey', 'Blue', 'Green/Yellow'],
};

/** Per-core colour inputs stop at 8 cores (above that cores are numbered). */
export const MAX_COLOURED_CORES = 8;

export const CONFIGURATOR_FIELD_KEYS = [
  'family', 'voltageClass', 'voltage', 'standard',
  'conductorMaterial', 'conductorClass', 'conductorShape', 'conductorSize', 'conductorWaterTight',
  'cores', 'insulationColor',
  'insulation', 'outerSemiConductor',
  'screenType', 'screenCSA', 'screenWaterTight', 'bedding', 'armour', 'armourWaterTight',
  'sheathing', 'sheathingColor', 'waterTight', 'termiteProtection', 'uvResistant',
  'cprClass', 'specialArea', 'specialAdditives', 'customerIdentification',
] as const;

export type ConfiguratorFieldKey = (typeof CONFIGURATOR_FIELD_KEYS)[number];

export type ConfiguratorSectionId = 'fv' | 'cd' | 'ci' | 'in' | 'sa' | 'sh' | 'sp';

/** A configuration as the customer builds it: one value per field, plus one colour per core. */
export type ConfiguratorSelections = Partial<Record<ConfiguratorFieldKey, string>> & { coreColors?: string[] };

export interface ConfiguratorField {
  /** 1-based number shown in front of the label, as in legacy. */
  no: number;
  key: ConfiguratorFieldKey;
  label: string;
  section: ConfiguratorSectionId;
  /** Static options; `voltage` depends on the class and is resolved through `optionsFor`. */
  options: readonly string[];
  required: boolean;
}

export interface ConfiguratorSection {
  id: ConfiguratorSectionId;
  title: string;
  step: string;
  description: string;
  fields: readonly ConfiguratorFieldKey[];
}

type FieldRow = [ConfiguratorFieldKey, string, readonly string[], boolean];

const SECTION_ROWS: ReadonlyArray<Omit<ConfiguratorSection, 'fields'> & { rows: FieldRow[] }> = [
  {
    id: 'fv', title: '1. Family & Voltage', step: 'Family & Voltage',
    description: 'Operating application, voltage classification, and design standards',
    rows: [
      ['family', 'Cable Family', CABLE_FAMILIES, true],
      ['voltageClass', 'Voltage Level / Class', VOLTAGE_CLASSES, true],
      ['voltage', 'Voltage Rating / Level', [], true],
      ['standard', 'Standard & Specification', STANDARDS, true],
    ],
  },
  {
    id: 'cd', title: '2. Conductor Details', step: 'Conductor',
    description: 'Metallurgy, stranded class, geometric cross-section, and water blocking',
    rows: [
      ['conductorMaterial', 'Conductor Material', ['Copper (Cu)', 'Aluminium (Al)'], true],
      ['conductorClass', 'Construction Class', ['Class 1 — Solid', 'Class 2 — Stranded', 'Class 5 — Flexible'], true],
      ['conductorShape', 'Conductor Shape', ['Round (re / rm)', 'Compacted Round (rm)', 'Sector Shaped (se / sm)', 'Segmental / Milliken (5 or 6 segments)'], false],
      ['conductorSize', 'Conductor Size (mm²)', SIZES, true],
      ['conductorWaterTight', 'Conductor Water Blocking', YES_NO, false],
    ],
  },
  {
    id: 'ci', title: '3. Cores & Identification', step: 'Cores & Colors',
    description: 'Core count configuration and individual core identification',
    rows: [
      ['cores', 'No. of Cores', CORES, true],
      ['insulationColor', 'Insulation Color', ['Natural', 'Black', 'Red', 'Blue', 'Brown', 'Grey', 'Yellow', 'Green/Yellow', 'N/A'], false],
    ],
  },
  {
    id: 'in', title: '4. Insulation System', step: 'Insulation',
    description: 'Primary dielectric compound and semiconductor screening layers',
    rows: [
      ['insulation', 'Insulation Material', ['XLPE', 'PVC', 'LSHF', 'EPR'], true],
      ['outerSemiConductor', 'Outer Semi-Conductor', ['Not Applicable (LV)', 'Extruded Bonded Semi-Conductor', 'Extruded Cold Strippable (Easy-Strip)', 'Semi-Conducting Tape & Varnish'], false],
    ],
  },
  {
    id: 'sa', title: '5. Screening & Armouring', step: 'Screen & Armour',
    description: 'Electromagnetic shield, bedding, and mechanical armour protection',
    rows: [
      ['screenType', 'Screen Type', ['None', 'Copper Tape', 'Copper Wire', 'Aluminium Tape', 'Copper Wire + Equalising Tape', 'Lead Sheath', 'Other approved screen'], false],
      ['screenCSA', 'Screen Cross-Section (CSA)', ['None', '1.5 mm²', '2.5 mm²', '4 mm²', '6 mm²', '10 mm²', '16 mm²', '25 mm²', '35 mm²', '50 mm²', '70 mm²', '95 mm²', '120 mm²', '150 mm²', '185 mm²', '240 mm²'], false],
      ['screenWaterTight', 'Screen Water Tightness', YES_NO, false],
      ['bedding', 'Inner Sheath / Bedding', ['Extruded PVC Bedding', 'Extruded LSHF Bedding', 'Extruded PE Bedding', 'Lapped / Non-hygroscopic Tape', 'Not Applicable'], false],
      ['armour', 'Armour Layer', ['None', 'SWA', 'STA', 'AWA', 'ATA', 'DSTA', 'GSWB (Galvanised Steel Wire Braid)'], false],
      ['armourWaterTight', 'Armour Water Tightness', YES_NO, false],
    ],
  },
  {
    id: 'sh', title: '6. Sheathing & Outer Layers', step: 'Sheathing',
    description: 'Outer jacket material, color, and barrier protection',
    rows: [
      ['sheathing', 'Outer Sheath (Jacket)', ['PVC', 'PE', 'LSHF', 'MDPE', 'HDPE', 'Polyamide / Nylon', 'Lead Alloy'], true],
      ['sheathingColor', 'Outer Sheath Color', ['Black', 'Red', 'Blue', 'Brown', 'Grey', 'Orange', 'Yellow', 'Green', 'Green/Yellow', 'Natural'], false],
      ['waterTight', 'Water Tight / Water Blocking', YES_NO, false],
      ['termiteProtection', 'Termite / Rodent Protection', ['None', 'Anti-Termite (Polyamide-12 Outer Jacket)', 'Anti-Termite (Pyrethroid Masterbatch Additive)', 'Anti-Rodent (Brass / Galvanised Steel Tape Barrier)', 'Anti-Termite & Anti-Rodent Combined'], false],
      ['uvResistant', 'UV Resistance (Outer Sheath)', YES_NO, false],
    ],
  },
  {
    id: 'sp', title: '7. Standards & Special Properties', step: 'Standards',
    description: 'CPR fire classification, environmental installation, and customer specs',
    rows: [
      ['cprClass', 'CPR Euroclass', ['N/A', 'B2ca-s1a,d1,a1', 'Cca-s1b,d1,a1', 'Dca-s2,d2,a2', 'Eca', 'Fca'], false],
      ['specialArea', 'Special Installation Area', ['Direct Burial in Ground', 'Underground Concrete Duct / Conduit', 'Open Cable Tray / Ladder in Air', 'Substation Cable Trench / Tunnel', 'Wet / Flooded Location', 'Subsea / Offshore / Marine', 'Solar PV Installation', 'Nuclear / Industrial Hazardous Area', 'Railway Infrastructure'], false],
      ['specialAdditives', 'Special Engineering Req.', ['None', 'Flame Retardant (IEC 60332-1 / IEC 60332-3 Category A/B/C)', 'Low Smoke Zero Halogen (IEC 60754 / IEC 61034)', 'Oil & Hydrocarbon Resistant (UIC 895 / NEK 606)', 'Sunlight Resistant (UL 1581)'], false],
      ['customerIdentification', 'Customer-Specific Identification', ['Standard IEC / BS Catalog Format', 'SEC Specification (Saudi Electricity Co)', 'Saudi Aramco 15-SAMSS-502', 'DEWA Standard (Dubai)', 'ADDC / AADC Standard (Abu Dhabi)', 'Kahramaa Standard (Qatar)', 'Custom OEM Customer Part Number'], false],
    ],
  },
];

export const CONFIGURATOR_SECTIONS: readonly ConfiguratorSection[] = SECTION_ROWS.map(({ rows, ...section }) => ({
  ...section,
  fields: rows.map(([key]) => key),
}));

export const CONFIGURATOR_FIELDS: readonly ConfiguratorField[] = SECTION_ROWS.flatMap((section) =>
  section.rows.map(([key, label, options, required]) => ({ key, label, options, required, section: section.id }))
).map((field, index) => ({ ...field, no: index + 1 }));

export const CONFIGURATOR_FIELD_BY_KEY: Readonly<Record<ConfiguratorFieldKey, ConfiguratorField>> = Object.fromEntries(
  CONFIGURATOR_FIELDS.map((field) => [field.key, field])
) as Record<ConfiguratorFieldKey, ConfiguratorField>;

/** The legacy required set: these ten fields plus one colour per core. */
export const REQUIRED_CONFIGURATOR_FIELDS: readonly ConfiguratorFieldKey[] = CONFIGURATOR_FIELDS.filter((f) => f.required).map(
  (f) => f.key
);

export function isConfiguratorFieldKey(value: string): value is ConfiguratorFieldKey {
  return (CONFIGURATOR_FIELD_KEYS as readonly string[]).includes(value);
}
