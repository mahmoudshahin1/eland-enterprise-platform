/**
 * R13-14.6: the drums suggested on a quotation from a cable's approved default drum and length per drum (pure). Only a suggestion: the
 * engineer changes it freely, and nothing saved is rewritten by it.
 */
export interface ApprovedDrumSuggestion {
  drumCode: string;
  /** Length per drum (m). */
  lengthM: number;
}

export interface SuggestedDrumRow {
  drumCode: string;
  noOfDrums: number;
  cuttingLengthM: number;
}

/** What the screen and the server say about where such drums came from. */
export const APPROVED_DRUM_SOURCE_WORDS = "from the cable's approved drums";

const metres = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Full drums of the approved length, and one shorter length on the same drum for what is left. With no required length yet: one drum
 * of the approved length.
 */
export function approvedDrumRows(suggestion: ApprovedDrumSuggestion, requiredM: number | null): SuggestedDrumRow[] {
  const { drumCode, lengthM } = suggestion;
  if (requiredM === null || !(requiredM > 0)) return [{ drumCode, noOfDrums: 1, cuttingLengthM: lengthM }];
  const full = Math.floor((requiredM + 1e-6) / lengthM);
  const rest = metres(requiredM - full * lengthM);
  return [
    ...(full > 0 ? [{ drumCode, noOfDrums: full, cuttingLengthM: lengthM }] : []),
    ...(rest > 0 ? [{ drumCode, noOfDrums: 1, cuttingLengthM: rest }] : []),
  ];
}
