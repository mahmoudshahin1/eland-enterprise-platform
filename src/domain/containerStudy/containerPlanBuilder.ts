import type { CertifiedStudySummary, PlacedDrumPosition } from '../energyaCertifiedContainerStudyEngine';
import { CONTAINER_TYPE_CODES, type ContainerTypeCode } from '../stackingSafety/safetyTypes';
import { allContainerDims, isPlannable } from './containerDims';
import { evaluateArrangement } from './containerPlanEvaluation';
import type { Arrangement, ContainerDims, ContainerSpecs, LoadUnit, PlanEvaluation, StuffingMode } from './containerStudyTypes';
import { engineItemOf, packItems } from './engineAdapter';
import { pairRuleViolations } from './stackingCalculation';

/**
 * R13-8A: the plans the system proposes for a set of load units (pure).
 *
 *   - the RECOMMENDED plan and its alternatives: the certified engine's own mixed plan (each container is labelled with the type it
 *     needs) and one plan for each container type that can be planned, all on one layer; the recommended one is the valid plan
 *     with the fewest containers, then the fuller one, then the mixed one, then the smaller box;
 *   - for each, a STACKED variant when drums can go two high by calculation (CAN STACK or NOT CHECKED, never CANNOT STACK). It
 *     is only a proposal: it is used after the engineer confirms it by name.
 * A type whose verified specification is incomplete is not planned; the reason is listed. Nothing is borrowed from another type.
 */

export interface StudyPlan {
  /** RECOMMENDED-MIXED or SINGLE-<type>. */
  key: string;
  label: string;
  mixed: boolean;
  arrangement: Arrangement;
  /** The engine's result for the 3D scene (pallets are in it as boxes of their footprint; the screen decides what to draw). */
  summary: CertifiedStudySummary;
  evaluation: PlanEvaluation;
  stacked: StudyPlan | null;
}

export interface StudyPlans {
  plans: StudyPlan[];
  recommendedKey: string | null;
  /** Types that cannot be planned, with the reason. */
  unavailable: Array<{ typeCode: ContainerTypeCode; reasons: string[] }>;
  /** Plans the engine made that break a hard limit (listed so the engineer sees why they are not offered). */
  rejected: Array<{ key: string; label: string; violations: string[] }>;
}

const known = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

/** Which drum stands on which, proposed before any container exists (the container-independent part of the pair rule). */
export function proposeStacks(units: readonly LoadUnit[], minInternalHeightMm: number | null): Array<{ lowerId: string; upperId: string }> {
  const drums = units
    .filter((u) => u.kind === 'DRUM')
    .map((u) => ({ u, flange: u.lengthMm ?? u.fallback?.lengthMm ?? 0, kg: u.grossWeightKg ?? u.fallback?.grossWeightKg ?? 0 }))
    .sort((a, b) => b.flange - a.flange || b.kg - a.kg || a.u.id.localeCompare(b.u.id));
  const used = new Set<string>();
  const out: Array<{ lowerId: string; upperId: string }> = [];
  for (let i = 0; i < drums.length; i++) {
    const lower = drums[i].u;
    if (used.has(lower.id)) continue;
    for (let j = i + 1; j < drums.length; j++) {
      const upper = drums[j].u;
      if (used.has(upper.id) || pairRuleViolations(lower, upper).length) continue;
      if (minInternalHeightMm !== null && known(lower.heightMm) && known(upper.heightMm) && lower.heightMm + upper.heightMm > minInternalHeightMm) continue;
      used.add(lower.id);
      used.add(upper.id);
      out.push({ lowerId: lower.id, upperId: upper.id });
      break;
    }
  }
  return out;
}

/** The engine's result with each upper drum placed on its lower one (same row, same line, second layer). */
function attachStackedDrums(summary: CertifiedStudySummary, stacks: Array<{ lowerId: string; upperId: string }>, byId: Map<string, LoadUnit>): void {
  const upperOf = new Map(stacks.map((s) => [s.lowerId, s.upperId]));
  for (const c of summary.containers) {
    for (const lower of [...c.placedDrums]) {
      const upperId = upperOf.get(lower.drumId);
      const upper = upperId ? byId.get(upperId) : undefined;
      if (!upper) continue;
      const item = engineItemOf(upper);
      const ownLowerKg = (byId.get(lower.drumId)?.grossWeightKg ?? byId.get(lower.drumId)?.fallback?.grossWeightKg ?? lower.grossWeightKg) as number;
      lower.grossWeightKg = ownLowerKg;
      const placed: PlacedDrumPosition = {
        drumId: upper.id,
        drumCode: upper.code,
        flangeMm: item.flangeMm,
        widthMm: item.widthMm,
        grossWeightKg: item.grossWeightKg,
        cuttingLengthM: item.cuttingLengthM,
        cableDesc: item.cableDesc,
        cableCode: item.cableCode,
        rowIdx: lower.rowIdx,
        lineIdx: lower.lineIdx,
        xMm: lower.xMm,
        yMm: lower.yMm,
        diameterMm: item.flangeMm,
        widthAcrossMm: item.widthMm,
        isSecondLayer: true,
      };
      c.secondLayerDrums.push(placed);
      c.placedDrums.push(placed);
      c.drumCount += 1;
    }
  }
}

function arrangementOf(summary: CertifiedStudySummary, stacks: Array<{ lowerId: string; upperId: string }>, stuffing: StuffingMode): Arrangement {
  const lowerOf = new Map(stacks.map((s) => [s.upperId, s.lowerId]));
  return {
    stuffing,
    containers: summary.containers.map((c) => ({
      typeCode: c.typeCodeKey,
      units: c.placedDrums.map((d) => (d.isSecondLayer ? { unitId: d.drumId, layer: 2 as const, onUnitId: lowerOf.get(d.drumId) } : { unitId: d.drumId, layer: 1 as const })),
    })),
  };
}

function build(
  key: string,
  label: string,
  mixed: boolean,
  units: readonly LoadUnit[],
  specs: ContainerSpecs,
  dims: Record<ContainerTypeCode, ContainerDims>,
  stuffing: StuffingMode,
  forced: ContainerTypeCode | undefined,
  stacks: Array<{ lowerId: string; upperId: string }>,
  at: Date
): StudyPlan {
  const byId = new Map(units.map((u) => [u.id, u]));
  const uppers = new Set(stacks.map((s) => s.upperId));
  const extra = new Map(stacks.map((s) => [s.lowerId, byId.get(s.upperId)]));
  const items = units.filter((u) => !uppers.has(u.id)).map((u) => engineItemOf(u, extra.get(u.id)?.grossWeightKg ?? extra.get(u.id)?.fallback?.grossWeightKg ?? 0));
  const summary = packItems(items, stuffing, dims, forced);
  attachStackedDrums(summary, stacks, byId);
  const arrangement = arrangementOf(summary, stacks, stuffing);
  const evaluation = evaluateArrangement(arrangement, units, specs, { at, stackingConfirmed: stacks.length > 0 });
  return { key, label, mixed, arrangement, summary, evaluation, stacked: null };
}

/** The stacked variant: pairs the calculation does not forbid; a pair that turns out CANNOT STACK in its container is dropped and the plan made again. */
function stackedVariant(base: StudyPlan, units: readonly LoadUnit[], specs: ContainerSpecs, dims: Record<ContainerTypeCode, ContainerDims>, stuffing: StuffingMode, forced: ContainerTypeCode | undefined, minHeight: number | null, at: Date): StudyPlan | null {
  let stacks = proposeStacks(units, minHeight);
  for (let attempt = 0; attempt < 4 && stacks.length > 0; attempt++) {
    const plan = build(`${base.key}+STACKED`, `${base.label}, drums stacked two high`, base.mixed, units, specs, dims, stuffing, forced, stacks, at);
    const refused = new Set(plan.evaluation.pairs.filter((p) => p.result === 'CANNOT_STACK').map((p) => `${p.lowerId}>${p.upperId}`));
    if (refused.size === 0) return plan.evaluation.state === 'INVALID' ? null : plan;
    stacks = stacks.filter((s) => !refused.has(`${s.lowerId}>${s.upperId}`));
  }
  return null;
}

const avgLoad = (p: StudyPlan) => {
  const cs = p.evaluation.containers;
  if (!cs.length) return 0;
  return cs.reduce((s, c) => s + (c.weightLoadPct ?? 0) + (c.lengthLoadPct ?? 0), 0) / cs.length;
};

export function buildStudyPlans(units: readonly LoadUnit[], specs: ContainerSpecs, stuffing: StuffingMode, at: Date = new Date()): StudyPlans {
  const dims = allContainerDims(specs.versions, at);
  const unavailable = CONTAINER_TYPE_CODES.filter((t) => !isPlannable(dims[t])).map((typeCode) => ({ typeCode, reasons: dims[typeCode].unplannable }));
  const plannable = CONTAINER_TYPE_CODES.filter((t) => isPlannable(dims[t]));
  if (units.length === 0 || plannable.length === 0) return { plans: [], recommendedKey: null, unavailable, rejected: [] };
  const minHeight = plannable.map((t) => dims[t].heightMm).filter(known).reduce<number | null>((m, h) => (m === null ? h : Math.min(m, h)), null);

  const candidates: StudyPlan[] = [];
  // The engine's own mixed plan needs the 40' box to measure its rows against.
  if (isPlannable(dims['40STD'])) {
    candidates.push(build('RECOMMENDED-MIXED', 'Mixed container types (the study’s own plan)', true, units, specs, dims, stuffing, undefined, [], at));
  }
  for (const t of plannable) candidates.push(build(`SINGLE-${t}`, `All ${t}`, false, units, specs, dims, stuffing, t, [], at));

  const rejected = candidates.filter((p) => p.evaluation.state === 'INVALID').map((p) => ({ key: p.key, label: p.label, violations: p.evaluation.violations }));
  const valid = candidates.filter((p) => p.evaluation.state !== 'INVALID');
  const typeRank = (p: StudyPlan) => (p.mixed ? -1 : CONTAINER_TYPE_CODES.indexOf(p.key.replace('SINGLE-', '') as ContainerTypeCode));
  valid.sort((a, b) => a.arrangement.containers.length - b.arrangement.containers.length || avgLoad(b) - avgLoad(a) || typeRank(a) - typeRank(b));
  for (const p of valid) {
    const forced = p.mixed ? undefined : (p.key.replace('SINGLE-', '') as ContainerTypeCode);
    p.stacked = stackedVariant(p, units, specs, dims, stuffing, forced, minHeight, at);
  }
  return { plans: valid, recommendedKey: valid[0]?.key ?? null, unavailable, rejected };
}
