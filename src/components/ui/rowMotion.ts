/**
 * The raised rows lean a little after the pointer. One listener for the whole page: it writes the angle on the row as
 * CSS variables and the movement itself is CSS (.eq-row in src/styles/shape-a.css). Nothing moves on a touch screen,
 * or for a person who asked their device for less motion.
 */
const HOST = '.eq-row, button:has(> .eq-day)';

export function startRowMotion(doc: Document = document): () => void {
  const view = doc.defaultView;
  if (!view || view.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return () => undefined;
  let row: HTMLElement | null = null;
  const rest = () => {
    row?.style.removeProperty('--rx');
    row?.style.removeProperty('--ry');
    row?.style.removeProperty('--mx');
    row = null;
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    const next = event.target instanceof view.Element ? event.target.closest<HTMLElement>(HOST) : null;
    if (next !== row) {
      rest();
      row = next;
    }
    if (!row) return;
    const box = row.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const x = ((event.clientX - box.left) / box.width) * 2 - 1;
    const y = ((event.clientY - box.top) / box.height) * 2 - 1;
    // A wide row turns less, so its far end does not travel.
    const reach = Math.min(1, 420 / box.width);
    row.style.setProperty('--mx', `${((x + 1) * 50).toFixed(1)}%`);
    row.style.setProperty('--rx', `${(-y * 2.2 * reach).toFixed(2)}deg`);
    row.style.setProperty('--ry', `${(x * 2.6 * reach).toFixed(2)}deg`);
  };
  doc.addEventListener('pointermove', move, { passive: true });
  doc.documentElement.addEventListener('pointerleave', rest);
  return () => {
    doc.removeEventListener('pointermove', move);
    doc.documentElement.removeEventListener('pointerleave', rest);
    rest();
  };
}
