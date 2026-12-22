import type { CertifiedStudySummary } from '../energyaCertifiedContainerStudyEngine';
import type { ContainerTypeCode } from '../stackingSafety/safetyTypes';
import type { StudyPlan, StudyPlans } from './containerPlanBuilder';
import { planMixWords } from './containerPlanRecord';
import { isRecommendedArrangement } from './recommendedChoice';
import type { Arrangement, ContainerSpecs, LoadUnit, PairEvaluation, PlanState, StackVerdict, StuffingMode } from './containerStudyTypes';
import { stackingOutlook, type DrumStackingOutlook } from './stackingOutlook';
import { STACKING_BASIS_NOTE } from './stackingCalculation';

/**
 * R13-8A: what the server sends the Technical Office screen to show the container study (pure mapping). The screen renders it and
 * decides nothing: the state, the stacking answers and the missing data are the server's.
 */

export interface StudyUnitView {
  id: string;
  kind: LoadUnit['kind'];
  code: string;
  label: string;
  lineNumber: number;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  grossWeightKg: number | null;
  lagged: boolean;
  missing: string[];
}

export interface StudyPairView {
  lowerId: string;
  upperId: string;
  lowerLabel: string;
  upperLabel: string;
  result: StackVerdict;
  reasons: string[];
  missing: string[];
}

export interface StudyContainerView {
  index: number;
  typeCode: ContainerTypeCode;
  drums: number;
  pallets: number;
  layers: 1 | 2;
  weightKg: number | null;
  payloadKg: number | null;
  weightLoadPct: number | null;
  lengthLoadPct: number | null;
}

export interface StudyPlanView {
  key: string;
  label: string;
  mixed: boolean;
  stacked: boolean;
  state: PlanState;
  containerCount: number;
  mix: string;
  containers: StudyContainerView[];
  pairs: StudyPairView[];
  /** The stacking answer of each drum of the plan (CAN STACK, CANNOT STACK, NOT CHECKED), calculated from size and weight. */
  unitStacking: DrumStackingOutlook[];
  missingData: string[];
  arrangement: Arrangement;
  /** The engine's result for the 3D scene: drums only (pallets are listed in the tables). */
  summary: CertifiedStudySummary;
  needsStackingConfirmation: boolean;
}

export interface StudyOptionView {
  key: string;
  label: string;
  mixed: boolean;
  recommended: boolean;
  /** True when saving this plan (or its stacked variant) needs the engineer's reason: it is not the recommended plan. Decided by the server. */
  rationaleRequired: boolean;
  plan: StudyPlanView;
  stacked: StudyPlanView | null;
}

export interface SavedPlanView {
  /** LEGACY: a plan saved before this step ("Legacy plan, not verified"). */
  kind: 'VERIFIED' | 'LEGACY';
  state: PlanState | null;
  mix: string;
  containers: number;
  savedAt: string;
  savedBy: string | null;
  /** The drums or cables changed after it was saved. */
  stale: boolean;
  isRecommended: boolean | null;
  rationale: string | null;
  missingData: string[];
  stacking: { confirmedBy: string; confirmedAt: string; notChecked: string[] } | null;
  arrangement: Arrangement | null;
}

export interface PlanHistoryItem {
  at: string;
  by: string | null;
  state: PlanState | null;
  mix: string;
  stacked: boolean;
  message: string | null;
}

export interface ContainerStudyView {
  inquiryId: string;
  stuffing: StuffingMode;
  units: StudyUnitView[];
  linesWithoutDrums: number[];
  linesWithoutWeight: number[];
  /** Things that keep every plan PRELIMINARY and belong to no single drum (spools that could not be counted into pallets). */
  notes: string[];
  options: StudyOptionView[];
  recommendedKey: string | null;
  unavailable: StudyPlans['unavailable'];
  rejected: StudyPlans['rejected'];
  saved: SavedPlanView | null;
  history: PlanHistoryItem[];
  canEdit: boolean;
  stackingBasisNote: string;
}

const sceneSummary = (summary: CertifiedStudySummary, palletIds: ReadonlySet<string>): CertifiedStudySummary => ({
  ...summary,
  containers: summary.containers.map((c) => {
    const keep = <T extends { drumId: string }>(a: T[]) => a.filter((d) => !palletIds.has(d.drumId));
    return {
      ...c,
      placedDrums: keep(c.placedDrums),
      secondLayerDrums: keep(c.secondLayerDrums),
      rows: c.rows.map((r) => ({ ...r, drums: keep(r.drums) })),
      drumCount: keep(c.placedDrums).length,
    };
  }),
});

const pairView = (p: PairEvaluation, byId: Map<string, LoadUnit>): StudyPairView => ({
  lowerId: p.lowerId,
  upperId: p.upperId,
  lowerLabel: `${byId.get(p.lowerId)?.label ?? p.lowerId} (line ${byId.get(p.lowerId)?.lineNumber ?? '?'})`,
  upperLabel: `${byId.get(p.upperId)?.label ?? p.upperId} (line ${byId.get(p.upperId)?.lineNumber ?? '?'})`,
  result: p.result,
  reasons: p.reasons,
  missing: p.missing,
});

export function planView(plan: StudyPlan, units: readonly LoadUnit[], stacked: boolean, extraMissing: readonly string[], specs: ContainerSpecs, at: Date = new Date()): StudyPlanView {
  const byId = new Map(units.map((u) => [u.id, u]));
  const palletIds = new Set(units.filter((u) => u.kind === 'PALLET').map((u) => u.id));
  const ev = plan.evaluation;
  const missingData = [...new Set([...ev.missingData, ...extraMissing])];
  return {
    key: plan.key,
    label: plan.label,
    mixed: plan.mixed,
    stacked,
    // A plan with a note that no single unit carries (spools not counted into pallets) is PRELIMINARY too.
    state: ev.state === 'FINAL' && extraMissing.length > 0 ? 'PRELIMINARY' : (ev.state as PlanState),
    containerCount: plan.arrangement.containers.length,
    mix: planMixWords(plan.arrangement.containers),
    containers: plan.arrangement.containers.map((c, i) => {
      const e = ev.containers[i];
      return {
        index: i + 1,
        typeCode: c.typeCode,
        drums: c.units.filter((u) => byId.get(u.unitId)?.kind === 'DRUM').length,
        pallets: c.units.filter((u) => byId.get(u.unitId)?.kind === 'PALLET').length,
        layers: c.units.some((u) => u.layer === 2) ? 2 : 1,
        weightKg: e?.weightKg ?? null,
        payloadKg: e?.payloadKg ?? null,
        weightLoadPct: e?.weightLoadPct ?? null,
        lengthLoadPct: e?.lengthLoadPct ?? null,
      };
    }),
    pairs: ev.pairs.map((p) => pairView(p, byId)),
    unitStacking: stackingOutlook(plan.arrangement, units, specs, at),
    missingData,
    arrangement: plan.arrangement,
    summary: sceneSummary(plan.summary, palletIds),
    needsStackingConfirmation: stacked && ev.pairs.length > 0,
  };
}

export function unitView(u: LoadUnit): StudyUnitView {
  return { id: u.id, kind: u.kind, code: u.code, label: u.label, lineNumber: u.lineNumber, lengthMm: u.lengthMm, widthMm: u.widthMm, heightMm: u.heightMm, grossWeightKg: u.grossWeightKg, lagged: u.lagged, missing: u.missing };
}

export function optionViews(plans: StudyPlans, units: readonly LoadUnit[], extraMissing: readonly string[], specs: ContainerSpecs): StudyOptionView[] {
  return plans.plans.map((p) => ({
    key: p.key,
    label: p.label,
    mixed: p.mixed,
    recommended: p.key === plans.recommendedKey,
    rationaleRequired: !isRecommendedArrangement(p.arrangement, plans.plans.find((x) => x.key === plans.recommendedKey) ?? null),
    plan: planView(p, units, false, extraMissing, specs),
    stacked: p.stacked ? planView(p.stacked, units, true, extraMissing, specs) : null,
  }));
}

export { STACKING_BASIS_NOTE };
