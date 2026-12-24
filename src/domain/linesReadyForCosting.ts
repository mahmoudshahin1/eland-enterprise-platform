/**
 * Release waits for a chosen cable and saved drums (Cutting & Drums) on every line: Costing done refuses a line without
 * them, so the Technical Office hears it before the release. The page and the server ask the same rule.
 */
export function linesNotReadyForCosting(lines: ReadonlyArray<{ lineNumber: number; materialNumber: string | null; drumRows: number }>): string | null {
  const names = (list: typeof lines) => `line ${list.map((l) => l.lineNumber).join(', ')}`;
  const noCable = lines.filter((l) => !l.materialNumber);
  const noDrums = lines.filter((l) => l.materialNumber && l.drumRows === 0);
  const parts = [noCable.length ? `choose the cable of ${names(noCable)}` : '', noDrums.length ? `save the Cutting & Drums of ${names(noDrums)}` : ''].filter(Boolean);
  return parts.length ? `Before you release: ${parts.join('; ')}.` : null;
}
