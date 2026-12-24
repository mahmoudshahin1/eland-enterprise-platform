/**
 * Owner decision (18 Dec): on a Sales quotation nobody approves the pricing of an offer they own (the Sales owner)
 * or priced themselves. A Sales manager approves; a Sales manager who owns the quotation (or priced it) asks another
 * Sales manager or an administrator. Eland (VIP) inquiries keep their own approval and are not covered here.
 * Owner decision (24 Dec): that approval is asked only above the limits (salesPriceNeedsManager: the discount above the
 * rule's own limit or 15%, a price below cost, or an alarm that needs a reason). Within them Sales issues the offer itself.
 * Pure rules: the server loads the facts and asks here, and the screen shows what the server answered.
 */

import { normalizeRoleCodes } from './internalNavPolicy';
import { REGION_LABEL, isMarketRegion, isSentOnTechnicalOfficePath } from './quotationFlow';
import { isSalesQuotationRecord } from './salesQuotationNumber';
import { asAlarmCodeArray, isPricingAlarmApprovalRequired, isPricingAlarmHardBlock } from './pricingAlarms';
import { SALES_OFFER_OWNER_ONLY, salesOfferOwnerRefusal } from './salesOfferOwnerRule';

/** commercialOfferSnapshot key: who pressed Price on the current draft. Replaced by the frozen offer at Issue. */
export const SALES_PRICED_BY_KEY = 'salesPricedBy';

const UNKNOWN_PRICER_TEXT = 'We do not know who priced this quotation.';

export const WAITING_FOR_SALES_MANAGER_TEXT = 'Waiting for a Sales manager to approve the pricing';

export interface SalesPricedBy {
  userId: string;
  name: string | null;
  at: string;
  /** This price was within the limits when it was made. Never true for a price made before the rule (it waits for a manager). */
  withinLimits?: boolean;
}

export interface SalesPricingApprovalFacts {
  actor: { id?: string | null; roles?: readonly string[]; role?: string | null };
  ownerUserIds: readonly string[];
  pricedByUserId: string | null;
  /**
   * The draft carries a price. A priced draft whose pricer is unknown (priced before the rule recorded it, and no
   * Price entry in the audit log) is refused until someone prices it again, so the rule never fails open.
   */
  priced?: boolean;
  /** salesPriceNeedsManager. Left out: a manager approves. False: whoever may price the offer confirms the price. */
  managerNeeded?: boolean;
  /** A manager returned the offer: Sales prices it again. */
  returned?: boolean;
}

/**
 * Why the approval is refused. NEEDS_PRICE: nobody knows who priced the draft; it is priced again first. B4:
 * OTHER_REGION, a Sales manager of another region; REGION_UNKNOWN, the quotation has no market region;
 * REGION_NO_MANAGER, the quotation's region has no active Sales manager in an active Sales team.
 */
export type SalesPricingRefusal =
  | 'UNKNOWN_ACTOR'
  | 'OWNER'
  | 'PRICER'
  | 'NOT_SALES_MANAGER'
  | 'NOT_OFFER_OWNER'
  | 'NEEDS_PRICE'
  | 'OTHER_REGION'
  | 'REGION_UNKNOWN'
  | 'REGION_NO_MANAGER';

export interface SalesPricingApprovalDecision {
  canApprove: boolean;
  /** Why this person cannot approve, in plain words; null when they can. */
  refusedReason: string | null;
  refusedCode?: SalesPricingRefusal | null;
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
  return { userId: v.userId, name: typeof v.name === 'string' ? v.name : null, at: typeof v.at === 'string' ? v.at : '', ...(v.withinLimits === true ? { withinLimits: true } : {}) };
}

/** The quotation fields salesPriceNeedsManager reads. */
export interface SalesPriceLimitFacts {
  commercialPricingStatus?: string | null;
  commercialOfferStatus?: string | null;
  commercialOfferSnapshot?: unknown;
  lines?: ReadonlyArray<{ alarmCodes?: unknown }> | null;
}

/** An alarm on one line that stops Sales from issuing alone: one a manager approves with a reason, or a line with no price. */
export function alarmNeedsManager(codes: readonly string[]): boolean {
  return codes.some((c) => isPricingAlarmApprovalRequired(c) || isPricingAlarmHardBlock(c));
}

/**
 * Whether a Sales manager approves this price before Issue. False only for a price recorded as within the limits when it
 * was made, with no such alarm on its lines now, not sent for approval and not returned by a manager. Anything unknown
 * (a price from before the rule, a quotation read without its lines) needs the manager, so the rule never fails open.
 */
export function salesPriceNeedsManager(quotation: SalesPriceLimitFacts | null | undefined): boolean {
  if (!quotation || !readSalesPricedBy(quotation.commercialOfferSnapshot)?.withinLimits) return true;
  if (quotation.commercialPricingStatus === 'PRICING_APPROVAL_REQUIRED' || quotation.commercialOfferStatus === 'RETURNED') return true;
  return !quotation.lines?.length || quotation.lines.some((l) => alarmNeedsManager(asAlarmCodeArray(l.alarmCodes)));
}

export function decideSalesPricingApproval(facts: SalesPricingApprovalFacts): SalesPricingApprovalDecision {
  const roles = new Set(normalizeRoleCodes([...(facts.actor.roles || []), facts.actor.role || '']));
  const admin = roles.has('SYSTEM_ADMINISTRATOR');
  const salesManager = roles.has('SALES_MANAGER');
  const id = facts.actor.id || null;
  const refuse = (refusedCode: SalesPricingRefusal, refusedReason: string): SalesPricingApprovalDecision => ({
    canApprove: false,
    refusedReason,
    refusedCode,
  });
  const who = salesManager || admin ? 'Another Sales manager or an administrator' : 'A Sales manager';
  if (!id) return refuse('UNKNOWN_ACTOR', 'We could not tell who you are. Sign in again to approve the pricing.');
  if (facts.managerNeeded === false) {
    return salesOfferOwnerRefusal({ step: 'PRICE', actor: facts.actor, ownerUserIds: facts.ownerUserIds })
      ? refuse('NOT_OFFER_OWNER', SALES_OFFER_OWNER_ONLY)
      : { canApprove: true, refusedReason: null };
  }
  // First, so whoever sees it (the owner too) can price it again; then a Sales manager approves as usual.
  if (facts.priced && !facts.pricedByUserId) {
    return refuse('NEEDS_PRICE', `${UNKNOWN_PRICER_TEXT} Price it again before approval.`);
  }
  if (facts.returned && facts.ownerUserIds.includes(id)) {
    return refuse('OWNER', 'This offer was returned. Change the price if needed, then press Price again (in More).');
  }
  if (facts.ownerUserIds.includes(id)) {
    return refuse('OWNER', `You own this quotation, so you cannot approve its pricing. ${who} approves it.`);
  }
  if (facts.pricedByUserId === id) {
    return refuse('PRICER', `You priced this quotation, so you cannot approve its pricing. ${who} approves it.`);
  }
  if (!admin && !salesManager) return refuse('NOT_SALES_MANAGER', 'Only a Sales manager approves the pricing of a Sales quotation.');
  return { canApprove: true, refusedReason: null };
}

/**
 * B4 (Ehab's approval, 19 Dec): the region part of Approve pricing, checked after the D2 rule allows the approval.
 * Only a Sales manager is limited (an administrator approves as D2 allows). The Sales managers who may approve are
 * the active, unlocked Sales managers in an active Sales team of the quotation's region (salesManagersInRegion), and
 * no others. Fail closed: a quotation without a market region, or whose region has no such Sales manager, is
 * approved by an administrator, never by a Sales manager (the bell still tells every Sales manager then; they see
 * this refusal).
 */
export function salesPricingRegionApplies(actor: SalesPricingApprovalFacts['actor']): boolean {
  const roles = new Set(normalizeRoleCodes([...(actor.roles || []), actor.role || '']));
  return roles.has('SALES_MANAGER') && !roles.has('SYSTEM_ADMINISTRATOR');
}

export function salesPricingRegionRefusal(input: {
  actor: SalesPricingApprovalFacts['actor'];
  /** The quotation version's market region (null or anything else: not known). */
  region: string | null | undefined;
  /** The active Sales managers in an active Sales team of this region (salesManagersInRegion; no fallback). */
  regionApproverIds: readonly string[];
}): { refusedCode: Extract<SalesPricingRefusal, 'OTHER_REGION' | 'REGION_UNKNOWN' | 'REGION_NO_MANAGER'>; refusedReason: string } | null {
  if (!salesPricingRegionApplies(input.actor)) return null;
  if (!isMarketRegion(input.region)) {
    return {
      refusedCode: 'REGION_UNKNOWN',
      refusedReason: 'This quotation has no market region, so a Sales manager cannot approve its pricing. An administrator approves it.',
    };
  }
  const label = REGION_LABEL[input.region];
  if (input.regionApproverIds.length === 0) {
    return {
      refusedCode: 'REGION_NO_MANAGER',
      refusedReason: `No Sales manager of the ${label} region is set up. An administrator approves it.`,
    };
  }
  const id = input.actor.id || null;
  if (id && input.regionApproverIds.includes(id)) return null;
  return {
    refusedCode: 'OTHER_REGION',
    refusedReason: `This is a ${label} quotation. Only a Sales manager of the ${label} region approves its pricing.`,
  };
}

/** Pricing statuses of a priced draft that waits for its pricing approval (V2 and the legacy price route). */
const WAITING_PRICING_STATUSES = new Set(['PRICING_CALCULATED', 'PRICING_APPROVAL_REQUIRED']);

/** The draft carries a price: a selling price or a priced status. */
export function quotationIsPriced(quotation: { sellingPrice?: unknown; commercialPricingStatus?: string | null } | null | undefined): boolean {
  if (!quotation) return false;
  const status = String(quotation.commercialPricingStatus || '');
  return quotation.sellingPrice != null || WAITING_PRICING_STATUSES.has(status) || status === 'PRICING_APPROVED';
}

/**
 * A priced offer starts waiting for approval: the first price, or a price after an approval. Re-pricing a draft that
 * already waits does not tell the Sales managers again.
 */
export function pricingStartsWaitingForApproval(previousStatus: string | null | undefined, nextStatus: string | null | undefined): boolean {
  return WAITING_PRICING_STATUSES.has(String(nextStatus || '')) && !WAITING_PRICING_STATUSES.has(String(previousStatus || ''));
}

/**
 * What a new price clears on a quotation that already carried an approval. On a Sales quotation the earlier approval
 * no longer holds (a Sales manager approves the new price before Issue): the header's quotationApprovedAt/By and
 * each line snapshot's approvedBy/At are cleared. An Eland (VIP) inquiry keeps its old behaviour: nothing is cleared.
 */
export function approvalClearedOnReprice(inquiry: { id?: string | null; commercialMetadata?: unknown }): {
  quotation: { quotationApprovedAt?: null; quotationApprovedBy?: null };
  lineSnapshot: { approvedBy?: null; approvedAt?: null };
} {
  if (!salesPricingApprovalApplies(inquiry)) return { quotation: {}, lineSnapshot: {} };
  return {
    quotation: { quotationApprovedAt: null, quotationApprovedBy: null },
    lineSnapshot: { approvedBy: null, approvedAt: null },
  };
}

/** The legacy Price's words for a commercially approved quotation; the V2 Price of a Sales quotation says the same. */
export function commerciallyApprovedImmutableMessage(quotation: { quotationNumber?: string | null; versionNo?: number | null }): string {
  return `Commercially approved quotation ${quotation.quotationNumber} V${quotation.versionNo} is immutable. Create a new revision to reprice.`;
}

/** The quotation fields a Sales Price reads before it prices, and checks again on the locked row before it writes. */
export interface SalesPriceRow {
  quotationNumber?: string | null;
  versionNo?: number | null;
  commercialApprovalStatus?: string | null;
  issuedAt?: Date | null;
  commercialPricingStatus?: string | null;
  quotationApprovedAt?: Date | string | null;
  quotationApprovedBy?: string | null;
}

export interface SalesPriceRefusal {
  code: 'NOT_FOUND' | 'BUSINESS_RULE_REQUIRED' | 'CONFLICT';
  message: string;
}

/** A commercially approved or issued Sales quotation is never priced again: a new revision is. */
export function salesPriceRefusal(row: SalesPriceRow): SalesPriceRefusal | null {
  if (row.commercialApprovalStatus === 'APPROVED') return { code: 'BUSINESS_RULE_REQUIRED', message: commerciallyApprovedImmutableMessage(row) };
  if (row.issuedAt != null) return { code: 'BUSINESS_RULE_REQUIRED', message: 'Issued quotations are immutable.' };
  return null;
}

function pricingApprovalState(row: SalesPriceRow): string {
  const at = row.quotationApprovedAt == null ? '' : new Date(row.quotationApprovedAt).toISOString();
  return [row.commercialPricingStatus || '', at, row.quotationApprovedBy || ''].join('|');
}

/**
 * Checked on the locked row just before a Sales Price writes (409 CONFLICT when refused): an approval, a commercial
 * approval or an Issue that committed while the Price was computing wins, and the Price writes nothing.
 */
export function salesPriceWriteRefusal(read: SalesPriceRow, locked: SalesPriceRow | null): SalesPriceRefusal | null {
  if (!locked) return { code: 'NOT_FOUND', message: 'Quotation not found.' };
  const frozen = salesPriceRefusal(locked);
  if (frozen) return { code: 'CONFLICT', message: frozen.message };
  if (pricingApprovalState(read) !== pricingApprovalState(locked)) {
    return { code: 'CONFLICT', message: 'The quotation changed while you were pricing. Reload and price again.' };
  }
  return null;
}

/** The quotation fields an Issue of a Sales quotation read before it builds the offer, checked again on the locked row. */
export interface SalesIssueRow {
  sellingPrice?: unknown;
  quotationApprovedAt?: Date | string | null;
  commercialPricingStatus?: string | null;
  issuedAt?: Date | string | null;
}

const issueStateText = (row: SalesIssueRow) =>
  [
    row.sellingPrice == null ? '' : String(row.sellingPrice),
    row.quotationApprovedAt == null ? '' : new Date(row.quotationApprovedAt).toISOString(),
    row.commercialPricingStatus || '',
  ].join('|');

/**
 * Checked on the locked row just before an Issue of a Sales quotation writes (409 CONFLICT when refused): a Price,
 * an approval or another Issue that committed while the Issue built the offer wins, and the Issue writes nothing.
 * Eland (VIP) issues do not call it.
 */
export function salesIssueWriteRefusal(read: SalesIssueRow, locked: SalesIssueRow | null): SalesPriceRefusal | null {
  if (!locked) return { code: 'NOT_FOUND', message: 'Quotation not found.' };
  if (locked.issuedAt != null) return { code: 'CONFLICT', message: 'Quotation already issued.' };
  if (issueStateText(read) !== issueStateText(locked)) {
    return { code: 'CONFLICT', message: 'The quotation changed while you were issuing it. Reload and check it before issuing.' };
  }
  return null;
}
