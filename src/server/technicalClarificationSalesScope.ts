/**
 * R13-4: one access rule for both route sets. The customer clarification routes (/api/commercial/clarifications)
 * and the quotation routes (/api/quotation-flow/quotations/:id/clarifications) decide Sales access with the same
 * rule (quotationChatAccess.assertSalesScope and its filter form, salesScopeWhere). Customers are not covered here:
 * they have their own company gate and ownership checks.
 *
 * Defaults: reading is scoped for Sales-side staff only; writing needs the Sales scope for every non-administrator;
 * a thread with no quotation belongs to the staff member who opened it, the Head of Sales and administrators.
 */

import type { Prisma } from '@prisma/client';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { flowActorRoles } from '../domain/quotationFlow';
import { assertSalesScope, salesScopeWhere } from './quotationChatAccess';
import { QuotationFlowError } from './quotationFlowService';
import { isUserHeadOfSales } from './quotationSalesOwnerRepository';
import { ANCHOR_NOT_FOUND, isCustomerActor, type ClarificationDenial, type ClarificationNeed } from './technicalClarificationAccess';

const forbidden = (error: string): ClarificationDenial => ({ status: 403, code: 'FORBIDDEN', error });

/** True when this staff request has to stay inside the Sales scope. */
export function clarificationNeedsSalesScope(actor: RequestActor, need: ClarificationNeed): boolean {
  if (isCustomerActor(actor)) return false;
  const roles = flowActorRoles(actor);
  if (roles.admin) return false;
  if (need === 'write') return true;
  return roles.sales && !(roles.technicalOffice || roles.costing || roles.procurement || roles.planning);
}

function asDenial(err: unknown): ClarificationDenial {
  if (err instanceof QuotationFlowError && (err.code === 'FORBIDDEN' || err.code === 'UNAUTHORIZED')) return forbidden(err.message);
  throw err;
}

/** The Head of Sales flag counts for a Sales manager only, as in assertSalesScope. */
async function isHead(actor: RequestActor): Promise<boolean> {
  const prisma = getPrisma();
  if (!prisma || !actor.id) return false;
  if (!(actor.roles || []).concat(actor.role || '').some((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_') === 'SALES_MANAGER')) return false;
  return isUserHeadOfSales(prisma, actor.id);
}

/**
 * Refuses (403) a Sales user whose quotation or region the inquiry is not; 404 when it does not exist. `owner` is the
 * staff member who opened a thread that has no quotation (null for a thread being opened now).
 */
export async function salesScopeDenialForInquiry(
  actor: RequestActor,
  inquiryId: string | null | undefined,
  threadOwnerUserId: string | null
): Promise<ClarificationDenial | null> {
  const roles = flowActorRoles(actor);
  if (roles.admin) return null;
  if (!inquiryId) {
    if (!roles.sales) return forbidden('Only Sales does this.');
    if (threadOwnerUserId === null || threadOwnerUserId === actor.id) return null;
    return (await isHead(actor)) ? null : forbidden('This clarification belongs to another Sales owner.');
  }
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'INVALID_STATE');
  const inquiry = await prisma.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { id: true, marketRegion: true } });
  if (!inquiry) return ANCHOR_NOT_FOUND;
  try {
    await assertSalesScope(actor, roles, inquiry);
    return null;
  } catch (err) {
    return asDenial(err);
  }
}

/** The scope filter for a thread list (null: no extra filter). */
export async function salesScopeThreadWhere(actor: RequestActor): Promise<Prisma.TechnicalClarificationThreadWhereInput | null> {
  const roles = flowActorRoles(actor);
  const filter = await salesScopeWhere(actor, roles);
  if (!filter) return null;
  return { OR: [{ inquiry: { is: filter } }, { inquiryId: null, createdByUserId: actor.id ?? '' }] };
}

/** The three decisions the routes take from the Sales scope (the real ones above; a test with a mocked database passes stubs). */
export interface ClarificationSalesScope {
  needsScope(actor: RequestActor, need: ClarificationNeed): boolean;
  denialForInquiry(actor: RequestActor, inquiryId: string | null | undefined, threadOwnerUserId: string | null): Promise<ClarificationDenial | null>;
  threadWhere(actor: RequestActor): Promise<Record<string, unknown> | null>;
}
