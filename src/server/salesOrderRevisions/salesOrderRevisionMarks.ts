/**
 * What a list of Sales Orders says about each one (R13-10B, R13-16): its revision number (Rev.0, Rev.1, ...) and whether an amendment waits
 * for the owner's approval. One reading for the Order Release queue and Planning's list: two queries for the whole list, none per order.
 */
import type { PrismaClient } from '@prisma/client';

export interface SalesOrderRevisionMark {
  revisionNo: number;
  amendmentPending: boolean;
}

/** Keyed by order id; every id asked for is answered (an order with no written revision is Rev.0). */
export async function revisionMarksOfOrders(client: PrismaClient, orderIds: string[]): Promise<Map<string, SalesOrderRevisionMark>> {
  if (orderIds.length === 0) return new Map();
  const [latest, waiting] = await Promise.all([
    client.epcSalesOrderRevision.groupBy({ by: ['salesOrderId'], where: { salesOrderId: { in: orderIds } }, _max: { revNo: true } }),
    client.salesOrderAmendment.findMany({ where: { salesOrderId: { in: orderIds }, status: 'PENDING_APPROVAL' }, select: { salesOrderId: true } }),
  ]);
  const revisionOf = new Map(latest.map((r) => [r.salesOrderId, r._max.revNo ?? 0]));
  const waitingIds = new Set(waiting.map((w) => w.salesOrderId));
  return new Map(orderIds.map((id) => [id, { revisionNo: revisionOf.get(id) ?? 0, amendmentPending: waitingIds.has(id) }]));
}
