/**
 * Sales Order form fields that the system does not derive and Sales fills in by hand (pure).
 * The customer sees a preliminary Sales Order with the system fields only; once Sales approves the document the
 * full form (these fields included) is sent to the customer.
 */

export type SalesOrderFormSection = 'header' | 'customer' | 'commercial' | 'remarks';
export type SalesOrderFormKind = 'text' | 'percent' | 'number' | 'date' | 'longText';

export interface SalesOrderFormFieldDef {
  key: string;
  label: string;
  section: SalesOrderFormSection;
  kind: SalesOrderFormKind;
}

export const SALES_ORDER_FORM_FIELDS = [
  { key: 'wfCode', label: 'WF Code', section: 'header', kind: 'text' },
  { key: 'customerDivision', label: 'Customer Division', section: 'customer', kind: 'text' },
  { key: 'store', label: 'Store', section: 'customer', kind: 'text' },
  { key: 'startDeliveryDate', label: 'Start Delivery Date', section: 'customer', kind: 'date' },
  { key: 'nsoNumber', label: 'NSO #', section: 'customer', kind: 'text' },
  { key: 'crNumber', label: 'CR #', section: 'customer', kind: 'text' },
  { key: 'extPo', label: 'Ext. PO', section: 'customer', kind: 'text' },
  { key: 'salesTaxPercent', label: 'Sales / Add Tax %', section: 'commercial', kind: 'percent' },
  { key: 'advancePaymentPercent', label: 'Advance Payment %', section: 'commercial', kind: 'percent' },
  { key: 'finalInsurancePercent', label: 'Final Insurance %', section: 'commercial', kind: 'percent' },
  { key: 'returnAfterMonths', label: 'Return After (Months)', section: 'commercial', kind: 'number' },
  { key: 'penalties', label: 'Penalties', section: 'commercial', kind: 'text' },
  { key: 'returnWoodenDrumsPercent', label: 'Return Wooden Drums %', section: 'commercial', kind: 'percent' },
  { key: 'paymentDays', label: 'Payment Days', section: 'commercial', kind: 'number' },
  { key: 'minMaxRatioPercent', label: 'Min / Max Ratio %', section: 'commercial', kind: 'percent' },
  { key: 'afterDays', label: 'After # Days', section: 'commercial', kind: 'number' },
  { key: 'lgNumber', label: 'LG #', section: 'commercial', kind: 'text' },
  { key: 'bank', label: 'Bank', section: 'commercial', kind: 'text' },
  { key: 'salesRemarks', label: 'Sales Remarks', section: 'remarks', kind: 'longText' },
  { key: 'financeRemarks', label: 'Finance Remarks', section: 'remarks', kind: 'longText' },
  { key: 'planningRemarks', label: 'Planning Remarks', section: 'remarks', kind: 'longText' },
] as const satisfies readonly SalesOrderFormFieldDef[];

export type SalesOrderFormKey = (typeof SALES_ORDER_FORM_FIELDS)[number]['key'];
export type SalesOrderFormDetails = Partial<Record<SalesOrderFormKey, string>>;

const MAX_TEXT = 120;
const MAX_LONG_TEXT = 1000;

export class SalesOrderFormValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(problems.join(' '));
  }
}

/** Reads stored JSON into known keys (unknown keys and non-strings dropped). Never throws. */
export function readSalesOrderFormDetails(value: unknown): SalesOrderFormDetails {
  const out: SalesOrderFormDetails = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  const raw = value as Record<string, unknown>;
  for (const field of SALES_ORDER_FORM_FIELDS) {
    const v = raw[field.key];
    if (typeof v === 'string' && v.trim()) out[field.key] = v.trim();
  }
  return out;
}

/** Validates what Sales submitted. Blank values are removed; a bad value is reported by its label. */
export function normalizeSalesOrderFormDetails(input: unknown): SalesOrderFormDetails {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const out: SalesOrderFormDetails = {};
  const problems: string[] = [];
  for (const field of SALES_ORDER_FORM_FIELDS) {
    const value = raw[field.key];
    if (value == null) continue;
    const text = String(value).trim();
    if (!text) continue;
    if (field.kind === 'percent' || field.kind === 'number') {
      const n = Number(text);
      if (!Number.isFinite(n) || n < 0) {
        problems.push(`${field.label} must be a number of 0 or more.`);
        continue;
      }
      if (field.kind === 'percent' && n > 100) {
        problems.push(`${field.label} must be between 0 and 100.`);
        continue;
      }
      out[field.key] = String(n);
      continue;
    }
    if (field.kind === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(`${text}T00:00:00Z`).getTime())) {
        problems.push(`${field.label} must be a date (YYYY-MM-DD).`);
        continue;
      }
      out[field.key] = text;
      continue;
    }
    const max = field.kind === 'longText' ? MAX_LONG_TEXT : MAX_TEXT;
    if (text.length > max) {
      problems.push(`${field.label} must be at most ${max} characters.`);
      continue;
    }
    out[field.key] = text;
  }
  if (problems.length) throw new SalesOrderFormValidationError(problems);
  return out;
}
