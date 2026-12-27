/**
 * Plain-language helpers for the staff V2 quotation panel (QuotationSectionV2): which step comes next, which
 * readiness stage that step is checked against, and words for the pricing status and the readiness reasons.
 */

import { quotationFreightTotal } from '../../../../domain/costing/quotationFreight';
import { quotationExtrasTotal } from '../../../../domain/salesTerms';
import { WAITING_FOR_SALES_MANAGER_TEXT } from '../../../../domain/salesPricingApproval';
import { salesOfferOwnerBlockedReason, type SalesOfferOwnerView } from '../../../../domain/salesOfferOwnerRule';

export type QuotationNextStep = 'CREATE_DRAFT' | 'PRICE' | 'APPROVE' | 'ISSUE' | 'DONE';

/** The server's answer on who may approve the pricing (absent on older servers and for customers). */
export interface PricingApprovalInput {
  /** True for a Sales quotation (the D2 rule applies); false for an Eland (VIP) inquiry. */
  applies?: boolean;
  canApprove: boolean;
  refusedReason?: string | null;
  refusedCode?: string | null;
  /** False: the price is within the limits, no Sales manager is needed. */
  managerNeeded?: boolean;
}

/** On an offer whose price Sales may issue without a Sales manager. */
export const WITHIN_LIMITS_TEXT = 'Priced within the limits, no Sales manager needed';

export interface QuotationStepInput {
  issuedAt?: string | null;
  commercialPricingStatus?: string | null;
}

/** Statuses of a draft that has been priced and waits for its pricing approval ('PRICED' after a Return). */
const PRICED_WAITING = new Set(['PRICING_CALCULATED', 'PRICING_APPROVAL_REQUIRED', 'PRICED']);

export function quotationNextStep(quotation: QuotationStepInput | null | undefined): QuotationNextStep {
  if (!quotation) return 'CREATE_DRAFT';
  if (quotation.issuedAt) return 'DONE';
  const pricing = String(quotation.commercialPricingStatus || '').toUpperCase();
  if (pricing === 'PRICING_APPROVED') return 'ISSUE';
  if (PRICED_WAITING.has(pricing)) return 'APPROVE';
  return 'PRICE';
}

/**
 * The Approve pricing step for this user: the button, or a waiting line when the server says someone else approves
 * (a Sales quotation's owner, or whoever priced it, waits for a Sales manager), or the Price button again when
 * nobody knows who priced the draft (REPRICE). Null on any other step.
 */
export function approveStepView(
  step: QuotationNextStep,
  approval: PricingApprovalInput | null | undefined
): 'BUTTON' | 'WAITING' | 'REPRICE' | null {
  if (step !== 'APPROVE') return null;
  if (approval && !approval.canApprove) return approval.refusedCode === 'NEEDS_PRICE' ? 'REPRICE' : 'WAITING';
  return 'BUTTON';
}

/** The waiting line's words: the server's reason when it gives one, else the plain waiting text. */
export function approveWaitingText(approval: PricingApprovalInput | null | undefined): string {
  return approval?.refusedReason?.trim() || WAITING_FOR_SALES_MANAGER_TEXT;
}

/**
 * "Price again" (in More) on a priced or approved draft. Not at Issue on a Sales quotation whose commercial approval
 * is given: the server refuses to price it again (D2). An Eland (VIP) inquiry keeps it.
 */
export function priceAgainOffered(
  step: QuotationNextStep,
  approval: PricingApprovalInput | null | undefined,
  quotation: { commercialApprovalStatus?: string | null } | null | undefined
): boolean {
  if (step !== 'APPROVE' && step !== 'ISSUE') return false;
  if (step === 'ISSUE' && approval?.applies === true && quotation?.commercialApprovalStatus === 'APPROVED') return false;
  return true;
}

/**
 * B3: on a Sales quotation, the server's reason this user may not press Create draft, Price (also Price again first)
 * or Issue: they are not its Sales owner or a Sales manager. Null when the step is not one of those or the user may.
 */
export function offerOwnerStepBlocked(
  step: QuotationNextStep,
  approveView: ReturnType<typeof approveStepView>,
  offerOwner: SalesOfferOwnerView | null | undefined
): string | null {
  const ownerStep = step === 'CREATE_DRAFT' || step === 'PRICE' || step === 'ISSUE' || approveView === 'REPRICE';
  return ownerStep ? salesOfferOwnerBlockedReason(offerOwner) : null;
}

/**
 * The readiness stage asked for the next step. Each is the stage the server checks for that step (Approve pricing
 * checks APPROVE: technical offer and pricing on every line).
 */
export function readinessStageFor(step: QuotationNextStep): 'CREATE_DRAFT' | 'PRICE' | 'APPROVE' | 'ISSUE' | null {
  if (step === 'CREATE_DRAFT') return 'CREATE_DRAFT';
  if (step === 'PRICE') return 'PRICE';
  if (step === 'APPROVE') return 'APPROVE';
  if (step === 'ISSUE') return 'ISSUE';
  return null;
}

const STEP_VERB: Record<Exclude<QuotationNextStep, 'DONE'>, string> = {
  CREATE_DRAFT: 'create the draft',
  PRICE: 'price',
  APPROVE: 'approve pricing',
  ISSUE: 'issue',
};

export function readinessBadgeLabel(step: QuotationNextStep, ready: boolean): string | null {
  if (step === 'DONE') return null;
  return `${ready ? 'Ready' : 'Not ready'} to ${STEP_VERB[step]}`;
}

function formatDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString();
}

/** One line on where the offer stands: "Not priced yet", "Priced, waiting for approval", ... */
export function quotationStatusLabel(quotation: QuotationStepInput, approval?: PricingApprovalInput | null): string {
  if (quotation.issuedAt) return `Issued on ${formatDate(quotation.issuedAt)}`;
  const step = quotationNextStep(quotation);
  if ((step === 'ISSUE' || step === 'APPROVE') && approval?.applies && approval.managerNeeded === false) return WITHIN_LIMITS_TEXT;
  if (step === 'ISSUE') return 'Pricing approved';
  if (step === 'APPROVE') return 'Priced, waiting for approval';
  return 'Not priced yet';
}

export function technicalOfferLabel(status: string | null | undefined): string | null {
  switch (String(status || '').toUpperCase()) {
    case 'READY':
      return 'Technical offer ready';
    case 'ISSUED':
      return 'Technical offer issued';
    case 'NOT_READY':
      return 'Technical offer not ready yet';
    default:
      return null;
  }
}

/** Common readiness reasons in plain words; anything not listed keeps the server's own text. */
const REASON_WORDS: ReadonlyArray<[RegExp, string]> = [
  [/^cutting length plan required\.?$/i, 'Cutting lengths are not planned yet.'],
  [/^CONFIRMED drum plan required\.?$/i, 'The drum plan is not confirmed yet.'],
  [/^drum plan not yet created\.?$/i, 'The drum plan is not made yet.'],
  [/^persisted V2 costing calculation required\.?$/i, 'Costing is not done yet.'],
  [/^costing calculation must be LOCKED\.?$/i, 'Costing is not locked yet.'],
  [/^material cost must be greater than zero\.?$/i, 'The material cost is missing.'],
  [/^technical offer attachment required\.?$/i, 'The technical offer (datasheet) is missing.'],
  [/^catalog cable has no technical datasheet\b.*$/i, 'This catalog cable has no datasheet. The offer goes without one.'],
  [/^material cost is zero or pending raw material pricing\.?$/i, 'The material cost is zero or waits for raw material prices.'],
  [/^commercial pricing snapshot required\.?$/i, 'Not priced yet.'],
  [/^pricing must be PRICING_APPROVED before issue\.?$/i, 'Pricing is not approved yet.'],
  [/^drum plan handoff snapshot required for issue\.?$/i, 'The drum plan is not handed over yet.'],
  [/^engineering status is ENGINEERING_BLOCKED\.?$/i, 'Engineering is blocked.'],
  [/^Decision 5 unsigned\b.*$/i, 'Production sign-off by Finance is pending.'],
  [/^Inquiry has no lines\.?$/i, 'There are no cable lines yet.'],
];

export function plainReason(text: string): string {
  const trimmed = text.trim();
  for (const [pattern, words] of REASON_WORDS) if (pattern.test(trimmed)) return words;
  return trimmed;
}

export interface ReasonGroup {
  /** "Line 2", or null for reasons about the whole quotation. */
  title: string | null;
  reasons: string[];
}

/** Groups "Line N: ..." reasons per line (whole-quotation reasons first), in plain words, without repeats. */
export function groupReasons(reasons: readonly string[]): ReasonGroup[] {
  const general: string[] = [];
  const byLine = new Map<number, string[]>();
  for (const raw of reasons) {
    const m = /^Line\s+(\d+)\s*:\s*(.*)$/i.exec(raw.trim());
    let target = general;
    if (m) {
      const line = Number(m[1]);
      if (!byLine.has(line)) byLine.set(line, []);
      target = byLine.get(line)!;
    }
    const words = plainReason(m ? m[2] : raw);
    if (!target.includes(words)) target.push(words);
  }
  const groups: ReasonGroup[] = [];
  if (general.length) groups.push({ title: null, reasons: general });
  for (const line of [...byLine.keys()].sort((a, b) => a - b)) groups.push({ title: `Line ${line}`, reasons: byLine.get(line)! });
  return groups;
}

/** The first `limit` reasons across the groups (groups cut where the limit falls), and how many are left. */
export function limitReasonGroups(groups: readonly ReasonGroup[], limit: number): { shown: ReasonGroup[]; hidden: number } {
  const shown: ReasonGroup[] = [];
  let left = limit;
  let total = 0;
  for (const g of groups) {
    total += g.reasons.length;
    if (left <= 0) continue;
    const take = g.reasons.slice(0, left);
    left -= take.length;
    shown.push({ title: g.title, reasons: take });
  }
  return { shown, hidden: Math.max(0, total - limit) };
}

/** "Incl. freight at cost: X" under a line whose price carries the costed freight at cost; null when none. */
export function freightAtCostLabel(freightAtCost: unknown, currency: string | null | undefined): string | null {
  if (freightAtCost === null || freightAtCost === undefined || freightAtCost === '' || !(Number(freightAtCost) > 0)) return null;
  const amount = moneyLabel(freightAtCost, currency);
  return amount ? `Incl. freight at cost: ${amount}` : null;
}

type OfferMoney = { sellingPrice?: unknown; currency?: string | null; inquiry?: { commercialMetadata?: unknown } | null };

/** The freight Costing entered for the whole quotation; null when the offer carries none. */
export const offerFreight = (quotation: OfferMoney): number | null => quotationFreightTotal(quotation.inquiry?.commercialMetadata, quotation.currency) || null;

/** What the customer pays: the cables and the freight, as on the offer's PDF. Null before it is priced. */
export function offerTotalWithFreight(quotation: OfferMoney): number | null {
  if (quotation.sellingPrice === null || quotation.sellingPrice === undefined || quotation.sellingPrice === '') return null;
  const cables = Number(quotation.sellingPrice);
  return Number.isFinite(cables) ? Math.round((cables + (quotationExtrasTotal(cables, quotation.inquiry?.commercialMetadata, quotation.currency) ?? 0)) * 100) / 100 : null;
}

export function moneyLabel(value: unknown, currency: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency || 'USD'}`;
}
