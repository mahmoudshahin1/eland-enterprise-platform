/** One reviewed cable as the engineer edits it, and what it still needs before it can be added (pure). The server checks everything again. */
import { designDifference, type DesignDifference } from '../../../domain/cableLibrary/cableUploadReview';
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
  /** For a cable that is on the quotation already: the line it updates, or a line of its own; null until the engineer chooses. */
  target: string | null;
}

export type LineOfReview = NonNullable<ReviewCable['onLines']>[number];
/** "Add as a new line" among the choices, beside the line ids. */
export const NEW_LINE = 'NEW_LINE';
const linesOf = (c: ReviewCable): LineOfReview[] => c.onLines ?? [];
/** The line this cable updates; null for a line of its own (or before the engineer chose). */
export const lineOf = (d: CableDraft): LineOfReview | null => linesOf(d.cable).find((l) => l.lineId === d.target) ?? null;

const text = (n: number | null) => (n === null ? '' : String(n));

export const draftOf = (c: ReviewCable): CableDraft => withTarget({
  cable: c, include: true, description: c.description ?? '', weight: text(c.weightKgKm), diameter: text(c.diameterMm),
  lines: c.lines.map((l) => ({ code: l.code, description: l.description, quantity: String(l.quantity), uom: l.uom, isNew: l.isNew })),
  useBom: c.state === 'IN_MASTER' ? 'MASTER' : c.state === 'IN_MASTER_DIFFERS' ? null : 'FILE', checked: false,
  itemId: c.itemId ?? '', length: text(c.lengthMeters), tolerance: '', tdsFileName: c.tdsFileName ?? '', target: null,
}, c.updateLineId ?? null);

/** Choosing a line brings its length and tolerance, unless the engineer typed another or the item of the list has one. */
export function withTarget(d: CableDraft, target: string | null): CableDraft {
  const was = lineOf(d);
  const next = linesOf(d.cable).find((l) => l.lineId === target) ?? null;
  const length = text(was?.lengthMeters ?? null);
  const tolerance = text(was?.tolerancePercent ?? null);
  return { ...d, target, length: d.length === length ? text(next?.lengthMeters ?? null) : d.length, tolerance: d.tolerance === tolerance ? text(next?.tolerancePercent ?? null) : d.tolerance };
}

const above = (v: string) => Number(v) > 0;
/** The cable's own figures and BOM are used (not the master's), so they can be corrected. */
export const isEditable = (d: CableDraft) => d.cable.state !== 'IN_MASTER' && d.useBom !== 'MASTER';

/** What the cable still needs, in words; empty when it is ready. */
export function stillNeeded(d: CableDraft): string[] {
  const out: string[] = [];
  if (linesOf(d.cable).length > 0 && d.target === null) out.push('Choose the line to update, or a new line');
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
  ...(lineOf(d) ? { updateLine: { lineId: lineOf(d)!.lineId, stamp: lineOf(d)!.stamp } } : d.target === NEW_LINE ? { addAsNew: true } : {}),
});

export interface LineChange {
  what: string;
  from: string;
  to: string;
}

const kgKm = (n: number) => `${n} kg/km`;
const designChanges = (d: DesignDifference): LineChange[] => [
  ...d.changed.map((l) => ({ what: l.code, from: `${l.from} ${l.uom}`, to: `${l.to} ${l.uom}` })),
  ...d.added.map((l) => ({ what: l.code, from: 'Not used', to: `${l.quantity} ${l.uom}` })),
  ...d.removed.map((l) => ({ what: l.code, from: `${l.quantity} ${l.uom}`, to: 'Not used' })),
  ...(d.weight ? [{ what: 'Weight', from: kgKm(d.weight.from), to: kgKm(d.weight.to) }] : []),
  ...(d.diameter ? [{ what: 'Diameter', from: `${d.diameter.from} mm`, to: `${d.diameter.to} mm` }] : []),
];

/** What updating the chosen line changes on it, as the engineer has the cable now; and what has to be done again after it. */
export function changesOnLine(d: CableDraft): { changes: LineChange[]; drumsToRedo: boolean; tdsRemoved: string | null } | null {
  const line = lineOf(d);
  if (!line) return null;
  const file = { bom: d.lines.filter((l) => l.code.trim() && above(l.quantity)).map((l) => ({ code: l.code.trim(), quantity: Number(l.quantity), uom: l.uom })), weightKgKm: Number(d.weight) || null, diameterMm: Number(d.diameter) || null };
  const design = d.useBom === 'FILE' ? designDifference(line.design, file) : d.useBom === 'MASTER' ? line.fromMaster : null;
  const lengthChanged = above(d.length) && Number(d.length) !== line.lengthMeters;
  const tolerance = d.tolerance.trim() ? Number(d.tolerance) : null;
  const tolWords = (n: number | null) => (n === null ? 'None' : `± ${n} %`);
  const description = d.cable.state === 'NEW' || d.cable.state === 'CHECK' ? d.description.trim() : d.cable.description ?? '';
  return {
    changes: [
      ...(lengthChanged ? [{ what: 'Length', from: `${line.lengthMeters} m`, to: `${Number(d.length)} m` }] : []),
      ...(tolerance !== line.tolerancePercent ? [{ what: 'Tolerance', from: tolWords(line.tolerancePercent), to: tolWords(tolerance) }] : []),
      ...(description && description !== line.description ? [{ what: 'Description', from: line.description, to: description }] : []),
      ...(design ? designChanges(design) : []),
      ...(d.tdsFileName ? [{ what: 'TDS', from: line.tdsFileName ?? 'None', to: design || !line.tdsFileName ? d.tdsFileName : `${line.tdsFileName}, ${d.tdsFileName}` }] : []),
    ],
    drumsToRedo: line.hasDrums && (lengthChanged || Boolean(design?.weight || design?.diameter)),
    tdsRemoved: design && line.tdsFileName && !d.tdsFileName ? line.tdsFileName : null,
  };
}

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
