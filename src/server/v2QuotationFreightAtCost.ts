/**
 * The freight at cost inside each priced line of a staff V2 quotation read, so the Sales offer can say why a line's
 * price is higher ("Incl. freight at cost: X"). The Price step records the amount withFreightOnTop added in the
 * pricing snapshot (freightAtCost, migration 20261219140000); this read shows that recorded amount only and never
 * works it out again from the costing run or calculation. A snapshot without it (priced before it was recorded, or
 * priced with no freight on top) shows nothing.
 *
 * Staff only: the customer read (projectCustomerQuotation) never receives it.
 */

import { Prisma } from '@prisma/client';

/** A quotation line with its pricing snapshot (any row shape: freightAtCost is read when it is there). */
interface PricedLine {
  pricingSnapshot?: { readonly [column: string]: unknown } | null;
}

/**
 * The freightAtCost column of a pricing snapshot as a write field (null clears an earlier price's amount); cast so it
 * compiles before the Prisma client is generated again.
 */
export function pricingSnapshotFreightAtCostData(freightAtCost: number | null): Record<string, Prisma.Decimal | null> {
  return { freightAtCost: freightAtCost != null && freightAtCost > 0 ? new Prisma.Decimal(String(freightAtCost)) : null };
}

/** The recorded freight at cost of one line (null when none was recorded). */
export function recordedFreightAtCost(line: PricedLine): number | null {
  const raw = line.pricingSnapshot?.freightAtCost;
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(String(raw));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** What the discount took off one line's price, as the Price step recorded it (null when none). */
function recordedDiscountAmount(line: PricedLine): number | null {
  const value = Number(String(line.pricingSnapshot?.discountAmount ?? ''));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** The staff quotation read with each line's recorded freight at cost and discount (null when none). */
export function withLinesFreightAtCost<Q extends { lines: readonly PricedLine[] }>(
  quotation: Q
): Omit<Q, 'lines'> & { lines: Array<Q['lines'][number] & { freightAtCost: number | null; discountAmount: number | null }> } {
  return { ...quotation, lines: quotation.lines.map((line) => ({ ...line, freightAtCost: recordedFreightAtCost(line), discountAmount: recordedDiscountAmount(line) })) };
}
