import { exceedsProductionLength } from './v2CuttingLengthService';

export interface LineReadyForCosting {
  lineNumber: number;
  materialNumber: string | null;
  drumRows: number;
  /** The cutting lengths saved on the line, and the longest piece production makes of its cable (null: not known). */
  cuttingLengthsM?: readonly number[];
  productionLimitM?: number | null;
}

const metres = (m: number) => `${m.toLocaleString('en-US', { maximumFractionDigits: 3 })} m`;

/** The pieces of a line that are longer than production makes, longest first, each length once. */
export function piecesOverProductionLimit(cuttingLengthsM: readonly number[], limitM: number | null | undefined): number[] {
  return [...new Set(cuttingLengthsM.filter((m) => exceedsProductionLength(m, limitM)))].sort((a, b) => b - a);
}

/**
 * Release waits for a chosen cable, saved drums (Cutting & Drums) and no piece longer than production makes on every line:
 * Costing done refuses such a line, so the Technical Office hears it before the release. The page and the server ask the same rule.
 */
export function linesNotReadyForCosting(lines: ReadonlyArray<LineReadyForCosting>): string | null {
  const names = (list: typeof lines) => `line ${list.map((l) => l.lineNumber).join(', ')}`;
  const noCable = lines.filter((l) => !l.materialNumber);
  const noDrums = lines.filter((l) => l.materialNumber && l.drumRows === 0);
  const tooLong = lines.flatMap((l) => {
    const [longest] = l.materialNumber ? piecesOverProductionLimit(l.cuttingLengthsM ?? [], l.productionLimitM) : [];
    return longest === undefined ? [] : [`split the ${metres(longest)} piece of line ${l.lineNumber} (this cable is made up to ${metres(l.productionLimitM!)} in one piece)`];
  });
  const parts = [noCable.length ? `choose the cable of ${names(noCable)}` : '', noDrums.length ? `save the Cutting & Drums of ${names(noDrums)}` : '', ...tooLong].filter(Boolean);
  return parts.length ? `Before you release: ${parts.join('; ')}.` : null;
}
