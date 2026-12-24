/**
 * R13-10B (D5): the pure rules of Sales Order revisions. One Sales Order number; immutable revisions Rev.0, Rev.1, ...; a revised Quotation
 * Version never changes the order by itself: it prepares an AMENDMENT, and only the Sales Rep who owns the quotation approves it (with a reason).
 * What a revision keeps, how two revisions compare, and when an amendment may be prepared and approved.
 */

/** The commercial header a revision keeps. The database function r13_so_header_snapshot keeps exactly these keys (a test pins them together). */
export const SALES_ORDER_HEADER_FIELDS: ReadonlyArray<{ key: string; label: string; date?: boolean }> = [
  { key: 'salesOrderNumber', label: 'Sales Order number' },
  { key: 'orderOrigin', label: 'Order origin' },
  { key: 'orderFulfillmentMode', label: 'Fulfilment mode' },
  { key: 'customerId', label: 'Customer id' },
  { key: 'customerMasterId', label: 'Customer master id' },
  { key: 'customerName', label: 'Customer' },
  { key: 'customerReference', label: 'Customer reference' },
  { key: 'currency', label: 'Currency' },
  { key: 'paymentTerms', label: 'Payment terms' },
  { key: 'deliveryTerms', label: 'Delivery terms' },
  { key: 'incoterms', label: 'Incoterms' },
  { key: 'billTo', label: 'Bill to' },
  { key: 'shipTo', label: 'Ship to' },
  { key: 'requestedDeliveryDate', label: 'Requested delivery date', date: true },
  { key: 'quotationId', label: 'Quotation version' },
  { key: 'inquiryId', label: 'Inquiry' },
  { key: 'commitmentId', label: 'Commercial commitment' },
];

export const SALES_ORDER_LINE_FIELDS: ReadonlyArray<{ key: string; label: string; numeric?: boolean }> = [
  { key: 'materialNumber', label: 'Cable' },
  { key: 'itemCode', label: 'Item code' },
  { key: 'itemDescription', label: 'Description' },
  { key: 'customerCableCode', label: 'Customer cable code' },
  { key: 'quantity', label: 'Quantity', numeric: true },
  { key: 'quantityUom', label: 'Unit' },
  { key: 'unitPrice', label: 'Unit price', numeric: true },
  { key: 'discountPercent', label: 'Discount %', numeric: true },
  { key: 'netPrice', label: 'Net price', numeric: true },
  { key: 'lineAmount', label: 'Line amount', numeric: true },
  { key: 'lengthMeters', label: 'Length (m)', numeric: true },
  { key: 'cuttingLengthMeters', label: 'Cutting length (m)', numeric: true },
  { key: 'numberOfCuts', label: 'Number of cuts', numeric: true },
  { key: 'drumType', label: 'Drum type' },
  { key: 'drumSize', label: 'Drum size' },
  { key: 'drumQuantity', label: 'Drum quantity', numeric: true },
];

export type SnapshotValue = string | number | null;
export type HeaderSnapshot = Record<string, SnapshotValue>;
export interface LineSnapshot {
  lineNumber: number;
  [key: string]: SnapshotValue;
}
export interface RevisionContent {
  header: HeaderSnapshot;
  lines: LineSnapshot[];
}

export function normalisedValue(value: unknown, opts: { numeric?: boolean; date?: boolean } = {}): SnapshotValue {
  if (value === null || value === undefined) return null;
  if (opts.date) {
    const text = value instanceof Date ? value.toISOString() : String(value);
    return text.trim() === '' ? null : text.slice(0, 10);
  }
  if (opts.numeric || typeof value === 'number') {
    const n = Number(typeof value === 'object' && value !== null ? String(value) : value);
    if (Number.isFinite(n)) return Math.round(n * 1e6) / 1e6;
  }
  const text = String(value).trim();
  return text === '' ? null : text;
}

export function readHeaderSnapshot(raw: unknown): HeaderSnapshot {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(SALES_ORDER_HEADER_FIELDS.map((f) => [f.key, normalisedValue(source[f.key], { date: f.date })]));
}

export function readLineSnapshot(raw: unknown): LineSnapshot {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const line: LineSnapshot = { lineNumber: Number(source.lineNumber) || 0 };
  for (const f of SALES_ORDER_LINE_FIELDS) line[f.key] = normalisedValue(source[f.key], { numeric: f.numeric });
  return line;
}

export interface RevisionDifference {
  scope: 'HEADER' | 'LINE';
  /** Line number for a line difference. */
  lineNumber: number | null;
  key: string;
  label: string;
  kind: 'CHANGED' | 'ADDED' | 'REMOVED';
  from: SnapshotValue;
  to: SnapshotValue;
}

/** What differs between two revisions (or a revision and the prepared version): header fields, then lines matched by line number. */
export function compareRevisionContent(from: RevisionContent, to: RevisionContent): RevisionDifference[] {
  const out: RevisionDifference[] = [];
  for (const f of SALES_ORDER_HEADER_FIELDS) {
    if (from.header[f.key] !== to.header[f.key]) out.push({ scope: 'HEADER', lineNumber: null, key: f.key, label: f.label, kind: 'CHANGED', from: from.header[f.key] ?? null, to: to.header[f.key] ?? null });
  }
  const fromBy = new Map(from.lines.map((l) => [l.lineNumber, l]));
  const toBy = new Map(to.lines.map((l) => [l.lineNumber, l]));
  const numbers = [...new Set([...fromBy.keys(), ...toBy.keys()])].sort((a, b) => a - b);
  for (const n of numbers) {
    const a = fromBy.get(n);
    const b = toBy.get(n);
    if (!a && b) out.push({ scope: 'LINE', lineNumber: n, key: 'line', label: 'Line added', kind: 'ADDED', from: null, to: `${b.itemDescription ?? b.materialNumber ?? ''}` || null });
    else if (a && !b) out.push({ scope: 'LINE', lineNumber: n, key: 'line', label: 'Line removed', kind: 'REMOVED', from: `${a.itemDescription ?? a.materialNumber ?? ''}` || null, to: null });
    else if (a && b) {
      for (const f of SALES_ORDER_LINE_FIELDS) {
        if (a[f.key] !== b[f.key]) out.push({ scope: 'LINE', lineNumber: n, key: f.key, label: f.label, kind: 'CHANGED', from: a[f.key] ?? null, to: b[f.key] ?? null });
      }
    }
  }
  return out;
}

export function revisionLabel(salesOrderNumber: string, revNo: number): string {
  return `${salesOrderNumber} Rev.${revNo}`;
}

export type AmendmentPath = 'A' | 'B';

export const AMENDMENT_REASON_MAX = 500;
export const SALES_ORDER_AMENDMENT_OWNER_ONLY =
  "Only the quotation's Sales owner approves a Sales Order amendment (not a Sales manager, another Sales representative, the Head of Sales or an administrator).";

/** Why an amendment cannot be prepared for this order, or null. A cancelled or replaced order takes none. */
export function amendmentPrepareRefusal(input: { orderStatus: string }): string | null {
  if (input.orderStatus === 'CANCELLED') return 'A cancelled Sales Order cannot be amended.';
  if (input.orderStatus === 'SUPERSEDED') return 'A superseded Sales Order cannot be amended; amend the order that replaced it.';
  return null;
}

/**
 * Why this order, as it stands, can no longer be amended, or null. The approval refuses with it and the revisions view tells the screen with it,
 * so the button is not offered where the approval would be refused for the order itself.
 */
export function amendmentOrderRefusal(input: { orderStatus: string; integrationStatus: string }): { code: 'ORDER_CANCELLED' | 'ORDER_SENT_TO_ERP'; message: string } | null {
  if (input.orderStatus === 'CANCELLED') return { code: 'ORDER_CANCELLED', message: 'The Sales Order is cancelled, so it cannot be amended.' };
  if (input.orderStatus === 'SUPERSEDED') return { code: 'ORDER_CANCELLED', message: 'The Sales Order was replaced by another order, so it cannot be amended.' };
  if (input.integrationStatus !== 'NOT_SENT') return { code: 'ORDER_SENT_TO_ERP', message: 'Order already sent to the ERP: the amendment stays pending and nothing is sent.' };
  return null;
}

const QUOTATION_NOT_CURRENT_MESSAGE = 'The revised quotation version is no longer the accepted or released version that prepared this amendment.';

/**
 * Why the prepared quotation version can no longer be approved into the order, or null: it must still be the accepted version, or the one
 * approved and released as a direct order, and not superseded. The approval refuses with it and the revisions view tells the screen with it.
 */
export function amendmentQuotationRefusal(
  quotation: { status: string; commercialApprovalStatus: string | null; fulfillmentType: string | null; supersededByQuotationId: string | null } | null
): string | null {
  const current =
    quotation !== null &&
    !quotation.supersededByQuotationId &&
    (quotation.status === 'ACCEPTED' || (quotation.commercialApprovalStatus === 'APPROVED' && quotation.fulfillmentType === 'DIRECT_ORDER'));
  return current ? null : QUOTATION_NOT_CURRENT_MESSAGE;
}

/**
 * Why the approval is refused (the server re-checks this in the transaction), or null. Open item O25 (safe defaults): an order already sent to
 * the ERP is refused, with the amendment left pending (nothing is sent); there is no decline, only approval or being replaced by a newer version.
 */
export function amendmentApprovalRefusal(input: {
  amendmentStatus: string;
  orderStatus: string;
  integrationStatus: string;
  quotationStillAccepted: boolean;
  reason: string;
}): { code: 'NOT_PENDING' | 'ORDER_CANCELLED' | 'ORDER_SENT_TO_ERP' | 'QUOTATION_NOT_CURRENT' | 'REASON_REQUIRED' | 'REASON_TOO_LONG'; message: string } | null {
  if (input.amendmentStatus !== 'PENDING_APPROVAL') {
    return { code: 'NOT_PENDING', message: input.amendmentStatus === 'APPROVED' ? 'This amendment was already approved.' : 'A newer revised version replaced this amendment.' };
  }
  const order = amendmentOrderRefusal(input);
  if (order) return order;
  if (!input.quotationStillAccepted) return { code: 'QUOTATION_NOT_CURRENT', message: QUOTATION_NOT_CURRENT_MESSAGE };
  const reason = input.reason.trim();
  if (!reason) return { code: 'REASON_REQUIRED', message: 'Say why you approve the amendment: a reason is needed.' };
  if (reason.length > AMENDMENT_REASON_MAX) return { code: 'REASON_TOO_LONG', message: `The reason can have at most ${AMENDMENT_REASON_MAX} characters.` };
  return null;
}
