/**
 * "Changes vs previous version" between two quotation revisions (V1 → V2). Pure.
 * Matches lines by inquiry line (falling back to line number). Only customer-safe fields are compared
 * (cable, description, quantity, length, offered price); no costs, BOM or margins appear here.
 */

export interface RevisionLine {
  inquiryLineId?: string | null;
  lineNumber: number;
  materialNumber?: string | null;
  description: string;
  quantity: number;
  lengthMeters: number;
  /** Offered line total in the quotation currency, when priced. */
  lineTotal?: number | null;
}

export type RevisionChange =
  | { kind: 'ADDED'; line: RevisionLine }
  | { kind: 'REMOVED'; line: RevisionLine }
  | { kind: 'CHANGED'; before: RevisionLine; after: RevisionLine; fields: Array<'materialNumber' | 'description' | 'quantity' | 'lengthMeters' | 'lineTotal'> };

export interface RevisionDiff {
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
  changes: RevisionChange[];
  /** Sum of line totals (priced lines only) before and after; null when neither side has a priced line. */
  totalBefore: number | null;
  totalAfter: number | null;
  totalDelta: number | null;
}

const key = (line: RevisionLine) => (line.inquiryLineId ? `L:${line.inquiryLineId}` : `N:${line.lineNumber}`);

function sumTotals(lines: RevisionLine[]): number | null {
  const priced = lines.filter((l) => l.lineTotal != null && Number.isFinite(Number(l.lineTotal)));
  if (priced.length === 0) return null;
  return Math.round(priced.reduce((acc, l) => acc + Number(l.lineTotal), 0) * 100) / 100;
}

export function diffQuotationRevisions(previous: RevisionLine[], next: RevisionLine[]): RevisionDiff {
  const before = new Map(previous.map((l) => [key(l), l]));
  const after = new Map(next.map((l) => [key(l), l]));
  const changes: RevisionChange[] = [];
  let unchanged = 0;

  for (const [k, line] of after) {
    const prev = before.get(k);
    if (!prev) {
      changes.push({ kind: 'ADDED', line });
      continue;
    }
    const fields: Array<'materialNumber' | 'description' | 'quantity' | 'lengthMeters' | 'lineTotal'> = [];
    if ((prev.materialNumber || '') !== (line.materialNumber || '')) fields.push('materialNumber');
    if (prev.description !== line.description) fields.push('description');
    if (Number(prev.quantity) !== Number(line.quantity)) fields.push('quantity');
    if (Number(prev.lengthMeters) !== Number(line.lengthMeters)) fields.push('lengthMeters');
    if ((prev.lineTotal ?? null) !== (line.lineTotal ?? null)) fields.push('lineTotal');
    if (fields.length > 0) changes.push({ kind: 'CHANGED', before: prev, after: line, fields });
    else unchanged += 1;
  }
  for (const [k, line] of before) {
    if (!after.has(k)) changes.push({ kind: 'REMOVED', line });
  }
  changes.sort((a, b) => {
    const la = a.kind === 'CHANGED' ? a.after.lineNumber : a.line.lineNumber;
    const lb = b.kind === 'CHANGED' ? b.after.lineNumber : b.line.lineNumber;
    return la - lb;
  });

  const totalBefore = sumTotals(previous);
  const totalAfter = sumTotals(next);
  return {
    added: changes.filter((c) => c.kind === 'ADDED').length,
    removed: changes.filter((c) => c.kind === 'REMOVED').length,
    changed: changes.filter((c) => c.kind === 'CHANGED').length,
    unchanged,
    changes,
    totalBefore,
    totalAfter,
    totalDelta: totalBefore == null && totalAfter == null ? null : Math.round(((totalAfter ?? 0) - (totalBefore ?? 0)) * 100) / 100,
  };
}
