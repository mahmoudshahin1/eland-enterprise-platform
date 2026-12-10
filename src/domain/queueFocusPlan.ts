/**
 * Decides what a request queue does with a deep-linked request (pure; the React hook only applies the result).
 *
 *  - wait          : nothing to do yet (no link, list still loading, or the list was loaded with another filter)
 *  - scroll        : the request is in the list; scroll to it and highlight it
 *  - clear_filter  : not in the filtered list; clear the co-worker filter once so the list refetches unfiltered
 *  - missing       : still not in the list (moved to another stage, or outside the user's scope)
 */

export type QueueFocusAction = 'wait' | 'scroll' | 'clear_filter' | 'missing';

export interface QueueFocusInput {
  focusRequestId: string | null | undefined;
  loading: boolean;
  /** Filter value the current list was loaded with. */
  loadedFilter: string;
  /** Filter value currently selected. */
  activeFilter: string;
  requestIds: readonly string[];
  /** The request id the filter was already cleared for (clearing happens once per link). */
  filterClearedFor: string | null;
}

export function planQueueFocus(input: QueueFocusInput): QueueFocusAction {
  const { focusRequestId, loading, loadedFilter, activeFilter, requestIds, filterClearedFor } = input;
  if (!focusRequestId || loading || loadedFilter !== activeFilter) return 'wait';
  if (requestIds.includes(focusRequestId)) return 'scroll';
  if (activeFilter && filterClearedFor !== focusRequestId) return 'clear_filter';
  return 'missing';
}
