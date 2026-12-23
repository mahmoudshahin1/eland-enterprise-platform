/**
 * R13-10B: one Sales Order per quotation family. All versions of an inquiry (V1, V2, ...) share its `inquiryGroupKey`; the family has ONE live
 * order (not superseded, not cancelled). A later version never opens a second number: the paths where the customer accepts it prepare an
 * amendment of the family's order, and every other path that would create an order refuses.
 */
import type { Prisma } from '@prisma/client';
import { issue } from '../../platform/errors/domainError';

type Db = Pick<Prisma.TransactionClient, 'commercialInquiry' | 'epcSalesOrder'>;

export interface FamilyOrder {
  id: string;
  salesOrderNumber: string;
  status: string;
  quotationId: string | null;
  inquiryId: string | null;
  revisionNo: number;
}

/**
 * The ids of every version of the inquiry: the group key AND the customer (old shared keys exist, so another customer's inquiry with the same
 * key is not a version), with the inquiry number as the key of a version that has none.
 */
export async function familyInquiryIds(db: Pick<Prisma.TransactionClient, 'commercialInquiry'>, inquiryId: string): Promise<string[]> {
  const row = await db.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { inquiryGroupKey: true, inquiryNumber: true, customerId: true } });
  if (!row) return [inquiryId];
  const group = row.inquiryGroupKey || row.inquiryNumber;
  const versions = await db.commercialInquiry.findMany({
    where: { customerId: row.customerId, OR: [{ inquiryGroupKey: group }, { inquiryNumber: group }] },
    select: { id: true },
  });
  return [...new Set([inquiryId, ...versions.map((v) => v.id)])];
}

/** Every live order of the family, newest first. */
export async function findFamilyLiveOrders(db: Db, inquiryId: string): Promise<FamilyOrder[]> {
  const ids = await familyInquiryIds(db, inquiryId);
  return db.epcSalesOrder.findMany({
    where: { status: { notIn: ['SUPERSEDED', 'CANCELLED'] }, OR: [{ inquiryId: { in: ids } }, { quotation: { inquiryId: { in: ids } } }] },
    orderBy: { createdAt: 'desc' },
    select: { id: true, salesOrderNumber: true, status: true, quotationId: true, inquiryId: true, revisionNo: true },
  });
}

/** The family's live order (newest first), or null. */
export async function findFamilyLiveOrder(db: Db, inquiryId: string): Promise<FamilyOrder | null> {
  return (await findFamilyLiveOrders(db, inquiryId))[0] ?? null;
}

/**
 * The one server guard of every path that creates an order: when the family already has a live order made from ANOTHER version, a new order
 * (and number) is refused with a 409. Whatever created the first order, a later version amends it (the Sales Order Amendment).
 */
export async function assertNoOtherFamilyOrder(db: Db, input: { inquiryId: string; quotationId: string | null }): Promise<void> {
  // A legacy family can hold more than one live order: the version's own order is fine only when no other live order stands beside it.
  const orders = await findFamilyLiveOrders(db, input.inquiryId);
  const order = orders.find((o) => !input.quotationId || o.quotationId !== input.quotationId);
  if (!order) return;
  throw issue(
    'CONFLICT',
    `Sales Order ${order.salesOrderNumber} already exists for this inquiry (made from an earlier version). A revised version does not open a second Sales Order: it amends this one, and the quotation's Sales owner approves the amendment.`,
    { reason: 'ALREADY_ORDERED', salesOrderNumber: order.salesOrderNumber }
  );
}
