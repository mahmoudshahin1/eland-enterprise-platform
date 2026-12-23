/**
 * R13-8A follow-up: what the container study reads from the Drum Master for the drums of a quotation, as one canonical string (pure).
 *
 * The saved plan keeps the hash of this string. When the Drum Master changes one of these values for a drum the quotation uses (its
 * empty weight, its flange or width, or the lagged weight and sizes the owner uploads later), the string changes, the hash differs
 * and the saved plan reads as out of date. A drum code that is not in the Drum Master is part of the string too, so adding it later
 * also changes it. The lagged values count only for a drum that is lagged on the quotation now: while lagging is off, the lagged
 * weights the owner uploads change nothing in the plan, so they do not make it out of date.
 */

export interface DrumDataRow {
  drumCode: string;
  flange: unknown;
  outerWidth: unknown;
  emptyDrumNetWeightKg: unknown;
  laggedEmptyDrumNetWeightKg: unknown;
  laggedOuterDiameterMm: unknown;
  laggedOuterWidthMm: unknown;
}

const figure = (v: unknown): string => {
  if (v === null || v === undefined) return '-';
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : '-';
};

export function drumDataSignature(codes: readonly string[], rows: readonly DrumDataRow[], laggedCodes: ReadonlySet<string> = new Set()): string {
  const byCode = new Map(rows.map((r) => [r.drumCode, r]));
  return [...new Set(codes.filter(Boolean))]
    .sort()
    .map((code) => {
      const r = byCode.get(code);
      if (!r) return `${code}|missing`;
      const base = [code, figure(r.flange), figure(r.outerWidth), figure(r.emptyDrumNetWeightKg)];
      if (!laggedCodes.has(code)) return base.join('|');
      return [...base, 'lagged', figure(r.laggedEmptyDrumNetWeightKg), figure(r.laggedOuterDiameterMm), figure(r.laggedOuterWidthMm)].join('|');
    })
    .join(';');
}
