import { useEffect, useRef } from 'react';

/**
 * Warns before the user leaves a page that holds changes nobody saved (R13-6):
 *  - closing, reloading or typing another address asks the browser to confirm (`beforeunload`);
 *  - a click on a link to another page of the app asks first, and the link stays unfollowed when the answer is no.
 * It never saves or discards anything itself; with `dirty` false it does nothing. The question is the only text it owns.
 */
export const UNSAVED_CHANGES_QUESTION = 'You have unsaved changes. Leave this page and lose them?';

/** A click that would leave the page: a plain left click on a link to another path of this site that opens in the same tab. */
export function leavesThePage(event: MouseEvent, here: { pathname: string; search: string; origin: string }): boolean {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const target = event.target as Element | null;
  const anchor = target && typeof target.closest === 'function' ? (target.closest('a[href]') as HTMLAnchorElement | null) : null;
  if (!anchor) return false;
  const targetAttr = anchor.getAttribute('target');
  if (targetAttr && targetAttr !== '_self') return false;
  if (anchor.hasAttribute('download')) return false;
  const href = anchor.getAttribute('href') ?? '';
  if (href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) return false;
  let url: URL;
  try {
    url = new URL(anchor.href, here.origin);
  } catch {
    return false;
  }
  if (url.origin !== here.origin) return false;
  return url.pathname !== here.pathname || url.search !== here.search;
}

export function useUnsavedChangesGuard(dirty: boolean, question: string = UNSAVED_CHANGES_QUESTION): void {
  const questionRef = useRef(question);
  questionRef.current = question;

  useEffect(() => {
    if (!dirty || typeof window === 'undefined') return undefined;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Browsers show their own words; the value only has to be set.
      e.returnValue = questionRef.current;
      return questionRef.current;
    };
    const onClick = (e: MouseEvent) => {
      if (!leavesThePage(e, { pathname: window.location.pathname, search: window.location.search, origin: window.location.origin })) return;
      if (!window.confirm(questionRef.current)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    // Capture phase on the document: runs before the router's own click handler on the link.
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);
}
