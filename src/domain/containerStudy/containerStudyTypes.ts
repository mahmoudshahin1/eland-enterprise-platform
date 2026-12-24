import type { ContainerSafetyVersionView, ContainerTypeCode, DrumSafetyVersionView } from '../stackingSafety/safetyTypes';

/**
 * R13-8A: the vocabulary of the Technical Office container study (pure).
 *
 * A plan puts LOAD UNITS (drums and pallets) into containers of the four types. Drums stand on their flange edge, so along the
 * container a drum takes its flange diameter, across it its outer width, and a layer is as high as the flange is wide. A unit
 * carries only values that really are known: what nobody entered is null and is listed as missing data, never guessed.
 */

export type LoadUnitKind = 'DRUM' | 'PALLET';
export type StackVerdict = 'CAN_STACK' | 'CANNOT_STACK' | 'NOT_CHECKED';
export type PlanState = 'PRELIMINARY' | 'FINAL';
export type StuffingMode = 'Rolling' | 'Forklifting';

export interface LoadUnit {
  /** Stable, built from the cable line, the drum row (or pallet row) and the piece number: the same on every read. */
  id: string;
  kind: LoadUnitKind;
  /** The drum code, or the packing code of the pallet's spools or coils. */
  code: string;
  label: string;
  lineId: string;
  lineNumber: number;
  /** Along the container: the drum's flange diameter, the pallet's footprint length. */
  lengthMm: number | null;
  /** Across the container: the drum's outer width, the pallet's footprint width. */
  widthMm: number | null;
  /** The unit's own height: the drum's flange diameter, the pallet's load height (layers + pallet when known). */
  heightMm: number | null;
  /** With its cable on it, in kg. */
  grossWeightKg: number | null;
  lagged: boolean;
  /** What is not known about this unit. Anything here keeps a plan PRELIMINARY (and a stacking check NOT CHECKED). */
  missing: string[];
  /** The size and weight the packing engine uses when a value above is null (standard drum sizes): never used for a check. */
  fallback: { lengthMm: number; widthMm: number; heightMm: number; grossWeightKg: number } | null;
  /** Drums only: the drum's verified manufacturer data, when someone entered it (it can only make stacking stricter). */
  safetyVersions?: readonly DrumSafetyVersionView[];
  /** What the 3D view and the tables show about the cable on the drum. */
  display?: { cableDesc?: string; cableCode?: string; cuttingLengthM?: number };
}

/** The container's verified inside values; each is null when the active version does not give it. */
export interface ContainerDims {
  typeCode: ContainerTypeCode;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  payloadKg: number | null;
  /** The reasons the type cannot be planned (a value the engine needs is missing); empty = plannable. */
  unplannable: string[];
}

export interface ContainerSpecs {
  versions: Record<ContainerTypeCode, readonly ContainerSafetyVersionView[]>;
}

export interface ArrangedUnit {
  unitId: string;
  layer: 1 | 2;
  /** Layer 2 only: the layer-1 drum this one stands on. */
  onUnitId?: string;
  /**
   * R13-8B, a layout placed by hand: the unit's centre along the container from the front bulkhead (xMm) and across it from the port
   * side (yMm), in mm (the certified engine's own axes). Layer 1 only: a unit on layer 2 stands over the drum under it. A container
   * either has a position for every unit on its floor or for none (the engine then lays it out by its packing rule).
   */
  xMm?: number;
  yMm?: number;
  /** Pallets only: the footprint turned 90 degrees (a drum stands on its flange edge, axis across the container, and is not turned). */
  rotated?: boolean;
}

export interface ArrangedContainer {
  typeCode: ContainerTypeCode;
  units: ArrangedUnit[];
}

export interface Arrangement {
  containers: ArrangedContainer[];
  stuffing: StuffingMode;
}

export interface PairEvaluation {
  lowerId: string;
  upperId: string;
  result: StackVerdict;
  reasons: string[];
  missing: string[];
}

export type CheckVerdictWord = 'PASS' | 'FAIL' | 'UNKNOWN';

export interface ContainerEvaluation {
  index: number;
  typeCode: ContainerTypeCode;
  unitCount: number;
  weightKg: number | null;
  payloadKg: number | null;
  /** Share of the payload / of the usable length used, in %, when known. */
  weightLoadPct: number | null;
  lengthLoadPct: number | null;
  fits: boolean;
  load: { result: CheckVerdictWord; violations: string[]; missing: string[] };
}

export interface PlanEvaluation {
  /** INVALID: a hard limit is exceeded (or the arrangement is not a real arrangement); it cannot be saved. */
  state: PlanState | 'INVALID';
  violations: string[];
  missingData: string[];
  containers: ContainerEvaluation[];
  pairs: PairEvaluation[];
}
