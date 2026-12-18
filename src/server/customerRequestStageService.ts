/**
 * Where each of a customer's requests is (rules in src/domain/customerRequestStage.ts), read from the database for a
 * batch of inquiry versions: their custom cable states, whether Sales holds them, whether an offer was issued.
 */

import { customerRequestStage, type CustomerRequestStage } from '../domain/customerRequestStage';
import { isInquirySentOrSubmitted } from '../domain/inquiryPortalLifecycle';
import { getPrisma } from './db';

export async function customerRequestStagesFor(inquiryIds: readonly string[]): Promise<Map<string, CustomerRequestStage | null>> {
  const out = new Map<string, CustomerRequestStage | null>();
  const prisma = getPrisma();
  const ids = [...new Set(inquiryIds.filter(Boolean))];
  if (!prisma || ids.length === 0) return out;
  const [inquiries, requests, issued] = await Promise.all([
    prisma.commercialInquiry.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true, commercialMetadata: true, salesAssigneeUserId: true },
    }),
    prisma.technicalOfficeRequest.findMany({
      where: { inquiryId: { in: ids }, customCableState: { not: null } },
      select: { inquiryId: true, customCableState: true },
    }),
    prisma.commercialQuotation.findMany({
      where: { inquiryId: { in: ids }, isCurrent: true, OR: [{ issuedAt: { not: null } }, { status: { in: ['SUBMITTED', 'ACCEPTED'] } }] },
      select: { inquiryId: true },
    }),
  ]);
  const statesBy = new Map<string, string[]>();
  for (const r of requests) {
    if (!r.inquiryId) continue;
    statesBy.set(r.inquiryId, [...(statesBy.get(r.inquiryId) ?? []), String(r.customCableState)]);
  }
  const issuedIds = new Set(issued.map((q) => q.inquiryId));
  for (const inquiry of inquiries) {
    const status = String(inquiry.status || '').toUpperCase();
    if (status === 'CANCELLED') {
      out.set(inquiry.id, null);
      continue;
    }
    out.set(
      inquiry.id,
      customerRequestStage({
        sentToSales: isInquirySentOrSubmitted(inquiry),
        salesHasIt: Boolean(inquiry.salesAssigneeUserId),
        offerIssued: issuedIds.has(inquiry.id),
        customCableStates: statesBy.get(inquiry.id) ?? [],
      })
    );
  }
  return out;
}

/** Adds customerStage to each row (customers only; staff screens have their own tracking). */
export async function withCustomerRequestStages<T extends { id: string }>(rows: T[]): Promise<Array<T & { customerStage: CustomerRequestStage | null }>> {
  const stages = await customerRequestStagesFor(rows.map((r) => r.id)).catch((err) => {
    console.warn('[customer-stage] could not read request stages; rows sent without them', err?.message || err);
    return new Map<string, CustomerRequestStage | null>();
  });
  return rows.map((row) => ({ ...row, customerStage: stages.get(row.id) ?? null }));
}
