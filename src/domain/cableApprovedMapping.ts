/**
 * Overlay of an approved engineering mapping on a cable master row.
 *
 * Approved mapping attributes are nullable ("null if not yet approved/configured"). A null means the
 * attribute was never approved, NOT that the cable has no value, so the cable master value stays in force.
 * Only a non-null approved value overrides the master row.
 */

export const APPROVED_MAPPING_ATTRIBUTES = [
  'family',
  'voltage',
  'conductor',
  'conductorSize',
  'cores',
  'insulation',
  'screen',
  'armour',
  'sheath',
  'sheathColour',
  'coreColour',
] as const;

export type ApprovedMappingAttribute = (typeof APPROVED_MAPPING_ATTRIBUTES)[number];
export type EngineeringAttributes = Record<ApprovedMappingAttribute, string | null>;

export function overlayApprovedMapping<Row extends EngineeringAttributes>(
  row: Row,
  approved: Partial<EngineeringAttributes> | null | undefined
): EngineeringAttributes {
  const out = {} as EngineeringAttributes;
  for (const key of APPROVED_MAPPING_ATTRIBUTES) {
    out[key] = approved?.[key] ?? row[key] ?? null;
  }
  return out;
}
