import {
  canReviseEditableInquiry,
  isInquirySentOrSubmitted,
  portalCanCreateRevision,
  portalLifecycleFromInquiry,
} from './inquiryPortalLifecycle';

/**
 * One inquiry = the rows that share inquiryGroupKey. Each CommercialInquiry row is one version.
 * These rules decide the state of a version, whether it may be edited in place, and whether a
 * new version may be copied from it. Screens and repositories both read them from here.
 */

export type InquiryVersionState = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'SUPERSEDED' | 'CANCELED';

export type InquiryVersionRow = {
  id?: string;
  versionNo?: number | null;
  isCurrent?: boolean | null;
  status?: string | null;
  commercialMetadata?: unknown;
};

export const INQUIRY_LOCKED_LINE = 'Approved and locked. Copy it to a new version to change anything.';

function metadataRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function inquiryVersionNo(row: { versionNo?: number | null }): number {
  const n = Number(row.versionNo);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 1;
}

/** The single source for a version's state. Draft is the only working state. */
export function inquiryVersionState(row: InquiryVersionRow): InquiryVersionState {
  const status = String(row.status || '').toUpperCase();
  const lifecycle = portalLifecycleFromInquiry(row);
  if (status === 'CANCELLED' || lifecycle === 'CANCELED') {
    return metadataRecord(row.commercialMetadata).cancelReason === 'SUPERSEDED' ? 'SUPERSEDED' : 'CANCELED';
  }
  if (row.isCurrent === false) return 'SUPERSEDED';
  if (lifecycle === 'ACCEPTED') return 'APPROVED';
  if (isInquirySentOrSubmitted(row)) return 'SUBMITTED';
  return 'DRAFT';
}

/** A version in its working state: current and Draft. At most one per inquiry. */
export function isWorkingInquiryVersion(row: InquiryVersionRow): boolean {
  return row.isCurrent !== false && inquiryVersionState(row) === 'DRAFT';
}

/** Approved versions are immutable snapshots; non-current versions are read-only history. */
export function isInquiryVersionLocked(row: InquiryVersionRow): boolean {
  const state = inquiryVersionState(row);
  return state === 'APPROVED' || state === 'SUPERSEDED' || state === 'CANCELED';
}

/** Edit changes the current version in place, and only while it is Draft. */
export function canEditInquiryVersionInPlace(row: InquiryVersionRow): boolean {
  return isWorkingInquiryVersion(row);
}

/** Plain reason an edit is refused, or null when the edit may go ahead. */
export function inquiryEditBlockedReason(row: InquiryVersionRow): string | null {
  const state = inquiryVersionState(row);
  const v = `V${inquiryVersionNo(row)}`;
  switch (state) {
    case 'DRAFT':
      return null;
    case 'APPROVED':
      return INQUIRY_LOCKED_LINE;
    case 'SUBMITTED':
      return `${v} was approved and sent to Sales. Copy it to a new version to change anything.`;
    case 'SUPERSEDED':
      return `${v} is an earlier version and is read-only. Open the current version, or copy this one to a new version.`;
    case 'CANCELED':
      return `${v} is cancelled and cannot be changed.`;
  }
}

/**
 * The write lock every route shares (item 8): an approved, earlier (superseded) or cancelled version
 * takes no change through any route. A calculated or submitted current version keeps each route's own
 * status rule (header and line edits are refused by the inquiry repository; see inquiryEditBlockedReason).
 */
export function inquiryWriteLockedReason(row: InquiryVersionRow): string | null {
  const state = inquiryVersionState(row);
  if (state === 'APPROVED' || state === 'SUPERSEDED' || state === 'CANCELED') return inquiryEditBlockedReason(row);
  return null;
}

export function inquiryVersionStateLabel(state: InquiryVersionState): string {
  switch (state) {
    case 'DRAFT':
      return 'Draft';
    case 'SUBMITTED':
      return 'Submitted';
    case 'APPROVED':
      return 'Approved';
    case 'SUPERSEDED':
      return 'Superseded';
    case 'CANCELED':
      return 'Cancelled';
  }
}

export type VersionLabelTone = 'current' | 'approved' | 'superseded' | 'canceled';

/** "V3 · Current", "V2 · Superseded", "V3 · Approved". One wording for every screen. */
export function inquiryVersionLabel(row: InquiryVersionRow): { text: string; tone: VersionLabelTone; state: InquiryVersionState } {
  const state = inquiryVersionState(row);
  const v = `V${inquiryVersionNo(row)}`;
  if (state === 'APPROVED') return { text: `${v} · Approved`, tone: 'approved', state };
  if (state === 'SUPERSEDED') return { text: `${v} · Superseded`, tone: 'superseded', state };
  if (state === 'CANCELED') return { text: `${v} · Cancelled`, tone: 'canceled', state };
  return { text: `${v} · Current`, tone: 'current', state };
}

/**
 * Item 6: a quotation reads as the inquiry version it hangs off. Its number is that version's number;
 * on an earlier inquiry version it is history (Superseded); an accepted offer reads Approved.
 */
export function quotationVersionRow(
  quotation: { versionNo?: number | null; isCurrent?: boolean | null; status?: string | null },
  inquiry?: InquiryVersionRow | null
): InquiryVersionRow {
  const status = String(quotation.status || '').toUpperCase();
  const inquiryIsHistory = inquiry ? inquiry.isCurrent === false : false;
  return {
    versionNo: quotation.versionNo,
    isCurrent: !inquiryIsHistory && quotation.isCurrent !== false && status !== 'SUPERSEDED',
    status: status === 'CANCELLED' ? 'CANCELLED' : 'DRAFT',
    commercialMetadata: status === 'ACCEPTED' ? { portalLifecycle: 'ACCEPTED' } : {},
  };
}

/** Newest first: the order every version list uses. */
export function sortInquiryVersionsNewestFirst<T extends { versionNo?: number | null; createdAt?: Date | string | null }>(
  rows: T[]
): T[] {
  return [...rows].sort((a, b) => {
    const dv = inquiryVersionNo(b) - inquiryVersionNo(a);
    if (dv !== 0) return dv;
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return tb - ta;
  });
}

export function nextInquiryVersionNo(family: Array<{ versionNo?: number | null }>): number {
  return family.reduce((max, row) => Math.max(max, inquiryVersionNo(row)), 0) + 1;
}

export function currentInquiryVersion<T extends InquiryVersionRow>(family: T[]): T | undefined {
  return family.find((row) => row.isCurrent === true && inquiryVersionState(row) !== 'CANCELED');
}

export type CopyToNewVersionMode =
  /** Staff "Copy to new version" (POST /api/inquiries/:id/new-version). */
  | 'STAFF'
  /** Customer revision (POST /api/inquiries/:id/revisions): keeps the VIP window and reason rules. */
  | 'PORTAL';

export type CopyToNewVersionDecision =
  | { ok: true; nextVersionNo: number }
  | { ok: false; reason: string; conflict: boolean };

/**
 * The one rule for Copy to new version. It is the only way a version is created.
 * conflict = true when another version of the same inquiry is still Draft (HTTP 409).
 */
export function decideCopyToNewVersion(input: {
  source: InquiryVersionRow & { inquiryNumber?: string | null };
  family: Array<InquiryVersionRow & { inquiryNumber?: string | null }>;
  mode: CopyToNewVersionMode;
  vip?: boolean;
  salesOrderSent?: boolean;
  now?: number;
  /**
   * Technical Office path: true for a version Sales has already sent to the Technical Office. Such a
   * version is locked for Sales even while its status is still Draft, so it is not a working draft and
   * Sales changes it by copying it to a new version.
   */
  sentOnPath?: (row: InquiryVersionRow) => boolean;
}): CopyToNewVersionDecision {
  const { source, family, mode } = input;
  const sentOnPath = input.sentOnPath ?? (() => false);
  const working = family.find((row) => isWorkingInquiryVersion(row) && !sentOnPath(row));
  if (working) {
    return {
      ok: false,
      conflict: true,
      reason: `V${inquiryVersionNo(working)} of this inquiry is still a draft. Only one draft can exist at a time: finish that draft first.`,
    };
  }
  const state = inquiryVersionState(source);
  if (state === 'CANCELED') {
    return { ok: false, conflict: false, reason: `V${inquiryVersionNo(source)} is cancelled and cannot be copied to a new version.` };
  }
  if (state === 'DRAFT' && !(mode === 'STAFF' && sentOnPath(source))) {
    return { ok: false, conflict: true, reason: `V${inquiryVersionNo(source)} is still a draft. Edit it in place instead.` };
  }
  const nextVersionNo = nextInquiryVersionNo(family.length ? family : [source]);
  // Copying an older version (opened read-only) is gated by the inquiry's current version, so the
  // customer's revision window and reason rules hold whichever version the copy starts from.
  const gate = source.isCurrent === false ? currentInquiryVersion(family) ?? null : source;
  if (!gate) {
    if (mode === 'PORTAL') {
      return { ok: false, conflict: false, reason: 'This inquiry has no current version to revise.' };
    }
    return { ok: true, nextVersionNo };
  }
  const gateState = inquiryVersionState(gate);
  if (mode === 'PORTAL' && gateState === 'APPROVED') {
    // Customer revision of an approved inquiry: the VIP-only, revision-window rules stay as they were.
    const decision = portalCanCreateRevision({
      status: gate.status,
      commercialMetadata: gate.commercialMetadata,
      isCurrent: gate.isCurrent,
      vip: input.vip,
      salesOrderSent: input.salesOrderSent,
      now: input.now,
    });
    if (decision.ok === false) return { ok: false, conflict: false, reason: decision.reason };
    return { ok: true, nextVersionNo };
  }
  // A calculated or submitted current version may be copied (this replaces the old automatic
  // revision on edit). STAFF may also copy an approved current version.
  if (gateState === 'SUBMITTED') {
    const decision = canReviseEditableInquiry({
      status: gate.status,
      commercialMetadata: gate.commercialMetadata,
      isCurrent: gate.isCurrent,
      salesOrderSent: input.salesOrderSent,
    });
    if (decision.ok === false) return { ok: false, conflict: false, reason: decision.reason };
  }
  return { ok: true, nextVersionNo };
}

/**
 * Item 5: the rows nested under an inquiry in the register. Every version except the one the row
 * shows (the current one), newest first.
 */
export function earlierInquiryVersions<T extends InquiryVersionRow & { createdAt?: Date | string | null }>(
  family: T[],
  shownId?: string | null
): T[] {
  return sortInquiryVersionsNewestFirst(family.filter((row) => row.id !== shownId && row.isCurrent !== true));
}

/** Item 5: an inquiry needs an expander only when it has more than one version. */
export function inquiryHasEarlierVersions(row: { versionNo?: number | null }): boolean {
  return inquiryVersionNo(row) > 1;
}
