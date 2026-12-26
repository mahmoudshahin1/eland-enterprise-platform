/**
 * The weight of one m2 of a tape (pure): the one entered for it, else, while Administration allows it, an approximate one from its thickness
 * (owner decision, 26 Dec 2026: go on with approximate weights until the real ones are entered). An approximate weight is always said.
 */
export interface TapeApproximation {
  enabled: boolean;
  /** kg per m2 of a tape up to 0.20 mm thick, up to 0.35 mm, and thicker (or with no thickness in its description). */
  thinKg: number;
  middleKg: number;
  thickKg: number;
}

export interface TapeWeight {
  kgPerM2: number;
  approximate: boolean;
}

/** "Thickness 0.11 and Width 55.0", "0.5 mm": the thickness in mm, or null. */
export function tapeThicknessMm(description: string | null | undefined): number | null {
  const text = String(description ?? '');
  const m = /thickness\s*:?\s*(\d+(?:\.\d+)?)/i.exec(text) ?? /(?<![\d.])(0\.\d+)\s*mm/i.exec(text);
  const mm = m ? Number(m[1]) : NaN;
  return mm > 0 && mm < 5 ? mm : null;
}

export function tapeWeightOf(material: { kgPerM2?: number | null; description?: string | null } | null | undefined, approximation: TapeApproximation): TapeWeight | null {
  if (material?.kgPerM2 != null && material.kgPerM2 > 0) return { kgPerM2: material.kgPerM2, approximate: false };
  if (!material || !approximation.enabled) return null;
  const mm = tapeThicknessMm(material.description);
  const kgPerM2 = mm !== null && mm <= 0.2 ? approximation.thinKg : mm !== null && mm <= 0.35 ? approximation.middleKg : approximation.thickKg;
  return kgPerM2 > 0 ? { kgPerM2, approximate: true } : null;
}

export const approximateTapeText = (code: string, kgPerM2: number): string =>
  `${code} is costed with an approximate weight of ${kgPerM2} kg per m2. Enter its real weight in Administration, Platform settings.`;
