import { useCallback, useEffect, useRef, useState } from 'react';
import type { TechnicalLine } from '../../services/quotationFlowApiService';

/**
 * The open / unsaved / discard state of the cutting rows under the cables (R13-6). One row is open by default (the first
 * cable's) wherever the cutting is edited on the page. A row that holds changes nobody saved asks before it closes.
 * The page is told whether any row is unsaved, and told `false` when the grid goes away (another tab, another page), so a
 * row that no longer exists never keeps the live refresh paused or the leave-the-page question asked.
 */
export function useCuttingRows(lines: TechnicalLine[], editsCutting: boolean, onUnsavedChange?: (unsaved: boolean) => void) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => (editsCutting && lines[0] ? { [lines[0].id]: true } : {}));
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
  /** Closing a row that holds unsaved changes asks first. */
  const closeRow = (id: string) => (unsavedRef.current[id] ? setDiscardId(id) : setExpanded((prev) => ({ ...prev, [id]: false })));
  const toggle = (id: string) => (expanded[id] ? closeRow(id) : setExpanded((prev) => ({ ...prev, [id]: true })));
  /** The "Cutting & Drums" button: opens the cable's row and puts the cursor in its required length. */
  const openCuttingRow = (line: TechnicalLine) => {
    setExpanded((prev) => ({ ...prev, [line.id]: true }));
    window.setTimeout(() => {
      const box = document.querySelector<HTMLInputElement>(`[data-testid="techquote-cutting-row"][data-line-id="${line.id}"] [data-testid="techquote-cutting-required"]`);
      box?.scrollIntoView?.({ block: 'nearest' });
      box?.focus?.();
    }, 0);
  };
  /** The answer Discard changes: the row closes and its edits are dropped. */
  const discardRow = () => {
    if (discardId) setExpanded((prev) => ({ ...prev, [discardId]: false }));
    setDiscardId(null);
  };
  return { expanded, discardId, setLineUnsaved, closeRow, toggle, openCuttingRow, discardRow, keepEditing: () => setDiscardId(null) };
}
