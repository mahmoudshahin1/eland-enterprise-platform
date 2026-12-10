/**
 * Lean CRM rules (Energya Quotation). Pure functions, no I/O.
 * Opportunities belong to a Customer Master record and may link to an inquiry / quotation.
 */
import { issue } from '../platform/errors/domainError';

export const CRM_STAGES = ['QUALIFYING', 'TECHNICAL_REVIEW', 'QUOTING', 'NEGOTIATION', 'WON', 'LOST'] as const;
export type CrmStage = (typeof CRM_STAGES)[number];
export const CRM_OPEN_STAGES: CrmStage[] = ['QUALIFYING', 'TECHNICAL_REVIEW', 'QUOTING', 'NEGOTIATION'];

export const CRM_ACTIVITY_TYPES = ['CALL', 'EMAIL', 'MEETING', 'VISIT', 'TASK', 'NOTE'] as const;
export type CrmActivityKind = (typeof CRM_ACTIVITY_TYPES)[number];

/** Default loss-reason list (decision D-10 / Q-05 may replace it with a master table). */
export const CRM_LOSS_REASONS = ['Price', 'Delivery time', 'Technical', 'Competitor relationship', 'Project cancelled', 'Other'] as const;

export function isOpenStage(stage: string): boolean {
  return (CRM_OPEN_STAGES as string[]).includes(stage);
}

export interface OpportunityDraft {
  customerId?: unknown;
  name?: unknown;
  stage?: unknown;
  estimatedValue?: unknown;
  currency?: unknown;
  expectedCloseDate?: unknown;
  inquiryId?: unknown;
  quotationNumber?: unknown;
}

export interface ValidOpportunity {
  customerId: string;
  name: string;
  stage: CrmStage;
  estimatedValue: number | null;
  currency: string;
  expectedCloseDate: Date | null;
  inquiryId: string | null;
  quotationNumber: string | null;
}

function optString(v: unknown, max: number): string | null {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (s.length > max) throw issue('VALIDATION_FAILED', `Value is longer than ${max} characters.`);
  return s || null;
}

function optDate(v: unknown, label: string): Date | null {
  if (v == null || v === '') return null;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw issue('VALIDATION_FAILED', `${label} is not a valid date.`);
  return d;
}

export function validateOpportunityCreate(input: OpportunityDraft): ValidOpportunity {
  const customerId = optString(input.customerId, 64);
  if (!customerId) throw issue('VALIDATION_FAILED', 'Choose the customer for this opportunity.');
  const name = optString(input.name, 200);
  if (!name) throw issue('VALIDATION_FAILED', 'Give the opportunity a name.');
  const stage = (input.stage == null || input.stage === '' ? 'QUALIFYING' : String(input.stage)) as CrmStage;
  if (!isOpenStage(stage)) throw issue('VALIDATION_FAILED', 'A new opportunity starts in Qualifying, Quoting or Negotiation.');
  let estimatedValue: number | null = null;
  if (input.estimatedValue != null && input.estimatedValue !== '') {
    estimatedValue = Number(input.estimatedValue);
    if (!Number.isFinite(estimatedValue) || estimatedValue < 0) throw issue('VALIDATION_FAILED', 'Estimated value must be zero or more.');
  }
  const currency = (optString(input.currency, 3) || 'USD').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw issue('VALIDATION_FAILED', 'Currency must be a 3-letter code.');
  return {
    customerId,
    name,
    stage,
    estimatedValue,
    currency,
    expectedCloseDate: optDate(input.expectedCloseDate, 'Expected close date'),
    inquiryId: optString(input.inquiryId, 64),
    quotationNumber: optString(input.quotationNumber, 64),
  };
}

export interface StageChange {
  stage: CrmStage;
  lossReason?: unknown;
  lossNote?: unknown;
}

export interface StageChangeResult {
  stage: CrmStage;
  lossReason: string | null;
  lossNote: string | null;
  closedAt: Date | null;
}

/** Moving to LOST requires a reason; WON/LOST set closedAt; reopening clears the close fields. */
export function applyStageChange(
  currentStage: string,
  change: StageChange,
  now: Date = new Date(),
  allowedLossReasons: readonly string[] = CRM_LOSS_REASONS
): StageChangeResult {
  const next = String(change.stage) as CrmStage;
  if (!(CRM_STAGES as readonly string[]).includes(next)) throw issue('VALIDATION_FAILED', `Unknown stage ${change.stage}.`);
  if (next === currentStage && next !== 'LOST') {
    return { stage: next, lossReason: null, lossNote: null, closedAt: isOpenStage(next) ? null : now };
  }
  if (next === 'LOST') {
    const reason = optString(change.lossReason, 80);
    if (!reason || !allowedLossReasons.includes(reason)) {
      throw issue('VALIDATION_FAILED', `Say why it was lost: ${allowedLossReasons.join(', ')}.`);
    }
    return { stage: next, lossReason: reason, lossNote: optString(change.lossNote, 1000), closedAt: now };
  }
  if (next === 'WON') return { stage: next, lossReason: null, lossNote: null, closedAt: now };
  return { stage: next, lossReason: null, lossNote: null, closedAt: null };
}

export interface ActivityDraft {
  customerId?: unknown;
  opportunityId?: unknown;
  type?: unknown;
  subject?: unknown;
  body?: unknown;
  dueAt?: unknown;
}

export function validateActivityCreate(input: ActivityDraft) {
  const customerId = optString(input.customerId, 64);
  if (!customerId) throw issue('VALIDATION_FAILED', 'Choose the customer for this activity.');
  const type = String(input.type || '') as CrmActivityKind;
  if (!(CRM_ACTIVITY_TYPES as readonly string[]).includes(type)) throw issue('VALIDATION_FAILED', `Activity type must be one of ${CRM_ACTIVITY_TYPES.join(', ')}.`);
  const subject = optString(input.subject, 200);
  if (!subject) throw issue('VALIDATION_FAILED', 'Write what the activity is about.');
  return {
    customerId,
    opportunityId: optString(input.opportunityId, 64),
    type,
    subject,
    body: optString(input.body, 4000),
    dueAt: optDate(input.dueAt, 'Due date'),
  };
}

export interface OpportunityFigure {
  stage: string;
  estimatedValue: number | null;
  currency: string;
  lossReason?: string | null;
  closedAt?: Date | string | null;
}

/** Account KPIs. Values are summed per currency and never converted here. */
export function summariseOpportunities(opps: OpportunityFigure[], now: Date = new Date()) {
  const yearAgo = new Date(now.getTime() - 365 * 24 * 3600 * 1000);
  const openByCurrency: Record<string, number> = {};
  const wonByCurrency: Record<string, number> = {};
  const lossReasons: Record<string, number> = {};
  let open = 0;
  let won = 0;
  let lost = 0;
  for (const o of opps) {
    const v = o.estimatedValue ?? 0;
    if (isOpenStage(o.stage)) {
      open += 1;
      openByCurrency[o.currency] = (openByCurrency[o.currency] || 0) + v;
      continue;
    }
    const closed = o.closedAt ? new Date(o.closedAt) : null;
    const recent = !closed || closed >= yearAgo;
    if (o.stage === 'WON' && recent) {
      won += 1;
      wonByCurrency[o.currency] = (wonByCurrency[o.currency] || 0) + v;
    }
    if (o.stage === 'LOST' && recent) {
      lost += 1;
      const r = o.lossReason || 'Other';
      lossReasons[r] = (lossReasons[r] || 0) + 1;
    }
  }
  return {
    openCount: open,
    openByCurrency,
    wonCount12m: won,
    wonByCurrency12m: wonByCurrency,
    lostCount12m: lost,
    winRate12m: won + lost === 0 ? null : Math.round((100 * won) / (won + lost)),
    lossReasons12m: lossReasons,
  };
}

export function nextOpportunityNumber(now: Date = new Date(), random: () => number = Math.random): string {
  const ym = now.toISOString().slice(0, 7).replace('-', '');
  const rand = Math.floor(random() * 36 ** 4).toString(36).toUpperCase().padStart(4, '0');
  return `OPP-${ym}-${rand}`;
}
