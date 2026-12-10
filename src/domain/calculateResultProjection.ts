/**
 * Strips internal costing warnings before a customer sees a calculate response.
 * Master raw-material prices are not written here. A missing price is a calculation-only zero.
 *
 * Customers still get a neutral, non-blocking warning when any component is pending pricing:
 * it names no raw material, price, BOM line or cost — only that Sales will confirm the final price.
 */
export const CUSTOMER_PRICING_PENDING_MESSAGE =
  'Some cable components are still pending pricing. Sales will confirm the final price.';

export interface CustomerPricingWarning {
  code: 'COMPONENT_PRICING_PENDING';
  message: string;
  /** Inquiry line numbers affected (not the components). */
  lineNumbers: number[];
}

export function projectCalculateResultForActor<T extends { unpricedMaterials?: unknown; partial?: boolean }>(
  result: T,
  actor: { userType?: string | null }
): T {
  if (actor.userType !== 'customer') return result;
  const { unpricedMaterials, partial, ...customerResult } = result;
  const notices = Array.isArray(unpricedMaterials) ? (unpricedMaterials as Array<{ lineNumber?: unknown }>) : [];
  const pending = partial === true || notices.length > 0;
  if (!pending) return customerResult as T;
  const lineNumbers = Array.from(
    new Set(notices.map((item) => Number(item?.lineNumber)).filter((n) => Number.isFinite(n) && n > 0))
  ).sort((a, b) => a - b);
  const pricingWarning: CustomerPricingWarning = {
    code: 'COMPONENT_PRICING_PENDING',
    message: CUSTOMER_PRICING_PENDING_MESSAGE,
    lineNumbers,
  };
  return { ...customerResult, pricingWarning } as unknown as T;
}
