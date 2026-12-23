/**
 * R13-14.6: the drums suggested on a quotation from a cable's approved default drum and length per drum (pure). Only a suggestion: the
 * engineer changes it freely, and nothing saved is rewritten by it.
 */
import { computeCuttingLengthToleranceBand } from './drumOptimizationPresentation';

/** What the capacity rule (evaluateDrumForCutting, on the server) says the drum holds of this line's cable. */
export interface ApprovedDrumCapacity {
  /** The longest length, tolerance included, the drum takes; null when the rule could not work one out. */
  usableM: number | null;
  /** The rule's words for that. */
  reasons: string[];
}

export interface ApprovedDrumSuggestion {
  drumCode: string;
  /** Length per drum (m). */
  lengthM: number;
  /** Null or left out: not checkable (the cable has no diameter or weight). */
  capacity?: ApprovedDrumCapacity | null;
}

export interface SuggestedDrumRow {
  drumCode: string;
  noOfDrums: number;
  cuttingLengthM: number;
}

/** What the screen and the server say about where such drums came from. */
export const APPROVED_DRUM_SOURCE_WORDS = "from the cable's approved drums";

const metres = (n: number) => Math.round(n * 1000) / 1000;

/** The longest length the suggestion would put on one drum: the approved length, or the whole required length when that is shorter. */
export const approvedCutLength = (suggestion: ApprovedDrumSuggestion, requiredM: number | null): number =>
  requiredM !== null && requiredM > 0 && requiredM < suggestion.lengthM ? requiredM : suggestion.lengthM;

/**
 * Why the approved drum is not used for this required length and + tolerance, or null when it holds it. The same verdict and words as
 * evaluateDrumForCutting: the drum must take the length plus the tolerance.
 */
export function approvedDrumMisfit(suggestion: ApprovedDrumSuggestion, requiredM: number | null, tolerancePercent: number): string | null {
  if (!suggestion.capacity) return null;
  const cut = approvedCutLength(suggestion, requiredM);
  const { maximumAllowedLengthM } = computeCuttingLengthToleranceBand(cut, tolerancePercent);
  const { usableM, reasons } = suggestion.capacity;
  if (usableM !== null && usableM >= maximumAllowedLengthM) return null;
  const why = usableM === null ? reasons.join(' ') : `Maximum usable length is ${usableM} m, while the required maximum length is ${maximumAllowedLengthM} m.`;
  return `Approved drum ${suggestion.drumCode} cannot hold ${cut} m: ${why}`;
}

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
