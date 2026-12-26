/**
 * The weight of one m2 of each material used by the m2 (tapes), which Costing needs to price them by the kg. Entered on the Administration
 * page for now (owner decision, 26 Dec 2026). A costed quotation keeps its cost; the next calculation uses the new weight.
 */
import type { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { typedAmount } from '../../domain/costing/quotationPrice';
import { tapeWeightOf, type TapeApproximation } from '../../domain/costing/tapeWeight';
import { getAdminSetting } from '../platform/settingsRegistry';
import { appendServerAuditTx } from '../serverAudit';

/** Above this a figure is grams, or a mistake: one m2 of 10 mm copper is about 90 kg. */
export const KG_PER_M2_MAX = 100;

export interface SquareMetreMaterial {
  code: string;
  description: string;
  kgPerM2: number | null;
  /** What Costing uses while none is entered; null when approximate weights are off. */
  approximateKgPerM2: number | null;
  /** Cables whose BOM uses it by the m2. */
  cables: number;
}

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

/** Administration's approximate weights, as they are now. */
export async function loadTapeApproximation(): Promise<TapeApproximation> {
  const [enabled, thinKg, middleKg, thickKg] = await Promise.all([
    getAdminSetting<boolean>('costing.approximateTapeWeights'), getAdminSetting<number>('costing.tapeKgPerM2Thin'), getAdminSetting<number>('costing.tapeKgPerM2Middle'), getAdminSetting<number>('costing.tapeKgPerM2Thick'),
  ]);
  return { enabled, thinKg, middleKg, thickKg };
}

export async function listSquareMetreMaterials(): Promise<SquareMetreMaterial[]> {
  const rows = await db().$queryRaw<Array<{ code: string; description: string; kgPerM2: Prisma.Decimal | null; cables: number }>>`
    SELECT m."code", m."description", m."kgPerM2", count(DISTINCT l."cableMaterialNumber")::int AS cables
    FROM "RawMaterial" m
    LEFT JOIN "CableBomLine" l ON l."rawMaterialCode" = m."code" AND l."status" = 'ACTIVE' AND lower(btrim(l."uom")) IN ('m2', 'm²', 'sqm', 'm2/km', 'm²/km')
    WHERE l."id" IS NOT NULL OR m."kgPerM2" IS NOT NULL OR lower(btrim(m."uom")) IN ('m2', 'm²', 'sqm')
    GROUP BY m."code", m."description", m."kgPerM2"
    ORDER BY (m."kgPerM2" IS NULL) DESC, cables DESC, m."code"`;
  const approximation = await loadTapeApproximation();
  return rows.map((r) => ({ ...r, kgPerM2: r.kgPerM2 === null ? null : Number(r.kgPerM2), approximateKgPerM2: r.kgPerM2 === null ? tapeWeightOf({ description: r.description }, approximation)?.kgPerM2 ?? null : null }));
}

/** Sets the weight of one m2; null takes it away. The caller has checked who may. */
export async function setKgPerSquareMetre(code: string, value: unknown, actor: RequestActor): Promise<{ code: string; kgPerM2: number | null }> {
  const kgPerM2 = value === null || value === '' ? null : typedAmount(value);
  if (kgPerM2 === null && value !== null && value !== '') throw issue('VALIDATION_FAILED', `Enter the weight of one m2 of ${code} in kg, above zero, in digits with a point for decimals.`);
  if (kgPerM2 !== null && kgPerM2 > KG_PER_M2_MAX) throw issue('VALIDATION_FAILED', `${kgPerM2} kg for one m2 of ${code} is too much. Enter kg, not grams.`);
  return db().$transaction(async (tx) => {
    const before = await tx.rawMaterial.findUnique({ where: { code }, select: { kgPerM2: true } });
    if (!before) throw issue('NOT_FOUND', `${code} is not in Raw Materials.`);
    await tx.rawMaterial.update({ where: { code }, data: { kgPerM2 } });
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: actor.name || actor.email || 'user',
      entity: 'RawMaterial',
      entityId: code,
      action: 'UPDATE',
      oldValue: { kgPerM2: before.kgPerM2 === null ? null : Number(before.kgPerM2) },
      newValue: { kgPerM2 },
      message: `${code}: weight of one m2 ${kgPerM2 === null ? 'cleared' : `set to ${kgPerM2} kg`}`,
    });
    return { code, kgPerM2 };
  });
}
