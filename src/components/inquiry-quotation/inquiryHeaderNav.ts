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

/** Preferred width of the Versions popover (22rem) and the gap kept from the visible edges. */
export const VERSION_MENU_WIDTH = 352;
export const VERSION_MENU_EDGE_GAP = 8;

/**
 * Where the Versions popover opens, so it is always fully visible. It opens under the trigger,
 * aligned to the trigger's left edge (the trigger sits at the start of the header row); when that
 * would run past the right edge it aligns to the trigger's right edge instead, and in every case it
 * is clamped inside the visible area (the viewport, narrowed by any clipping container). On narrow
 * screens the popover shrinks to the visible width. `offset` is measured from the trigger's left
 * edge, which is the left edge of the positioned wrapper.
 */
export function versionMenuPlacement(input: {
  triggerLeft: number;
  triggerRight: number;
  boundaryLeft: number;
  boundaryRight: number;
  preferredWidth?: number;
  gap?: number;
}): { offset: number; width: number } {
  const gap = input.gap ?? VERSION_MENU_EDGE_GAP;
  const minLeft = input.boundaryLeft + gap;
  const maxRight = input.boundaryRight - gap;
  const width = Math.max(0, Math.min(input.preferredWidth ?? VERSION_MENU_WIDTH, maxRight - minLeft));
  let left = input.triggerLeft;
  if (left + width > maxRight) left = input.triggerRight - width;
  left = Math.min(Math.max(left, minLeft), maxRight - width);
  return { offset: Math.round(left - input.triggerLeft), width: Math.round(width) };
}
