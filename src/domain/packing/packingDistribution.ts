import { PACKING_ALARM, type PackingAlarm, packingAlarm, pushUnique } from './packingAlarms';
import { matchPackingRules } from './packingRuleMatch';
import type { CoilType, PackingCable, PackingKind, PackingRule, PalletSettingView } from './packingTypes';

/**
 * R13-7A: the automatic packing distribution of one cable line, and the plan a manual choice produces.
 *
 * Automatic (the line's Packing toggle is on):
 *   - the cutting length equals a listed piece length: that length (of several packing types with the same length, the
 *     first in sheet order);
 *   - otherwise the longest listed piece length that divides the cutting length exactly;
 *   - none fits: no automatic result, an alarm, and the engineer chooses by hand.
 * Pieces = ordered length / piece length (a shorter last piece is kept and noted, never dropped). Pallets = pieces / pieces
 * per pallet rounded up, with the last partial pallet shown. The ordered quantity is never changed.
 * A missing weight, height or price is an alarm and an incomplete total, never a refusal; a known pallet payload that is
 * exceeded is a refusal (the pallet would be overloaded).
 */

export type PackingPlanSource = 'AUTO' | 'MANUAL';
export type PackingFinality = 'PROVISIONAL' | 'FINAL';

export interface PackingRow {
  packingKind: PackingKind;
  coilType: CoilType | null;
  /** The spool or air coil code (COIL) or the drum code (DRUM). */
  code: string;
  label: string;
  pieceLengthM: number | null;
  pieces: number | null;
  /** Length of the last piece when it is shorter than pieceLengthM. */
  lastPieceLengthM: number | null;
  piecesPerPallet: number | null;
  pallets: number | null;
  fullPallets: number | null;
  /** Pieces on the last, partly loaded pallet; 0 when every pallet is full. */
  lastPalletPieces: number | null;
  piecesPerLayer: number | null;
  /** Loaded height of a full pallet (null when there is none) and of the last, partly loaded pallet: layers x piece height + the pallet's own height. */
  loadedHeightFullMm: number | null;
  loadedHeightLastMm: number | null;
  itemEmptyWeightKg: number | null;
}

export interface PackingPlan {
  source: PackingPlanSource;
  rows: PackingRow[];
  /** DRUM rules that matched: the reels the drum suggestion may use. Empty = no drum restriction. */
  allowedDrumCodes: string[];
  totalPieces: number | null;
  totalPallets: number | null;
  cableWeightKg: number | null;
  packingWeightKg: number | null;
  palletWeightKg: number | null;
  /** Sum of the weights that are known; see weightComplete. */
  totalWeightKg: number | null;
  weightComplete: boolean;
  alarms: PackingAlarm[];
  /** Reasons the plan cannot be saved (a pallet over its payload). */
  refusals: string[];
  finality: PackingFinality;
}

export interface PackingLineInput {
  totalLengthM: number | null;
  cuttingLengthM: number | null;
  cable: PackingCable;
}

export interface ManualPackingRowInput {
  packingKind: PackingKind;
  coilType?: CoilType | null;
  code: string;
  label?: string | null;
  pieceLengthM?: number | null;
  pieces?: number | null;
}

const EPS = 1e-9;

function positive(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function divides(whole: number, part: number): boolean {
  if (!positive(whole) || !positive(part) || part > whole + EPS) return false;
  const q = whole / part;
  return Math.abs(q - Math.round(q)) < 1e-7;
}

function round(value: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Pieces that fit on one layer of the pallet footprint (square grid of the piece's outer diameter); null when unknown. */
export function piecesPerLayer(pallet: PalletSettingView, outerDiameterMm: number | null | undefined): number | null {
  if (!positive(pallet.footprintLengthMm) || !positive(pallet.footprintWidthMm) || !positive(outerDiameterMm)) return null;
  const n = Math.floor(pallet.footprintLengthMm / outerDiameterMm) * Math.floor(pallet.footprintWidthMm / outerDiameterMm);
  return n > 0 ? n : null;
}

function emptyPlan(source: PackingPlanSource, alarms: PackingAlarm[]): PackingPlan {
  return {
    source,
    rows: [],
    allowedDrumCodes: [],
    totalPieces: null,
    totalPallets: null,
    cableWeightKg: null,
    packingWeightKg: null,
    palletWeightKg: null,
    totalWeightKg: null,
    weightComplete: false,
    alarms,
    refusals: [],
    finality: 'PROVISIONAL',
  };
}

interface RowSpec {
  packingKind: PackingKind;
  coilType: CoilType | null;
  code: string;
  label: string;
  pieceLengthM: number | null;
  pieces: number | null;
  piecesPerPallet: number | null;
  item: PackingRule['item'];
}

function buildRow(spec: RowSpec, totalLengthM: number | null, pallet: PalletSettingView, alarms: PackingAlarm[]): PackingRow {
  const { item, pieceLengthM } = spec;
  let pieces = spec.pieces;
  let lastPieceLengthM: number | null = null;
  if (pieces === null && positive(totalLengthM) && positive(pieceLengthM)) {
    const full = Math.floor(totalLengthM / pieceLengthM + EPS);
    const rest = totalLengthM - full * pieceLengthM;
    if (rest > 1e-6) {
      pieces = full + 1;
      lastPieceLengthM = round(rest);
      pushUnique(alarms, packingAlarm(PACKING_ALARM.LAST_PIECE_SHORT));
    } else {
      pieces = full;
    }
  }
  const ppp = spec.piecesPerPallet;
  let pallets: number | null = null;
  let fullPallets: number | null = null;
  let lastPalletPieces: number | null = null;
  if (spec.packingKind === 'COIL' && pieces !== null) {
    if (positive(ppp)) {
      pallets = Math.ceil(pieces / ppp);
      fullPallets = Math.floor(pieces / ppp);
      lastPalletPieces = pieces - fullPallets * ppp;
    } else {
      pushUnique(alarms, packingAlarm(PACKING_ALARM.PIECES_PER_PALLET_MISSING));
    }
  }
  let perLayer: number | null = null;
  let heightFull: number | null = null;
  let heightLast: number | null = null;
  if (spec.packingKind === 'COIL' && item && positive(ppp)) {
    perLayer = piecesPerLayer(pallet, item.outerDiameterMm);
    if (perLayer === null) {
      pushUnique(alarms, packingAlarm(PACKING_ALARM.FOOTPRINT_MISSING));
    } else {
      const own = pallet.ownHeightMm ?? 0;
      if (pallet.ownHeightMm === null) pushUnique(alarms, packingAlarm(PACKING_ALARM.PALLET_HEIGHT_MISSING));
      const height = (n: number) => Math.ceil(n / (perLayer as number)) * item.heightMm + own;
      // Only pallets that exist are measured: a full pallet when there is one, and the last, partly loaded one.
      if (fullPallets && fullPallets > 0) heightFull = height(ppp);
      if (lastPalletPieces && lastPalletPieces > 0) heightLast = height(lastPalletPieces);
      const worst = Math.max(heightFull, heightLast ?? 0);
      if (worst > pallet.maxStackHeightMm + EPS) pushUnique(alarms, packingAlarm(PACKING_ALARM.PALLET_OVER_HEIGHT));
    }
  }
  return {
    packingKind: spec.packingKind,
    coilType: spec.coilType,
    code: spec.code,
    label: spec.label,
    pieceLengthM: pieceLengthM ?? null,
    pieces,
    lastPieceLengthM,
    piecesPerPallet: positive(ppp) ? ppp : null,
    pallets,
    fullPallets,
    lastPalletPieces,
    piecesPerLayer: perLayer,
    loadedHeightFullMm: heightFull,
    loadedHeightLastMm: heightLast,
    itemEmptyWeightKg: item?.emptyWeightKg ?? null,
  };
}

/** Totals, weights, the payload refusal and the finality of a plan whose rows are built. */
function finishPlan(plan: PackingPlan, line: PackingLineInput, pallet: PalletSettingView): PackingPlan {
  if (plan.rows.length === 0) return plan;
  const coilRows = plan.rows.filter((r) => r.packingKind === 'COIL');
  const alarms = plan.alarms;
  const pieces = coilRows.reduce((sum, r) => sum + (r.pieces ?? 0), 0);
  plan.totalPieces = coilRows.length ? pieces : null;
  plan.totalPallets = coilRows.length && coilRows.every((r) => r.pallets !== null) ? coilRows.reduce((s, r) => s + (r.pallets ?? 0), 0) : null;

  // Weights: whatever is known is added; what is missing is an alarm and marks the total incomplete.
  let complete = true;
  let cableWeight: number | null = null;
  const perKm = line.cable.weightKgPerKm;
  if (positive(perKm) && positive(line.totalLengthM)) cableWeight = round((perKm * line.totalLengthM) / 1000);
  else {
    complete = false;
    pushUnique(alarms, packingAlarm(PACKING_ALARM.CABLE_WEIGHT_MISSING));
  }
  let packingWeight = 0;
  for (const r of coilRows) {
    if (r.itemEmptyWeightKg !== null && r.pieces !== null) packingWeight += r.itemEmptyWeightKg * r.pieces;
    else {
      complete = false;
      pushUnique(alarms, packingAlarm(PACKING_ALARM.ITEM_WEIGHT_MISSING));
    }
  }
  let palletWeight: number | null = null;
  if (coilRows.length) {
    if (pallet.emptyWeightKg !== null && plan.totalPallets !== null) palletWeight = round(pallet.emptyWeightKg * plan.totalPallets);
    else {
      complete = false;
      pushUnique(alarms, packingAlarm(PACKING_ALARM.PALLET_WEIGHT_MISSING));
    }
  }
  plan.cableWeightKg = cableWeight;
  plan.packingWeightKg = coilRows.length ? round(packingWeight) : null;
  plan.palletWeightKg = palletWeight;
  plan.weightComplete = complete && plan.rows.length > 0;
  plan.totalWeightKg = plan.rows.length ? round((cableWeight ?? 0) + (coilRows.length ? packingWeight : 0) + (palletWeight ?? 0)) : null;

  // A pallet that would carry more than its known payload is refused.
  if (positive(pallet.maxPayloadKg) && positive(perKm)) {
    for (const r of coilRows) {
      if (!positive(r.piecesPerPallet) || !positive(r.pieceLengthM)) continue;
      // The heaviest pallet that really exists: a full one when the order fills one, otherwise the one partly loaded pallet.
      const hasFull = (r.fullPallets ?? 0) > 0;
      const heaviest = hasFull ? r.piecesPerPallet : r.lastPalletPieces ?? 0;
      if (heaviest <= 0) continue;
      const load = heaviest * ((perKm * r.pieceLengthM) / 1000 + (r.itemEmptyWeightKg ?? 0));
      if (load > pallet.maxPayloadKg + EPS) {
        plan.refusals.push(
          `${hasFull ? 'A full pallet' : `The pallet of ${heaviest} piece${heaviest === 1 ? '' : 's'}`} of ${r.code} would carry ${round(load, 1)} kg, over the pallet payload of ${pallet.maxPayloadKg} kg.`
        );
      }
    }
  }

  if (coilRows.length) {
    if (pallet.footprintStatus === 'PENDING_APPROVAL') pushUnique(alarms, packingAlarm(PACKING_ALARM.FOOTPRINT_PENDING));
    if (!positive(pallet.footprintLengthMm) || !positive(pallet.footprintWidthMm)) pushUnique(alarms, packingAlarm(PACKING_ALARM.FOOTPRINT_MISSING));
  }
  // The footprint waits for approval, so a plan that rests on it can never be final; nor can a plan with an open alarm.
  const open = alarms.some((a) => a.level === 'ALARM') || plan.refusals.length > 0;
  plan.finality = plan.rows.length > 0 && !open && pallet.footprintStatus === 'APPROVED' ? 'FINAL' : 'PROVISIONAL';
  return plan;
}

function specFromRule(rule: PackingRule, pieceLengthM: number | null): RowSpec {
  const item = rule.item;
  return {
    packingKind: rule.packingKind,
    coilType: rule.coilType ?? item?.itemType ?? null,
    code: rule.packingKind === 'DRUM' ? rule.drumCode ?? '' : item?.code ?? '',
    label: rule.packingKind === 'DRUM' ? `Drum ${rule.drumCode ?? ''}`.trim() : item?.label ?? '',
    pieceLengthM,
    pieces: null,
    piecesPerPallet: rule.piecesPerPallet,
    item,
  };
}

/** The automatic distribution for a line whose Packing toggle is on. */
export function distributePacking(
  line: PackingLineInput,
  rules: readonly PackingRule[],
  pallet: PalletSettingView,
  at: Date = new Date()
): PackingPlan {
  const match = matchPackingRules(rules, line.cable, at);
  const alarms = [...match.alarms];
  const plan = emptyPlan('AUTO', alarms);
  plan.allowedDrumCodes = [...new Set(match.rules.filter((r) => r.packingKind === 'DRUM' && r.drumCode).map((r) => r.drumCode as string))];
  const coilRules = match.rules.filter((r) => r.packingKind === 'COIL' && r.item && positive(r.pieceLengthM));
  if (match.rules.length === 0) return plan;
  if (coilRules.length === 0) return plan; // only drum rules matched: the drum suggestion uses allowedDrumCodes
  if (!positive(line.cuttingLengthM)) {
    pushUnique(alarms, packingAlarm(PACKING_ALARM.NO_CUTTING_LENGTH));
    return plan;
  }
  const cut = line.cuttingLengthM;
  let chosen = coilRules.find((r) => Math.abs((r.pieceLengthM as number) - cut) < 1e-7);
  if (!chosen) {
    const fitting = coilRules.filter((r) => divides(cut, r.pieceLengthM as number));
    if (fitting.length) {
      const longest = Math.max(...fitting.map((r) => r.pieceLengthM as number));
      chosen = fitting.find((r) => (r.pieceLengthM as number) === longest);
    }
  }
  if (!chosen) {
    pushUnique(alarms, packingAlarm(PACKING_ALARM.NO_PIECE_LENGTH));
    return plan;
  }
  plan.rows.push(buildRow(specFromRule(chosen, chosen.pieceLengthM), line.totalLengthM, pallet, alarms));
  return finishPlan(plan, line, pallet);
}

/**
 * The plan for packing the engineer chose by hand. A COIL row takes its pieces per pallet from a listed rule for the
 * same item and piece length when one exists (never invented); without one pallets are not counted and an alarm says so.
 */
export function manualPackingPlan(
  line: PackingLineInput,
  chosen: readonly ManualPackingRowInput[],
  catalog: { rules: readonly PackingRule[]; items: ReadonlyArray<NonNullable<PackingRule['item']>> },
  pallet: PalletSettingView,
  at: Date = new Date()
): PackingPlan {
  const alarms: PackingAlarm[] = [];
  const plan = emptyPlan('MANUAL', alarms);
  // Pieces per pallet are listed per cable size: only the rules of THIS cable are read, never another size's count for the same spool.
  const cableRules = matchPackingRules(catalog.rules, line.cable, at).rules;
  // With more than one row the engineer says how many pieces each coil row has; only a single coil row may take the whole length.
  const wholeLengthFor = chosen.length === 1 ? line.totalLengthM : null;
  for (const input of chosen) {
    if (input.packingKind === 'DRUM') {
      plan.rows.push({
        packingKind: 'DRUM',
        coilType: null,
        code: input.code,
        label: input.label || `Drum ${input.code}`,
        pieceLengthM: input.pieceLengthM ?? null,
        pieces: input.pieces ?? null,
        lastPieceLengthM: null,
        piecesPerPallet: null,
        pallets: null,
        fullPallets: null,
        lastPalletPieces: null,
        piecesPerLayer: null,
        loadedHeightFullMm: null,
        loadedHeightLastMm: null,
        itemEmptyWeightKg: null,
      });
      continue;
    }
    const item = catalog.items.find((i) => i.code === input.code) ?? null;
    const pieceLength = positive(input.pieceLengthM) ? input.pieceLengthM : positive(line.cuttingLengthM) ? line.cuttingLengthM : null;
    const listed = cableRules.find(
      (r) => r.packingKind === 'COIL' && r.item?.code === input.code && positive(r.piecesPerPallet) && pieceLength !== null && r.pieceLengthM === pieceLength
    );
    plan.rows.push(
      buildRow(
        {
          packingKind: 'COIL',
          coilType: item?.itemType ?? input.coilType ?? null,
          code: input.code,
          label: item?.label ?? input.label ?? input.code,
          pieceLengthM: pieceLength,
          pieces: positive(input.pieces) ? input.pieces : null,
          piecesPerPallet: listed?.piecesPerPallet ?? null,
          item,
        },
        wholeLengthFor,
        pallet,
        alarms
      )
    );
  }
  // What the rows cover (coils and drums that say their pieces and length) against the ordered length. A list with a coil row
  // that does not add up to the order, drums included, is a notice; the order itself is never changed.
  const covered = plan.rows
    .filter((r) => r.pieces !== null && r.pieceLengthM !== null)
    .reduce((s, r) => s + (r.pieces as number) * (r.pieceLengthM as number), 0);
  const hasCoil = plan.rows.some((r) => r.packingKind === 'COIL');
  if (hasCoil && positive(line.totalLengthM) && Math.abs(covered - line.totalLengthM) > 1e-6) {
    pushUnique(alarms, packingAlarm(PACKING_ALARM.LENGTH_DIFFERS));
  }
  return finishPlan(plan, line, pallet);
}
