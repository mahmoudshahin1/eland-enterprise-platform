/**
 * Which part of an inquiry's freight is already inside the cable prices (pure).
 *
 * A line costed by the CostSheet engine with the container-study freight is priced with that freight on top (OneFlow
 * gp = tp + ship); the financial offer then adds 0 for its shipment group and keeps a note of it
 * (FREIGHT_IN_PRODUCT_PRICES). Screens that add a sea-freight estimate on top of the products total must not add one
 * for those groups, or the freight is counted twice.
 *
 * The freight of the other groups is taken from the offer itself: a group with a shipment cost snapshot adds its real
 * group total (the offer's shipment total is made of those), and only a group without one is estimated, from its own
 * containers. Without an offer, the pricing snapshots tell which lines were priced with costed freight
 * (pricedLinesFreightCoverage), so the estimate is not added on top of prices that already carry freight.
 */

import { freightInProductGroupIds } from './financialOfferSnapshotAggregation';
import { groupFreightAlreadyCosted, linesPricedWithCostingFreight } from './costing/costSheetFreightPolicy';

export interface OfferFreightCoverage {
  /** Every shipment group carries its freight inside the cable prices: no freight is added on top. */
  allGroupsCosted: boolean;
  /** Containers of the groups whose freight is inside the cable prices. */
  costedContainers: number;
  /** The offer's shipment total (the groups not costed into the prices; 0 for costed groups). 0 without an offer. */
  offerShipmentTotal: number;
  /** Real freight of the groups not costed into the prices that carry a shipment cost (their offer group totals). */
  pricedFreight: number;
  /** Containers of the groups not costed into the prices and without a shipment cost: these alone are estimated. */
  estimatedContainers: number;
}

export interface OfferFreightSource {
  shipmentTotal?: unknown;
  warningsJson?: unknown;
  /** Already read from warningsJson (serialized offer view). */
  freightInProductGroupIds?: readonly string[] | null;
  shipmentLines?: ReadonlyArray<{
    shipmentGroupId: string;
    /** The group's pinned shipment cost (null when the group has none and the offer carries 0 for it). */
    shipmentCostSnapshotId?: string | null;
    groupTotal?: unknown;
    typeLines?: ReadonlyArray<{ containerQuantity?: unknown }> | null;
  }> | null;
}

/** Containers of a shipment group without a shipment cost (from its container study); unknown counts as 1. */
export type GroupContainerCounts = ReadonlyMap<string, number>;

const finite = (v: unknown): number => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? 0 : n;
};

const containersOf = (typeLines: ReadonlyArray<{ containerQuantity?: unknown }> | null | undefined): number =>
  (typeLines ?? []).reduce((s, t) => s + Math.max(0, Math.floor(finite(t.containerQuantity))), 0);

/** At least one container for a group whose count is not known, as the screens' own estimate. */
const estimatedCount = (known: number | undefined): number => Math.max(1, Math.floor(known ?? 0) || 0);

/** null when there is no offer or none of its groups carries its freight inside the cable prices. */
export function offerFreightCoverage(
  offer: OfferFreightSource | null | undefined,
  containersByGroup?: GroupContainerCounts | null
): OfferFreightCoverage | null {
  if (!offer) return null;
  const costed = new Set(offer.freightInProductGroupIds ?? freightInProductGroupIds(offer.warningsJson));
  if (costed.size === 0) return null;
  const lines = offer.shipmentLines ?? [];
  const costedLines = lines.filter((line) => costed.has(line.shipmentGroupId));
  if (costedLines.length === 0) return null;
  let pricedFreight = 0;
  let estimatedContainers = 0;
  for (const line of lines) {
    if (costed.has(line.shipmentGroupId)) continue;
    if (line.shipmentCostSnapshotId) pricedFreight += finite(line.groupTotal);
    else {
      const own = containersOf(line.typeLines);
      estimatedContainers += estimatedCount(own > 0 ? own : containersByGroup?.get(line.shipmentGroupId));
    }
  }
  return {
    allGroupsCosted: costedLines.length === lines.length,
    costedContainers: costedLines.reduce((sum, line) => sum + containersOf(line.typeLines), 0),
    offerShipmentTotal: finite(offer.shipmentTotal),
    pricedFreight,
    estimatedContainers,
  };
}

export interface PricingCoverageGroup {
  id: string;
  allocationMode: string;
  inquiryLineId: string | null;
  memberLineIds: readonly string[];
  /** The group's containers from its container study; null when not known. */
  containers: number | null;
}

/**
 * Without an offer: the lines whose price recorded a CostSheet costing with freight (pricing snapshot
 * v2CostingCalculationId) carry their group's freight. Groups all of whose lines do are not estimated; the others are
 * estimated from their own containers. A price that recorded no costing claims nothing. null when no line's price
 * carries freight (the screens estimate as before).
 */
export function pricedLinesFreightCoverage(input: {
  inquiryLineIds: readonly string[];
  pricedLines: ReadonlyArray<{ inquiryLineId: string; pricedCalculationId: string | null | undefined }>;
  calculations: ReadonlyArray<{ id: string; outputSnapshot: unknown }>;
  groups: readonly PricingCoverageGroup[];
}): OfferFreightCoverage | null {
  const costedLineIds = linesPricedWithCostingFreight(
    input.pricedLines.map((l) => ({ inquiryLineId: l.inquiryLineId, pricedCalculationId: l.pricedCalculationId ?? null })),
    input.calculations
  );
  if (costedLineIds.size === 0) return null;
  if (input.groups.length === 0) {
    // No shipment group: the freight is in the prices only when every line's price carries it.
    const all = input.inquiryLineIds.length > 0 && input.inquiryLineIds.every((id) => costedLineIds.has(id));
    return all ? { allGroupsCosted: true, costedContainers: 0, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 0 } : null;
  }
  let costedGroups = 0;
  let costedContainers = 0;
  let estimatedContainers = 0;
  for (const group of input.groups) {
    const costed = groupFreightAlreadyCosted(
      { allocationMode: group.allocationMode, inquiryLineId: group.inquiryLineId, memberLineIds: group.memberLineIds },
      input.inquiryLineIds,
      costedLineIds
    );
    if (costed) {
      costedGroups += 1;
      costedContainers += Math.max(0, group.containers ?? 0);
    } else estimatedContainers += estimatedCount(group.containers ?? undefined);
  }
  if (costedGroups === 0) return null;
  return {
    allGroupsCosted: costedGroups === input.groups.length,
    costedContainers,
    offerShipmentTotal: 0,
    pricedFreight: 0,
    estimatedContainers,
  };
}
