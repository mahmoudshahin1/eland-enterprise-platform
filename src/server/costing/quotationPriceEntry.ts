/** What Costing may enter from inside a quotation (R13-14.5): today's price rights, the day a typed price applies from, and the drums with no price. Reads only. */
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { assertCanApproveRawMaterialPrice, assertCanManageCostingConfiguration, assertCanProposeRawMaterialPrice } from '../rbac';
import type { CostPreviewPriceEntry, CostPreviewPriceRequest } from '../../domain/costing/costPreviewPrices';
import { TYPED_PRICE_CURRENCIES } from '../../domain/costing/quotationPrice';
import { technicalDrumRows } from '../../domain/costingDonePlan';
import { quotationPriceKeyOf } from './quotationPriceKeyRepository';
import { effectiveLineTolerance } from '../../domain/technicalOfficeLine';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

const allows = (check: (actor: RequestActor) => void, actor: RequestActor): boolean => {
  try {
    check(actor);
    return true;
  } catch {
    return false;
  }
};

/** Each drum the Technical Office put on the quotation, with the lines it is on. */
export async function drumLinesOf(inquiryId: string): Promise<Map<string, number[]>> {
  const lines = await prismaOrThrow().commercialInquiryLine.findMany({
    where: { inquiryId },
    orderBy: { lineNumber: 'asc' },
    select: { lineNumber: true, drumSchedule: true, cableTolerancePercent: true, configurationPayload: true },
  });
  const out = new Map<string, number[]>();
  for (const line of lines) {
    const codes = new Set(technicalDrumRows(line.drumSchedule, effectiveLineTolerance(line)).rows.map((r) => r.drumCode));
    for (const code of codes) out.set(code, [...(out.get(code) ?? []), line.lineNumber]);
  }
  return out;
}

/** The newest request of each material asked on this quotation; one Costing answered itself is left out. */
async function priceRequestsOf(quotationKey: string | null): Promise<CostPreviewPriceRequest[]> {
  if (!quotationKey) return [];
  const rows = await prismaOrThrow().materialPriceRequest.findMany({ where: { quotationKey, status: { not: 'CANCELLED' } }, orderBy: { requestedAt: 'desc' } });
  const newest = new Map<string, CostPreviewPriceRequest>();
  for (const r of rows) {
    if (newest.has(r.rawMaterialCode)) continue;
    newest.set(r.rawMaterialCode, {
      materialCode: r.rawMaterialCode,
      status: r.status as CostPreviewPriceRequest['status'],
      askedBy: r.requestedByName,
      askedAt: r.requestedAt.toISOString(),
      note: r.note,
      answeredBy: r.answeredByName,
      answeredAt: r.answeredAt?.toISOString() ?? null,
      reason: r.declineReason,
    });
  }
  return Array.from(newest.values());
}

export async function quotationPriceEntry(inquiryId: string, costingDate: Date, actor: RequestActor): Promise<CostPreviewPriceEntry> {
  const lines = await drumLinesOf(inquiryId);
  const unpriced = await prismaOrThrow().drumMaster.findMany({
    where: { drumCode: { in: Array.from(lines.keys()) }, unitPrice: null },
    orderBy: { drumCode: 'asc' },
    select: { drumCode: true },
  });
  const requests = await priceRequestsOf(await quotationPriceKeyOf(inquiryId));
  const canType = allows(assertCanProposeRawMaterialPrice, actor);
  return {
    appliesFrom: costingDate.toISOString().slice(0, 10),
    canType,
    canApprove: canType && allows(assertCanApproveRawMaterialPrice, actor),
    canPriceDrums: allows(assertCanManageCostingConfiguration, actor),
    currencies: [...TYPED_PRICE_CURRENCIES],
    drums: unpriced.map((d) => ({ drumCode: d.drumCode, lineNumbers: lines.get(d.drumCode)! })),
    requests,
  };
}
