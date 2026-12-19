/** Prisma-free B4-D pin-set, currency, and VIP-warning helpers. */

export const VIP_SHIPMENT_NOT_CONFIGURED = 'VIP_SHIPMENT_NOT_CONFIGURED';
export const SHIPPING_CHARGES_NOT_AVAILABLE = 'SHIPPING_CHARGES_NOT_AVAILABLE';

export type FinancialOfferWarningCode = typeof VIP_SHIPMENT_NOT_CONFIGURED | typeof SHIPPING_CHARGES_NOT_AVAILABLE;

export type FinancialOfferWarning = {
  code: FinancialOfferWarningCode;
  shipmentGroupId?: string;
};

/**
 * Not a warning: a note kept with the offer's internal warnings (warningsJson, no schema change) for each shipment
 * group whose freight is inside the cable prices (CostSheet costing with the container-study freight, priced with the
 * freight on top). The offer adds 0 for such a group; screens read the note so they do not add an estimate for it.
 */
export const FREIGHT_IN_PRODUCT_PRICES = 'FREIGHT_IN_PRODUCT_PRICES';

export type FreightInProductPricesNote = { code: typeof FREIGHT_IN_PRODUCT_PRICES; shipmentGroupId: string };

export function freightInProductPricesNotes(groupIds: Iterable<string>): FreightInProductPricesNote[] {
  return [...new Set(groupIds)].sort((a, b) => a.localeCompare(b)).map((shipmentGroupId) => ({ code: FREIGHT_IN_PRODUCT_PRICES, shipmentGroupId }));
}

/** The shipment groups an offer's stored notes say carry their freight inside the cable prices. */
export function freightInProductGroupIds(warningsJson: unknown): string[] {
  if (!Array.isArray(warningsJson)) return [];
  const ids = warningsJson
    .map((row) => (row && typeof row === 'object' && !Array.isArray(row) ? (row as Record<string, unknown>) : null))
    .filter((row) => row?.code === FREIGHT_IN_PRODUCT_PRICES && typeof row.shipmentGroupId === 'string' && row.shipmentGroupId.trim())
    .map((row) => String(row!.shipmentGroupId).trim());
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

export type FinancialOfferPinSet = {
  pricingSnapshotIds: string[];
  shipmentCostSnapshotIds: string[];
  currencyCode: string;
};

export function canonicalizeIdList(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.map((id) => String(id ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export function canonicalizePinSet(input: FinancialOfferPinSet): FinancialOfferPinSet {
  return {
    pricingSnapshotIds: canonicalizeIdList(input.pricingSnapshotIds),
    shipmentCostSnapshotIds: canonicalizeIdList(input.shipmentCostSnapshotIds),
    currencyCode: String(input.currencyCode ?? '').trim(),
  };
}

export function pinSetsEqual(a: FinancialOfferPinSet, b: FinancialOfferPinSet): boolean {
  const left = canonicalizePinSet(a);
  const right = canonicalizePinSet(b);
  return (
    left.currencyCode === right.currencyCode &&
    left.pricingSnapshotIds.join('\0') === right.pricingSnapshotIds.join('\0') &&
    left.shipmentCostSnapshotIds.join('\0') === right.shipmentCostSnapshotIds.join('\0')
  );
}

export function assertHomogeneousOfferCurrency(currencyCodes: string[]): { ok: true; currencyCode: string } | { ok: false } {
  const unique = [...new Set(currencyCodes.map((code) => String(code ?? '').trim()).filter(Boolean))];
  if (unique.length !== 1) return { ok: false };
  return { ok: true, currencyCode: unique[0] };
}

export function isVipFastTrack(processCode: string | null | undefined): boolean {
  return processCode === 'VIP_FAST_TRACK';
}

export function idListsMatch(expected: string[], supplied: unknown): boolean {
  if (supplied === undefined || supplied === null) return true;
  if (!Array.isArray(supplied)) return false;
  return canonicalizeIdList(expected).join('\0') === canonicalizeIdList(supplied).join('\0');
}
