/**
 * A customer's default market region (pure, no database).
 *
 * The region values are the ones the Technical Office teams and the quotations already use:
 * Local, Export Europe, Export Africa. New Quotation proposes the customer's region for the
 * quotation; Sales can still change it on that quotation.
 */
import { MARKET_REGIONS, REGION_LABEL, type QuotationMarketRegion } from './quotationFlow';

/** Result of reading a region typed in a form or an import file. */
export interface RegionInput {
  region: QuotationMarketRegion | null;
  /** Set when the value is not a known region. */
  error: string | null;
}

/**
 * Reads a region from a form or an import: the code (EXPORT_EUROPE), the label (Export Europe), any case.
 * Empty means "no default region".
 */
export function parseCustomerRegion(value: unknown): RegionInput {
  if (value == null) return { region: null, error: null };
  const raw = String(value).trim();
  if (!raw) return { region: null, error: null };
  const key = raw.toUpperCase().replace(/[\s-]+/g, '_');
  const byCode = MARKET_REGIONS.find((r) => r === key);
  if (byCode) return { region: byCode, error: null };
  const byLabel = MARKET_REGIONS.find((r) => REGION_LABEL[r].toUpperCase() === raw.toUpperCase());
  if (byLabel) return { region: byLabel, error: null };
  return { region: null, error: `Region must be one of: ${MARKET_REGIONS.map((r) => REGION_LABEL[r]).join(', ')}.` };
}

/** Where the quotation's region on New Quotation came from. */
export type QuotationRegionSource = 'none' | 'customer' | 'sales';

export interface QuotationRegionState {
  region: QuotationMarketRegion | '';
  source: QuotationRegionSource;
}

/**
 * The quotation's region after Sales picks a customer. A region Sales chose by hand is kept;
 * otherwise the customer's default region fills it (or clears an earlier customer's default when
 * the new customer has none).
 */
export function regionAfterCustomerPick(
  state: QuotationRegionState,
  customerRegion: QuotationMarketRegion | null | undefined
): QuotationRegionState {
  if (state.source === 'sales') return state;
  if (customerRegion) return { region: customerRegion, source: 'customer' };
  return { region: '', source: 'none' };
}

/** The quotation's region after Sales changes the region field by hand ("Choose later" included): kept from then on. */
export function regionChosenBySales(region: QuotationMarketRegion | ''): QuotationRegionState {
  return { region, source: 'sales' };
}
