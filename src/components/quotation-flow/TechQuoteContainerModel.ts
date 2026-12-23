/**
 * The Technical Office container study, worked out in the browser the Eland (VIP) way: the drums of every
 * cable go into the fixed container sizes (20' and 40' boxes) with the certified container engine, one
 * plan per container type. The best type is the one needing the fewest containers, then the fuller one.
 * No freight or prices here: the Technical Office does not see them. No React here.
 */
import { drumRowKey } from '../../domain/lagging/laggingChoice';
import {
  calculateCertifiedContainerStudy,
  resolveDrumMasterPhysicalDimensions,
  type CertifiedDrumInput,
  type CertifiedStudySummary,
  type StuffingMethod,
} from '../../domain/energyaCertifiedContainerStudyEngine';
import { CONTAINER_SPECS, type ContainerType } from '../customer/vipCableCatalogData';
import type { TechnicalContainerPlan, TechnicalContainerStudyStamp, TechnicalDrumInfo, TechnicalLine } from '../../services/quotationFlowApiService';

export const CONTAINER_TYPES: ContainerType[] = ['20STD', '40STD', '40HQ', '40OT'];

type PlanLine = Pick<TechnicalLine, 'lineNumber' | 'drumSchedule' | 'weightKgPerKm' | 'engineering' | 'description' | 'materialNumber' | 'itemCode' | 'lagging'>;

const num = (v: unknown): number => {
  if (v === null || v === undefined || v === '') return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

export interface ContainerDrum extends CertifiedDrumInput {
  lineNumber: number;
  /** True when the drum's size or empty weight is not in the Drum Master (taken from the standard sizes). */
  sizeEstimated: boolean;
  /** Cable on one drum (kg); null when the cable has no weight. */
  cableKg: number | null;
}

export interface ContainerStudyInputs {
  drums: ContainerDrum[];
  /** Lines with no drums yet (left out of the plan). */
  linesWithoutDrums: number[];
  /** Lines whose cable has no weight (their drums count the empty drum only). */
  linesWithoutWeight: number[];
}

/** Every drum row of every cable, with its size and gross weight (empty drum + cable on it). */
export function containerStudyInputs(lines: PlanLine[], drumInfo: Record<string, TechnicalDrumInfo> | undefined): ContainerStudyInputs {
  const drums: ContainerDrum[] = [];
  const linesWithoutDrums: number[] = [];
  const linesWithoutWeight = new Set<number>();
  for (const line of lines) {
    const rows = (line.drumSchedule?.rows ?? []).filter((r) => Math.floor(num(r.noOfDrums)) > 0 && num(r.cuttingLengthM) > 0);
    if (rows.length === 0) {
      linesWithoutDrums.push(line.lineNumber);
      continue;
    }
    const kgPerKm = num(line.engineering?.weightKgPerKm ?? line.weightKgPerKm);
    if (!(kgPerKm > 0)) linesWithoutWeight.add(line.lineNumber);
    for (const r of rows) {
      const cut = num(r.cuttingLengthM);
      const info = drumInfo?.[r.drumCode];
      // R13-7B: a lagged drum is heavier and bigger; the server resolved which values to use.
      const lag = line.lagging?.rows.find((x) => x.key === drumRowKey(r.drumCode, cut));
      const standard = resolveDrumMasterPhysicalDimensions(r.drumCode, cut, kgPerKm > 0 ? kgPerKm : 0);
      const flange = num(lag?.lagged ? lag.outerDiameterMm : info?.flangeMm);
      const width = num(lag?.lagged ? lag.outerWidthMm : info?.widthMm);
      const empty = num(lag?.lagged ? lag.emptyWeightKg : info?.emptyWeightKg);
      const cableKg = kgPerKm > 0 ? Math.round((cut / 1000) * kgPerKm) : null;
      const tare = empty > 0 ? empty : standard.tareWeightKg;
      drums.push({
        lineNumber: line.lineNumber,
        drumCode: r.drumCode,
        flangeMm: flange > 0 ? flange : standard.flangeMm,
        widthMm: width > 0 ? width : standard.widthMm,
        grossWeightKg: Math.round(tare + (cableKg ?? 0)),
        quantity: Math.floor(num(r.noOfDrums)),
        cuttingLengthM: cut,
        cableDesc: line.description ?? undefined,
        cableCode: line.materialNumber ?? line.itemCode ?? undefined,
        sizeEstimated: !(flange > 0 && width > 0 && empty > 0),
        cableKg,
      });
    }
  }
  return { drums, linesWithoutDrums, linesWithoutWeight: [...linesWithoutWeight] };
}

export interface ContainerTypePlan {
  type: ContainerType;
  summary: CertifiedStudySummary;
  containers: number;
  /** Average weight and length load of the containers, in %. */
  weightLoadPercent: number;
  lengthLoadPercent: number;
}

/** One plan per container type: every container of the plan is that type. */
export function containerTypePlans(drums: CertifiedDrumInput[], stuffing: StuffingMethod): ContainerTypePlan[] {
  return CONTAINER_TYPES.map((type) => {
    const payload = Math.min(26000, CONTAINER_SPECS[type].maxPayloadKg);
    const summary = calculateCertifiedContainerStudy(drums, stuffing, payload, type);
    const own = summary.containers.filter((c) => c.typeCodeKey === type);
    const avg = (pick: (c: (typeof own)[number]) => number) => (own.length ? Math.round(own.reduce((s, c) => s + pick(c), 0) / own.length) : 0);
    return { type, summary, containers: own.length, weightLoadPercent: avg((c) => c.cwlePercent), lengthLoadPercent: avg((c) => c.cllePercent) };
  });
}

/** The best type: fewest containers, then the fuller ones, then the smaller box. */
export function bestContainerType(plans: ContainerTypePlan[]): ContainerType | null {
  const usable = plans.filter((p) => p.containers > 0);
  if (usable.length === 0) return null;
  return [...usable].sort(
    (a, b) =>
      a.containers - b.containers ||
      b.weightLoadPercent + b.lengthLoadPercent - (a.weightLoadPercent + a.lengthLoadPercent) ||
      CONTAINER_TYPES.indexOf(a.type) - CONTAINER_TYPES.indexOf(b.type)
  )[0].type;
}

export interface ContainerStudyTotals {
  drums: number;
  cableLengthM: number;
  /** Cable only (no drums); null when a cable has no weight. */
  netWeightKg: number | null;
  /** Cable and empty drums. */
  grossWeightKg: number;
  /** Space the drums take: flange × flange × width, in m³. */
  drumVolumeM3: number;
}

export function containerStudyTotals(drums: ContainerDrum[]): ContainerStudyTotals {
  let count = 0;
  let length = 0;
  let net = 0;
  let netKnown = true;
  let gross = 0;
  let volume = 0;
  for (const d of drums) {
    count += d.quantity;
    length += d.quantity * (d.cuttingLengthM ?? 0);
    if (d.cableKg == null) netKnown = false;
    else net += d.quantity * d.cableKg;
    gross += d.quantity * d.grossWeightKg;
    volume += d.quantity * (d.flangeMm / 1000) * (d.flangeMm / 1000) * (d.widthMm / 1000);
  }
  return {
    drums: count,
    cableLengthM: Math.round(length * 100) / 100,
    netWeightKg: netKnown ? Math.round(net) : null,
    grossWeightKg: Math.round(gross),
    drumVolumeM3: Math.round(volume * 100) / 100,
  };
}

/**
 * Whether the plan on screen should be recorded: only when nothing is recorded yet, the recorded plan is
 * out of date (the drums or cables changed), or the type, count or the engineer's choice differ from it.
 * Showing the study again on an unchanged quotation records nothing (no new activity entry).
 */
export function containerPlanNeedsRecording(
  stamp: TechnicalContainerStudyStamp | null | undefined,
  next: TechnicalContainerPlan
): boolean {
  const saved = stamp?.plan;
  if (!stamp || !saved || stamp.stale) return true;
  return saved.containerTypeCode !== next.containerTypeCode || saved.containers !== next.containers || Boolean(saved.selected) !== next.selected;
}
