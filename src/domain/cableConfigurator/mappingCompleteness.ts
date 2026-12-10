/**
 * Which required configurator attributes a cable's engineering mapping still lacks.
 *
 * Pure: the mapping row is reduced to configurator selections and each field's applicability is decided by the
 * configurator engine (`fieldApplicability`), so this gate follows the same rules as the builder. Only fields the
 * mapping stores as columns can be checked (voltage class and conductor class live in the audited JSON, not columns).
 */
import { fieldApplicability } from './cableConfiguratorEngine';
import {
  CONFIGURATOR_FIELD_BY_KEY,
  VOLT_BY_CLASS,
  VOLTAGE_CLASSES,
  type ConfiguratorFieldKey,
  type ConfiguratorSelections,
} from './cableConfiguratorFields';

export interface MappingAttributeColumns {
  family?: string | null;
  voltage?: string | null;
  standard?: string | null;
  conductor?: string | null;
  conductorSize?: string | null;
  cores?: string | null;
  insulation?: string | null;
  screen?: string | null;
  armour?: string | null;
  sheath?: string | null;
}

/** Mapping column -> configurator field it holds. */
const COLUMN_FIELD: ReadonlyArray<readonly [keyof MappingAttributeColumns, ConfiguratorFieldKey]> = [
  ['family', 'family'],
  ['voltage', 'voltage'],
  ['standard', 'standard'],
  ['conductor', 'conductorMaterial'],
  ['conductorSize', 'conductorSize'],
  ['cores', 'cores'],
  ['insulation', 'insulation'],
  ['screen', 'screenType'],
  ['armour', 'armour'],
  ['sheath', 'sheathing'],
];

const text = (value: unknown): string => (value == null ? '' : String(value).trim());

function selectionsFrom(mapping: MappingAttributeColumns): ConfiguratorSelections {
  const sel: ConfiguratorSelections = {};
  for (const [column, field] of COLUMN_FIELD) {
    const value = text(mapping[column]);
    if (value) sel[field] = value;
  }
  const voltageClass = VOLTAGE_CLASSES.find((c) => VOLT_BY_CLASS[c].includes(text(mapping.voltage)));
  if (voltageClass) sel.voltageClass = voltageClass;
  return sel;
}

/** Labels of the required attributes the mapping does not hold yet (empty when complete). */
export function missingRequiredMappingAttributes(mapping: MappingAttributeColumns | null | undefined): string[] {
  const sel = selectionsFrom(mapping ?? {});
  return COLUMN_FIELD.map(([, field]) => field)
    .filter((field) => fieldApplicability(field, sel) === 'required' && !text(sel[field]))
    .map((field) => CONFIGURATOR_FIELD_BY_KEY[field].label);
}
