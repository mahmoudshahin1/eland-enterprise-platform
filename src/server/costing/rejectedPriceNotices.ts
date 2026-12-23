/**
 * R13-14.5: a price typed in a quotation was rejected after Costing done locked it. The locked figures do not change by
 * themselves; Costing reads which material it is, Sales pricing only that one was rejected. Reads only.
 */
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { notApprovedPricesOfCosting, priceRejectedAfterCosting } from '../../domain/costing/quotationPrice';
import { QuotationFlowError, requireActor } from '../quotationFlowService';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('PostgreSQL is not configured or not reachable.', 'DB_UNAVAILABLE');
  return prisma;
}

/** The materials whose typed price was rejected after a locked costing used it (outputSnapshot of each current costing). */
export async function materialsRejectedAfterCosting(outputSnapshots: readonly unknown[]): Promise<string[]> {
  const used = outputSnapshots.flatMap(notApprovedPricesOfCosting);
  if (used.length === 0) return [];
  const rejected = await prismaOrThrow().rawMaterialPrice.findMany({ where: { id: { in: used.map((u) => u.priceId) }, workflowStatus: 'REJECTED' }, select: { id: true } });
  const ids = new Set(rejected.map((r) => r.id));
  return Array.from(new Set(used.filter((u) => ids.has(u.priceId)).map((u) => u.materialCode))).sort();
}

/** Costing, on a quotation it finished: which typed price was rejected since. */
export async function rejectedPriceNotices(inquiryId: string, actor: RequestActor): Promise<{ notices: string[] }> {
  if (!requireActor(actor).roles.costing) throw new QuotationFlowError('Only Costing sees the materials of a costing.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId, costingCalculationId: { not: null } }, select: { costingCalculationId: true } });
  const calculations = await prisma.costingCalculation.findMany({ where: { id: { in: lines.map((l) => l.costingCalculationId!) } }, select: { outputSnapshot: true } });
  return { notices: (await materialsRejectedAfterCosting(calculations.map((c) => c.outputSnapshot))).map(priceRejectedAfterCosting) };
}

/** Sales pricing: one warning, without the material's name; a customer is told nothing. */
export async function withRejectedPriceWarning<R extends { warnings: string[] }>(
  readiness: R,
  lines: ReadonlyArray<{ costingRun?: { costingOutputSnapshot?: unknown } | null }>,
  actor: RequestActor
): Promise<R> {
  if (actor.userType === 'customer') return readiness;
  const rejected = await materialsRejectedAfterCosting(lines.map((l) => l.costingRun?.costingOutputSnapshot));
  return rejected.length ? { ...readiness, warnings: [...readiness.warnings, priceRejectedAfterCosting(null)] } : readiness;
}
