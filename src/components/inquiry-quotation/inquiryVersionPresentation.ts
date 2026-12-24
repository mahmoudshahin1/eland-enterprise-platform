import {
  INQUIRY_LOCKED_LINE,
  canEditInquiryVersionInPlace,
  currentInquiryVersion,
  decideCopyToNewVersion,
  inquiryEditBlockedReason,
  inquiryVersionNo,
  inquiryVersionState,
  sortInquiryVersionsNewestFirst,
  type InquiryVersionRow,
  type InquiryVersionState,
} from '../../domain/inquiryVersioning';
import { copyOnPathRefusedReason, flowWriteLockedReason, isSentOnTechnicalOfficePath, readFlowLockMeta } from '../../domain/quotationFlow';
import { canCalculateInquiry } from '../../domain/inquiryProcessCommands';

/**
 * Presentation helper for the inquiry detail (items 4, 7, 8). The screen renders; the rules live in
 * src/domain/inquiryVersioning.ts. Staff and customer read the same answer; only the copy mode differs.
 */
export type InquiryVersionView = {
  state: InquiryVersionState;
  versionNo: number;
  /** Edit in place: only the current Draft. */
  canEditInPlace: boolean;
  /** The line shown on a locked version, and the reason a disabled Edit gives. */
  lockedLine: string | null;
  /** Copy to new version is offered (it may still be refused with the reason below). */
  canCopyToNewVersion: boolean;
  copyBlockedReason: string | null;
  /** The customer route keeps its rule that a revision needs a reason. */
  copyNeedsReason: boolean;
  /** True on any earlier version (superseded, or cancelled and since replaced): read-only history. */
  isSuperseded: boolean;
  currentVersion: { id: string; versionNo: number } | null;
  versionsNewestFirst: Array<InquiryVersionRow & { id: string }>;
};

export function buildInquiryVersionView<
  T extends InquiryVersionRow & { id: string; inquiryNumber?: string | null; commercialMetadata?: unknown }
>(input: {
  inquiry: T | null | undefined;
  versions: T[];
  isCustomer: boolean;
  /** The signed-in user: on the Technical Office path the server's write lock depends on who asks. */
  actor?: { id?: string | null; roles?: readonly string[]; role?: string | null } | null;
}): InquiryVersionView | null {
  const { inquiry, isCustomer } = input;
  if (!inquiry) return null;
  const family = input.versions.length ? input.versions : [inquiry];
  const withSelf = family.some((v) => v.id === inquiry.id) ? family : [...family, inquiry];
  const state = inquiryVersionState(inquiry);
  const decision = decideCopyToNewVersion({
    source: inquiry,
    family: withSelf,
    mode: isCustomer ? 'PORTAL' : 'STAFF',
    vip: canCalculateInquiry(inquiry as Parameters<typeof canCalculateInquiry>[0]),
    sentOnPath: isSentOnTechnicalOfficePath,
  });
  const current = currentInquiryVersion(withSelf);
  const blocked = inquiryEditBlockedReason(inquiry);
  // Technical Office path: a version stays Draft after it is sent, but the server refuses edits while
  // another department has it and, once it was sent, from Sales (who copies it to a new version).
  const flowLock = flowWriteLockedReason(readFlowLockMeta(inquiry.commercialMetadata, inquiry.id), input.actor ?? null);
  // On the path only Sales copies (the server also checks that it is the quotation's Sales owner or a manager).
  const copyRefusedOnPath =
    !isCustomer && withSelf.some((row) => isSentOnTechnicalOfficePath(row)) ? copyOnPathRefusedReason(input.actor ?? null, null) : null;
  return {
    state,
    versionNo: inquiryVersionNo(inquiry),
    canEditInPlace: canEditInquiryVersionInPlace(inquiry) && !flowLock,
    lockedLine: state === 'APPROVED' ? INQUIRY_LOCKED_LINE : blocked ?? flowLock,
    // Offered on every version that is not the working Draft and not cancelled.
    // A version already sent to the Technical Office stays Draft but is locked for Sales: copy it instead.
    canCopyToNewVersion:
      !copyRefusedOnPath && state !== 'CANCELED' && (state !== 'DRAFT' || (!isCustomer && isSentOnTechnicalOfficePath(inquiry))),
    copyBlockedReason: 'reason' in decision ? decision.reason : null,
    copyNeedsReason: isCustomer,
    // An earlier version reads as history even when it was cancelled before it was replaced.
    isSuperseded: state === 'SUPERSEDED' || inquiry.isCurrent === false,
    currentVersion: current && current.id !== inquiry.id ? { id: current.id, versionNo: inquiryVersionNo(current) } : null,
    versionsNewestFirst: sortInquiryVersionsNewestFirst(withSelf),
  };
}
