import { resolveDrumMasterPhysicalDimensions } from '../energyaCertifiedContainerStudyEngine';
import type { PackingRow } from '../packing/packingDistribution';
import { packingDrumPricing } from '../packing/packingCosting';
import type { DrumSafetyVersionView } from '../stackingSafety/safetyTypes';
import type { LoadUnit } from './containerStudyTypes';

/**
 * R13-8A: the drums and pallets of a quotation as load units (pure; the server loads the facts, this decides the units).
 *
 * A cable line contributes either its drums (the drum schedule: one unit per drum, with the lagged size and weight when lagged),
 * or, when its Packing is on and the packing plan has a spool or coil row, the PALLETS of that plan plus the plan's own drum rows.
 * Every value comes from the Drum Master, the cable and the packing plan; a value nobody entered is null and listed, and the packing
 * engine places the unit with the standard size (the fallback) without it ever counting in a check.
 */

export interface LineLaggingRowFacts {
  lagged: boolean;
  emptyWeightKg: number | null;
  outerDiameterMm: number | null;
  outerWidthMm: number | null;
  issueMessages: string[];
}

export interface LineFacts {
  id: string;
  lineNumber: number;
  cableDescription: string | null;
  cableCode: string | null;
  /** Null when the cable has no weight. */
  kgPerKm: number | null;
  scheduleRows: Array<{ drumCode: string; noOfDrums: number; cuttingLengthM: number }>;
  /** Keyed by the lagging row key (drum code @ cutting length). */
  lagging: ReadonlyMap<string, LineLaggingRowFacts>;
  /** The line's packing plan when its Packing button is on; null otherwise. */
  packing: { rows: PackingRow[] } | null;
}

export interface DrumMasterFacts {
  code: string;
  flangeMm: number | null;
  outerWidthMm: number | null;
  emptyWeightKg: number | null;
}

export interface PalletFacts {
  footprintLengthMm: number | null;
  footprintWidthMm: number | null;
  footprintApproved: boolean;
  emptyWeightKg: number | null;
  /** The pallet's own height (without its load). The load height of a pallet adds it; a pallet with none entered is listed. */
  ownHeightMm?: number | null;
}

export interface BuiltLoadUnits {
  units: LoadUnit[];
  linesWithoutDrums: number[];
  linesWithoutWeight: number[];
  /** Things that keep a plan PRELIMINARY and belong to no single unit (a pallet that could not be made into a unit). */
  notes: string[];
}

const positive = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
export const drumRowKeyOf = (drumCode: string, cuttingLengthM: number) => `${String(drumCode).trim()}@${Number(cuttingLengthM)}`;

function drumUnits(line: LineFacts, drums: ReadonlyMap<string, DrumMasterFacts>, safety: ReadonlyMap<string, readonly DrumSafetyVersionView[]>, rows: LineFacts['scheduleRows']): LoadUnit[] {
  const out: LoadUnit[] = [];
  for (const r of rows) {
    const n = Math.floor(Number(r.noOfDrums));
    const cut = Number(r.cuttingLengthM);
    if (!(n > 0) || !(cut > 0)) continue;
    const key = drumRowKeyOf(r.drumCode, cut);
    const master = drums.get(r.drumCode);
    const lag = line.lagging.get(key);
    const flange = positive(lag?.outerDiameterMm) ? lag!.outerDiameterMm : positive(master?.flangeMm) ? master!.flangeMm : null;
    const width = positive(lag?.outerWidthMm) ? lag!.outerWidthMm : positive(master?.outerWidthMm) ? master!.outerWidthMm : null;
    const tare = positive(lag?.emptyWeightKg) ? lag!.emptyWeightKg : positive(master?.emptyWeightKg) ? master!.emptyWeightKg : null;
    const cableKg = positive(line.kgPerKm) ? Math.round((cut / 1000) * line.kgPerKm) : null;
    const standard = resolveDrumMasterPhysicalDimensions(r.drumCode, cut, positive(line.kgPerKm) ? line.kgPerKm : 0);
    const missing: string[] = [];
    if (!(flange && width)) missing.push(`The size of drum ${r.drumCode} is not in the Drum Master (a standard size is used only to place it).`);
    if (!tare) missing.push(`The empty weight of drum ${r.drumCode} is not in the Drum Master.`);
    if (cableKg === null) missing.push(`The cable of line ${line.lineNumber} has no weight, so the weight of its drums is not known.`);
    for (const m of lag?.issueMessages ?? []) missing.push(m);
    const gross = tare && cableKg !== null ? Math.round(tare + cableKg) : null;
    for (let i = 1; i <= n; i++) {
      out.push({
        id: `${line.id}:${key}#${i}`,
        kind: 'DRUM',
        code: r.drumCode,
        label: `Drum ${r.drumCode}`,
        lineId: line.id,
        lineNumber: line.lineNumber,
        lengthMm: flange,
        widthMm: width,
        heightMm: flange,
        grossWeightKg: gross,
        lagged: Boolean(lag?.lagged),
        missing: [...new Set(missing)],
        fallback: {
          lengthMm: flange ?? standard.flangeMm,
          widthMm: width ?? standard.widthMm,
          heightMm: flange ?? standard.flangeMm,
          grossWeightKg: Math.round((tare ?? standard.tareWeightKg) + (cableKg ?? 0)),
        },
        safetyVersions: safety.get(r.drumCode) ?? [],
        display: { cableDesc: line.cableDescription ?? undefined, cableCode: line.cableCode ?? undefined, cuttingLengthM: cut },
      });
    }
  }
  return out;
}

function palletUnits(line: LineFacts, rows: PackingRow[], pallet: PalletFacts, notes: string[]): LoadUnit[] {
  const out: LoadUnit[] = [];
  rows.forEach((row, rowIndex) => {
    if (row.packingKind !== 'COIL') return;
    const full = row.fullPallets ?? 0;
    const lastPieces = row.lastPalletPieces ?? 0;
    if (row.pallets === null || row.pallets <= 0 || row.piecesPerPallet === null) {
      notes.push(`Line ${line.lineNumber}: the spools or coils ${row.code} are not counted into pallets (no pieces per pallet), so they are not in the containers.`);
      return;
    }
    if (!positive(pallet.footprintLengthMm) || !positive(pallet.footprintWidthMm)) {
      notes.push(`Line ${line.lineNumber}: the pallet footprint is not set, so its pallets are not in the containers.`);
      return;
    }
    const pieceM = row.pieceLengthM ?? null;
    const pieceKg = positive(line.kgPerKm) && pieceM !== null && row.itemEmptyWeightKg !== null ? (pieceM * line.kgPerKm) / 1000 + row.itemEmptyWeightKg : null;
    const shortM = row.lastPieceLengthM !== null && pieceM !== null ? pieceM - row.lastPieceLengthM : 0;
    const make = (n: number, pieces: number, isLast: boolean) => {
      const height = isLast ? row.loadedHeightLastMm : row.loadedHeightFullMm;
      const missing: string[] = [];
      if (!pallet.footprintApproved) missing.push('The pallet footprint is waiting for approval.');
      if (pallet.emptyWeightKg === null) missing.push('The empty weight of the pallet is not entered.');
      if (!positive(pallet.ownHeightMm)) missing.push("The pallet's own height is not entered (the load height counts the spools only).");
      if (row.itemEmptyWeightKg === null) missing.push(`The empty weight of the spool or coil ${row.code} is not entered.`);
      if (!positive(line.kgPerKm)) missing.push(`The cable of line ${line.lineNumber} has no weight.`);
      if (!positive(height)) missing.push('The loaded height of the pallet is not known (the pallet height or the spool height is missing).');
      const gross =
        pieceKg !== null && pallet.emptyWeightKg !== null && positive(line.kgPerKm)
          ? Math.round(pieces * pieceKg + pallet.emptyWeightKg - (isLast && shortM > 0 ? (shortM * line.kgPerKm) / 1000 : 0))
          : null;
      out.push({
        id: `${line.id}:pallet:${rowIndex}:${n}`,
        kind: 'PALLET',
        code: row.code,
        label: `Pallet of ${row.label || row.code}`,
        lineId: line.id,
        lineNumber: line.lineNumber,
        lengthMm: pallet.footprintLengthMm,
        widthMm: pallet.footprintWidthMm,
        heightMm: positive(height) ? height : null,
        grossWeightKg: gross,
        lagged: false,
        missing,
        fallback: {
          lengthMm: pallet.footprintLengthMm as number,
          widthMm: pallet.footprintWidthMm as number,
          heightMm: positive(height) ? height : 0,
          grossWeightKg: gross ?? Math.round(Math.max(10, pieceKg !== null ? pieces * pieceKg : 10)),
        },
        display: { cableDesc: line.cableDescription ?? undefined, cableCode: line.cableCode ?? undefined },
      });
    };
    for (let i = 1; i <= full; i++) make(i, row.piecesPerPallet as number, false);
    if (lastPieces > 0) make(full + 1, lastPieces, true);
  });
  return out;
}

export function buildLoadUnits(
  lines: readonly LineFacts[],
  drums: ReadonlyMap<string, DrumMasterFacts>,
  pallet: PalletFacts,
  safety: ReadonlyMap<string, readonly DrumSafetyVersionView[]> = new Map()
): BuiltLoadUnits {
  const units: LoadUnit[] = [];
  const linesWithoutDrums: number[] = [];
  const linesWithoutWeight = new Set<number>();
  const notes: string[] = [];
  for (const line of lines) {
    if (!positive(line.kgPerKm)) linesWithoutWeight.add(line.lineNumber);
    const planRows = line.packing?.rows ?? [];
    const before = units.length;
    if (planRows.length > 0) {
      // Packing is on and the plan has rows: the containers hold what the plan names (the same rule Costing prices): its pallets of
      // spools or coils, and the drums the plan chose (which may differ from the drum schedule when they were picked by hand).
      units.push(...palletUnits(line, planRows, pallet, notes));
      const planDrums = planRows.filter((r) => r.packingKind === 'DRUM').map((r) => ({ drumCode: r.code, pieces: r.pieces, pieceLengthM: r.pieceLengthM }));
      const priced = packingDrumPricing(planDrums, line.scheduleRows.map((r) => ({ drumCode: r.drumCode, numberOfDrums: r.noOfDrums, cuttingLengthM: r.cuttingLengthM })));
      units.push(...drumUnits(line, drums, safety, priced.rows.map((r) => ({ drumCode: r.drumCode, noOfDrums: r.numberOfDrums, cuttingLengthM: r.cuttingLengthM }))));
      for (const code of priced.skipped) notes.push(`Line ${line.lineNumber}: the drum ${code} chosen in the packing has no number or length, so it is not in the containers.`);
    } else {
      units.push(...drumUnits(line, drums, safety, line.scheduleRows));
    }
    if (units.length === before && !notes.some((n) => n.startsWith(`Line ${line.lineNumber}:`))) {
      linesWithoutDrums.push(line.lineNumber);
      // A cable left out of the containers keeps every plan PRELIMINARY: it is a note like a pallet that could not be made.
      notes.push(`Line ${line.lineNumber}: it has no drums or packing yet, so it is not in the containers.`);
    }
  }
  return { units, linesWithoutDrums, linesWithoutWeight: [...linesWithoutWeight], notes };
}
