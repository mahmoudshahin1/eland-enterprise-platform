/**
 * Cable Technical Parameter rules — engineering validation and construction description.
 *
 * Ported (logic only) from the legacy CostSheet cablecfg.js (validate / describe), mapped onto the
 * Eland V2 28-parameter selection model. Pure functions: no React, no I/O.
 *
 * Differences from legacy, on purpose:
 * - Eland option values are accepted as-is (conductorMaterial CU/AL, "IEC 60502-1 (0.6/1 kV …)" etc.).
 * - Per-core colours are opt-in (`requireCoreColors`) because the Eland grid has no per-core colour input.
 * - Voltage class comes from the selected class only; it is never re-derived from the rating text.
 */

export type VoltageClass = 'LV' | 'MV' | 'HV' | 'EHV';

export interface CableParameterSelections {
  family?: string;
  voltageClass?: string;
  voltage?: string;
  standard?: string;
  conductorMaterial?: string;
  conductorClass?: string;
  conductorShape?: string;
  conductorSize?: string;
  conductorWaterTight?: string;
  cores?: string;
  coresCount?: number;
  insulation?: string;
  outerSemiConductor?: string;
  screenType?: string;
  screenCSA?: string;
  screenWaterTight?: string;
  armour?: string;
  armourWaterTight?: string;
  sheathing?: string;
  coreColors?: Record<number, string> | string[];
}

export interface CableParameterValidation {
  ok: boolean;
  /** Blocking engineering errors keyed by parameter name. */
  errors: Record<string, string>;
  /** Non-blocking engineering warnings keyed by parameter name. */
  warnings: Record<string, string>;
}

export interface ValidateCableParametersOptions {
  /** Require a colour for every core (up to 8). Default false. */
  requireCoreColors?: boolean;
}

/** Parameters that must be present for a configuration to be technically complete. */
export const REQUIRED_CABLE_PARAMETERS: ReadonlyArray<{ key: keyof CableParameterSelections; label: string }> = [
  { key: 'family', label: 'Cable Family' },
  { key: 'voltageClass', label: 'Voltage Level / Class' },
  { key: 'voltage', label: 'Voltage Rating / Level' },
  { key: 'standard', label: 'Standard & Specification' },
  { key: 'conductorMaterial', label: 'Conductor Material' },
  { key: 'conductorClass', label: 'Construction Class' },
  { key: 'conductorSize', label: 'Conductor Size (mm²)' },
  { key: 'cores', label: 'No. of Cores' },
  { key: 'insulation', label: 'Insulation Material' },
  { key: 'sheathing', label: 'Outer Sheath (Jacket)' },
];

const MV_PLUS: readonly string[] = ['MV', 'HV', 'EHV'];

function text(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

function isNone(value: unknown): boolean {
  const v = text(value).toUpperCase();
  return v === '' || v === 'NONE' || v === 'N/A' || v === 'NO SCREEN' || v === 'NO ARMOUR';
}

export function coreCountOf(sel: Pick<CableParameterSelections, 'cores' | 'coresCount'>): number {
  if (typeof sel.coresCount === 'number' && sel.coresCount > 0) return sel.coresCount;
  const n = parseInt(text(sel.cores), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** "120", "120 mm²" or "1.5" → the cross-section in mm² (0 when absent). */
export function conductorSizeOf(value: unknown): number {
  const match = /(\d+(?:\.\d+)?)/.exec(text(value));
  return match ? Number(match[1]) : 0;
}

/** Signal & Control family, written as the legacy label or as the Eland family code. */
export function isSignalAndControlFamily(family: unknown): boolean {
  const value = text(family);
  return value === 'Signal & Control' || value.toUpperCase() === 'CONTROL';
}

/** "IEC 60502-1 (0.6/1 kV to 1.8/3 kV)" → "IEC 60502-1". */
export function standardCodeOf(standard: string | undefined): string {
  return text(standard).replace(/\s*\(.*\)\s*$/, '').trim();
}

/** Short "U0/U" form: "600/1000 V (0.6/1 kV)" → "0.6/1", "6/10 kV (6.35/11 kV)" → "6/10", "300/500 V" → "0.3/0.5". */
export function shortVoltageOf(voltage: string | undefined): string {
  const v = text(voltage);
  const lead = /^([\d.]+\/[\d.]+) kV/.exec(v);
  if (lead) return lead[1];
  const paren = /\(([\d.]+\/[\d.]+) kV\)/.exec(v);
  if (paren) return paren[1];
  const volts = /^(\d+)\/(\d+) V\b/.exec(v);
  return volts ? `${Number(volts[1]) / 1000}/${Number(volts[2]) / 1000}` : '';
}

function conductorToken(material: string | undefined): 'Cu' | 'Al' | '' {
  const u = text(material).toUpperCase();
  if (u === 'CU' || u.includes('COPPER') || /\(CU\)/.test(u)) return 'Cu';
  if (u === 'AL' || u.includes('ALUMIN') || /\(AL\)/.test(u)) return 'Al';
  return '';
}

function armourToken(armour: string | undefined): string {
  const m = /^(SWA|STA|DSTA|AWA|ATA|GSWB)/i.exec(text(armour));
  return m ? m[1].toUpperCase() : '';
}

function screenToken(screen: string | undefined): string {
  const s = text(screen);
  if (/^Copper Tape/i.test(s)) return 'CTS';
  if (/^Copper Wire/i.test(s)) return 'CWS';
  return '';
}

function coreColourList(sel: CableParameterSelections, count: number): string[] {
  const raw = sel.coreColors;
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const value = Array.isArray(raw) ? raw[i] : raw ? raw[i + 1] : '';
    out.push(text(value));
  }
  return out;
}

export function validateCableParameters(
  sel: CableParameterSelections,
  options: ValidateCableParametersOptions = {}
): CableParameterValidation {
  const errors: Record<string, string> = {};
  const warnings: Record<string, string> = {};
  const error = (key: string, message: string) => {
    if (!errors[key]) errors[key] = message;
  };

  for (const { key, label } of REQUIRED_CABLE_PARAMETERS) {
    const present = key === 'cores' ? coreCountOf(sel) > 0 : text(sel[key] as string) !== '';
    if (!present) error(String(key), `${label} is required.`);
  }

  const voltageClass = text(sel.voltageClass).toUpperCase();
  const mvPlus = MV_PLUS.includes(voltageClass);
  const standard = standardCodeOf(sel.standard);
  const size = conductorSizeOf(sel.conductorSize);
  const cores = coreCountOf(sel);
  const insulation = text(sel.insulation).toUpperCase();
  const ratingLabel = text(sel.voltage) || voltageClass;
  const armour = armourToken(sel.armour);
  const semicon = text(sel.outerSemiConductor);
  const screen = text(sel.screenType);
  const screenCsa = text(sel.screenCSA);

  if (mvPlus && (insulation === 'PVC' || insulation === 'LSHF')) {
    error(
      'insulation',
      `${insulation} is not approved for ${ratingLabel}. XLPE or EPR is required (IEC 60502-2 / IEC 60840).`
    );
  }
  if (mvPlus && (isNone(semicon) || /^Not Applicable/i.test(semicon))) {
    error('outerSemiConductor', 'Medium and high voltage cables need an extruded outer semi-conducting layer.');
  }
  if (voltageClass === 'LV' && semicon && !isNone(semicon) && !/^Not Applicable/i.test(semicon)) {
    warnings.outerSemiConductor = 'Low voltage cables (≤ 1 kV) normally have no semi-conducting screen.';
  }
  if (mvPlus && isNone(screen)) {
    error('screenType', `${ratingLabel} needs a metallic screen (copper wire, copper tape or another metallic screen).`);
  }
  if (isNone(screen) && screenCsa && !isNone(screenCsa)) {
    error('screenCSA', 'Screen Type is None, so the screen cross-section must be None.');
  }
  if (!isNone(screen) && !/^Lead Sheath/i.test(screen) && isNone(screenCsa)) {
    error('screenCSA', 'Choose the screen cross-section.');
  }
  if (isNone(sel.armour) && text(sel.armourWaterTight).toLowerCase() === 'yes') {
    error('armourWaterTight', 'Armour Layer is None, so there is no armour to make water tight.');
  }
  if (cores === 1 && !isSignalAndControlFamily(sel.family) && /^(SWA|STA|DSTA|GSWB)$/.test(armour)) {
    error(
      'armour',
      'A single-core AC power cable cannot use magnetic steel armour (eddy-current losses). Use AWA or ATA.'
    );
  }
  if (/^Class 1/i.test(text(sel.conductorClass)) && size > 35) {
    error(
      'conductorClass',
      `Class 1 solid conductor is not approved above 35 mm² (selected ${size} mm²). Use Class 2 Stranded.`
    );
  }
  if (voltageClass === 'MV' && standard === 'IEC 60502-1') {
    error('standard', 'IEC 60502-1 is for 1 kV to 3 kV. Medium voltage needs IEC 60502-2.');
  }
  if (voltageClass === 'LV' && standard === 'IEC 60502-2') {
    error('standard', 'IEC 60502-2 is for 6 kV to 30 kV. Low voltage needs IEC 60502-1.');
  }
  if ((voltageClass === 'HV' || voltageClass === 'EHV') && /^IEC 6050|^BS /.test(standard)) {
    error('standard', 'High voltage cables need IEC 60840 or IEC 62067.');
  }
  if (voltageClass === 'HV' && standard === 'IEC 62067') {
    warnings.standard = 'IEC 62067 is for 150 kV and above.';
  }
  if (options.requireCoreColors && cores > 0) {
    const colours = coreColourList(sel, Math.min(cores, 8));
    colours.forEach((colour, index) => {
      if (!colour) error(`coreColors.${index + 1}`, `Core ${index + 1} colour is required for a ${cores}-core construction.`);
    });
  }

  return { ok: Object.keys(errors).length === 0, errors, warnings };
}

/**
 * Construction line shown to the customer and stored on a custom cable request, e.g.
 * "Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2".
 * Armour is written with its token (SWA, GSWB …); screen as CTS / CWS when copper, otherwise its label.
 */
export function describeCableConstruction(sel: CableParameterSelections): string {
  const cores = coreCountOf(sel);
  const noScreen = isNone(sel.screenType);
  const csa = !noScreen && text(sel.screenCSA) && !isNone(sel.screenCSA) ? `/${text(sel.screenCSA).replace(/\s*mm²$/, '')}` : '';
  const screen = screenToken(sel.screenType) || (noScreen ? '' : text(sel.screenType));
  const armour = isNone(sel.armour) ? '' : armourToken(sel.armour) || text(sel.armour).split(' ')[0];
  const middle = [text(sel.insulation), screen, armour].filter(Boolean).join('/');
  const short = shortVoltageOf(sel.voltage);
  const voltage = text(sel.voltage) ? ` ${short ? `${short} kV` : text(sel.voltage)}` : '';
  const head = [conductorToken(sel.conductorMaterial), middle, text(sel.sheathing)].filter(Boolean).join(' / ');
  const size = cores && text(sel.conductorSize) ? ` ${cores}X${text(sel.conductorSize)}${csa} mm2` : '';
  const standard = standardCodeOf(sel.standard);
  return `${head}${voltage}${size}${standard ? ` ${standard}` : ''}`;
}
