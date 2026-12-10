/**
 * Cable Technical Parameter Configurator — selection cascade, validation and verdict.
 *
 * Logic ported from the legacy OneFlow `cablecfg.js` (clean / validate / sectionState / describe / summary) and the
 * portal builder's change handler (`portal.html` renderBuilder: a class change clears the voltage, a core-count change
 * resizes the per-core colours and pre-fills the IEC colours for 1 to 5 cores). The IEC checks themselves live once in
 * `cableParameterRules.ts`; this module feeds them a cleaned configuration with per-core colours required.
 * Pure functions: no React, no I/O.
 */

import {
  describeCableConstruction,
  validateCableParameters,
  type CableParameterValidation,
} from '../cableParameterRules';
import {
  CONFIGURATOR_FIELD_BY_KEY,
  CONFIGURATOR_FIELDS,
  CONFIGURATOR_SECTIONS,
  CORE_COLOURS,
  MAX_COLOURED_CORES,
  REQUIRED_CONFIGURATOR_FIELDS,
  STD_COLORS,
  VOLT_BY_CLASS,
  type ConfiguratorFieldKey,
  type ConfiguratorSectionId,
  type ConfiguratorSelections,
  type ConfiguratorVoltageClass,
} from './cableConfiguratorFields';

export type FieldApplicability = 'required' | 'conditional' | 'optional' | 'not_applicable';
export type ConfiguratorVerdict = 'INCOMPLETE' | 'INVALID' | 'EXISTING_MATCH' | 'VALID_NEW_DESIGN';

export interface ConfiguratorValidation extends CableParameterValidation {
  /** The configuration reduced to known fields and known options (what the server stores). */
  clean: ConfiguratorSelections;
}

export interface SectionStatus {
  section: ConfiguratorSectionId;
  complete: boolean;
  hasError: boolean;
}

const HIGH_VOLTAGE_CLASSES: readonly string[] = ['MV', 'HV', 'EHV'];

const str = (value: unknown): string => (value == null ? '' : String(value).trim());

export function configuratorCoreCount(sel: Pick<ConfiguratorSelections, 'cores'>): number {
  const n = parseInt(str(sel.cores), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function optionsFor(key: ConfiguratorFieldKey, sel: ConfiguratorSelections): readonly string[] {
  if (key === 'voltage') return VOLT_BY_CLASS[str(sel.voltageClass) as ConfiguratorVoltageClass] ?? [];
  return CONFIGURATOR_FIELD_BY_KEY[key]?.options ?? [];
}

/**
 * Options the user should be offered for `key` given the other current choices: every value that would make the
 * cable rules (cableParameterRules) report an error on that same field is hidden, so the grid never shows an
 * impossible choice and never needs an error message for it. `optionsFor` stays the full list: it defines what is
 * a known value for `cleanSelections` / server validation, so existing requests validate exactly as before.
 */
export function visibleOptionsFor(key: ConfiguratorFieldKey, sel: ConfiguratorSelections): readonly string[] {
  const all = optionsFor(key, sel);
  const base = sel ?? {};
  return all.filter((option) => {
    const candidate: ConfiguratorSelections = { ...base, [key]: option };
    return !validateCableParameters(candidate, {}).errors[key];
  });
}

/** Legacy `clean`: keep only known fields holding a known option, and one colour slot per core (max 8). */
export function cleanSelections(sel: ConfiguratorSelections | null | undefined): ConfiguratorSelections {
  const input = sel ?? {};
  const out: ConfiguratorSelections = {};
  for (const field of CONFIGURATOR_FIELDS) {
    const value = str(input[field.key]);
    if (value && optionsFor(field.key, input).includes(value)) out[field.key] = value;
  }
  const count = Math.min(configuratorCoreCount(out), MAX_COLOURED_CORES);
  const colours = Array.isArray(input.coreColors) ? input.coreColors : [];
  out.coreColors = Array.from({ length: count }, (_, i) => {
    const colour = str(colours[i]);
    return (CORE_COLOURS as readonly string[]).includes(colour) ? colour : '';
  });
  return out;
}

/** Full legacy validation: the ten required fields, every IEC rule, and one colour per core. */
export function validateConfiguration(sel: ConfiguratorSelections | null | undefined): ConfiguratorValidation {
  const clean = cleanSelections(sel);
  const result = validateCableParameters(clean, { requireCoreColors: true });
  return { ...result, clean };
}

const isNoneValue = (value: unknown) => {
  const v = str(value);
  return v === '' || v === 'None';
};

export function fieldApplicability(key: ConfiguratorFieldKey, sel: ConfiguratorSelections): FieldApplicability {
  if (CONFIGURATOR_FIELD_BY_KEY[key]?.required) return 'required';
  const highVoltage = HIGH_VOLTAGE_CLASSES.includes(str(sel.voltageClass));
  switch (key) {
    case 'outerSemiConductor':
    case 'screenType':
      return highVoltage ? 'conditional' : 'optional';
    case 'screenCSA':
      if (str(sel.screenType) === 'None') return 'not_applicable';
      return str(sel.screenType) && str(sel.screenType) !== 'Lead Sheath' ? 'conditional' : 'optional';
    case 'armourWaterTight':
      return str(sel.armour) === 'None' ? 'not_applicable' : 'optional';
    default:
      return 'optional';
  }
}

/** The only value a not-applicable field may hold. */
export const NOT_APPLICABLE_VALUE: Partial<Record<ConfiguratorFieldKey, string>> = {
  screenCSA: 'None',
  armourWaterTight: 'No',
};

/**
 * One change in the configurator. Mirrors the legacy builder:
 * - a new Voltage Class always clears the Voltage Rating;
 * - a new No. of Cores resizes the core colours and fills the IEC colours for 1 to 5 cores (kept choices win);
 * - a value that is no longer offered is cleared and reported in `cleared`;
 * - not-applicable fields are fixed to their "None" value.
 * Engineering conflicts (MV with PVC, …) are kept and flagged by `validateConfiguration`, never silently fixed.
 */
export function applySelection(
  sel: ConfiguratorSelections,
  key: ConfiguratorFieldKey,
  value: string
): { selections: ConfiguratorSelections; cleared: ConfiguratorFieldKey[] } {
  const previous = sel ?? {};
  const next: ConfiguratorSelections = { ...previous, [key]: str(value) };
  if (!next[key]) delete next[key];

  if (key === 'voltageClass' && str(previous.voltageClass) !== str(next.voltageClass)) delete next.voltage;

  if (key === 'cores') {
    const count = Math.min(configuratorCoreCount(next), MAX_COLOURED_CORES);
    const standard = STD_COLORS[count] ?? [];
    const kept = Array.isArray(previous.coreColors) ? previous.coreColors : [];
    next.coreColors = Array.from({ length: count }, (_, i) => str(kept[i]) || standard[i] || '');
  }

  const cleared: ConfiguratorFieldKey[] = [];
  if (key === 'voltageClass' && previous.voltage && !next.voltage) cleared.push('voltage');
  for (const field of CONFIGURATOR_FIELDS) {
    if (field.key === key) continue;
    const current = str(next[field.key]);
    if (current && !optionsFor(field.key, next).includes(current)) {
      delete next[field.key];
      if (!cleared.includes(field.key)) cleared.push(field.key);
    }
  }

  for (const [field, naValue] of Object.entries(NOT_APPLICABLE_VALUE) as Array<[ConfiguratorFieldKey, string]>) {
    const applicability = fieldApplicability(field, next);
    if (applicability === 'not_applicable') next[field] = naValue;
    else if (field === 'screenCSA' && applicability === 'conditional' && next.screenCSA === naValue) delete next.screenCSA;
  }

  return { selections: next, cleared };
}

/**
 * `applySelection` (legacy cascade, conflicts are kept and flagged) followed by the builder's pruning: any other
 * value that the cable rules now make impossible is cleared too, so the user never sees an error for a choice the
 * grid should have hidden. Used by the builder UI only; server validation and the parity cascade are unchanged.
 */
export function applySelectionPruned(
  sel: ConfiguratorSelections,
  key: ConfiguratorFieldKey,
  value: string
): { selections: ConfiguratorSelections; cleared: ConfiguratorFieldKey[] } {
  const result = applySelection(sel, key, value);
  const selections = { ...result.selections };
  const cleared = [...result.cleared];
  for (const field of CONFIGURATOR_FIELDS) {
    if (field.key === key) continue;
    const current = str(selections[field.key]);
    if (current && !visibleOptionsFor(field.key, selections).includes(current)) {
      delete selections[field.key];
      if (!cleared.includes(field.key)) cleared.push(field.key);
    }
  }
  return { selections, cleared };
}

const sectionOf = (errorKey: string): ConfiguratorSectionId | null => {
  if (errorKey.startsWith('coreColors')) return 'ci';
  return CONFIGURATOR_FIELD_BY_KEY[errorKey as ConfiguratorFieldKey]?.section ?? null;
};

/**
 * Legacy `sectionState`: complete = every required field of the section is filled and none of its fields has an error.
 * One deliberate refinement: a section with only optional fields is not ticked on an empty form (legacy ticks it at
 * once); it is complete once one of its fields is chosen or every required field of the configuration is filled.
 */
export function sectionStatus(sel: ConfiguratorSelections, validation?: CableParameterValidation): SectionStatus[] {
  const clean = cleanSelections(sel);
  const v = validation ?? validateConfiguration(sel);
  const errorSections = new Set(Object.keys(v.errors).map(sectionOf));
  const allRequiredFilled = REQUIRED_CONFIGURATOR_FIELDS.every((key) => Boolean(clean[key]));
  return CONFIGURATOR_SECTIONS.map((section) => {
    const hasError = errorSections.has(section.id);
    const hasRequired = section.fields.some((key) => CONFIGURATOR_FIELD_BY_KEY[key].required);
    const filled = section.fields.every((key) => !CONFIGURATOR_FIELD_BY_KEY[key].required || Boolean(clean[key]));
    const started = hasRequired || allRequiredFilled || section.fields.some((key) => Boolean(clean[key]));
    return { section: section.id, complete: filled && started && !hasError, hasError };
  });
}

/** True when the error only says that a required field or a core colour is still empty. */
export function isMissingValueError(key: string, message: string): boolean {
  if (key.startsWith('coreColors.')) return true;
  const field = CONFIGURATOR_FIELD_BY_KEY[key as ConfiguratorFieldKey];
  return Boolean(field && REQUIRED_CONFIGURATOR_FIELDS.includes(field.key) && message === `${field.label} is required.`);
}

export function configuratorVerdict(validation: CableParameterValidation, exactMatches: number): ConfiguratorVerdict {
  const errors = Object.entries(validation.errors);
  if (errors.some(([key, message]) => isMissingValueError(key, message))) return 'INCOMPLETE';
  if (errors.length > 0 || !validation.ok) return 'INVALID';
  return exactMatches > 0 ? 'EXISTING_MATCH' : 'VALID_NEW_DESIGN';
}

/** Construction line shown to the customer and sent to the Technical Office; leaves out every part not chosen. */
export function describeConfiguration(sel: ConfiguratorSelections): string {
  return describeCableConstruction(cleanSelections(sel));
}

export interface ConfigurationSummaryLine {
  no: number | null;
  label: string;
  value: string;
}

/** Legacy `summary`: every filled parameter in order, then the core colours. */
export function summarizeConfiguration(sel: ConfiguratorSelections): ConfigurationSummaryLine[] {
  const clean = cleanSelections(sel);
  const lines: ConfigurationSummaryLine[] = CONFIGURATOR_FIELDS.filter((f) => clean[f.key]).map((f) => ({
    no: f.no,
    label: f.label,
    value: String(clean[f.key]),
  }));
  const colours = clean.coreColors ?? [];
  if (colours.length) {
    lines.push({ no: null, label: 'Core colours', value: colours.map((c, i) => `${i + 1}: ${c || '—'}`).join(', ') });
  }
  return lines;
}
