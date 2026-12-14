/**
 * Environment-portable, record-specific UI/output safe display fallbacks (`PLAN.md` Section 7B).
 *
 * Rules:
 * - Primary match relies on stable business keys (Customer.code / inquiryNumber + customerCode)
 *   paired with the exact verified legacy placeholder string.
 * - Verified current-DB CUIDs serve only as secondary safeguards when business keys are absent,
 *   never as the sole matching mechanism.
 * - NEVER uses broad substring heuristics (`Test`, `Demo`, `Sample`, `Pending`), so legitimate
 *   names containing those words are never masked.
 * - Pure presentation-only helpers: never mutate DB records or issued quotation snapshots.
 */

export const UNVERIFIED_CUSTOMER_DISPLAY = 'Customer name unverified';
export const UNCONFIRMED_CONTACT_DISPLAY = 'Contact unconfirmed';

interface UnverifiedCustomerRule {
  code: string;
  legacyName: string;
  knownId: string;
}

const UNVERIFIED_CUSTOMER_RULES: readonly UnverifiedCustomerRule[] = [
  {
    code: 'C-TEST-STD',
    legacyName: 'Energya Test Customer (Standard)',
    knownId: 'cmxhd8szt003ny8j4i6gyru0g',
  },
  {
    code: 'TEST-STANDARD-001',
    legacyName: 'Energya Standard Test Customer',
    knownId: 'cmxhd74nu006xy8qoplxpc9km',
  },
];

interface UnconfirmedContactRule {
  inquiryNumber: string;
  customerCode: string;
  legacyContact: string;
  knownInquiryId: string;
}

const UNCONFIRMED_CONTACT_RULES: readonly UnconfirmedContactRule[] = [
  { inquiryNumber: 'INQ-26-12-000001', customerCode: 'C-ELAND', legacyContact: 'Test VIP Customer (ELAND Cables)', knownInquiryId: 'cmxhdhq0t002ky8z8mzb9fvho' },
  { inquiryNumber: 'INQ-26-12-000002', customerCode: 'C-ELAND', legacyContact: 'Test VIP Customer (ELAND Cables)', knownInquiryId: 'cmxhdjas2002py8z89xfknh0e' },
  { inquiryNumber: 'INQ-26-12-000003', customerCode: 'C-ELAND', legacyContact: 'Test VIP Customer (ELAND Cables)', knownInquiryId: 'cmxhfqjk40071y8z8ptt571fw' },
  { inquiryNumber: 'INQ-26-12-000004', customerCode: 'C-ELAND', legacyContact: 'Test VIP Customer (ELAND Cables)', knownInquiryId: 'cmxhftzjt007ay8z8nk8v0ycc' },
  { inquiryNumber: 'INQ-26-12-000005', customerCode: 'C-ELAND', legacyContact: 'Test VIP Customer (ELAND Cables)', knownInquiryId: 'cmxhjn0m30018y8s8erpij9qe' },
  { inquiryNumber: 'INQ26-00001', customerCode: 'C-ELAND', legacyContact: 'Test VIP Customer (ELAND Cables)', knownInquiryId: 'cmxkm9ou1000qte01ghz4qsb2' },
  { inquiryNumber: 'INQ26-00002', customerCode: 'C-ELAND', legacyContact: 'Test VIP Customer (ELAND Cables)', knownInquiryId: 'cmxkmbsru001ste0198771z8u' },
  { inquiryNumber: 'INQ26-00003', customerCode: 'C-ELAND', legacyContact: 'Test VIP Customer (ELAND Cables)', knownInquiryId: 'cmxn1485a001jn4011oa63ome' },
  { inquiryNumber: 'INQ26-00004', customerCode: 'C-ELAND', legacyContact: 'Test VIP Customer (ELAND Cables)', knownInquiryId: 'cmxn1fp3q006in401l9htslj0' },
  { inquiryNumber: 'INQ26-00005', customerCode: 'C-TEST-STD', legacyContact: 'Test Standard Customer', knownInquiryId: 'cmxnj194300jxn4010r872978' },
];

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export interface SafeCustomerDisplayInput {
  id?: string | null;
  code?: string | null;
  name?: string | null;
}

export function isUnverifiedCustomerRecord(input: SafeCustomerDisplayInput): boolean {
  const id = clean(input.id);
  const code = clean(input.code);
  const name = clean(input.name);
  if (!name) return false;

  return UNVERIFIED_CUSTOMER_RULES.some((rule) => {
    if (name !== rule.legacyName) return false;
    if (code) return code === rule.code;
    return Boolean(id) && id === rule.knownId;
  });
}

export function safeCustomerDisplayName(
  input: SafeCustomerDisplayInput,
  fallback = UNVERIFIED_CUSTOMER_DISPLAY
): string {
  const raw = clean(input.name);
  if (!raw) return fallback;
  return isUnverifiedCustomerRecord(input) ? UNVERIFIED_CUSTOMER_DISPLAY : raw;
}

export interface SafeContactDisplayInput {
  inquiryId?: string | null;
  inquiryNumber?: string | null;
  customerCode?: string | null;
  contactPerson?: string | null;
}

export function isUnconfirmedContactRecord(input: SafeContactDisplayInput): boolean {
  const inquiryId = clean(input.inquiryId);
  const inquiryNumber = clean(input.inquiryNumber);
  const customerCode = clean(input.customerCode);
  const contact = clean(input.contactPerson);
  if (!contact) return false;

  return UNCONFIRMED_CONTACT_RULES.some((rule) => {
    if (contact !== rule.legacyContact) return false;
    if (inquiryNumber && customerCode) {
      return inquiryNumber === rule.inquiryNumber && customerCode === rule.customerCode;
    }
    if (inquiryNumber) {
      return inquiryNumber === rule.inquiryNumber;
    }
    return Boolean(inquiryId) && inquiryId === rule.knownInquiryId;
  });
}

export function safeContactDisplayName(
  input: SafeContactDisplayInput,
  fallback = UNCONFIRMED_CONTACT_DISPLAY
): string {
  const raw = clean(input.contactPerson);
  if (!raw) return fallback;
  return isUnconfirmedContactRecord(input) ? UNCONFIRMED_CONTACT_DISPLAY : raw;
}
