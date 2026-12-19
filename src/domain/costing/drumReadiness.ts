/**
 * Drum facts of one stored line costing that Sales needs for offer readiness, with no cost figure in them:
 * whether packing was estimated with a standard drum (no confirmed drum plan) and which drum codes have no
 * unit price. The server sends these on a line whose cost breakdown it withholds (Sales representative on a
 * Sales quotation); the Sales drawer reads them there, and from the breakdown itself on every other line.
 */

export interface LineDrumFlags {
  assumedDrumPlan: boolean;
  unpricedDrums: string[];
}

const UNPRICED_DRUM = /No drum price for ([^;]+);/i;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/** Reads the drum facts from a costing result (stored snapshot or calculate-cost preview). */
export function drumFlagsFromCosting(costing: unknown): LineDrumFlags {
  const result = asRecord(costing);
  if (!result) return { assumedDrumPlan: false, unpricedDrums: [] };
  const sheet = asRecord(result.costSheet);
  const assumedDrumPlan = Boolean(sheet?.assumedDrumPlan ?? result.assumedDrumPlan);
  const codes = [...strings(sheet?.warnings), ...strings(result.calculationWarnings)].flatMap((w) => {
    const list = UNPRICED_DRUM.exec(w)?.[1];
    return list ? list.split(',').map((c) => c.trim()).filter(Boolean) : [];
  });
  return { assumedDrumPlan, unpricedDrums: Array.from(new Set(codes)) };
}
