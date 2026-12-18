/**
 * Owner decision (18 Dec): on a Sales quotation nobody approves the pricing of an offer they own (the Sales owner)
 * or priced themselves. A Sales manager approves; a Sales manager who owns the quotation (or priced it) asks another
 * Sales manager or an administrator. Eland (VIP) inquiries keep their own approval and are not covered here.
 * Pure rules: the server loads the facts and asks here, and the screen shows what the server answered.
 */

import { normalizeRoleCodes } from './internalNavPolicy';
import { isSentOnTechnicalOfficePath } from './quotationFlow';
import { isSalesQuotationRecord } from './salesQuotationNumber';

/** commercialOfferSnapshot key: who pressed Price on the current draft. Replaced by the frozen offer at Issue. */
export const SALES_PRICED_BY_KEY = 'salesPricedBy';

export const WAITING_FOR_SALES_MANAGER_TEXT = 'Waiting for a Sales manager to approve the pricing';

export interface SalesPricedBy {
  userId: string;
  name: string | null;
  at: string;
}

export interface SalesPricingApprovalFacts {
  actor: { id?: string | null; roles?: readonly string[]; role?: string | null };
  ownerUserIds: readonly string[];
  pricedByUserId: string | null;
}

export interface SalesPricingApprovalDecision {
  canApprove: boolean;
  /** Why this person cannot approve, in plain words; null when they can. */
  refusedReason: string | null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * The rule applies to Sales quotations: records Sales created, and any version Sales has sent on the Technical
 * Office path. A customer's Eland (VIP) inquiry is neither.
 */
export function salesPricingApprovalApplies(inquiry: { id?: string | null; commercialMetadata?: unknown }): boolean {
  return isSalesQuotationRecord(inquiry.commercialMetadata) || isSentOnTechnicalOfficePath(inquiry);
}

export function readSalesPricedBy(commercialOfferSnapshot: unknown): SalesPricedBy | null {
  const v = record(record(commercialOfferSnapshot)[SALES_PRICED_BY_KEY]);
  if (typeof v.userId !== 'string' || !v.userId) return null;
  return { userId: v.userId, name: typeof v.name === 'string' ? v.name : null, at: typeof v.at === 'string' ? v.at : '' };
}

export function decideSalesPricingApproval(facts: SalesPricingApprovalFacts): SalesPricingApprovalDecision {
  const roles = new Set(normalizeRoleCodes([...(facts.actor.roles || []), facts.actor.role || '']));
  const admin = roles.has('SYSTEM_ADMINISTRATOR');
  const salesManager = roles.has('SALES_MANAGER');
  const id = facts.actor.id || null;
  const refuse = (refusedReason: string): SalesPricingApprovalDecision => ({ canApprove: false, refusedReason });
  const who = salesManager || admin ? 'Another Sales manager or an administrator' : 'A Sales manager';
  if (id && facts.ownerUserIds.includes(id)) {
    return refuse(`You own this quotation, so you cannot approve its pricing. ${who} approves it.`);
  }
  if (id && facts.pricedByUserId === id) {
    return refuse(`You priced this quotation, so you cannot approve its pricing. ${who} approves it.`);
  }
  if (!admin && !salesManager) return refuse('Only a Sales manager approves the pricing of a Sales quotation.');
  return { canApprove: true, refusedReason: null };
}
