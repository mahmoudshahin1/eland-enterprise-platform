/** The longest piece production makes of each line's cable, from the figures Costing done reads (today's Cable Master, else the line's own). */
import type { Prisma } from '@prisma/client';
import { technicalLineEngineering } from '../domain/technicalOfficeLine';
import { productionLengthLimitM } from '../domain/v2CuttingLengthService';

interface LimitLine {
  id: string;
  materialNumber: string | null;
  configurationPayload?: unknown;
  cableDescription?: string | null;
}
interface LimitCable {
  voltage?: string | null;
  diameter?: unknown;
  weight?: unknown;
}

/** By line id; null when the diameter or the weight of the cable is not known. */
export function productionLimitsOfLines(lines: readonly LimitLine[], cables: ReadonlyMap<string, LimitCable>): Map<string, number | null> {
  return new Map(
    lines.map((l) => {
      const cable = l.materialNumber ? cables.get(l.materialNumber) : undefined;
      const engineering = technicalLineEngineering({ masterDiameterMm: cable?.diameter, masterWeightKgPerKm: cable?.weight, configurationPayload: l.configurationPayload, description: l.cableDescription ?? null });
      return [l.id, productionLengthLimitM({ ...engineering, voltage: cable?.voltage })];
    })
  );
}

export async function loadProductionLimits(db: Pick<Prisma.TransactionClient, 'cableMaster'>, lines: readonly LimitLine[]): Promise<Map<string, number | null>> {
  const materials = [...new Set(lines.map((l) => l.materialNumber).filter((m): m is string => Boolean(m)))];
  const cables = materials.length ? await db.cableMaster.findMany({ where: { materialNumber: { in: materials } }, select: { materialNumber: true, voltage: true, diameter: true, weight: true } }) : [];
  return productionLimitsOfLines(lines, new Map(cables.map((c) => [c.materialNumber, c])));
}
