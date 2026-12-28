import { soLineLengthKm } from './salesOrderLineLength';
/**
 * Sales Order print document (company "SO" form layout). Pure: builds the printable model from the stored
 * Sales Order. Fields the system does not record stay blank so they can be filled in by hand.
 */

import { readSalesOrderFormDetails, type SalesOrderFormDetails, type SalesOrderFormKey } from './salesOrderFormDetails';

export const DEFAULT_SALES_ORDER_DELIVERY_TERM = 'Ex-Works (Company Plants)';
export const SALES_ORDER_DELIVERY_BATCHES = 'Single Batch Delivery';
export const SALES_ORDER_SIGNATURE_ROLES = ['Created by', 'PP Dept.', 'Sales Dept.', 'Finance Dept.'] as const;

type Numeric = number | string | { toString(): string } | null | undefined;

export interface SalesOrderDocumentLineInput {
  lineNumber: number;
  materialNumber?: string | null;
  itemCode?: string | null;
  itemDescription: string;
  customerCableCode?: string | null;
  quantity: Numeric;
  quantityUom?: string | null;
  unitPrice?: Numeric;
  discountPercent?: Numeric;
  lineAmount?: Numeric;
}

export interface SalesOrderDocumentInput {
  salesOrderNumber: string;
  revisionNo?: number | null;
  status: string;
  orderFulfillmentMode?: string | null;
  customerName: string;
  customerReference?: string | null;
  currency?: string | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  incoterms?: string | null;
  requestedDeliveryDate?: Date | string | null;
  createdBy?: string | null;
  createdAt: Date | string;
  /** Sales-entered form fields (domain/salesOrderFormDetails). */
  formDetails?: unknown;
  documentApprovedAt?: Date | string | null;
  /** The freight of the whole quotation, beside the lines; null or 0 when it has none. */
  freightTotal?: Numeric;
  /** The VAT of this order, on top of the lines and the freight. */
  vat?: { ratePercent: number; amount: number } | null;
  lines: SalesOrderDocumentLineInput[];
}

export interface SalesOrderDocumentField {
  label: string;
  value: string;
}

export interface SalesOrderDocumentLine {
  index: number;
  cableCode: string;
  cableName: string;
  secondaryDescription: string;
  internalCode: string;
  orderQty: string;
  salesUnit: string;
  unitPrice: string;
  deliveryBatches: string;
}

export interface SalesOrderDocument {
  title: string;
  /** PRELIMINARY until Sales approves the document. */
  stage: 'PRELIMINARY' | 'APPROVED';
  soNumber: string;
  currency: string;
  header: SalesOrderDocumentField[];
  customer: SalesOrderDocumentField[];
  lines: SalesOrderDocumentLine[];
  commercial: SalesOrderDocumentField[];
  remarks: SalesOrderDocumentField[];
  signatures: readonly string[];
}

function toNumber(value: Numeric): number | null {
  if (value == null || value === '') return null;
  const n = Number(String(value));
  return Number.isFinite(n) ? n : null;
}

function formatNumber(value: number | null, digits: number): string {
  if (value == null) return '';
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatSalesOrderDocumentDate(value: Date | string | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getUTCFullYear()}`;
}

function statusLabel(status: string): string {
  switch (String(status).toUpperCase()) {
    case 'DRAFT':
      return 'Draft';
    case 'CONFIRMED':
      return 'Confirmed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'SUPERSEDED':
      return 'Superseded';
    default:
      return String(status || '');
  }
}

/** Splits "Main name - secondary details" style descriptions; the first segment is the cable name. */
function splitDescription(description: string): { name: string; secondary: string } {
  const text = String(description || '').trim();
  const cut = text.search(/\s[-–|]\s/);
  if (cut < 0) return { name: text, secondary: '' };
  return { name: text.slice(0, cut).trim(), secondary: text.slice(cut + 3).trim() };
}

export function buildSalesOrderDocument(
  input: SalesOrderDocumentInput,
  context: { printedBy: string; printedAt: Date; /** False for the customer's preliminary copy: system fields only. */ includeFormDetails?: boolean }
): SalesOrderDocument {
  const form: SalesOrderFormDetails = context.includeFormDetails === false ? {} : readSalesOrderFormDetails(input.formDetails);
  const f = (key: SalesOrderFormKey) => form[key] || '';
  const pct = (key: SalesOrderFormKey) => (form[key] ? formatNumber(Number(form[key]), 2) : '');
  const currency = input.currency || 'USD';
  const lines = [...input.lines].sort((a, b) => a.lineNumber - b.lineNumber);
  const total = lines.reduce((sum, line) => {
    const amount = toNumber(line.lineAmount) ?? (toNumber(line.quantity) ?? 0) * (toNumber(line.unitPrice) ?? 0);
    return sum + amount;
  }, 0);
  const freight = toNumber(input.freightTotal) ?? 0;
  const vat = toNumber(input.vat?.amount) ?? 0;
  const discounts = lines.map((line) => toNumber(line.discountPercent)).filter((d): d is number => d != null && d > 0);
  const special = discounts.length ? Math.max(...discounts) : null;
  // revisionNo counts the first order as 1 (a revision is the number plus one), so the label is one less: revision 2 is "Rev. 1".
  const soLabel = `${input.salesOrderNumber}${input.revisionNo && input.revisionNo > 1 ? ` (Rev. ${input.revisionNo - 1})` : ''}`;

  return {
    title: 'SALES ORDER',
    stage: input.documentApprovedAt ? 'APPROVED' : 'PRELIMINARY',
    soNumber: input.salesOrderNumber,
    currency,
    header: [
      { label: 'SO # (Export)', value: soLabel },
      { label: 'Create Date', value: formatSalesOrderDocumentDate(input.createdAt) },
      { label: 'User', value: input.createdBy || '' },
      { label: 'Status', value: statusLabel(input.status) },
      { label: 'Delivery Type', value: String(input.orderFulfillmentMode).toUpperCase() === 'MTS' ? 'Make to stock' : 'Make to order' },
      { label: 'WF Code', value: f('wfCode') },
      { label: 'Print Date', value: formatSalesOrderDocumentDate(context.printedAt) },
      { label: 'Printed by', value: context.printedBy },
    ],
    customer: [
      { label: 'Customer', value: input.customerName || '' },
      { label: 'Customer Division', value: f('customerDivision') },
      { label: 'Store', value: f('store') },
      { label: 'Start Delivery Date', value: formatSalesOrderDocumentDate(form.startDeliveryDate || null) },
      { label: 'End Delivery Date', value: formatSalesOrderDocumentDate(input.requestedDeliveryDate) },
      { label: 'NSO #', value: f('nsoNumber') },
      { label: 'CR #', value: f('crNumber') },
      { label: 'Cust. PO #', value: input.customerReference || '' },
      { label: 'Ext. PO', value: f('extPo') },
      { label: 'Delivery Term', value: input.deliveryTerms || input.incoterms || DEFAULT_SALES_ORDER_DELIVERY_TERM },
    ],
    lines: lines.map((line, position) => {
      const { name, secondary } = splitDescription(line.itemDescription);
      return {
        index: position + 1,
        cableCode: line.customerCableCode || line.itemCode || line.materialNumber || '',
        cableName: name,
        secondaryDescription: secondary,
        internalCode: line.materialNumber || line.itemCode || '',
        // rc8: ordered length in km (older lines carried the drum count as quantity).
        orderQty: formatNumber(soLineLengthKm(line as never) ?? toNumber(line.quantity), 3),
        salesUnit: soLineLengthKm(line as never) != null ? 'KM' : (line.quantityUom || 'KM').toUpperCase(),
        unitPrice: formatNumber(toNumber(line.unitPrice), 2),
        deliveryBatches: SALES_ORDER_DELIVERY_BATCHES,
      };
    }),
    commercial: [
      { label: 'Special Discount %', value: special == null ? '' : formatNumber(special, 2) },
      { label: 'Sales / Add Tax %', value: pct('salesTaxPercent') },
      { label: 'Advance Payment %', value: pct('advancePaymentPercent') },
      { label: `Total Value (${currency})`, value: formatNumber(total, 2) },
      ...(freight > 0
        ? [
            { label: `Freight (${currency})`, value: formatNumber(freight, 2) },
            { label: `Total with Freight (${currency})`, value: formatNumber(total + freight, 2) },
          ]
        : []),
      ...(vat > 0
        ? [
            { label: `VAT ${input.vat!.ratePercent}% (${currency})`, value: formatNumber(vat, 2) },
            { label: `Order Total (${currency})`, value: formatNumber(total + freight + vat, 2) },
          ]
        : []),
      { label: 'Final Insurance %', value: pct('finalInsurancePercent') },
      { label: 'Return After (Months)', value: f('returnAfterMonths') },
      { label: 'Penalties', value: f('penalties') },
      { label: 'Return Wooden Drums %', value: pct('returnWoodenDrumsPercent') },
      { label: 'Payment Terms', value: input.paymentTerms || '' },
      { label: 'Payment Days', value: f('paymentDays') },
      { label: 'Min / Max Ratio %', value: pct('minMaxRatioPercent') },
      { label: 'After # Days', value: f('afterDays') },
      { label: 'LG #', value: f('lgNumber') },
      { label: 'Bank', value: f('bank') },
    ],
    remarks: [
      { label: 'Sales Remarks', value: f('salesRemarks') },
      { label: 'Finance Remarks', value: f('financeRemarks') },
      { label: 'Planning Remarks', value: f('planningRemarks') },
    ],
    signatures: SALES_ORDER_SIGNATURE_ROLES,
  };
}
