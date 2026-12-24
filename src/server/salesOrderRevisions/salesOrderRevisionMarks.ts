/**
 * What a list of Sales Orders says about each one (R13-10B, R13-16): its revision number (Rev.0, Rev.1, ...) and whether an amendment waits
 * for the owner's approval (not on an order that can no longer be amended: amendmentOrderRefusal, the approval's own rule). One reading for
 * the Order Release queue and Planning's list: at most three queries for the whole list, none per order.
 */
import type { PrismaClient } from '@prisma/client';
import { amendmentOrderRefusal } from '../../domain/salesOrderRevision/salesOrderRevisionRules';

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
  const orders = waiting.length
    ? await client.epcSalesOrder.findMany({ where: { id: { in: waiting.map((w) => w.salesOrderId) } }, select: { id: true, status: true, integrationStatus: true } })
    : [];
  const waitingIds = new Set(orders.filter((o) => !amendmentOrderRefusal({ orderStatus: o.status, integrationStatus: o.integrationStatus })).map((o) => o.id));
  return new Map(orderIds.map((id) => [id, { revisionNo: revisionOf.get(id) ?? 0, amendmentPending: waitingIds.has(id) }]));
}
