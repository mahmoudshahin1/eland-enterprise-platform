/**
 * React side of live refresh (feedback item 8).
 *
 * - `useLiveConnection(token)` is mounted once in the signed-in shell: it joins the browser's one stream
 *   (led by one tab, relayed to the others) and leaves it on sign-out.
 * - `useLiveRefresh(topics, refetch, options)` is what a screen calls: it refetches when a change names one
 *   of its topics, never while the user is mid-edit, and polls when the stream is down.
 */

import { useEffect, useRef, type RefObject } from 'react';
import { liveStream } from './liveStreamClient';
import { LiveTabCoordinator } from './liveTabCoordinator';
import { createLiveRefresh, type LiveRefreshController, type LiveRefreshOptions } from './liveRefresh';

/** The browser's one stream: this tab leads it or hears it relayed from the tab that does. */
let coordinator: LiveTabCoordinator | null = null;
const tabCoordinator = () => (coordinator ??= new LiveTabCoordinator(liveStream));

export function useLiveConnection(token: string | null | undefined) {
  useEffect(() => {
    tabCoordinator().start(token);
  }, [token]);
  useEffect(() => () => tabCoordinator().stop(), []);
}

export interface UseLiveRefreshOptions extends Omit<LiveRefreshOptions, 'isPaused' | 'root'> {
  /** The screen's own "not now" (a row being edited, a save running). */
  paused?: boolean;
  /** Only typing inside this element holds the refetch. */
  rootRef?: RefObject<Element | null>;
  /** Off: no subscription and no polling (e.g. no record open). */
  enabled?: boolean;
}

/**
 * Refetches the screen when one of `topics` changes. `refetch` should reload quietly (no loading screen),
 * as it runs while the user is looking at the page.
 */
export function useLiveRefresh(topics: readonly string[], refetch: () => void, options: UseLiveRefreshOptions = {}) {
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;
  const pausedRef = useRef(Boolean(options.paused));
  pausedRef.current = Boolean(options.paused);
  const controllerRef = useRef<LiveRefreshController | null>(null);
  const { enabled = true, debounceMs, fallbackMs, resyncMs, minIntervalMs, guardEditing, client, rootRef } = options;
  const topicKey = topics.join('|');

  useEffect(() => {
    if (!enabled || topicKey === '') return;
    const controller = createLiveRefresh(topicKey.split('|'), () => refetchRef.current(), {
      debounceMs,
      fallbackMs,
      resyncMs,
      minIntervalMs,
      guardEditing,
      client,
      isPaused: () => pausedRef.current,
      root: rootRef ? () => rootRef.current : undefined,
    });
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, [enabled, topicKey, debounceMs, fallbackMs, resyncMs, minIntervalMs, guardEditing, client, rootRef]);

  // A refetch held for a paused screen runs as soon as it is no longer paused.
  useEffect(() => {
    if (!options.paused) controllerRef.current?.poke();
  }, [options.paused]);
}
