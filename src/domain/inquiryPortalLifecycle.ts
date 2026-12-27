import { parseInquiryDrumSchedule } from './inquiryDrumSchedule';
import { SALES_QUOTATION_RENUMBER_META_KEYS } from './salesQuotationNumber';
import { KEPT_SALES_PRICE_TERMS_KEY } from './salesPriceTerms';

/**
 * Customer-facing inquiry lifecycle. The Prisma InquiryStatus enum stays in place.
 * Open / Not Submitted / Canceled / Accepted are stored on commercialMetadata.portalLifecycle
 * and mapped from the existing status when that field is absent.
 * Customer labels are Draft, Submitted, Canceled and Approved. The stored codes do not change.
 */

export type PortalLifecycleStatus = 'OPEN' | 'NOT_SUBMITTED' | 'CANCELED' | 'ACCEPTED';

const PORTAL_STATUSES = new Set<PortalLifecycleStatus>(['OPEN', 'NOT_SUBMITTED', 'CANCELED', 'ACCEPTED']);

export function portalLifecycleFromInquiry(input: {
  status?: string | null;
  commercialMetadata?: unknown;
}): PortalLifecycleStatus {
  const meta = metadataRecord(input.commercialMetadata);
  const explicit = meta.portalLifecycle;
  if (typeof explicit === 'string' && PORTAL_STATUSES.has(explicit as PortalLifecycleStatus)) {
    return explicit as PortalLifecycleStatus;
  }
  const status = String(input.status || '').toUpperCase();
  if (status === 'CANCELLED' || status === 'CANCELED') return 'CANCELED';
  if (status === 'CLOSED') return 'ACCEPTED';
  if (
    status === 'QUOTED' ||
    status === 'SUBMITTED' ||
    status === 'UNDER_REVIEW' ||
    status === 'ENGINEERING_REVIEW' ||
    status === 'ENGINEERING_BLOCKED' ||
    status === 'READY_FOR_COMMERCIAL'
  ) {
    return 'NOT_SUBMITTED';
  }
  return 'OPEN';
}

export function portalLifecycleLabel(status: PortalLifecycleStatus): string {
  switch (status) {
    case 'OPEN':
      return 'Draft';
    case 'NOT_SUBMITTED':
      return 'Submitted';
    case 'CANCELED':
      return 'Cancelled';
    case 'ACCEPTED':
      return 'Approved';
  }
}

/**
 * Metadata keys only the server writes (the version's lifecycle, its calculation, acceptance, cancellation,
 * supersession and copy links). A header save sends the whole metadata back from the screen, which can be
 * older than the server's: these keys keep the server's value, so a stale screen can never move a calculated
 * version back to "Open" (or undo an acceptance) by saving the delivery port or a metal price.
 */
export const SERVER_OWNED_PORTAL_METADATA_KEYS = [
  'portalLifecycle',
  'calculatedLineFingerprint',
  'calculatedAt',
  'calculatedSnapshot',
  'versionChangeSummary',
  'commercialValueState',
  'acceptedAt',
  'submittedToSales',
  'submittedToSalesAt',
  'canceledAt',
  'canceledBy',
  'cancelReason',
  'supersededAt',
  'supersededByInquiryId',
  'supersededByVersion',
  'portalSnapshot',
  'copiedFromInquiryId',
  'copiedFromInquiryNumber',
  'copiedFromVersion',
  // Hand-off to Sales and production, revisions and numbering: written by the server only.
  'requestedFulfillmentType',
  'productionStatus',
  'releasedToProductionAt',
  'sourceQuotationId',
  'sourceQuotationNumber',
  'sourceQuotationVersion',
  'releasedSalesOrderId',
  'releasedAgreementId',
  'salesOrderNumber',
  'salesOrderCreatedBy',
  'commercialApprovalStatus',
  'revisionDeadlineAt',
  'revisionReason',
  'revisionOpenedAt',
  'revisionOpenedBy',
  'revisionBaseSalesOrderId',
  'revisionOfInquiryId',
  'salesHandoffNotifiedVersion',
  'supersededChangeSummary',
  'displayInquiryNumber',
  'headerLocked',
  'salesRequestCancelledByCustomer',
  'cancelRequest',
  'cancelNote',
  // Technical Office path: who may write this version. Written by the path's steps only.
  'quotationFlowLock',
  // The freight of the quotation: written by Costing's own step only.
  'quotationFreight',
  // Item 6: a renumbered quotation's old INQ numbers and renumber marks. Written by the renumber only: a
  // client value would show another quotation's activity or stop this one from being renumbered.
  ...SALES_QUOTATION_RENUMBER_META_KEYS,
] as const;

/** The client's metadata with every server-owned key set back to the stored value (or left out). */
export function keepServerOwnedPortalMetadata(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const next = { ...incoming };
  for (const key of SERVER_OWNED_PORTAL_METADATA_KEYS) {
    if (Object.prototype.hasOwnProperty.call(existing, key)) next[key] = existing[key];
    else delete next[key];
  }
  return next;
}

export function withPortalLifecycle(
  metadata: unknown,
  lifecycle: PortalLifecycleStatus,
  extra?: Record<string, unknown>
): Record<string, unknown> {
  return { ...metadataRecord(metadata), portalLifecycle: lifecycle, ...(extra || {}) };
}

type FingerprintLine = {
  materialNumber?: string | null;
  requestedQuantity?: unknown;
  requestedLengthMeters?: unknown;
  cuttingLengthMeters?: unknown;
  drumType?: string | null;
  drumSchedule?: unknown;
};

function scheduleFingerprint(value: unknown): string {
  const parsed = parseInquiryDrumSchedule(value);
  if (!parsed?.rows.length) return '';
  return parsed.rows
    .map((row) =>
      [
        row.drumCode,
        row.noOfDrums,
        row.cuttingLengthM,
        row.drumTolerancePositivePercent ?? row.drumTolerancePercent,
        row.drumToleranceNegativePercent ?? row.drumTolerancePercent,
      ].join(':')
    )
    .join(',');
}

export function inquiryLineFingerprint(lines: FingerprintLine[]): string {
  return lines
    .map((line) =>
      [
        line.materialNumber || '',
        String(line.requestedQuantity ?? ''),
        String(line.requestedLengthMeters ?? ''),
        String(line.cuttingLengthMeters ?? ''),
        line.drumType || '',
        scheduleFingerprint(line.drumSchedule),
      ].join('|')
    )
    .join('||');
}

/** Previous stored fingerprints hashed the whole drum-schedule JSON, including confirm timestamps. */
export function legacyInquiryLineFingerprint(lines: FingerprintLine[]): string {
  return lines
    .map((line) =>
      [
        line.materialNumber || '',
        String(line.requestedQuantity ?? ''),
        String(line.requestedLengthMeters ?? ''),
        String(line.cuttingLengthMeters ?? ''),
        line.drumType || '',
        JSON.stringify(line.drumSchedule ?? null),
      ].join('|')
    )
    .join('||');
}

export function inquiryCalculationFingerprint(input: {
  lines: FingerprintLine[];
  incoterms?: string | null;
  currency?: string | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  commercialMetadata?: unknown;
}): string {
  const meta = metadataRecord(input.commercialMetadata);
  const header = [
    input.incoterms || '',
    String(meta.destinationPortCode || ''),
    input.currency || '',
    input.paymentTerms || '',
    input.deliveryTerms || '',
    String(meta.copperPriceRate || ''),
    String(meta.aluminiumPriceRate || ''),
    String(meta.priceBasis || ''),
    String(meta.shippingAmount ?? meta.shippingCost ?? ''),
    String(meta.preferredContainerType || ''),
  ].join('|');
  return `${header}::${inquiryLineFingerprint(input.lines)}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** One setting for the VIP revision window. A missing or invalid value stays at 7 days. */
export function inquiryRevisionWindowDays(): number {
  const raw = process.env.INQUIRY_REVISION_WINDOW_DAYS;
  const parsed = raw ? Number.parseInt(raw, 10) : 7;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 7;
}

export function inquiryRevisionWindowMs(): number {
  return inquiryRevisionWindowDays() * DAY_MS;
}

export function revisionDeadlineAtFrom(acceptedAtIso: string, days = inquiryRevisionWindowDays()): string {
  return new Date(new Date(acceptedAtIso).getTime() + days * DAY_MS).toISOString();
}

/**
 * Inclusive deadline. Stored revisionDeadlineAt wins over a later change of the setting.
 * No longer gates a revision (owner decision, 16 Dec): kept for older stored metadata and reports.
 */
export function portalRevisionWindowOpen(input: {
  commercialMetadata?: unknown;
  now?: number;
}): boolean {
  const meta = metadataRecord(input.commercialMetadata);
  const stored = typeof meta.revisionDeadlineAt === 'string' ? new Date(meta.revisionDeadlineAt).getTime() : NaN;
  const acceptedAt = typeof meta.acceptedAt === 'string' ? new Date(meta.acceptedAt).getTime() : NaN;
  const end = Number.isFinite(stored) ? stored : Number.isFinite(acceptedAt) ? acceptedAt + inquiryRevisionWindowMs() : NaN;
  if (!Number.isFinite(end)) return false;
  return (input.now ?? Date.now()) <= end;
}

export const REVISION_TRIGGER_HEADER_FIELDS = [
  'currency',
  'incoterms',
  'paymentTerms',
  'deliveryTerms',
  'requestedDeliveryDate',
  'projectName',
] as const;

function normalizeDateDay(value: unknown): string {
  if (value == null || value === '') return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  if (!str) return '';
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str : parsed.toISOString().slice(0, 10);
}

/**
 * The point where a version stops being the customer's working draft: the customer pressed
 * "Approve & Send to Sales" (VIP), or the inquiry was submitted (any status past DRAFT, Standard path).
 * Calculate alone does not lock: the customer keeps editing and recalculating the same version.
 */
export function isInquirySentOrSubmitted(input: {
  status?: string | null;
  commercialMetadata?: unknown;
}): boolean {
  const status = String(input.status || '').toUpperCase();
  if (status && status !== 'DRAFT') return true;
  return metadataRecord(input.commercialMetadata).submittedToSales === true;
}

/**
 * A calculated working draft whose cables, drum cutting or priced header fields changed after the last
 * Calculate: its prices are out of date, so it goes back to Draft until the customer recalculates.
 * Unknown (no stored fingerprint, older data) reads as not stale.
 */
export function inquiryCalculationIsStale(input: {
  status?: string | null;
  isCurrent?: boolean | null;
  commercialMetadata?: unknown;
  lines: FingerprintLine[];
  incoterms?: string | null;
  currency?: string | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
}): boolean {
  if (String(input.status || '').toUpperCase() !== 'DRAFT' || input.isCurrent === false) return false;
  if (portalLifecycleFromInquiry(input) !== 'NOT_SUBMITTED' || isInquirySentOrSubmitted(input)) return false;
  const stored = metadataRecord(input.commercialMetadata).calculatedLineFingerprint;
  if (typeof stored !== 'string' || !stored) return false;
  if (stored === inquiryCalculationFingerprint(input)) return false;
  // Fingerprints stored before the schedule rows were normalised hashed the whole schedule JSON.
  const legacyHeader = inquiryCalculationFingerprint({ ...input, lines: [] }).split('::')[0];
  return stored !== `${legacyHeader}::${legacyInquiryLineFingerprint(input.lines)}`;
}

export function isRevisionWorthyHeaderPatch(
  current: {
    currency?: string | null;
    incoterms?: string | null;
    paymentTerms?: string | null;
    deliveryTerms?: string | null;
    requestedDeliveryDate?: Date | string | null;
    projectName?: string | null;
  },
  patch: Record<string, unknown>
): boolean {
  if (patch.currency !== undefined) {
    const nextCurrency = String(patch.currency ?? '').trim().toUpperCase();
    const prevCurrency = String(current.currency ?? '').trim().toUpperCase();
    if (nextCurrency && nextCurrency !== prevCurrency) return true;
  }
  for (const field of ['incoterms', 'paymentTerms', 'deliveryTerms', 'projectName'] as const) {
    if (patch[field] !== undefined) {
      const nextVal = String(patch[field] ?? '').trim();
      const prevVal = String(current[field] ?? '').trim();
      if (nextVal !== prevVal) return true;
    }
  }
  if (patch.requestedDeliveryDate !== undefined) {
    const nextDay = normalizeDateDay(patch.requestedDeliveryDate);
    const prevDay = normalizeDateDay(current.requestedDeliveryDate);
    if (nextDay !== prevDay) return true;
  }
  return false;
}

export function canReviseEditableInquiry(input: {
  status?: string | null;
  commercialMetadata?: unknown;
  isCurrent?: boolean | null;
  salesOrderSent?: boolean;
  agreementReleased?: boolean;
}): { ok: true } | { ok: false; reason: string } {
  if (input.isCurrent === false) return { ok: false, reason: 'Only the current inquiry revision can be revised.' };
  const status = String(input.status || '').toUpperCase();
  const lifecycle = portalLifecycleFromInquiry(input);
  if (status === 'CANCELLED' || status === 'CLOSED' || lifecycle === 'CANCELED') {
    return { ok: false, reason: `Inquiry is ${status || lifecycle} and cannot be revised.` };
  }
  if (lifecycle === 'ACCEPTED') {
    return { ok: false, reason: 'Approved and locked. Copy it to a new version to change anything.' };
  }
  const meta = metadataRecord(input.commercialMetadata);
  const released =
    input.agreementReleased === true ||
    Boolean(meta.releasedAgreementId) ||
    meta.productionStatus === 'RELEASED_TO_PRODUCTION';
  if (released) return { ok: false, reason: 'This inquiry was released and can only be copied.' };
  if (input.salesOrderSent) return { ok: false, reason: 'The sales order was already sent.' };
  if (!isInquirySentOrSubmitted(input)) {
    return { ok: false, reason: 'Inquiry is still in DRAFT.' };
  }
  return { ok: true };
}

export function portalCanCreateRevision(input: {
  status?: string | null;
  commercialMetadata?: unknown;
  isCurrent?: boolean | null;
  now?: number;
  vip?: boolean;
  salesOrderSent?: boolean;
  agreementReleased?: boolean;
  allowCalculatedOrSubmitted?: boolean;
}): { ok: true } | { ok: false; reason: string } {
  if (input.allowCalculatedOrSubmitted && isInquirySentOrSubmitted(input)) {
    return canReviseEditableInquiry(input);
  }
  if (input.vip === false) return { ok: false, reason: 'Revision is available for VIP inquiries only.' };
  if (input.isCurrent === false) return { ok: false, reason: 'Only the current inquiry revision can be revised.' };
  if (portalLifecycleFromInquiry(input) !== 'ACCEPTED') {
    return { ok: false, reason: 'Create a revision from an approved inquiry.' };
  }
  const meta = metadataRecord(input.commercialMetadata);
  const released =
    input.agreementReleased === true ||
    Boolean(meta.releasedAgreementId) ||
    meta.productionStatus === 'RELEASED_TO_PRODUCTION';
  if (released || Boolean(meta.releasedSalesOrderId)) {
    return { ok: false, reason: 'The sales order was created, so this inquiry can no longer change. Cancel it instead.' };
  }
  if (input.salesOrderSent) return { ok: false, reason: 'The sales order was already sent.' };
  // Owner decision (16 Dec): no revision window. An approved inquiry can change until its sales order exists.
  return { ok: true };
}

export function portalCanceledSubtitle(metadata: unknown): string | null {
  const meta = metadataRecord(metadata);
  if (meta.cancelReason === 'SUPERSEDED') {
    const version = Number(meta.supersededByVersion);
    // Item 10.3: the version number comes from the shared helper, not built here.
    return Number.isFinite(version) && version > 0 ? `Superseded by ${portalVersionLabel(version)}` : 'Superseded';
  }
  if (meta.cancelReason === 'USER') return 'By User';
  return null;
}

/**
 * Owner decision (16 Dec): after "Approve & Send to Sales" the header is fixed. A new version the customer
 * makes after that keeps the header of the approved version and changes the cable lines only.
 */
export function portalInquiryHeaderLocked(input: { commercialMetadata?: unknown }): boolean {
  return metadataRecord(input.commercialMetadata).headerLocked === true;
}

/** The customer may edit the header fields of this version. */
export function portalInquiryHeaderEditable(input: {
  status?: string | null;
  commercialMetadata?: unknown;
}): boolean {
  return portalInquiryEditable(input) && !portalInquiryHeaderLocked(input);
}

const LOCKED_HEADER_FIELDS = ['currency', 'incoterms', 'paymentTerms', 'deliveryTerms', 'projectName', 'contactPerson'] as const;
const LOCKED_HEADER_METADATA = [
  'destinationPortCode',
  'destinationCountryCode',
  'copperPriceRate',
  'aluminiumPriceRate',
  'shippingAmount',
  'contactPhone',
  'deliveryDestination',
] as const;

/** On a new version whose header is fixed, the only metadata a customer save may still change. */
export const CUSTOMER_V2_EDITABLE_METADATA_KEYS: readonly string[] = ['preferredContainerType', 'preferredContainerCount', 'containerPickedBy'];

/** Freight amounts are set by the shipping and container services, never by a customer save. */
export const CUSTOMER_NEVER_WRITES_METADATA_KEYS: readonly string[] = ['freightCost', 'shippingCost', 'shippingAmount', 'quotationFreight'];

function sameHeaderValue(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (v == null ? '' : String(v).trim().toUpperCase());
  return norm(a) === norm(b);
}

function sameDay(a: unknown, b: unknown): boolean {
  const day = (v: unknown) => {
    if (v == null || v === '') return '';
    const d = new Date(v as string);
    return Number.isNaN(d.getTime()) ? String(v) : d.toISOString().slice(0, 10);
  };
  return day(a) === day(b);
}

/** Priced terms kept in the metadata that staff do not change in place on a version sent to Sales. */
export const STAFF_PRICED_METADATA_KEYS: readonly string[] = [
  'destinationPortCode',
  'destinationCountryCode',
  'copperPriceRate',
  'aluminiumPriceRate',
  'priceBasis',
  'shippingAmount',
];

/**
 * The first header field a patch would change on a header-locked version, or null when the patch leaves
 * the header as it is (a PO reference, a container choice or notes are not header terms).
 */
export function lockedHeaderFieldChanged(
  existing: Record<string, unknown> & { commercialMetadata?: unknown },
  patch: Record<string, unknown> & { commercialMetadata?: unknown },
  metadataKeys: readonly string[] = LOCKED_HEADER_METADATA
): string | null {
  for (const field of LOCKED_HEADER_FIELDS) {
    if (patch[field] !== undefined && !sameHeaderValue(patch[field], existing[field])) return field;
  }
  if (patch.requestedDeliveryDate !== undefined && !sameDay(patch.requestedDeliveryDate, existing.requestedDeliveryDate)) {
    return 'requestedDeliveryDate';
  }
  if (patch.commercialMetadata !== undefined && patch.commercialMetadata !== null) {
    const before = metadataRecord(existing.commercialMetadata);
    const after = metadataRecord(patch.commercialMetadata);
    for (const key of metadataKeys) {
      if (key in after && !sameHeaderValue(after[key], before[key])) return key;
    }
  }
  return null;
}

export function portalInquiryEditable(input: {
  status?: string | null;
  commercialMetadata?: unknown;
  now?: number;
}): boolean {
  const lifecycle = portalLifecycleFromInquiry(input);
  if (lifecycle === 'CANCELED' || lifecycle === 'ACCEPTED') return false;
  // "Approve & Send to Sales" ends the customer's editing of this version (a change makes a new version).
  if (metadataRecord(input.commercialMetadata).submittedToSales === true) return false;
  const status = String(input.status || '').toUpperCase();
  return status === 'DRAFT' || status === 'UNDER_REVIEW' || lifecycle === 'OPEN' || lifecycle === 'NOT_SUBMITTED';
}

export function portalCanApprove(input: {
  status?: string | null;
  commercialMetadata?: unknown;
  hasQuotation?: boolean;
  total?: number | null;
  /** SA-1: VIP Approve stays hidden until the V2 quotation is issued (issuedAt set). */
  quotationIssued?: boolean;
}): boolean {
  if (portalLifecycleFromInquiry(input) !== 'NOT_SUBMITTED') return false;
  if (input.hasQuotation !== true) return false;
  if (input.quotationIssued !== true) return false;
  return typeof input.total === 'number' && Number.isFinite(input.total) && input.total > 0;
}

export function displayInquiryNumber(input: {
  inquiryNumber?: string | null;
  commercialMetadata?: unknown;
}): string {
  const meta = metadataRecord(input.commercialMetadata);
  const stored = typeof meta.displayInquiryNumber === 'string' ? meta.displayInquiryNumber.trim() : '';
  return stored || String(input.inquiryNumber || '').trim();
}

export function portalVersionLabel(versionNo?: number | null): string {
  const version = versionNo && versionNo > 0 ? versionNo : 1;
  return `V${version}`;
}

const COPY_METADATA_DENY = new Set([
  'quotationFreight',
  KEPT_SALES_PRICE_TERMS_KEY,
  'headerLocked',
  'salesRequestCancelledByCustomer',
  'cancelRequest',
  'cancelNote',
  'acceptedAt',
  'revisionDeadlineAt',
  'revisionReason',
  'revisionOpenedAt',
  'revisionOpenedBy',
  'revisionBaseSalesOrderId',
  'salesHandoffNotifiedVersion',
  'salesOrderNumber',
  'salesOrderCreatedBy',
  'releasedSalesOrderId',
  'releasedAgreementId',
  'productionStatus',
  'releasedToProductionAt',
  'revisionOfInquiryId',
  'supersededByVersion',
  'supersededByInquiryId',
  'supersededAt',
  'supersededChangeSummary',
  'cancelReason',
  'canceledAt',
  'canceledBy',
  'calculatedSnapshot',
  'calculatedLineFingerprint',
  'calculatedAt',
  'versionChangeSummary',
  'sourceQuotationId',
  'sourceQuotationNumber',
  'sourceQuotationVersion',
  'releasedSalesOrderId',
  'releasedAgreementId',
  'requestedFulfillmentType',
  'productionStatus',
  'releasedToProductionAt',
  'portalSnapshot',
  // Item 6: a renumbered quotation's old INQ numbers and renumber marks belong to that record only.
  ...SALES_QUOTATION_RENUMBER_META_KEYS,
]);

/** Keeps customer, project and manual price overrides. Drops approval, snapshots and market prices. */
export function commercialMetadataForCopy(metadata: unknown): Record<string, unknown> {
  const source = metadataRecord(metadata);
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (COPY_METADATA_DENY.has(key)) continue;
    if (key.startsWith('revision') || key.startsWith('superseded') || key.startsWith('calculated')) continue;
    next[key] = value;
  }
  for (const metal of ['copper', 'aluminium'] as const) {
    const sourceKey = metal === 'copper' ? 'copperPriceSource' : 'aluminiumPriceSource';
    const rateKey = metal === 'copper' ? 'copperPriceRate' : 'aluminiumPriceRate';
    const marketIdKey = metal === 'copper' ? 'copperMarketPriceId' : 'aluminiumMarketPriceId';
    const quoteDateKey = metal === 'copper' ? 'copperMarketQuoteDate' : 'aluminiumMarketQuoteDate';
    if (String(next[sourceKey] || '').toUpperCase() !== 'INQUIRY_OVERRIDE') {
      delete next[rateKey];
      delete next[sourceKey];
      delete next[marketIdKey];
      delete next[quoteDateKey];
    }
  }
  delete next.metalPriceDate;
  return next;
}

function metadataRecord(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  return { ...(metadata as Record<string, unknown>) };
}

/**
 * rc7: readable offer (quotation) status for staff screens instead of the raw enum ("SUBMITTED").
 * SUBMITTED on a quotation means Sales approved it and issued it to the customer.
 */
export function offerStatusLabel(q: {
  status?: string | null;
  quotationApprovedAt?: string | null;
  issuedAt?: string | null;
  customerDecision?: string | null;
} | null | undefined): string {
  if (!q) return 'No offer yet';
  const decision = String(q.customerDecision || '').toUpperCase();
  if (decision.startsWith('ACCEPT')) return 'Accepted by the customer';
  if (decision.startsWith('REJECT') || decision.startsWith('DECLIN')) return 'Declined by the customer';
  const status = String(q.status || '').toUpperCase();
  if (q.issuedAt || status === 'SUBMITTED' || status === 'ISSUED') return 'Approved & issued · awaiting customer';
  if (status === 'ACCEPTED' || status === 'WON') return 'Accepted by the customer';
  if (status === 'REJECTED' || status === 'LOST') return 'Declined by the customer';
  if (status === 'CANCELLED' || status === 'SUPERSEDED') return status === 'SUPERSEDED' ? 'Replaced by a newer version' : 'Cancelled';
  if (q.quotationApprovedAt) return 'Approved by Sales · not issued yet';
  return 'Draft · awaiting Sales approval';
}
