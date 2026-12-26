/** One reviewed cable as the engineer edits it, and what it still needs before it can be added (pure). The server checks everything again. */
import type { ReviewCable, ReviewItem, ReviewedCableInput } from '../../../services/cableLibraryApiService';

export interface CableDraft {
  cable: ReviewCable;
  include: boolean;
  description: string;
  weight: string;
  diameter: string;
  lines: Array<{ code: string; description: string | null; quantity: string; uom: string; isNew: boolean }>;
  /** For a cable whose file differs from the master: the engineer's choice; null until they choose. */
  useBom: 'MASTER' | 'FILE' | null;
  /** The engineer looked at what the file left unsure. */
  checked: boolean;
  itemId: string;
  length: string;
  tolerance: string;
  tdsFileName: string;
}

const text = (n: number | null) => (n === null ? '' : String(n));

export const draftOf = (c: ReviewCable): CableDraft => ({
  cable: c, include: true, description: c.description ?? '', weight: text(c.weightKgKm), diameter: text(c.diameterMm),
  lines: c.lines.map((l) => ({ code: l.code, description: l.description, quantity: String(l.quantity), uom: l.uom, isNew: l.isNew })),
  useBom: c.state === 'IN_MASTER' ? 'MASTER' : c.state === 'IN_MASTER_DIFFERS' ? null : 'FILE', checked: false,
  itemId: c.itemId ?? '', length: text(c.lengthMeters), tolerance: '', tdsFileName: c.tdsFileName ?? '',
});

const above = (v: string) => Number(v) > 0;
/** The cable's own figures and BOM are used (not the master's), so they can be corrected. */
export const isEditable = (d: CableDraft) => d.cable.state !== 'IN_MASTER' && d.useBom !== 'MASTER';

/** What the cable still needs, in words; empty when it is ready. */
export function stillNeeded(d: CableDraft): string[] {
  const out: string[] = [];
  if (d.useBom === null) out.push('Choose the BOM to use');
  if (d.cable.state === 'CHECK' && !d.checked) out.push('Check it');
  if (!above(d.length)) out.push('Enter the length');
  if (d.tolerance.trim() && !(Number(d.tolerance) >= 0 && Number(d.tolerance) <= 100)) out.push('The tolerance is a percent');
  if (d.useBom === 'FILE') {
    if (!d.description.trim()) out.push('Enter the description');
    if (!above(d.weight)) out.push('Enter the weight');
    if (!above(d.diameter)) out.push('Enter the diameter');
    if (d.lines.length === 0) out.push('Enter the BOM');
    if (d.lines.some((l) => !l.code.trim() || !above(l.quantity))) out.push('Complete the BOM lines');
  }
  return out;
}

export const sumKg = (d: CableDraft) => Math.round(d.lines.reduce((n, l) => n + (l.uom === 'kg' && above(l.quantity) ? Number(l.quantity) : 0), 0) * 100) / 100;

export const inputOf = (d: CableDraft): ReviewedCableInput => ({
  materialNumber: d.cable.materialNumber, description: d.description.trim() || null, weightKgKm: above(d.weight) ? Number(d.weight) : null, diameterMm: above(d.diameter) ? Number(d.diameter) : null,
  lines: d.lines.map((l) => ({ code: l.code.trim(), description: l.description, quantity: Number(l.quantity), uom: l.uom })),
  useBom: d.useBom ?? 'MASTER', itemId: d.itemId || null, lengthMeters: Number(d.length), tolerancePercent: d.tolerance.trim() ? Number(d.tolerance) : null,
});

/** Choosing an item brings its length, unless the engineer typed another. */
export function withItem(d: CableDraft, itemId: string, items: readonly ReviewItem[]): CableDraft {
  const lengthOf = (id: string) => text(items.find((i) => i.id === id)?.lengthMeters ?? null);
  const typed = d.length !== '' && d.length !== lengthOf(d.itemId);
  return { ...d, itemId, length: typed ? d.length : lengthOf(itemId) };
}

export const STATE_LABEL: Record<ReviewCable['state'], { text: string; tone: 'info' | 'success' | 'warning' }> = {
  NEW: { text: 'New cable', tone: 'info' },
  IN_MASTER: { text: 'In master', tone: 'success' },
  IN_MASTER_DIFFERS: { text: 'In master, file differs', tone: 'warning' },
  CHECK: { text: 'Please check', tone: 'warning' },
};
