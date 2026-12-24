import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { salesOwnerWhere } from './quotationFlowService';

/**
 * The orders of the signed-in Sales user: made from a quotation they own (the "Mine" rule of My Quotations, on any version
 * of the quotation), or made by them with no quotation behind it (Direct MTS, an agreement release).
 */
export async function onlyMySalesOrders<T extends { inquiryId: string | null; createdBy?: string | null }>(orders: T[], actor: RequestActor): Promise<T[]> {
  const prisma = getPrisma();
  if (!prisma || !actor.id) return [];
  const inquiryIds = [...new Set(orders.map((o) => o.inquiryId).filter((id): id is string => Boolean(id)))];
  const ordered = await prisma.commercialInquiry.findMany({ where: { id: { in: inquiryIds } }, select: { id: true, inquiryGroupKey: true, inquiryNumber: true, customerId: true } });
  const groupOf = (r: { inquiryGroupKey: string | null; inquiryNumber: string; customerId: string | null }) => `${r.customerId ?? ''}|${r.inquiryGroupKey || r.inquiryNumber}`;
  const mine = await prisma.commercialInquiry.findMany({
    where: { AND: [{ isCurrent: true }, { OR: [{ id: { in: inquiryIds } }, { inquiryGroupKey: { in: ordered.map((r) => r.inquiryGroupKey || r.inquiryNumber) } }] }, salesOwnerWhere(actor, actor.id)] },
    select: { inquiryGroupKey: true, inquiryNumber: true, customerId: true },
  });
  const myGroups = new Set(mine.map(groupOf));
  const myInquiries = new Set(ordered.filter((r) => myGroups.has(groupOf(r))).map((r) => r.id));
  const me = [actor.name, actor.email].filter(Boolean);
  return orders.filter((o) => (o.inquiryId ? myInquiries.has(o.inquiryId) : me.includes(o.createdBy ?? '')));
}
