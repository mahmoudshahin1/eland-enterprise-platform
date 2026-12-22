/**
 * R13-5 (D7): the Urgent request rules, pure.
 *
 * The inquiry's Sales owner asks for Urgent with a reason. The active Sales Manager of the inquiry's region decides.
 * Admin decides only where that region has no active Sales Manager (recorded as such). The requester never decides
 * their own request, and the Head of Sales flag adds no approval right. Urgent never skips the Technical Office.
 */

export const URGENT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type UrgentStatus = (typeof URGENT_STATUSES)[number];

/** How an approval or rejection was authorised. */
export type UrgentDecisionBasis = 'REGION_MANAGER' | 'ADMIN_REGION_WITHOUT_MANAGER';

export const NO_REGION_MANAGER_MESSAGE = 'No Sales Manager for this region';
export const URGENT_REASON_MAX = 1000;

export interface UrgentRequestFacts {
  /** The inquiry is a Sales quotation (not Eland VIP). */
  isSalesQuotation: boolean;
  isVip: boolean;
  /** The actor is the quotation's Sales owner. */
  actorIsOwner: boolean;
  /** The version is the current one and still with Sales or the Technical Office. */
  versionOpen: boolean;
  /** A PENDING or APPROVED request already exists on this version. */
  hasActiveRequest: boolean;
  reason: string;
}

/** Why the Sales Rep may not request Urgent now; null when they may. */
export function requestViolation(f: UrgentRequestFacts): string | null {
  if (f.isVip) return 'An Eland VIP request cannot ask for Urgent here.';
  if (!f.isSalesQuotation) return 'Urgent applies to Sales quotations only.';
  if (!f.actorIsOwner) return 'Only the Sales owner of this quotation can ask for Urgent.';
  if (!f.versionOpen) return 'Urgent can be asked for on the current version only, before it is released.';
  if (f.hasActiveRequest) return 'This quotation already has an Urgent request.';
  const reason = f.reason.trim();
  if (!reason) return 'Say why this quotation is urgent.';
  if (reason.length > URGENT_REASON_MAX) return `The reason is too long (at most ${URGENT_REASON_MAX} characters).`;
  return null;
}

export interface UrgentDecisionFacts {
  status: UrgentStatus;
  actorIsRequester: boolean;
  actorIsAdmin: boolean;
  /** The actor is an active Sales Manager of the inquiry's region. */
  actorManagesRegion: boolean;
  /** The inquiry has a region and that region has at least one active Sales Manager. */
  regionHasManager: boolean;
  hasRegion: boolean;
  approve: boolean;
  rejectionReason: string;
}

/** One shape rather than a union: this project does not run strict null checks, which a union on `ok` needs to narrow. `basis` is set when ok, `message` when not. */
export interface UrgentDecision {
  ok: boolean;
  basis?: UrgentDecisionBasis;
  message?: string;
}

export function decisionOf(f: UrgentDecisionFacts): UrgentDecision {
  if (f.status !== 'PENDING') return { ok: false, message: 'This Urgent request has already been decided.' };
  if (f.actorIsRequester) return { ok: false, message: 'You cannot decide your own Urgent request.' };
  if (!f.approve && !f.rejectionReason.trim()) return { ok: false, message: 'Say why the Urgent request is rejected.' };
  if (f.actorManagesRegion) return { ok: true, basis: 'REGION_MANAGER' };
  if (f.actorIsAdmin && f.hasRegion && !f.regionHasManager) return { ok: true, basis: 'ADMIN_REGION_WITHOUT_MANAGER' };
  if (f.actorIsAdmin) {
    return { ok: false, message: f.hasRegion ? 'The Sales Manager of this region decides Urgent requests.' : 'This quotation has no region yet; set its region first.' };
  }
  return { ok: false, message: 'Only the Sales Manager of this quotation\u2019s region decides Urgent requests.' };
}

/** What a PENDING request shows the requester and Admin when nobody can decide it. */
export function pendingNote(hasRegion: boolean, regionHasManager: boolean): string | null {
  if (!hasRegion) return 'This quotation has no region yet, so nobody can decide its Urgent request.';
  if (!regionHasManager) return NO_REGION_MANAGER_MESSAGE;
  return null;
}

/**
 * Release without the technical offer (TDS): only with an APPROVED Urgent request, and only when every line passes
 * the existing Costing readiness check (no new criterion). Pure part: which lines would be named.
 */
export function releaseWithoutTdsViolation(urgent: UrgentStatus | null, linesFailingCostingChecks: Array<{ lineNumber: number; reason: string }>): string | null {
  if (urgent !== 'APPROVED') return 'not_urgent';
  if (linesFailingCostingChecks.length === 0) return null;
  return linesFailingCostingChecks.map((l) => (l.lineNumber > 0 ? `Line ${l.lineNumber}: ${l.reason}.` : `${l.reason}.`)).join(' ');
}

/** The sentinel `releaseWithoutTdsViolation` returns when Urgent is not approved (the caller keeps today's TDS message). */
export const NOT_URGENT = 'not_urgent';

/** Default pages per cable in the combined Technical Offer PDF (editable before saving). */
export const DEFAULT_PAGES_PER_CABLE = 2;
export const COMBINED_OFFER_MAX_BYTES = 25 * 1024 * 1024;

export interface PageRange {
  lineId: string;
  lineNumber: number;
  /** 1-based, inclusive. */
  from: number;
  to: number;
}

/**
 * Default ranges: two pages per cable in line order; the last cable takes whatever pages remain. When the page count cannot
 * be read (0) the same two-pages-per-cable proposal is made without the end of the file, and the engineer checks it.
 */
export function defaultPageRanges(lines: Array<{ lineId: string; lineNumber: number }>, pageCount: number, pagesPerCable = DEFAULT_PAGES_PER_CABLE): PageRange[] {
  const ordered = [...lines].sort((a, b) => a.lineNumber - b.lineNumber);
  if (ordered.length === 0) return [];
  if (pageCount <= 0) {
    return ordered.map((l, i) => ({ lineId: l.lineId, lineNumber: l.lineNumber, from: i * pagesPerCable + 1, to: (i + 1) * pagesPerCable }));
  }
  return ordered.map((l, i) => {
    const from = i * pagesPerCable + 1;
    const to = i === ordered.length - 1 ? Math.max(from, pageCount) : from + pagesPerCable - 1;
    return { lineId: l.lineId, lineNumber: l.lineNumber, from: Math.min(from, pageCount), to: Math.min(to, pageCount) };
  });
}

/** A range that falls outside the PDF, runs backwards, or names a line twice. */
export function rangeViolation(ranges: PageRange[], pageCount: number): string | null {
  const seen = new Set<string>();
  for (const r of ranges) {
    if (seen.has(r.lineId)) return `Line ${r.lineNumber} appears twice.`;
    seen.add(r.lineId);
    if (!Number.isInteger(r.from) || !Number.isInteger(r.to) || r.from < 1 || r.to < r.from) return `Line ${r.lineNumber}: the page range is not valid.`;
    if (pageCount > 0 && r.to > pageCount) return `Line ${r.lineNumber}: the PDF has only ${pageCount} pages.`;
  }
  return null;
}

/** A PDF by its magic bytes, not by its name or declared type. */
export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

/**
 * Best-effort page count: the larger of the `/Type /Page` objects and the `/Count` of a `/Type /Pages` node. A PDF that
 * keeps its page tree inside a compressed object stream cannot be read this way and gives 0 (unknown); the caller then
 * skips the range-against-pages check instead of refusing a good file.
 */
export function pdfPageCount(bytes: Uint8Array): number {
  const text = Buffer.from(bytes).toString('latin1');
  const objects = text.match(/\/Type\s*\/Page(?![s\w])/g)?.length ?? 0;
  let counted = 0;
  for (const m of text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)) {
    counted = Math.max(counted, Number(m[1] ?? m[2]));
  }
  return Math.max(objects, counted);
}
