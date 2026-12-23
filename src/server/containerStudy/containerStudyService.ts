import { buildStudyPlans, type StudyPlan } from '../../domain/containerStudy/containerPlanBuilder';
import { checkArrangementMove, isManualLayout } from '../../domain/containerStudy/arrangementMoves';
import { evaluateArrangement } from '../../domain/containerStudy/containerPlanEvaluation';
import { isRecommendedArrangement } from '../../domain/containerStudy/recommendedChoice';
import { CONTAINER_PLAN_VERSION, planMixWords, summaryPlanOf, type ContainerPlanRecord } from '../../domain/containerStudy/containerPlanRecord';
import type { Arrangement, ArrangedContainer, ArrangedUnit, StuffingMode } from '../../domain/containerStudy/containerStudyTypes';
import {
  containerFloorsView,
  evaluationContainers,
  evaluationPairs,
  optionViews,
  STACKING_BASIS_NOTE,
  unitView,
  type ArrangementCheckView,
  type ContainerStudyView,
  type PlanHistoryItem,
  type SavedPlanView,
} from '../../domain/containerStudy/containerStudyView';
import { CONTAINER_TYPE_CODES, type ContainerTypeCode } from '../../domain/stackingSafety/safetyTypes';
import type { RequestActor } from '../auth';
import { liveHub } from '../live/liveHub';
import { prismaOrThrow, QuotationFlowError } from '../quotationFlowService';
import { englishText, loadWritableInquiry, recordTechnicalActivity, requireContentViewer, requireEngineer } from '../quotationFlowTechnicalRepository';
import { CONTAINER_STUDY_STAMP_KEY, readContainerStudyStamp, stampIsStale, type ContainerStudyStamp } from '../technicalContainerStamp';
import { loadContainerStudyInputs, type ContainerStudyInputs } from './containerStudyLoader';
import { cachedStudyPlans } from './studyPlanCache';

/**
 * R13-8A: the Technical Office container study, on the server.
 *
 * GET works the study out from the quotation's own data (drums, lagging, pallets, container specifications, manufacturer data):
 * the recommended plan, the alternatives, their stacked variants, each with its state (PRELIMINARY or FINAL) and what is missing.
 * PUT saves an arrangement. The browser is not trusted: the server works the same checks again on its own data, derives the
 * state itself (a request for FINAL that the data does not support is refused with the missing data listed), refuses a stacked
 * arrangement the engineer did not confirm and any pair that CANNOT STACK, needs a rationale for a plan that is not the
 * recommended one, and keeps every save in the quotation's history. Only the engineer who holds the quotation, or a Technical
 * Office manager, saves.
 */

export const PLAN_AUDIT_ENTITY = 'QuotationContainerPlan';
export const PLAN_AUDIT_ACTION = 'CONTAINER_PLAN_SAVED';

const fail = (message: string, details?: Record<string, unknown>): never => {
  throw new QuotationFlowError(message, 'VALIDATION_FAILED', details);
};

const stuffingOf = (raw: unknown): StuffingMode => (raw === 'Forklifting' ? 'Forklifting' : 'Rolling');

function typeCounts(containers: ReadonlyArray<{ typeCode: ContainerTypeCode }>): string {
  return planMixWords(containers);
}

function savedView(stamp: ContainerStudyStamp | null, fingerprint: string, inputsHash: string): SavedPlanView | null {
  if (!stamp) return null;
  const stale = stampIsStale(stamp, fingerprint, inputsHash);
  const rec = stamp.record ?? null;
  if (!rec) {
    return {
      kind: 'LEGACY',
      state: null,
      mix: stamp.plan ? `${stamp.plan.containers} × ${stamp.plan.containerTypeCode}` : 'Calculated',
      containers: stamp.plan?.containers ?? 0,
      savedAt: stamp.calculatedAt,
      savedBy: stamp.calculatedBy,
      stale,
      isRecommended: null,
      source: null,
      rationale: null,
      missingData: [],
      stacking: null,
      arrangement: null,
    };
  }
  return {
    kind: 'VERIFIED',
    state: rec.state,
    mix: typeCounts(rec.arrangement.containers),
    containers: rec.arrangement.containers.length,
    savedAt: stamp.calculatedAt,
    savedBy: stamp.calculatedBy,
    stale,
    isRecommended: rec.isRecommended,
    source: rec.source ?? 'CALCULATED',
    rationale: rec.rationale,
    missingData: rec.missingData,
    stacking: rec.stacking ? { confirmedBy: rec.stacking.confirmedBy, confirmedAt: rec.stacking.confirmedAt, notChecked: rec.stacking.notChecked } : null,
    arrangement: rec.arrangement,
  };
}

async function planHistory(inquiryId: string): Promise<PlanHistoryItem[]> {
  const rows = await prismaOrThrow().auditEvent.findMany({
    where: { entity: PLAN_AUDIT_ENTITY, entityId: inquiryId, action: PLAN_AUDIT_ACTION },
    orderBy: { at: 'desc' },
    take: 20,
    select: { at: true, actorName: true, message: true, newValue: true },
  });
  return rows.map((r) => {
    const rec = (r.newValue ?? null) as Partial<ContainerPlanRecord> | null;
    const containers = rec?.arrangement?.containers ?? [];
    return {
      at: r.at.toISOString(),
      by: r.actorName ?? null,
      state: rec?.state ?? null,
      mix: containers.length ? typeCounts(containers) : '',
      stacked: containers.some((c) => c.units.some((u) => u.layer === 2)),
      message: r.message ?? null,
    };
  });
}

function study(inputs: ContainerStudyInputs, stuffing: StuffingMode, canEdit: boolean, history: PlanHistoryItem[], options: { cache?: boolean } = {}): { view: ContainerStudyView; plans: ReturnType<typeof buildStudyPlans> } {
  const { built, specs } = inputs;
  const build = () => buildStudyPlans(built.units, specs, stuffing, new Date());
  // Only the read keeps its plans for a short time; saving always works them out afresh.
  const plans = options.cache ? cachedStudyPlans(`${inputs.inquiry.id}|${inputs.fingerprint}|${inputs.inputsHash}|${stuffing}`, build) : build();
  const stamp = readContainerStudyStamp(inputs.inquiry.commercialMetadata, inputs.inquiry.id);
  return {
    plans,
    view: {
      inquiryId: inputs.inquiry.id,
      stuffing,
      units: built.units.map(unitView),
      linesWithoutDrums: built.linesWithoutDrums,
      linesWithoutWeight: built.linesWithoutWeight,
      notes: built.notes,
      options: optionViews(plans, built.units, built.notes, specs),
      recommendedKey: plans.recommendedKey,
      unavailable: plans.unavailable,
      rejected: plans.rejected,
      saved: savedView(stamp, inputs.fingerprint, inputs.inputsHash),
      history,
      canEdit,
      stackingBasisNote: STACKING_BASIS_NOTE,
      containerFloors: containerFloorsView(specs.versions),
    },
  };
}

/** The study of a quotation, worked out now. Reading changes nothing. */
export async function getTechnicalContainerStudy(inquiryId: string, actor: RequestActor, query: { stuffing?: unknown } = {}): Promise<ContainerStudyView> {
  await requireContentViewer(actor, inquiryId);
  const prisma = prismaOrThrow();
  const inputs = await loadContainerStudyInputs(prisma, inquiryId);
  const canEdit = await canSave(inputs, actor);
  return study(inputs, stuffingOf(query.stuffing), canEdit, await planHistory(inputs.inquiry.id), { cache: true }).view;
}

async function canSave(inputs: ContainerStudyInputs, actor: RequestActor): Promise<boolean> {
  try {
    requireEngineer(actor);
    await loadWritableInquiry(inputs.inquiry.id, actor);
    return true;
  } catch {
    return false;
  }
}

/** Technical limits on the size of an arrangement (not business figures): a real container holds far fewer. */
export const MAX_ARRANGED_CONTAINERS = 200;
export const MAX_UNITS_PER_CONTAINER = 200;

/** The arrangement the browser sent, checked for shape only (what it means is the evaluation's job). */
export function parseArrangement(raw: unknown): Arrangement {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!Array.isArray(r.containers) || r.containers.length === 0) return fail('The arrangement has no containers.');
  if (r.containers.length > MAX_ARRANGED_CONTAINERS) return fail('The arrangement has too many containers.');
  const containers: ArrangedContainer[] = r.containers.map((c, i) => {
    const cc = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    const typeCode = CONTAINER_TYPE_CODES.find((t) => t === cc.typeCode);
    if (!typeCode) return fail(`Container ${i + 1}: ${String(cc.typeCode)} is not a container type.`);
    if (!Array.isArray(cc.units)) return fail(`Container ${i + 1}: it has no list of drums and pallets.`);
    if (cc.units.length > MAX_UNITS_PER_CONTAINER) return fail(`Container ${i + 1}: it has too many drums and pallets (at most ${MAX_UNITS_PER_CONTAINER} in one container).`);
    const units: ArrangedUnit[] = cc.units.map((u, j) => {
      const uu = (u && typeof u === 'object' ? u : {}) as Record<string, unknown>;
      if (typeof uu.unitId !== 'string' || !uu.unitId) return fail(`Container ${i + 1}, item ${j + 1}: it has no drum or pallet id.`);
      if (uu.layer !== 1 && uu.layer !== 2) return fail(`Container ${i + 1}, item ${j + 1}: the layer must be 1 or 2.`);
      const placed: Pick<ArrangedUnit, 'xMm' | 'yMm' | 'rotated'> = {};
      for (const axis of ['xMm', 'yMm'] as const) {
        if (uu[axis] === undefined || uu[axis] === null) continue;
        const n = uu[axis];
        if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 100000) return fail(`Container ${i + 1}, item ${j + 1}: ${axis === 'xMm' ? 'the position along the container' : 'the position across the container'} must be a number of millimetres.`);
        placed[axis] = Math.round(n);
      }
      if ((placed.xMm === undefined) !== (placed.yMm === undefined)) return fail(`Container ${i + 1}, item ${j + 1}: give both positions (along and across) or neither.`);
      if (placed.xMm !== undefined && uu.layer !== 1) return fail(`Container ${i + 1}, item ${j + 1}: a drum on the second layer has no position of its own (it stands on the drum under it).`);
      if (uu.rotated === true) placed.rotated = true;
      return { unitId: uu.unitId, layer: uu.layer, ...(typeof uu.onUnitId === 'string' && uu.onUnitId ? { onUnitId: uu.onUnitId } : {}), ...placed };
    });
    return { typeCode: typeCode as ContainerTypeCode, units };
  });
  return { containers, stuffing: stuffingOf(r.stuffing) };
}

export interface SaveContainerPlanBody {
  arrangement?: unknown;
  confirmStacking?: unknown;
  rationale?: unknown;
  requestedState?: unknown;
  /** R13-8B: the engineer agrees that this calculated plan replaces the arrangement they placed by hand. */
  replaceManual?: unknown;
}

export async function saveTechnicalContainerPlan(inquiryId: string, actor: RequestActor, body: SaveContainerPlanBody): Promise<ContainerStudyView> {
  requireEngineer(actor);
  const prisma = prismaOrThrow();
  const writable = await loadWritableInquiry(inquiryId, actor);
  const arrangement = parseArrangement(body.arrangement);
  const confirmed = body.confirmStacking === true;
  const requested = body.requestedState === 'FINAL' ? 'FINAL' : 'PRELIMINARY';
  // The reason is free text kept in the quotation and in every history entry: English only and at most 500 characters.
  const rationale = typeof body.rationale === 'string' && body.rationale.trim() ? englishText(body.rationale, 'Reason', 500) : '';

  const inputs = await loadContainerStudyInputs(prisma, writable.id);
  const { built, specs } = inputs;
  const evaluation = evaluateArrangement(arrangement, built.units, specs, { at: new Date(), stackingConfirmed: confirmed });
  if (evaluation.state === 'INVALID') {
    return fail(`This arrangement cannot be saved: ${evaluation.violations.join(' ')}`, { violations: evaluation.violations });
  }
  // Notes that belong to no single drum (spools that could not be counted into pallets) keep the plan PRELIMINARY as well.
  const missingData = [...new Set([...evaluation.missingData, ...built.notes])];
  const state = missingData.length === 0 ? 'FINAL' : 'PRELIMINARY';
  if (requested === 'FINAL' && state !== 'FINAL') {
    return fail(`A FINAL plan needs every value and every check: ${missingData.length} item${missingData.length === 1 ? ' is' : 's are'} missing.`, { missingData });
  }

  const manual = isManualLayout(arrangement);
  // A plan the system calculated never replaces one the engineer placed by hand unless the engineer says so.
  const savedBefore = readContainerStudyStamp(inputs.inquiry.commercialMetadata, inputs.inquiry.id);
  if (!manual && savedBefore?.record?.source === 'MANUAL' && body.replaceManual !== true) {
    return fail('An arrangement placed by hand is saved on this quotation. A calculated plan replaces it only if you say so.', { replaceManualRequired: true });
  }

  const plans = buildStudyPlans(built.units, specs, arrangement.stuffing, new Date());
  const recommended = plans.plans.find((p) => p.key === plans.recommendedKey) ?? null;
  // The recommended plan, or its stacked variant: the same containers by type (a different distribution of the same containers is still the recommended plan).
  // An arrangement placed by hand is never the recommended plan: it needs the engineer's reason.
  const isRecommended = !manual && isRecommendedArrangement(arrangement, recommended);
  if (!isRecommended && rationale.length < 10) {
    return fail('This is not the recommended plan: give the reason for choosing it (at least 10 characters).', { rationaleRequired: true });
  }

  const now = new Date().toISOString();
  const byId = new Map(built.units.map((u) => [u.id, u]));
  const stacked = evaluation.pairs.length > 0;
  const record: ContainerPlanRecord = {
    version: CONTAINER_PLAN_VERSION,
    state,
    arrangement,
    containers: arrangement.containers.map((c, i) => {
      const e = evaluation.containers[i];
      return {
        typeCode: c.typeCode,
        layers: c.units.some((u) => u.layer === 2) ? 2 : 1,
        drums: c.units.filter((u) => byId.get(u.unitId)?.kind === 'DRUM').length,
        pallets: c.units.filter((u) => byId.get(u.unitId)?.kind === 'PALLET').length,
        weightKg: e?.weightKg ?? null,
        payloadKg: e?.payloadKg ?? null,
        fillPct: e?.weightLoadPct ?? null,
      };
    }),
    recommendedKey: plans.recommendedKey,
    isRecommended,
    rationale: isRecommended && !rationale ? null : rationale || null,
    warnings: evaluation.pairs.filter((p) => p.result === 'NOT_CHECKED').map((p) => `Stacking not checked: ${p.missing.join('; ')}`),
    missingData,
    inputsHash: inputs.inputsHash,
    source: manual ? 'MANUAL' : 'CALCULATED',
    stacking: stacked
      ? {
          confirmedBy: actor.name || actor.email || 'Unknown',
          confirmedAt: now,
          pairs: evaluation.pairs,
          notChecked: evaluation.pairs.filter((p) => p.result === 'NOT_CHECKED').map((p) => `${byId.get(p.upperId)?.label ?? p.upperId} on ${byId.get(p.lowerId)?.label ?? p.lowerId}: ${p.missing.join('; ')}`),
        }
      : null,
  };
  const stamp = {
    inquiryId: inputs.inquiry.id,
    fingerprint: inputs.fingerprint,
    calculatedAt: now,
    calculatedBy: actor.name || actor.email || null,
    plan: summaryPlanOf(arrangement.containers, !isRecommended),
    record,
  };
  const words = `${manual ? 'arranged by hand: ' : ''}${typeCounts(arrangement.containers)}${stacked ? ', stacked two high' : ''} (${state.toLowerCase()})`;
  // The stamp and its history entry are written together (all or nothing): a plan never exists without its history. One key only,
  // written in place, so a flow action saving the lock at the same moment is not lost.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "CommercialInquiry"
      SET "commercialMetadata" = jsonb_set(COALESCE("commercialMetadata", '{}'::jsonb), ${[CONTAINER_STUDY_STAMP_KEY]}::text[], ${JSON.stringify(stamp)}::jsonb, true)
      WHERE id = ${inputs.inquiry.id}`;
    // The history only grows: every save is its own entry, with the full record.
    await tx.auditEvent.create({
      data: {
        actorId: actor.id ?? null,
        actorName: actor.name || actor.email || null,
        entity: PLAN_AUDIT_ENTITY,
        entityId: inputs.inquiry.id,
        action: PLAN_AUDIT_ACTION,
        message: `Container plan saved: ${words}.`,
        newValue: record as unknown as object,
      },
    });
  });
  liveHub.publish([{ kind: 'quotation', scope: { kind: 'internal' }, inquiryIds: [inputs.inquiry.id] }]);
  await recordTechnicalActivity(inputs.inquiry.id, actor, 'CONTAINERS_CALCULATED', `Containers saved: ${words}.`);

  const fresh = await loadContainerStudyInputs(prisma, inputs.inquiry.id);
  return study(fresh, arrangement.stuffing, true, await planHistory(inputs.inquiry.id)).view;
}


export interface CheckArrangementBody {
  arrangement?: unknown;
  /** The arrangement before the move: only the rules the move newly breaks are its reasons. Without it every rule broken is a reason. */
  before?: unknown;
}

/**
 * Is this arrangement allowed? The same plan evaluation the save runs, on the quotation's own data, for one move (nothing is saved).
 * The screen calls it when the engineer drops a unit; a refused move snaps back with `reasons`.
 */
export async function checkTechnicalContainerArrangement(inquiryId: string, actor: RequestActor, body: CheckArrangementBody): Promise<ArrangementCheckView> {
  // Checking a move is part of arranging: the engineer who holds the quotation and a Technical Office manager (the same people who save).
  requireEngineer(actor);
  await loadWritableInquiry(inquiryId, actor);
  const prisma = prismaOrThrow();
  const after = parseArrangement(body.arrangement);
  const before = body.before === undefined || body.before === null ? null : parseArrangement(body.before);
  const { built, specs } = await loadContainerStudyInputs(prisma, inquiryId);
  const empty: Arrangement = { stuffing: after.stuffing, containers: [] };
  const check = checkArrangementMove(before ?? empty, after, built.units, specs, new Date());
  const byId = new Map(built.units.map((u) => [u.id, u]));
  const ev = check.evaluation;
  return { ok: check.ok, reasons: check.reasons, state: ev.state, violations: ev.violations, missingData: ev.missingData, containers: evaluationContainers(after, ev, byId), pairs: evaluationPairs(ev, byId) };
}
