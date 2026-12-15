import { inquiryVersionState, sortInquiryVersionsNewestFirst, type InquiryVersionRow } from '../../domain/inquiryVersioning';
import type { InquiryWorkspaceTab } from './inquiryWorkspaceTabs';

/**
 * Item 7: the header shortcuts. Each one opens an existing tab (same tab state as the tab strip),
 * so no new screen is added. A shortcut shows only when the viewer may open that tab.
 */
const HEADER_LINKS: { tab: InquiryWorkspaceTab; label: string }[] = [
  { tab: 'activity', label: 'Activity' },
  { tab: 'documents', label: 'Documents' },
  { tab: 'container_study', label: 'Container study' },
  { tab: 'quotation', label: 'Commercial offer' },
];

export function inquiryHeaderNavLinks(allowedTabs: readonly InquiryWorkspaceTab[]): { tab: InquiryWorkspaceTab; label: string }[] {
  return HEADER_LINKS.filter((link) => allowedTabs.includes(link.tab));
}

export type InquiryVersionMenuEntry<T> = {
  version: T;
  /** The version on screen now: it has no Open or Compare action. */
  shown: boolean;
  /** Open always shows that version; an older one opens read-only (decision A). */
  canOpen: boolean;
  /** Compare puts the shown version beside this one on the Versions tab. */
  canCompare: boolean;
};

/** Item 7: the Version control list, newest first, marking the version on screen. */
export function inquiryVersionMenuEntries<T extends InquiryVersionRow & { id: string; createdAt?: Date | string | null }>(
  versions: readonly T[],
  shownId: string | null | undefined
): InquiryVersionMenuEntry<T>[] {
  return sortInquiryVersionsNewestFirst([...versions]).map((version) => {
    const shown = version.id === shownId;
    return { version, shown, canOpen: !shown, canCompare: !shown && inquiryVersionState(version) !== 'CANCELED' };
  });
}
