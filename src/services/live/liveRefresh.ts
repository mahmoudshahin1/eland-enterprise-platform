/**
 * When a screen refetches (feedback item 8). One controller per screen:
 *
 * - a change naming one of the screen's topics asks for a refetch; requests within `debounceMs` are one;
 * - while the user is mid-edit (focus in a field of the screen, an open modal dialog, or the screen says
 *   it is `paused` — e.g. a row in edit) the refetch waits, and runs once they leave the field: unsaved
 *   input is never wiped;
 * - a hidden tab waits until it is shown again;
 * - while the stream is down, the screen polls every `fallbackMs` (the old interval); while it is live, a
 *   slow `resyncMs` poll still catches writes made outside this process (the background worker). The poll
 *   is rescheduled only when its interval changes, so a stream that keeps reconnecting does not hold it off;
 * - list and dashboard screens (topics without a record id) refetch at most once per `minIntervalMs`: the first
 *   change refetches at once, changes within the interval give one more refetch at its end.
 */

import { changeMatches } from '../../domain/liveTopics';
import { liveStream, type LiveStreamClient } from './liveStreamClient';

export interface LiveRefreshOptions {
  debounceMs?: number;
  /** Poll interval while the stream is down (0 = no polling). */
  fallbackMs?: number;
  /** Poll interval while the stream is live (0 = none). */
  resyncMs?: number;
  /**
   * Least time between two refetches (leading and trailing edge). Default: 4 s for list / dashboard screens
   * (every topic is a list topic such as `quotations`), none for a record page (`quotation:<id>`).
   */
  minIntervalMs?: number;
  /** Hold refetches while the user edits (default true). */
  guardEditing?: boolean;
  /** Screen-owned "do not refetch now" (unsaved row, busy save). */
  isPaused?: () => boolean;
  /** Only focus inside this element counts as editing (default: anywhere on the page). */
  root?: () => Element | null;
  client?: LiveStreamClient;
}

/** Least time between two refetches of a list or dashboard screen. */
export const LIST_MIN_INTERVAL_MS = 4_000;

const EDITABLE_INPUT_TYPES = new Set(['text', 'search', 'number', 'email', 'tel', 'url', 'password', 'date', 'datetime-local', 'month', 'time', 'week', '']);

/** True when the element takes typed input (a text field, a text area, a select or editable content). */
export function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return EDITABLE_INPUT_TYPES.has(((el as HTMLInputElement).type || '').toLowerCase());
  return (el as HTMLElement).isContentEditable === true || el.getAttribute('contenteditable') === 'true';
}

/** True while the user is typing in the screen or a modal dialog is open over it. */
export function isUserEditing(root?: Element | null): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (isEditableElement(active) && (!root || root.contains(active))) return true;
  return Boolean(document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]'));
}

const tabVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

export interface LiveRefreshController {
  /** Ask for a refetch as if a matching change had arrived. */
  request(): void;
  /** Re-check a waiting refetch now (e.g. the screen's paused state changed). */
  poke(): void;
  dispose(): void;
}

export function createLiveRefresh(topics: readonly string[], refetch: () => void, options: LiveRefreshOptions = {}): LiveRefreshController {
  const client = options.client ?? liveStream;
  const debounceMs = options.debounceMs ?? 400;
  const fallbackMs = options.fallbackMs ?? 30_000;
  const resyncMs = options.resyncMs ?? 5 * 60_000;
  const guardEditing = options.guardEditing ?? true;
  const minIntervalMs = options.minIntervalMs ?? (topics.every((t) => !t.includes(':')) ? LIST_MIN_INTERVAL_MS : 0);
  let pending = false;
  let disposed = false;
  let lastRefetchAt = -Infinity;
  let debounce: ReturnType<typeof setTimeout> | null = null;
  let retry: ReturnType<typeof setInterval> | null = null;
  let trailing: ReturnType<typeof setTimeout> | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  let pollEvery = -1;

  const blocked = () => !tabVisible() || options.isPaused?.() === true || (guardEditing && isUserEditing(options.root?.() ?? null));

  const stopRetry = () => {
    if (retry) clearInterval(retry);
    retry = null;
  };

  const attempt = () => {
    if (disposed || !pending) return stopRetry();
    if (blocked()) {
      // Still editing: look again shortly (focus leaving a field also triggers a look).
      if (!retry) retry = setInterval(attempt, 1_000);
      return;
    }
    const wait = lastRefetchAt + minIntervalMs - Date.now();
    if (wait > 0) {
      // Refetched a moment ago: one more at the end of the interval covers every change in between.
      if (!trailing) {
        trailing = setTimeout(() => {
          trailing = null;
          attempt();
        }, wait);
      }
      return;
    }
    pending = false;
    stopRetry();
    lastRefetchAt = Date.now();
    refetch();
  };

  const request = () => {
    if (disposed) return;
    pending = true;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      attempt();
    }, debounceMs);
  };

  const schedulePolling = () => {
    const every = client.status === 'live' ? resyncMs : fallbackMs;
    // 'connecting' -> 'down' -> 'connecting' keeps the fallback interval: the running poll is kept, so it still fires.
    if (every === pollEvery) return;
    pollEvery = every;
    if (poll) clearInterval(poll);
    poll = null;
    if (every > 0) poll = setInterval(request, every);
  };

  const unsubscribe = client.subscribe((signal) => {
    if (signal.type === 'resync' || changeMatches(signal.change, topics)) request();
  });
  const unsubscribeStatus = client.onStatus(schedulePolling);
  schedulePolling();

  const onLeaveField = () => {
    if (pending) setTimeout(attempt, 0);
  };
  const onVisibility = () => {
    if (pending && tabVisible()) attempt();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('focusout', onLeaveField);
    document.addEventListener('visibilitychange', onVisibility);
  }

  return {
    request,
    poke: () => {
      if (pending) attempt();
    },
    dispose() {
      disposed = true;
      unsubscribe();
      unsubscribeStatus();
      if (debounce) clearTimeout(debounce);
      if (trailing) clearTimeout(trailing);
      if (poll) clearInterval(poll);
      stopRetry();
      if (typeof document !== 'undefined') {
        document.removeEventListener('focusout', onLeaveField);
        document.removeEventListener('visibilitychange', onVisibility);
      }
    },
  };
}
