import { useCallback, useEffect, useRef, useState } from 'react';
import { planQueueFocus } from '../../domain/queueFocusPlan';

export const requestElementId = (requestId: string) => `custom-cable-request-${requestId}`;

interface UseFocusRequestArgs {
  /** Request to scroll to and highlight (from a notification deep link). */
  focusRequestId?: string | null;
  loading: boolean;
  requests: ReadonlyArray<{ id: string }>;
  /** The co-worker filter value `requests` was loaded with; the list only counts once it matches `activeFilter`. */
  loadedFilter: string;
  activeFilter: string;
  /** Clears the co-worker filter (the list refetches by itself). */
  clearFilter: () => void;
}

/**
 * Focus handling for the custom cable queue: scrolls the linked request into view and keeps it
 * highlighted until the user clicks another request. The decisions live in `planQueueFocus`.
 */
export function useFocusRequest({ focusRequestId, loading, requests, loadedFilter, activeFilter, clearFilter }: UseFocusRequestArgs) {
  const [highlightId, setHighlightId] = useState<string | null>(focusRequestId ?? null);
  const [missing, setMissing] = useState(false);
  const scrolledFor = useRef<string | null>(null);
  const clearedFilterFor = useRef<string | null>(null);

  useEffect(() => {
    setHighlightId(focusRequestId ?? null);
    setMissing(false);
    scrolledFor.current = null;
    clearedFilterFor.current = null;
  }, [focusRequestId]);

  useEffect(() => {
    const action = planQueueFocus({
      focusRequestId,
      loading,
      loadedFilter,
      activeFilter,
      requestIds: requests.map((request) => request.id),
      filterClearedFor: clearedFilterFor.current,
    });
    if (action === 'wait' || !focusRequestId) return;
    if (action === 'scroll') {
      setMissing(false);
      if (scrolledFor.current !== focusRequestId) {
        scrolledFor.current = focusRequestId;
        document.getElementById(requestElementId(focusRequestId))?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    } else if (action === 'clear_filter') {
      clearedFilterFor.current = focusRequestId;
      clearFilter();
    } else {
      setMissing(true);
    }
  }, [focusRequestId, loading, requests, loadedFilter, activeFilter, clearFilter]);

  /** Any click on a different request releases the highlight. */
  const release = useCallback((requestId: string) => {
    setHighlightId((current) => (current && current !== requestId ? null : current));
  }, []);

  return { highlightId, missing, release };
}
