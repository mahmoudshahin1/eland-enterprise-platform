/**
 * The starting values of the VIP cable editor (CustomCableBomForm) on the build page: "Build new" starts from
 * the cable the customer asked for, "Use this" from the cable the engineer picked in the rematch.
 */
import type { CustomCableMatchPrefill } from '../designBomCableMatch';
import type { ComparedAttribute } from '../nearestCable';
import { cableVoltageLabel, describeCableParams, type CableParams } from './cableParameters';

const CONDUCTOR_NAME: Record<string, string> = { CU: 'Copper', AL: 'Aluminium' };

/** The editor's attribute columns from cable parameters (only the ones that are known). */
export function attributesFromCableParams(p: CableParams): Partial<Record<ComparedAttribute, string>> {
  const out: Partial<Record<ComparedAttribute, string>> = {};
  if (p.voltage) out.voltage = cableVoltageLabel(p.voltage);
  if (p.standard) out.standard = p.standard;
  if (p.cores) out.cores = String(p.cores);
  if (p.conductor) out.conductor = CONDUCTOR_NAME[p.conductor] ?? p.conductor;
  if (p.sizeMm2) out.conductorSize = `${p.cores ? `${p.cores}x` : ''}${p.sizeMm2}${p.screenMm2 ? `/${p.screenMm2}` : ''}`;
  if (p.insulation) out.insulation = p.insulation;
  if (p.screen) out.screen = p.screen;
  if (p.armour) out.armour = p.armour;
  if (p.sheath) out.sheath = p.sheath;
  if (p.colour) out.sheathColour = p.colour;
  return out;
}

/**
 * A prefill from parameters. The material number is left empty unless given: a new customer-only cable gets
 * its own number, it never reuses the number of the cable it was started from.
 */
export function prefillFromCableParams(
  params: CableParams,
  opts: { description?: string | null; materialNumber?: string | null; bomLines?: CustomCableMatchPrefill['bomLines'] } = {}
): CustomCableMatchPrefill {
  return {
    materialNumber: opts.materialNumber || '',
    description: (opts.description || '').trim() || describeCableParams(params),
    outerDiameterMm: params.outerDiameterMm ? String(params.outerDiameterMm) : '',
    weightKgKm: params.approxWeightKgKm ? String(params.approxWeightKgKm) : '',
    attributes: attributesFromCableParams(params),
    bomLines: opts.bomLines ?? [],
  };
}
