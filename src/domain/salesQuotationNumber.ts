/**
 * Item 6 (17 Dec): what Sales creates is a quotation from the start, not an inquiry.
 *
 * - A Sales quotation (commercialMetadata.inquiryProcessSource = 'CREATED_BY_SALES') is numbered from the
 *   QUO_SALES sequence (QUO26-00019). Eland / VIP customer inquiries keep INQ_COMMERCIAL (INQ26-00019).
 * - QUO_SALES has no counter of its own: it draws serials from the QUO_COMMERCIAL counter, the one the
 *   commercial offer (CommercialQuotation) numbers come from. One locked counter hands each serial out once,
 *   so a Sales quotation number and a commercial offer number can never be the same, even under
 *   concurrent creates. QUO_SALES keeps its own name, prefix and format for the number sequence screen.
 * - Every version keeps the quotation's first number, stored as "<first number>-V<n>".
 * - Older Sales quotations numbered INQ… are renumbered once (salesQuotationRenumber); their old numbers
 *   stay on every version under commercialMetadata.legacyInquiryNumbers so searches and old links still
 *   find them.
 */

export const SALES_QUOTATION_SEQUENCE_CODE = 'QUO_SALES';
/** The sequence whose counter QUO_SALES shares. */
export const SALES_QUOTATION_COUNTER_CODE = 'QUO_COMMERCIAL';
export const INQUIRY_SEQUENCE_CODE = 'INQ_COMMERCIAL';
export const SALES_QUOTATION_PREFIX = 'QUO';
export const SALES_QUOTATION_FORMAT = '{PREFIX}{YY}-{#####}';
export const LEGACY_INQUIRY_NUMBERS_META_KEY = 'legacyInquiryNumbers';
/** When the renumber rewrote this row, and when the places naming its old number were rewritten. */
export const SALES_QUOTATION_RENUMBERED_AT_META_KEY = 'salesQuotationRenumberedAt';
export const SALES_QUOTATION_REFERENCES_AT_META_KEY = 'salesQuotationReferencesAt';
/** Renumber bookkeeping of one row: never carried into a copy or a new version (they are new records). */
export const SALES_QUOTATION_RENUMBER_META_KEYS = [
  LEGACY_INQUIRY_NUMBERS_META_KEY,
  SALES_QUOTATION_RENUMBERED_AT_META_KEY,
  SALES_QUOTATION_REFERENCES_AT_META_KEY,
] as const;

/** Sequences that draw their serials from another sequence's counter. */
const SHARED_COUNTERS: Record<string, string> = {
  [SALES_QUOTATION_SEQUENCE_CODE]: SALES_QUOTATION_COUNTER_CODE,
};

/** The sequence whose locked counter a code allocates from (itself unless it shares one). */
export function sequenceCounterCode(code: string): string {
  const key = String(code || '').trim().toUpperCase();
  return SHARED_COUNTERS[key] ?? key;
}

/** Codes whose numbers live in the same QUO number space (offer numbers and Sales quotation numbers). */
export function isQuotationNumberSpace(code: string): boolean {
  return sequenceCounterCode(code) === SALES_QUOTATION_COUNTER_CODE;
}

function metadataRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** A record Sales created (a Sales quotation), as opposed to a customer's Eland / VIP inquiry. */
export function isSalesQuotationRecord(commercialMetadata: unknown): boolean {
  return metadataRecord(commercialMetadata).inquiryProcessSource === 'CREATED_BY_SALES';
}

/** The number sequence a new record of this type is numbered from. */
export function inquiryNumberSequenceFor(commercialMetadata: unknown): string {
  return isSalesQuotationRecord(commercialMetadata) ? SALES_QUOTATION_SEQUENCE_CODE : INQUIRY_SEQUENCE_CODE;
}

/** The word screens use for the record: "Quotation" for a Sales quotation, "Inquiry" for a VIP inquiry. */
export function recordNoun(commercialMetadata: unknown): 'Quotation' | 'Inquiry' {
  return isSalesQuotationRecord(commercialMetadata) ? 'Quotation' : 'Inquiry';
}

/**
 * The Sales register lists both: quotations Sales created and customers' (Eland / VIP) inquiries.
 * Quotations come first because that is what Sales makes.
 */
export const SALES_REGISTER_TITLE = 'Quotations & Inquiries';

/** "Quotation No." / "Inquiry No." for a record (or a set of versions of one record). */
export function recordNumberLabel(commercialMetadata: unknown): string {
  return `${recordNoun(commercialMetadata)} No.`;
}

/** Old numbers a renumbered record was known by (its own and its quotation's first number). */
export function legacyInquiryNumbers(commercialMetadata: unknown): string[] {
  const raw = metadataRecord(commercialMetadata)[LEGACY_INQUIRY_NUMBERS_META_KEY];
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : [];
}

/** The stored number of version n of a quotation: the first number itself for V1, "<first>-V<n>" after. */
export function versionStoredNumber(firstNumber: string, versionNo: number | null | undefined): string {
  const n = versionNo && versionNo > 1 ? versionNo : 1;
  return n === 1 ? firstNumber : `${firstNumber}-V${n}`;
}

const STANDARD_NUMBER = /^([A-Z]+)(\d{2})-(\d+)$/i;
const VERSIONED_NUMBER = /^([A-Z]+\d{2}-\d+)-V(\d+)$/i;

/**
 * A standard sequence number split into prefix, two-digit year and serial digits ("INQ26-00019" →
 * INQ, 26, 00019). VIP numbers (INQ-26-12-000001) and suffixed version numbers do not parse.
 */
export function parseStandardNumber(value: string | null | undefined): { prefix: string; yy: string; digits: string; serial: number } | null {
  const match = STANDARD_NUMBER.exec(String(value || '').trim());
  if (!match) return null;
  return { prefix: match[1].toUpperCase(), yy: match[2], digits: match[3], serial: Number(match[3]) };
}

/** "INQ26-00019-V3" → { first: "INQ26-00019", versionNo: 3 }; a plain number → versionNo null. */
export function splitVersionedNumber(value: string): { first: string; versionNo: number | null } {
  const match = VERSIONED_NUMBER.exec(String(value || '').trim());
  if (!match) return { first: String(value || '').trim(), versionNo: null };
  return { first: match[1], versionNo: Number(match[2]) };
}

/** The same serial under the quotation prefix: "INQ26-00019" → "QUO26-00019". Null when it does not parse. */
export function quotationNumberForLegacy(legacyFirstNumber: string, quotationPrefix = SALES_QUOTATION_PREFIX): string | null {
  const parsed = parseStandardNumber(legacyFirstNumber);
  if (!parsed) return null;
  return `${quotationPrefix}${parsed.yy}-${parsed.digits}`;
}

/** A value that looks like a number (with or without -Vn), worth an old-number lookup when nothing else matched. */
export function looksLikeRecordNumber(value: string | null | undefined): boolean {
  const text = String(value || '').trim();
  return STANDARD_NUMBER.test(text) || VERSIONED_NUMBER.test(text);
}
