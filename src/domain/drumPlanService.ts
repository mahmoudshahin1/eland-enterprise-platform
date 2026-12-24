/**
 * Drum planning helpers — capacity-based suggestions only.
 * Does not fabricate drum costs; use governed pricing when available.
 */
export function validateCuttingLength(
  requestedLengthMeters: number,
  cuttingLengthMeters?: number | null
): { valid: boolean; message?: string } {
  if (cuttingLengthMeters == null || cuttingLengthMeters === 0) {
    return { valid: true };
  }
  if (cuttingLengthMeters <= 0) {
    return { valid: false, message: 'Cutting length must be greater than zero.' };
  }
  if (cuttingLengthMeters > requestedLengthMeters) {
    return {
      valid: false,
      message: `Cutting length (${cuttingLengthMeters} m) cannot exceed line length (${requestedLengthMeters} m).`,
    };
  }
  return { valid: true };
}

export function isGovernedDrumSelection(
  drumValue: string | null | undefined,
  drums: Array<{ drumCode: string; drumType?: string | null }>
): boolean {
  const t = (drumValue || '').trim();
  if (!t) return false;
  const upper = t.toUpperCase();
  return drums.some(
    (d) => d.drumCode.toUpperCase() === upper || (d.drumType || '').trim().toUpperCase() === upper
  );
}
