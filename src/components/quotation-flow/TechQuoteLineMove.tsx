import React, { useEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { moveLineIds } from './TechQuoteHelpers';

/**
 * Moving cables up and down the grid: drag a row by its handle, or focus the handle and use the arrow
 * keys (Home and End go to the top and the bottom). Each move saves the whole order at once.
 */
export function useLineMove(lines: TechnicalLine[], onReorder: ((lineIds: string[]) => void) | undefined, enabled: boolean) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const focusAfterMove = useRef<string | null>(null);
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const ids = lines.map((l) => l.id);
  const active = enabled && Boolean(onReorder) && lines.length > 1;

  // The moved row is drawn again in its new place: keep the keyboard on its handle.
  useEffect(() => {
    const id = focusAfterMove.current;
    if (!id) return;
    focusAfterMove.current = null;
    const handle = handles.current.get(id);
    if (handle && document.activeElement !== handle) handle.focus();
  }, [lines]);

  const move = (lineId: string, toIndex: number) => {
    const from = ids.indexOf(lineId);
    const next = moveLineIds(ids, from, toIndex);
    if (!onReorder || next.join() === ids.join()) return;
    const line = lines[from];
    focusAfterMove.current = lineId;
    setAnnouncement(`Line ${line.lineNumber} moved to position ${toIndex + 1} of ${ids.length}.`);
    onReorder(next);
  };

  const handleProps = (line: TechnicalLine, index: number) => ({
    ref: (el: HTMLButtonElement | null) => {
      if (el) handles.current.set(line.id, el);
      else handles.current.delete(line.id);
    },
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      setDragId(line.id);
      e.dataTransfer?.setData('text/plain', line.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    },
    onDragEnd: () => {
      setDragId(null);
      setOverId(null);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const to = e.key === 'ArrowUp' ? index - 1 : e.key === 'ArrowDown' ? index + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : null;
      if (to === null) return;
      e.preventDefault();
      move(line.id, to);
    },
  });

  const rowProps = (line: TechnicalLine, index: number) =>
    active
      ? {
          onDragOver: (e: React.DragEvent) => {
            if (!dragId) return;
            e.preventDefault();
            if (overId !== line.id) setOverId(line.id);
          },
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            const dragged = dragId;
            setDragId(null);
            setOverId(null);
            if (dragged && dragged !== line.id) move(dragged, index);
          },
          'data-drop-target': overId === line.id && dragId !== line.id ? 'true' : undefined,
        }
      : {};

  return { active, dragId, overId, announcement, handleProps, rowProps };
}

/** The handle at the start of each cable row. */
export const TechQuoteMoveHandle = React.forwardRef<
  HTMLButtonElement,
  { line: TechnicalLine; index: number; count: number; disabled: boolean } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'>
>(({ line, index, count, disabled, ...rest }, ref) => (
  <button
    ref={ref}
    type="button"
    className="cursor-grab p-1 text-slate-500 hover:bg-[#eef4fa] hover:text-[#0050a2] focus:outline-none focus:ring-2 focus:ring-[#0050a2]/40 disabled:cursor-not-allowed disabled:opacity-40"
    aria-label={`Move line ${line.lineNumber}, position ${index + 1} of ${count}. Use the up and down arrow keys.`}
    title="Drag to move this cable, or use the arrow keys"
    disabled={disabled}
    data-testid="techquote-move-handle"
    {...rest}
  >
    <GripVertical className="h-4 w-4" aria-hidden />
  </button>
));
TechQuoteMoveHandle.displayName = 'TechQuoteMoveHandle';
