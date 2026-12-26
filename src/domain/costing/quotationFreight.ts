/**
 * The freight of a quotation as one line of its own (owner decision D8), not spread on the cables. Costing enters it
 * from the Technical Office's container plan (a rate per container), as one amount, or says the quotation has none.
 * It is kept in the quotation's commercialMetadata; the offer, its PDF, the Sales page and the Sales Order all read
 * it with quotationFreightTotal, so it is charged exactly once. Not entered is never read as 0 by Costing. Pure domain.
 */
import { typedAmount } from './quotationPrice';

export const QUOTATION_FREIGHT_META_KEY = 'quotationFreight';

export interface FreightContainers {
  type: string;
  count: number;
}

export interface QuotationFreight {
  /** CONTAINERS: containers x rate. AMOUNT: one amount. NONE: this quotation carries no freight. */
  mode: 'CONTAINERS' | 'AMOUNT' | 'NONE';
  /** The quotation's currency when it was entered. */
  currency: string;
  containers: Array<FreightContainers & { rate: number }>;
  total: number;
  /** The version it was entered on: a new version keeps the freight, and Costing is told where it came from. */
  inquiryId: string;
  enteredBy: string;
  enteredAt: string;
}

/** What Costing reads and may change on the cost preview. */
export interface CostPreviewFreight {
  currency: string;
  /** The containers of the Technical Office's saved plan; empty when there is none. */
  containers: FreightContainers[];
  /** The rate of a container type found in the Shipping Rates for this destination and incoterm, in the quotation's currency. */
  knownRates: Record<string, number>;
  entered: Pick<QuotationFreight, 'mode' | 'containers' | 'total' | 'enteredBy' | 'enteredAt'> | null;
  /** The freight added to the quotation; null when it is not known. */
  total: number | null;
  /** What Costing should know about it, in words; null when there is nothing to say. */
  note: string | null;
  /** False when the cables' own cost already carries the freight: a second one is not taken. */
  canEnter: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const upper = (v: unknown) => String(v ?? '').trim().toUpperCase();

/** Containers of one type counted together, in the order they first appear. */
export function countContainers(containers: ReadonlyArray<{ typeCode: string }>): FreightContainers[] {
  const counts = new Map<string, number>();
  for (const c of containers) counts.set(c.typeCode, (counts.get(c.typeCode) ?? 0) + 1);
  return Array.from(counts, ([type, count]) => ({ type, count }));
}

export function readQuotationFreight(metadata: unknown): QuotationFreight | null {
  const raw = isRecord(metadata) ? metadata[QUOTATION_FREIGHT_META_KEY] : null;
  if (!isRecord(raw) || !['CONTAINERS', 'AMOUNT', 'NONE'].includes(String(raw.mode))) return null;
  if (typeof raw.total !== 'number' || !Number.isFinite(raw.total) || raw.total < 0) return null;
  return { ...raw, containers: Array.isArray(raw.containers) ? raw.containers : [] } as unknown as QuotationFreight;
}

/** The freight a quotation charges; null when none was entered, or it was entered in another currency than the quotation now has. */
export function quotationFreightTotal(metadata: unknown, currency?: string | null): number | null {
  const freight = readQuotationFreight(metadata);
  if (!freight || (currency && upper(freight.currency) !== upper(currency))) return null;
  return freight.total;
}

/** The freight as one amount, for whoever reads what the offer charges and not how Costing worked it out (Sales, customers). */
export function freightAmountOnly(freight: unknown): Pick<QuotationFreight, 'mode' | 'currency' | 'containers' | 'total'> | null {
  const read = readQuotationFreight({ [QUOTATION_FREIGHT_META_KEY]: freight });
  return read && { mode: read.mode === 'NONE' ? 'NONE' : 'AMOUNT', currency: read.currency, containers: [], total: read.total };
}

/**
 * The freight a Sales Order carries: the quotation's, only when the order is for the whole quotation. An order for a part of it (a
 * release of an agreement, a partial order) carries none, so the freight is never charged once per order.
 */
export function orderFreight(metadata: unknown, order: { currency?: string | null; agreementReleaseId?: string | null; cablesTotal: number; quotationTotal: unknown }): number | null {
  const whole = order.quotationTotal === null || order.quotationTotal === undefined ? NaN : Number(order.quotationTotal);
  if (order.agreementReleaseId || !(whole > 0) || Math.abs(order.cablesTotal - whole) > Math.max(1, whole * 0.001)) return null;
  return quotationFreightTotal(metadata, order.currency);
}

const sameContainers = (a: readonly FreightContainers[], b: readonly FreightContainers[]) => {
  const key = (list: readonly FreightContainers[]) => list.map((c) => `${c.type}x${c.count}`).sort().join('|');
  return key(a) === key(b);
};

/** Checks what Costing sends: { mode, rates: { [type]: rate } } or { mode, amount }; mode CLEAR takes the freight away. */
export function checkFreightInput(
  body: unknown,
  containers: readonly FreightContainers[]
): { ok: true; freight: Pick<QuotationFreight, 'mode' | 'containers' | 'total'> | null } | { ok: false; error: string } {
  const input = isRecord(body) ? body : {};
  if (input.mode === 'CLEAR') return { ok: true, freight: null };
  if (input.mode === 'NONE') return { ok: true, freight: { mode: 'NONE', containers: [], total: 0 } };
  if (input.mode === 'AMOUNT') {
    const amount = typedAmount(input.amount);
    if (amount === null) return { ok: false, error: 'Enter the freight above zero, in digits with a point for decimals.' };
    return { ok: true, freight: { mode: 'AMOUNT', containers: [], total: round2(amount) } };
  }
  if (input.mode !== 'CONTAINERS') return { ok: false, error: 'Say how the freight is entered.' };
  if (containers.length === 0) return { ok: false, error: 'The Technical Office saved no container plan. Enter the freight as one amount.' };
  const rates = isRecord(input.rates) ? input.rates : {};
  const priced: QuotationFreight['containers'] = [];
  for (const c of containers) {
    const rate = typedAmount(rates[c.type]);
    if (rate === null) return { ok: false, error: `Enter the rate of one ${c.type} container above zero, in digits with a point for decimals.` };
    priced.push({ ...c, rate });
  }
  return { ok: true, freight: { mode: 'CONTAINERS', containers: priced, total: round2(priced.reduce((n, c) => n + c.count * c.rate, 0)) } };
}

export function costPreviewFreight(input: {
  metadata: unknown;
  inquiryId: string;
  currency: string;
  containers: FreightContainers[];
  /** The saved plan no longer matches the drums. */
  planStale: boolean;
  knownRates: Record<string, number>;
  /** True when a cable's own cost carries container freight (an older quotation costed with a shipment study). */
  insideCables: boolean;
}): CostPreviewFreight {
  const { metadata, currency, containers, knownRates, insideCables } = input;
  const stored = readQuotationFreight(metadata);
  const total = quotationFreightTotal(metadata, currency);
  const notes: string[] = [];
  if (insideCables) notes.push('The freight comes from the shipment study: it is in the cable prices or in the offer already.');
  else if (!stored) notes.push('The freight is not known yet. It is not in the total and will not be in the offer.');
  else if (total === null) notes.push(`The freight was entered in ${stored.currency} and the quotation is now in ${currency}. Enter it again.`);
  else {
    if (stored.mode === 'CONTAINERS' && !sameContainers(stored.containers, containers)) notes.push('The containers changed after the freight was entered. Check it and save it again.');
    else if (stored.inquiryId !== input.inquiryId) notes.push('The freight comes from an earlier version. Check it.');
  }
  if (input.planStale && containers.length) notes.push('The container plan is out of date: the drums changed after it was saved.');
  return {
    currency,
    containers,
    knownRates,
    entered: stored && total !== null ? { mode: stored.mode, containers: stored.containers, total: stored.total, enteredBy: stored.enteredBy, enteredAt: stored.enteredAt } : null,
    total: insideCables ? null : total,
    note: notes.join(' ') || null,
    canEnter: !insideCables,
  };
}
