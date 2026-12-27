import { useCallback, useEffect, useRef, useState } from 'react';
import type { TechnicalLine } from '../../services/quotationFlowApiService';

/**
 * Which cables are opened, which one's Cutting and Drums window is open, and the unsaved / discard state of that window
 * (R13-6). A window that holds changes nobody saved asks before it closes.
 * The page is told whether any row is unsaved, and told `false` when the grid goes away (another tab, another page), so a
 * row that no longer exists never keeps the live refresh paused or the leave-the-page question asked.
 */
export function useCuttingRows(lines: TechnicalLine[], editsCutting: boolean, onUnsavedChange?: (unsaved: boolean) => void, openFirst = true) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => (editsCutting && openFirst && lines[0] ? { [lines[0].id]: true } : {}));
  /** The cable whose Cutting and Drums window is open (one at a time). */
  const [cuttingId, setCuttingId] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState<Record<string, boolean>>({});
  const [discardId, setDiscardId] = useState<string | null>(null);
  const anyUnsaved = Object.values(unsaved).some(Boolean);
  const report = useRef(onUnsavedChange);
  report.current = onUnsavedChange;
  useEffect(() => {
    report.current?.(anyUnsaved);
  }, [anyUnsaved]);
  // The grid is unmounted when its tab is left: whatever it held is gone, so the page must not still count it as unsaved.
  useEffect(() => () => report.current?.(false), []);
  // Read straight from a ref, so a click right after an edit still sees that the row holds unsaved changes.
  const unsavedRef = useRef<Record<string, boolean>>({});
  const setLineUnsaved = useCallback((id: string, value: boolean) => {
    if (Boolean(unsavedRef.current[id]) === value) return;
    unsavedRef.current = { ...unsavedRef.current, [id]: value };
    setUnsaved(unsavedRef.current);
  }, []);
  // Escape also works when the focus left the row (the Save button turns off and the browser drops the focus).
  const escRef = useRef<() => void>(() => undefined);
  const listening = Boolean(cuttingId) && !discardId;
  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.('[data-testid="techquote-cutting-row"]')) return;
      e.stopPropagation();
      escRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening]);
  const toggle = (id: string) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  /** The "Cutting & Drums" button: opens the cable's window and puts the cursor in its required length. */
  const openCutting = (line: TechnicalLine) => {
    setCuttingId(line.id);
    window.setTimeout(() => {
      document.querySelector<HTMLInputElement>(`[data-testid="techquote-cutting-row"][data-line-id="${line.id}"] [data-testid="techquote-cutting-required"]`)?.focus?.();
    }, 0);
  };
  /** Closing a window that holds unsaved changes asks first. */
  const closeCutting = () => (cuttingId && unsavedRef.current[cuttingId] ? setDiscardId(cuttingId) : setCuttingId(null));
  /** The answer Discard changes: the window closes and its edits are dropped. */
  const discardRow = () => {
    setCuttingId(null);
    setDiscardId(null);
  };
  escRef.current = closeCutting;
  return { expanded, cuttingId: editsCutting ? cuttingId : null, discardId, setLineUnsaved, toggle, openCutting, closeCutting, discardRow, keepEditing: () => setDiscardId(null) };
}
