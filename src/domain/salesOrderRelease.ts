/**
 * Sales order release after the customer accepts a quotation (pure, no Prisma / React).
 *
 * Stages (one record per sales order):
 *   PO_VALIDATION      — Sales operations match the customer purchase order against the order.
 *   FINANCIAL_RELEASE  — Finance checks credit headroom, overdue invoices and payment terms.
 *   TECHNICAL_RELEASE  — Plant production confirms every line can be made and hands it to planning.
 *   RELEASED           — Order released for production planning (terminal).
 *
 * Each stage passes only when every check is PASS, or when the user records an override reason.
 * Any stage can return the order to the previous stage (or to Sales from PO validation) with a reason.
 */

import { sameCurrency } from './currencyConversion';

export const RELEASE_STAGES = ['PO_VALIDATION', 'FINANCIAL_RELEASE', 'TECHNICAL_RELEASE', 'RELEASED'] as const;
export type ReleaseStage = (typeof RELEASE_STAGES)[number];

export const RELEASE_STAGE_LABEL: Record<ReleaseStage, string> = {
  PO_VALIDATION: 'PO review',
  FINANCIAL_RELEASE: 'Finance release',
  TECHNICAL_RELEASE: 'Production release',
  RELEASED: 'Released to planning',
};

export const RELEASE_STAGE_OWNER: Record<ReleaseStage, string> = {
  PO_VALIDATION: 'Sales operations',
  FINANCIAL_RELEASE: 'Finance',
  TECHNICAL_RELEASE: 'Plant production',
  RELEASED: 'Planning',
};

/** Target time per stage in working hours, used only to flag a late stage. */
export const RELEASE_STAGE_TARGET_HOURS: Record<ReleaseStage, number | null> = {
  PO_VALIDATION: 8,
  FINANCIAL_RELEASE: 8,
  TECHNICAL_RELEASE: 16,
  RELEASED: null,
};

export type CheckResult = 'PASS' | 'FAIL' | 'MISSING';
export interface ReleaseCheck {
  code: string;
  label: string;
  result: CheckResult;
  expected?: string | null;
  actual?: string | null;
  detail?: string | null;
}

export const PO_VALUE_TOLERANCE = 0.005; // 0.5 %
export const PO_QUANTITY_TOLERANCE = 0.01; // 1 %

export interface PurchaseOrderInput {
  poNumber?: string | null;
  poDate?: string | Date | null;
  poValue?: number | null;
  poCurrency?: string | null;
  poQuantityKm?: number | null;
}

export interface InquiryPoSource {
  inquiryId?: string | null;
  inquiryNumber?: string | null;
  commercialMetadata?: unknown;
}

export interface InitialPoPrefill {
  poNumber: string;
  note: string;
  payload: {
    source: 'CommercialInquiry.commercialMetadata.customerPoTenderNo';
    inquiryId: string | null;
    inquiryNumber: string | null;
    poNumber: string;
  };
}

/**
 * One-way first-open PO pre-fill from the linked inquiry's Customer PO / Tender No.
 * Never overwrites an existing SalesOrderRelease.poNumber or a release where PO details
 * were already pre-filled, saved, or validated.
 */
export function resolveInitialPoPrefill(
  existingPoNumber: string | null | undefined,
  events: ReadonlyArray<{ action: string }> | undefined,
  inquiry: InquiryPoSource | null | undefined
): InitialPoPrefill | null {
  if (typeof existingPoNumber === 'string' && existingPoNumber.trim()) return null;
  if (events?.some((e) => e.action === 'PREFILL_PO' || e.action === 'SAVE_PO' || e.action === 'VALIDATE_PO')) {
    return null;
  }
  const meta =
    inquiry?.commercialMetadata && typeof inquiry.commercialMetadata === 'object' && !Array.isArray(inquiry.commercialMetadata)
      ? (inquiry.commercialMetadata as Record<string, unknown>)
      : null;
  const rawPo = meta && typeof meta.customerPoTenderNo === 'string' ? meta.customerPoTenderNo.trim() : '';
  if (!rawPo) return null;
  const inquiryLabel = (inquiry?.inquiryNumber || inquiry?.inquiryId || '').trim() || 'linked inquiry';
  return {
    poNumber: rawPo,
    note: `PO number pre-filled from Inquiry ${inquiryLabel}'s Customer PO/Tender No. field`,
    payload: {
      source: 'CommercialInquiry.commercialMetadata.customerPoTenderNo',
      inquiryId: inquiry?.inquiryId ?? null,
      inquiryNumber: inquiry?.inquiryNumber ?? null,
      poNumber: rawPo,
    },
  };
}

export interface OrderFigures {
  currency: string;
  totalValue: number | null;
  totalQuantityKm: number | null;
  paymentTerms?: string | null;
  orderDate?: string | Date | null;
}

const fmt = (n: number | null | undefined, digits = 2) =>
  n == null || !Number.isFinite(n) ? null : n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });

function within(actual: number, expected: number, tolerance: number): boolean {
  if (expected === 0) return actual === 0;
  return Math.abs(actual - expected) / Math.abs(expected) <= tolerance;
}

function toDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** PO against the sales order: reference, date, currency, value and quantity. */
export function evaluatePoChecks(po: PurchaseOrderInput, order: OrderFigures, now: Date = new Date()): ReleaseCheck[] {
  const checks: ReleaseCheck[] = [];
  const ref = (po.poNumber || '').trim();
  checks.push({ code: 'PO_REFERENCE', label: 'PO number', result: ref ? 'PASS' : 'MISSING', actual: ref || null });

  const poDate = toDate(po.poDate);
  if (!poDate) checks.push({ code: 'PO_DATE', label: 'PO date', result: 'MISSING' });
  else {
    const future = poDate.getTime() > now.getTime() + 24 * 3600 * 1000;
    checks.push({
      code: 'PO_DATE',
      label: 'PO date',
      result: future ? 'FAIL' : 'PASS',
      actual: poDate.toISOString().slice(0, 10),
      detail: future ? 'PO date is in the future.' : null,
    });
  }

  const poCur = (po.poCurrency || '').trim().toUpperCase();
  checks.push({
    code: 'PO_CURRENCY',
    label: 'Currency',
    result: !poCur ? 'MISSING' : sameCurrency(poCur, order.currency) ? 'PASS' : 'FAIL',
    expected: order.currency,
    actual: poCur || null,
  });

  if (po.poValue == null || !Number.isFinite(po.poValue)) {
    checks.push({ code: 'PO_VALUE', label: 'Value', result: 'MISSING', expected: fmt(order.totalValue) });
  } else if (order.totalValue == null) {
    checks.push({ code: 'PO_VALUE', label: 'Value', result: 'FAIL', actual: fmt(po.poValue), detail: 'The order has no total value to compare with.' });
  } else {
    const ok = within(po.poValue, order.totalValue, PO_VALUE_TOLERANCE);
    checks.push({
      code: 'PO_VALUE',
      label: 'Value',
      result: ok ? 'PASS' : 'FAIL',
      expected: fmt(order.totalValue),
      actual: fmt(po.poValue),
      detail: ok ? null : `Difference above ${PO_VALUE_TOLERANCE * 100}% of the order value.`,
    });
  }

  if (po.poQuantityKm == null || !Number.isFinite(po.poQuantityKm)) {
    checks.push({ code: 'PO_QUANTITY', label: 'Quantity (km)', result: 'MISSING', expected: fmt(order.totalQuantityKm, 3) });
  } else if (order.totalQuantityKm == null) {
    checks.push({ code: 'PO_QUANTITY', label: 'Quantity (km)', result: 'FAIL', actual: fmt(po.poQuantityKm, 3), detail: 'The order has no quantity to compare with.' });
  } else {
    const ok = within(po.poQuantityKm, order.totalQuantityKm, PO_QUANTITY_TOLERANCE);
    checks.push({
      code: 'PO_QUANTITY',
      label: 'Quantity (km)',
      result: ok ? 'PASS' : 'FAIL',
      expected: fmt(order.totalQuantityKm, 3),
      actual: fmt(po.poQuantityKm, 3),
      detail: ok ? null : `Difference above ${PO_QUANTITY_TOLERANCE * 100}% of the ordered quantity.`,
    });
  }
  return checks;
}

export interface FinanceFigures {
  asOfDate?: string | Date | null;
  currency?: string | null;
  creditLimit: number | null;
  creditUsed: number | null;
  overdueAmount: number | null;
  paymentTerms?: string | null;
  source?: string | null;
}

/** Credit headroom must cover the order, no overdue invoices, payment terms agreed. */
export function evaluateFinanceChecks(order: OrderFigures, finance: FinanceFigures | null): ReleaseCheck[] {
  const checks: ReleaseCheck[] = [];
  if (!finance) {
    checks.push({
      code: 'FINANCE_DATA',
      label: 'Finance figures on file',
      result: 'MISSING',
      detail: 'No credit figures for this customer. Enter them in CRM › Finance data, or release with a recorded reason.',
    });
  } else {
    const inOneCurrency = !finance.currency || sameCurrency(finance.currency, order.currency);
    if (finance.creditLimit == null) {
      checks.push({ code: 'CREDIT_LIMIT', label: 'Credit headroom', result: 'MISSING', detail: 'No credit limit on file.' });
    } else if (!inOneCurrency) {
      checks.push({
        code: 'CREDIT_LIMIT',
        label: 'Credit headroom',
        result: 'FAIL',
        detail: `Credit limit is in ${finance.currency}, the order in ${order.currency}; Finance must confirm the headroom.`,
      });
    } else {
      const headroom = finance.creditLimit - (finance.creditUsed ?? 0);
      const value = order.totalValue ?? 0;
      checks.push({
        code: 'CREDIT_LIMIT',
        label: 'Credit headroom',
        result: headroom >= value ? 'PASS' : 'FAIL',
        expected: fmt(value),
        actual: fmt(headroom),
        detail: headroom >= value ? null : 'Headroom is below the order value.',
      });
    }
    const overdue = finance.overdueAmount ?? 0;
    checks.push({
      code: 'OVERDUE',
      label: 'Overdue invoices',
      result: overdue > 0 ? 'FAIL' : 'PASS',
      actual: fmt(overdue),
    });
  }
  const terms = (order.paymentTerms || '').trim();
  checks.push({ code: 'PAYMENT_TERMS', label: 'Payment terms on the order', result: terms ? 'PASS' : 'MISSING', actual: terms || null });
  return checks;
}

export interface TechnicalLineInput {
  lineNumber: number;
  description: string;
  materialNumber?: string | null;
  quantityKm?: number | null;
  inCableMaster: boolean;
  bomLineCount: number;
  drums?: string | null;
}

/** Every line is a released cable with a BOM, so production can plan it. */
export function evaluateTechnicalChecks(lines: TechnicalLineInput[]): ReleaseCheck[] {
  if (lines.length === 0) {
    return [{ code: 'LINES', label: 'Order lines', result: 'MISSING', detail: 'The order has no lines.' }];
  }
  return lines.map((l) => {
    const mat = (l.materialNumber || '').trim();
    let result: CheckResult = 'PASS';
    let detail: string | null = null;
    if (!mat) {
      result = 'MISSING';
      detail = 'No material number: the cable is not released to the Cable Master yet.';
    } else if (!l.inCableMaster) {
      result = 'FAIL';
      detail = `Material ${mat} is not in the Cable Master.`;
    } else if (l.bomLineCount <= 0) {
      result = 'FAIL';
      detail = `Material ${mat} has no BOM.`;
    }
    return {
      code: `LINE_${l.lineNumber}`,
      label: `Line ${l.lineNumber} · ${l.description}`.slice(0, 120),
      result,
      actual: mat || null,
      detail,
    };
  });
}

export function allPassed(checks: ReleaseCheck[]): boolean {
  return checks.length > 0 && checks.every((c) => c.result === 'PASS');
}

export const MIN_OVERRIDE_REASON = 10;

/** Moving forward needs every check passed, or an override reason of at least 10 characters. */
export function assertCanAdvance(checks: ReleaseCheck[], overrideReason?: string | null): { overridden: boolean } {
  if (allPassed(checks)) return { overridden: false };
  const reason = (overrideReason || '').trim();
  if (reason.length < MIN_OVERRIDE_REASON) {
    const failing = checks.filter((c) => c.result !== 'PASS').map((c) => c.label);
    const err = new Error(
      `Checks not passed: ${failing.join(', ')}. Fix them, or record a reason (at least ${MIN_OVERRIDE_REASON} characters) to release anyway.`
    );
    (err as Error & { code: string }).code = 'VALIDATION_FAILED';
    throw err;
  }
  return { overridden: true };
}

export function nextStage(stage: ReleaseStage): ReleaseStage | null {
  const i = RELEASE_STAGES.indexOf(stage);
  return i >= 0 && i < RELEASE_STAGES.length - 1 ? RELEASE_STAGES[i + 1] : null;
}

/** Return goes one stage back; from PO review it goes back to Sales (stage stays PO_VALIDATION, flagged returned). */
export function previousStage(stage: ReleaseStage): ReleaseStage {
  const i = RELEASE_STAGES.indexOf(stage);
  return i > 0 ? RELEASE_STAGES[i - 1] : 'PO_VALIDATION';
}

export function assertStage(current: ReleaseStage, expected: ReleaseStage): void {
  if (current !== expected) {
    const err = new Error(`The order is at ${RELEASE_STAGE_LABEL[current]}, not ${RELEASE_STAGE_LABEL[expected]}.`);
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }
}

/** Elapsed working-agnostic hours since the stage started, and whether it is past its target. */
export function stageAge(stage: ReleaseStage, startedAt: Date, now: Date = new Date()) {
  const hours = Math.max(0, (now.getTime() - startedAt.getTime()) / 3600000);
  const target = RELEASE_STAGE_TARGET_HOURS[stage];
  return { hours, targetHours: target, late: target != null && hours > target };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}
