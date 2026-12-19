/**
 * Which part of an offer's freight is already inside the cable prices (pure).
 *
 * A line costed by the CostSheet engine with the container-study freight is priced with that freight on top (OneFlow
 * gp = tp + ship); the financial offer then adds 0 for its shipment group and keeps a note of it
 * (FREIGHT_IN_PRODUCT_PRICES). Screens that add a sea-freight estimate on top of the products total must not add one
 * for those groups, or the freight is counted twice.
 */

import { freightInProductGroupIds } from './financialOfferSnapshotAggregation';

export interface OfferFreightCoverage {
  /** Every shipment group of the offer carries its freight inside the cable prices. */
  allGroupsCosted: boolean;
  /** Containers of the groups whose freight is inside the cable prices. */
  costedContainers: number;
  /** The offer's shipment total (the groups not costed into the prices; 0 for costed groups). */
  offerShipmentTotal: number;
}

export interface OfferFreightSource {
  shipmentTotal?: unknown;
  warningsJson?: unknown;
  /** Already read from warningsJson (serialized offer view). */
  freightInProductGroupIds?: readonly string[] | null;
  shipmentLines?: ReadonlyArray<{
    shipmentGroupId: string;
    typeLines?: ReadonlyArray<{ containerQuantity?: unknown }> | null;
  }> | null;
}

const finite = (v: unknown): number => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? 0 : n;
};

/** null when there is no offer or none of its groups carries its freight inside the cable prices. */
export function offerFreightCoverage(offer: OfferFreightSource | null | undefined): OfferFreightCoverage | null {
  if (!offer) return null;
  const costed = new Set(offer.freightInProductGroupIds ?? freightInProductGroupIds(offer.warningsJson));
  if (costed.size === 0) return null;
  const lines = offer.shipmentLines ?? [];
  const costedLines = lines.filter((line) => costed.has(line.shipmentGroupId));
  if (costedLines.length === 0) return null;
  const costedContainers = costedLines.reduce(
    (sum, line) => sum + (line.typeLines ?? []).reduce((s, t) => s + Math.max(0, Math.floor(finite(t.containerQuantity))), 0),
    0
  );
  return {
    allGroupsCosted: costedLines.length === lines.length,
    costedContainers,
    offerShipmentTotal: finite(offer.shipmentTotal),
  };
}
