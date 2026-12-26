/**
 * B2 review: the server side of who may use the custom cable drawer's Return to Costing / Return to Technical Office
 * (`sales_return_to_costing`, `sales_return_to_to`). The Sales workbench's own return is limited to the inquiry's
 * assigned Sales user or a Sales manager (salesWorkbenchService.performSalesAction); the drawer return now follows the
 * same rule (src/domain/salesWorkbench.ts salesMayReturnCustomCable), fail closed:
 * - a Sales manager or system administrator (resolveSalesActor, as the workbench decides it) may return any;
 * - otherwise the actor must be the inquiry's `salesAssigneeUserId`;
 * - on an inquiry nobody holds, a Sales rep whose Sales team owns the inquiry's customer (ownedCustomerIdsOf, as the
 *   workbench's loadVisible reads it);
 * - everyone else, a request with no inquiry, or an inquiry that cannot be read is refused with FORBIDDEN (403).
 * The role, state and reason rules stay in the state machine (src/domain/customCableWorkflow.ts).
 */

import type { Prisma } from '@prisma/client';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { resolveSalesActor } from './salesWorkbenchService';
import { ownedCustomerIdsOf } from './salesWorkbenchRepository';
import { SALES_HOLDER_OR_MANAGER_MESSAGE, salesMayReturnCustomCable, type SalesActor } from '../domain/salesWorkbench';
import type { CustomCableAction } from '../domain/customCableWorkflow';

export const CUSTOM_CABLE_SALES_RETURN_ACTIONS: readonly CustomCableAction[] = ['sales_return_to_costing', 'sales_return_to_to'];

export function isCustomCableSalesReturn(action: CustomCableAction): boolean {
  return CUSTOM_CABLE_SALES_RETURN_ACTIONS.includes(action);
}

/** A refusal every route answers with 403 (code FORBIDDEN). */
export class SalesReturnAccessError extends Error {
  readonly code = 'FORBIDDEN';
  readonly statusCode = 403;
}

/** The fields of the request's inquiry the rule reads. */
export interface SalesReturnInquiry {
  id: string;
  salesAssigneeUserId: string | null;
  customerMasterId: string | null;
}

/** What the first check allowed, for the re-check inside the write transaction. */
export interface SalesReturnGrant {
  sales: SalesActor;
  /** Null for a Sales manager / administrator (nothing was read, nothing to re-check). */
  inquiry: SalesReturnInquiry | null;
  ownsCustomer: boolean;
}

export interface SalesReturnAccessDeps {
  loadInquiry(inquiryId: string): Promise<SalesReturnInquiry | null>;
  ownedCustomerIds(userId: string): Promise<string[]>;
}

const INQUIRY_SELECT = { id: true, salesAssigneeUserId: true, customerMasterId: true } as const;

/** The database. Without one nothing can be read, so only a Sales manager / administrator passes (never fails open). */
export const prismaSalesReturnAccessDeps: SalesReturnAccessDeps = {
  async loadInquiry(inquiryId) {
    const prisma = getPrisma();
    return prisma ? prisma.commercialInquiry.findUnique({ where: { id: inquiryId }, select: INQUIRY_SELECT }) : null;
  },
  async ownedCustomerIds(userId) {
    return getPrisma() ? ownedCustomerIdsOf(userId) : [];
  },
};

const refuse = (message: string = SALES_HOLDER_OR_MANAGER_MESSAGE): never => {
  throw new SalesReturnAccessError(message);
};

function salesActorOf(actor: RequestActor): SalesActor {
  try {
    return resolveSalesActor(actor);
  } catch (err) {
    return refuse((err as Error).message || SALES_HOLDER_OR_MANAGER_MESSAGE);
  }
}

/** Refuses (403 FORBIDDEN) an actor who may not return this request's custom cable from Sales. */
export async function assertMaySalesReturnCustomCable(
  inquiryId: string | null | undefined,
  actor: RequestActor,
  deps: SalesReturnAccessDeps = prismaSalesReturnAccessDeps
): Promise<SalesReturnGrant> {
  const sales = salesActorOf(actor);
  if (sales.isManager) return { sales, inquiry: null, ownsCustomer: false };
  if (!inquiryId) return refuse();
  const inquiry = await deps.loadInquiry(inquiryId);
  if (!inquiry) return refuse();
  // Read even when someone holds the inquiry: the re-check in the transaction may find it released meanwhile.
  const ownsCustomer =
    inquiry.customerMasterId != null ? (await deps.ownedCustomerIds(sales.userId)).includes(inquiry.customerMasterId) : false;
  if (!salesMayReturnCustomCable(inquiry.salesAssigneeUserId, sales, ownsCustomer)) refuse();
  return { sales, inquiry, ownsCustomer };
}

/**
 * The same rule inside the return's write transaction: locks the inquiry row (FOR UPDATE, as the Sales workbench's
 * assign and Change owner lock it) and reads its holder again. A Sales assignment that committed after the first
 * check is seen here (refused when it moves the inquiry away from this rep), and one that comes later waits until
 * the return has committed. A changed customer is refused as a change (CONFLICT), since ownership was read for the
 * old one. Call it before the request row is locked: the workbench's own return locks the inquiry, then the request.
 */
export async function assertMaySalesReturnCustomCableInTx(tx: Prisma.TransactionClient, grant: SalesReturnGrant): Promise<void> {
  if (!grant.inquiry) return;
  const id = grant.inquiry.id;
  await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${id} FOR UPDATE`;
  const now = await tx.commercialInquiry.findUnique({ where: { id }, select: INQUIRY_SELECT });
  if (!now) return refuse();
  if (now.customerMasterId !== grant.inquiry.customerMasterId) {
    throw Object.assign(new Error('This request was changed by someone else. Refresh and try again.'), { code: 'CONFLICT' });
  }
  if (!salesMayReturnCustomCable(now.salesAssigneeUserId, grant.sales, grant.ownsCustomer)) refuse();
}
