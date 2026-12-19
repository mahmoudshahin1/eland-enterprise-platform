/**
 * The freight at cost inside each priced line of a staff V2 quotation read, so the Sales offer can say why a line's
 * price is higher ("Incl. freight at cost: X"). The price itself already carries that freight (withFreightOnTop when
 * the CostSheet costing included the container-study freight); the pricing snapshot keeps only the price with
 * freight, so the amount is read back from the costing run and calculation the snapshot recorded.
 *
 * Staff only: the customer read (projectCustomerQuotation) never receives it.
 */

import type { PrismaClient } from '@prisma/client';
import { costingEngineOf, freightInFinalPrice, salesPriceCostBase } from '../domain/costing/salesPriceCostBase';

type Db = Pick<PrismaClient, 'costingRun' | 'costingCalculation'>;

interface PricedLine {
  pricingSnapshot?: {
    costingRunId?: string | null;
    v2CostingCalculationId?: string | null;
    finalSellingPrice?: unknown;
  } | null;
}

/** The freight at cost in each line's price, by the line's index (null when the price carries none). */
export async function loadLinesFreightAtCost(
  db: Db,
  quotation: { currency?: string | null; lines: readonly PricedLine[] }
): Promise<Array<number | null>> {
  const priced = quotation.lines.map((l) => l.pricingSnapshot ?? null);
  const runIds = [...new Set(priced.map((s) => s?.costingRunId).filter((id): id is string => Boolean(id)))];
  const calcIds = [...new Set(priced.map((s) => s?.v2CostingCalculationId).filter((id): id is string => Boolean(id)))];
  if (runIds.length === 0 || calcIds.length === 0) return priced.map(() => null);
  const [runs, calcs] = await Promise.all([
    db.costingRun.findMany({ where: { id: { in: runIds } }, select: { id: true, materialCost: true, manufacturingCost: true, currency: true } }),
    db.costingCalculation.findMany({ where: { id: { in: calcIds } }, select: { id: true, outputSnapshot: true } }),
  ]);
  const runById = new Map(runs.map((r) => [r.id, r]));
  const calcById = new Map(calcs.map((c) => [c.id, c]));
  return priced.map((snapshot) => {
    const run = snapshot?.costingRunId ? runById.get(snapshot.costingRunId) : undefined;
    const calc = snapshot?.v2CostingCalculationId ? calcById.get(snapshot.v2CostingCalculationId) : undefined;
    if (!snapshot || !run || !calc) return null;
    try {
      // The same cost base the Price step used (v2QuotationRepository priceV2Quotation).
      const base = salesPriceCostBase(
        { ...run, costingEngine: costingEngineOf(calc.outputSnapshot), costingOutputSnapshot: calc.outputSnapshot },
        quotation.currency
      );
      if (base.basis !== 'COSTSHEET_COST' || !(base.freight > 0)) return null;
      const freight = freightInFinalPrice(base, snapshot.finalSellingPrice as number | string | null | undefined);
      return freight > 0 ? freight : null;
    } catch {
      // A costing the Price step would refuse (no freight amount, another currency): nothing to explain.
      return null;
    }
  });
}

/** The staff quotation read with each line's freight at cost (freightAtCost, null when none). */
export async function withLinesFreightAtCost<Q extends { currency?: string | null; lines: readonly PricedLine[] }>(
  db: Db,
  quotation: Q
): Promise<Omit<Q, 'lines'> & { lines: Array<Q['lines'][number] & { freightAtCost: number | null }> }> {
  const freight = await loadLinesFreightAtCost(db, quotation);
  return { ...quotation, lines: quotation.lines.map((line, i) => ({ ...line, freightAtCost: freight[i] ?? null })) };
}
