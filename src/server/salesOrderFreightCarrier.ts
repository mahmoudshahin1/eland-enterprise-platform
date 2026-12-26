/**
 * Which Sales Order carries the quotation's freight (owner, 26 December): the first one, whole, so a quotation delivered in several
 * orders is charged it once. All versions of the quotation count as one. When the first order is cancelled or superseded, the next one
 * carries it; a cancelled or superseded order still reads as it was when it was the first.
 */
import type { Prisma, PrismaClient } from '@prisma/client';

type Db = Pick<PrismaClient | Prisma.TransactionClient, 'commercialInquiry' | 'epcSalesOrder'>;

/** The ids of the orders that carry the freight, among the orders of these quotation versions and of their other versions. */
export async function freightCarryingOrders(db: Db, inquiryIds: readonly string[]): Promise<Set<string>> {
  if (!inquiryIds.length) return new Set();
  const asked = await db.commercialInquiry.findMany({ where: { id: { in: [...inquiryIds] } }, select: { id: true, customerId: true, inquiryGroupKey: true } });
  // The customer is part of the family: another customer's inquiry may share an old group key.
  const family = await db.commercialInquiry.findMany({
    where: { OR: asked.map((i) => (i.inquiryGroupKey ? { inquiryGroupKey: i.inquiryGroupKey, customerId: i.customerId } : { id: i.id })) },
    select: { id: true, customerId: true, inquiryGroupKey: true },
  });
  const familyOf = new Map(family.map((i) => [i.id, i.inquiryGroupKey ? `${i.customerId}|${i.inquiryGroupKey}` : i.id]));
  const ids = [...familyOf.keys()];
  const orders = await db.epcSalesOrder.findMany({
    where: { OR: [{ inquiryId: { in: ids } }, { inquiryId: null, quotation: { inquiryId: { in: ids } } }] },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, status: true, inquiryId: true, quotation: { select: { inquiryId: true } } },
  });
  const out = new Set<string>();
  const firstOf = (list: typeof orders) => {
    const seen = new Set<string>();
    for (const o of list) {
      const key = familyOf.get((o.inquiryId ?? o.quotation?.inquiryId)!)!;
      if (!seen.has(key)) out.add(o.id);
      seen.add(key);
    }
  };
  const live = (o: (typeof orders)[number]) => o.status !== 'CANCELLED' && o.status !== 'SUPERSEDED';
  firstOf(orders.filter(live));
  // The very first one, when it is no longer live: its own document does not change.
  const veryFirst = new Set<string>();
  for (const o of orders) {
    const key = familyOf.get((o.inquiryId ?? o.quotation?.inquiryId)!)!;
    if (!veryFirst.has(key) && !live(o)) out.add(o.id);
    veryFirst.add(key);
  }
  return out;
}
