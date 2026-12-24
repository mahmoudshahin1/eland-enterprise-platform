/**
 * Loads which freight is already inside the cable prices, for the screens and the export (no double freight).
 * The rules are pure (src/domain/offerFreightCoverage.ts); this reads what they need, in a few queries for a page.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import {
  offerFreightCoverage,
  pricedLinesFreightCoverage,
  type OfferFreightCoverage,
  type OfferFreightSource,
} from '../domain/offerFreightCoverage';
import { freightInProductGroupIds } from '../domain/financialOfferSnapshotAggregation';

type Db = Pick<PrismaClient, 'containerStudy' | 'containerShipmentGroup' | 'costingCalculation'>;

/**
 * The database filter for the calculations whose price carries the costed freight: the same test as
 * costingIncludesFreight (CostSheet engine and freightIncluded true), so only their ids are read.
 */
export const COSTED_FREIGHT_CALCULATION_FILTER: Prisma.CostingCalculationWhereInput = {
  AND: [
    { outputSnapshot: { path: ['costingEngine'], equals: 'COSTSHEET' } },
    { outputSnapshot: { path: ['freightIncluded'], equals: true } },
  ],
};

/** What the pure rules read of a calculation found by the filter above. */
const COSTED_FREIGHT_SNAPSHOT = { costingEngine: 'COSTSHEET', freightIncluded: true } as const;

/** Ids of the given calculations whose price carries the costed freight (filtered in the database). */
export async function loadCalculationsWithCostedFreight(db: Db, calculationIds: readonly string[]): Promise<Array<{ id: string; outputSnapshot: unknown }>> {
  if (calculationIds.length === 0) return [];
  const rows = await db.costingCalculation.findMany({
    where: { id: { in: [...calculationIds] }, ...COSTED_FREIGHT_CALCULATION_FILTER },
    select: { id: true },
  });
  return rows.map((row) => ({ id: row.id, outputSnapshot: COSTED_FREIGHT_SNAPSHOT }));
}

export interface CoverageInquiry {
  id: string;
  lineIds: readonly string[];
  /** The current quotation's lines with the costing calculation each price recorded. */
  pricedLines: ReadonlyArray<{ inquiryLineId: string; pricedCalculationId: string | null }>;
  offer: (OfferFreightSource & { shipmentLines?: OfferFreightSource['shipmentLines'] }) | null;
}

/**
 * Containers of each shipment group from its container study (the confirmed one first, else the newest current
 * result). Groups without a study result are left out (the estimate then counts one container).
 */
export async function loadGroupContainerCounts(db: Db, groupIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (groupIds.length === 0) return out;
  const studies = await db.containerStudy.findMany({
    where: { shipmentGroupId: { in: [...new Set(groupIds)] }, currentResultId: { not: null } },
    orderBy: [{ createdAt: 'desc' }],
    select: { shipmentGroupId: true, status: true, currentResult: { select: { _count: { select: { containers: true } } } } },
  });
  const pick = (status: (s: string) => boolean) => {
    for (const study of studies) {
      if (out.has(study.shipmentGroupId) || !status(study.status) || !study.currentResult) continue;
      out.set(study.shipmentGroupId, study.currentResult._count.containers);
    }
  };
  pick((s) => s === 'CONFIRMED');
  pick((s) => s !== 'SUPERSEDED');
  return out;
}

/** The freight coverage of each inquiry: from its current offer, else from its pricing snapshots. */
export async function loadFreightCoverage(db: Db, inquiries: readonly CoverageInquiry[]): Promise<Map<string, OfferFreightCoverage | null>> {
  const result = new Map<string, OfferFreightCoverage | null>();
  const withOffer = inquiries.filter((inq) => inq.offer);
  const withoutOffer = inquiries.filter((inq) => !inq.offer && inq.pricedLines.some((l) => l.pricedCalculationId));

  // Offer: only groups not costed into the prices and without a shipment cost need their own container counts.
  const offerGroupIds = withOffer.flatMap((inq) => {
    const costed = new Set(inq.offer!.freightInProductGroupIds ?? freightInProductGroupIds(inq.offer!.warningsJson));
    if (costed.size === 0) return [];
    return (inq.offer!.shipmentLines ?? [])
      .filter((line) => !costed.has(line.shipmentGroupId) && !line.shipmentCostSnapshotId)
      .map((line) => line.shipmentGroupId);
  });

  // No offer: the calculations the prices recorded, and the inquiry's shipment groups.
  const calculationIds = [
    ...new Set(withoutOffer.flatMap((inq) => inq.pricedLines.map((l) => l.pricedCalculationId)).filter((id): id is string => Boolean(id))),
  ];
  const [calculations, groups] = await Promise.all([
    loadCalculationsWithCostedFreight(db, calculationIds),
    withoutOffer.length
      ? db.containerShipmentGroup.findMany({
          where: { inquiryId: { in: withoutOffer.map((inq) => inq.id) }, status: { not: 'SUPERSEDED' } },
          select: { id: true, inquiryId: true, deliveryAllocationMode: true, inquiryLineId: true, memberLines: { select: { inquiryLineId: true } } },
        })
      : Promise.resolve([]),
  ]);
  const counts = await loadGroupContainerCounts(db, [...offerGroupIds, ...groups.map((g) => g.id)]);

  for (const inq of withOffer) result.set(inq.id, offerFreightCoverage(inq.offer, counts));
  for (const inq of withoutOffer) {
    result.set(
      inq.id,
      pricedLinesFreightCoverage({
        inquiryLineIds: inq.lineIds,
        pricedLines: inq.pricedLines,
        calculations,
        groups: groups
          .filter((g) => g.inquiryId === inq.id)
          .map((g) => ({
            id: g.id,
            allocationMode: g.deliveryAllocationMode,
            inquiryLineId: g.inquiryLineId,
            memberLineIds: g.memberLines.map((m) => m.inquiryLineId),
            containers: counts.get(g.id) ?? null,
          })),
      })
    );
  }
  for (const inq of inquiries) if (!result.has(inq.id)) result.set(inq.id, null);
  return result;
}
