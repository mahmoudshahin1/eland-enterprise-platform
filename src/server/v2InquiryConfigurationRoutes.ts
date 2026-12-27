import { Router, type Request, type Response } from 'express';
import { salesPricingApprovalFor } from './salesPricingApproval';
import { buildPricingAlarmView } from '../domain/pricingAlarms';
import { customerPriceWarnings, vipQuotationPriceWarnings } from '../domain/vipPriceWarnings';
import { missingCarriageWarnings } from '../domain/salesTerms';
import { salesOfferOwnerViewFor } from './salesOfferOwnerGuard';
import { isVipFastTrackOffer } from '../domain/inquiryProcessCommands';
import { issuedOfferNumber, offerFileStem } from '../domain/quotationDraftNumber';
import { InquiryStatus } from '@prisma/client';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor, type RequestActor } from './auth';
import {
  assertCanManageInquiry,
  assertCanMutateV2Quotation,
  assertCanRunV2Costing,
  assertCanViewCustomerQuotation,
} from './rbac';
import { assertCustomerBusinessScope, auditAmbiguousCustomerScope } from './customerScope';
import { isInternalActor, isVipCustomer, projectV2QuotationForCustomer } from './commercialProjection';
import { assertMayReadCosts, calculateAnswerFor, commercialRecordFor, v2CostingRunFor } from './bomAccess';
import { assertCustomerPortalPermission } from './customerPortalPermissions';
import {
  addV2InquiryLine,
  createV2Inquiry,
  getV2Inquiry,
  listV2Inquiries,
  listV2LineSnapshots,
  persistV2ConfigurationSnapshot,
  submitV2Inquiry,
  transitionV2InquiryEngineeringStatus,
} from './v2InquiryConfigurationRepository';
import {
  getV2CurrentCuttingPlan,
  getV2CuttingPlanHandoff,
  listV2LineCuttingPlans,
  persistV2CuttingLengthPlan,
  previewV2CuttingLengthPlan,
  listV2LineCuttingRequirements,
} from './v2CuttingLengthRepository';
import {
  confirmV2DrumPlan,
  createDraftV2DrumPlan,
  getV2CurrentDrumPlan,
  getV2DrumPlanById,
  getV2DrumPlanHandoff,
  getV2DrumSelectionContext,
  listV2DrumSelectionCandidatesForLine,
  listV2LineDrumPlans,
  previewV2DrumPlan,
  validateV2DrumPlan,
} from './v2DrumPlanRepository';
import {
  calculateV2CostingRun,
  getV2CostingRunLineage,
  getV2CurrentCostingRun,
  previewV2CostingRun,
} from './v2CostingRunRepository';
import { previewV2CommercialPricing } from './v2CommercialPricingService';
import {
  approveV2Quotation,
  createV2QuotationDraft,
  getV2CurrentQuotation,
  getV2QuotationReadiness,
  issueV2Quotation,
  persistV2QuotationPricing,
  recordCustomerQuotationDecision,
  returnV2Quotation,
  reviseV2Quotation,
} from './v2QuotationRepository';
import { generateV2QuotationPdf } from './v2QuotationPdfService';
import { withLinesFreightAtCost } from './v2QuotationFreightAtCost';
import { calculateInquiry, projectCalculateResultForActor } from './vipCalculateService';
import {
  assertCanCalculateVipInquiry,
  assertCanCreateContainerStudy,
  assertCanViewContainerStudy,
} from './rbac';
import { requireCostingInquiryAuth } from './costingInquiryAuth';
import { closeSalesQuotationAsLost, getCustomerReplyState, recordCustomerReplyOnBehalf } from './customerReplyOnBehalfService';
import { assertMayViewLineCostBreakdown } from './lineCostingAccess';
import {
  createContainerStudy,
  createShipmentGroup,
  listContainerStudiesForInquiry,
} from './containerStudyRepository';
import { resolveLegacyInquiryParam } from './legacyInquiryNumber';

export const v2InquiryConfigurationRouter = Router();
// Item 6: an old INQ number of a renumbered Sales quotation still opens it.
v2InquiryConfigurationRouter.param('id', resolveLegacyInquiryParam);

async function requireV2InquiryAuth(
  req: { headers: { authorization?: string } },
  res: { status: (n: number) => { json: (b: unknown) => unknown } }
) {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  try {
    assertCanManageInquiry(actor);
    assertCustomerBusinessScope(actor);
  } catch (err) {
    if (err instanceof DomainError) {
      if (err.code === 'CONFIGURATION_REQUIRED') {
        await auditAmbiguousCustomerScope(actor);
      }
      res.status(err.code === 'UNAUTHORIZED' ? 401 : 403).json({ error: err.message, code: err.code });
      return null;
    }
    throw err;
  }
  return actor;
}

function handleErr(err: unknown, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  const e = err as Error & { code?: string };
  if (e.code === 'NOT_FOUND') return res.status(404).json({ error: e.message, code: e.code });
  if (
    e.code === 'INVALID_STATE' ||
    e.code === 'SNAPSHOT_REQUIRED' ||
    e.code === 'CONFIGURATION_REQUIRED' ||
    e.code === 'INVALID_CONFIGURATION' ||
    e.code === 'EMPTY_INQUIRY'
  ) {
    return res.status(409).json({ error: e.message, code: e.code });
  }
  if (
    e.code === 'STALE_CONFIGURATION_SNAPSHOT' ||
    e.code === 'CUTTING_PLAN_REQUIRED' ||
    e.code === 'STALE_CUTTING_PLAN' ||
    e.code === 'HANDOFF_NOT_READY'
  ) {
    return res.status(409).json({ error: e.message, code: e.code });
  }
  if (e.code === 'VALIDATION_FAILED') {
    return res.status(400).json({ error: e.message, code: e.code, details: (e as Error & { details?: unknown }).details });
  }
  if (e.code === 'VALIDATION') {
    return res.status(400).json({ error: e.message, code: e.code });
  }
  if (e.code === 'UNAUTHORIZED' || e.code === 'FORBIDDEN') return res.status(403).json({ error: e.message, code: e.code });
  if (e.code === 'COSTING_LOCKED' || e.code === 'DRUM_PLAN_REQUIRED' || e.code === 'COSTING_REQUIRED' || e.code === 'INQUIRY_PROCESS_ACTION_DENIED') {
    return res.status(409).json({ error: e.message, code: e.code });
  }
  if (e.code === 'QUOTATION_NOT_READY' || e.code === 'BUSINESS_RULE_REQUIRED' || e.code === 'CONFLICT' || e.code === 'PRICE_NOT_READY') {
    return res.status(409).json({ error: e.message, code: e.code });
  }
  return res.status(400).json({ error: e.message || 'Request failed.', code: e.code || 'BAD_REQUEST' });
}

v2InquiryConfigurationRouter.post('/', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const inquiry = await createV2Inquiry(req.body || {}, actor);
    res.status(201).json({ inquiry });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:INQUIRY:VIEW');
    const result = await listV2Inquiries(actor, {
      page: req.query.page ? Number(req.query.page) : undefined,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
    });
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:INQUIRY:VIEW');
    const inquiry = await getV2Inquiry(req.params.id, actor);
    res.json({ inquiry });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await addV2InquiryLine(req.params.id, req.body || {}, actor);
    res.status(201).json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const inquiry = await getV2Inquiry(req.params.id, actor);
    res.json({ lines: inquiry.lines });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/snapshots', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await persistV2ConfigurationSnapshot(
      req.params.id,
      req.params.lineId,
      req.body || {},
      actor
    );
    res.status(201).json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/snapshots', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const snapshots = await listV2LineSnapshots(req.params.id, req.params.lineId, actor);
    res.json({ snapshots });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/submit', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const inquiry = await submitV2Inquiry(req.params.id, actor);
    res.json({ inquiry });
  } catch (err) {
    const e = err as Error & { code?: string };
    if (e?.code === 'INQUIRY_PROCESS_ACTION_DENIED') {
      return res.status(409).json({
        error: e.message,
        code: 'WRONG_WORKFLOW_FOR_ACTION',
        correctAction: 'CALCULATE',
      });
    }
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/engineering-status', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const status = String(req.body?.status || '') as InquiryStatus;
    const inquiry = await transitionV2InquiryEngineeringStatus(req.params.id, status, actor);
    res.json({ inquiry });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/cutting-plans', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await persistV2CuttingLengthPlan(
      req.params.id,
      req.params.lineId,
      req.body || {},
      actor
    );
    res.status(201).json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/cutting-plans/preview', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await previewV2CuttingLengthPlan(
      req.params.id,
      req.params.lineId,
      req.body || {},
      actor
    );
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/cutting-requirements', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await persistV2CuttingLengthPlan(
      req.params.id,
      req.params.lineId,
      { ...(req.body || {}), addRequirement: true },
      actor
    );
    res.status(201).json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/cutting-requirements', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const requirements = await listV2LineCuttingRequirements(req.params.id, req.params.lineId, actor);
    res.json({ requirements });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/cutting-plans', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const plans = await listV2LineCuttingPlans(req.params.id, req.params.lineId, actor);
    res.json({ plans });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/cutting-plans/current', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const plan = await getV2CurrentCuttingPlan(req.params.id, req.params.lineId, actor);
    res.json({ plan });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/cutting-plans/:planId/handoff', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const handoff = await getV2CuttingPlanHandoff(
      req.params.id,
      req.params.lineId,
      req.params.planId,
      actor
    );
    res.json({ handoff });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/drum-selection/context', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await getV2DrumSelectionContext(req.params.id, req.params.lineId, actor, {
      cuttingLengthRequirementId:
        typeof req.query.cuttingLengthRequirementId === 'string'
          ? req.query.cuttingLengthRequirementId
          : undefined,
      cuttingLengthPlanId:
        typeof req.query.cuttingLengthPlanId === 'string' ? req.query.cuttingLengthPlanId : undefined,
    });
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/drum-selection/candidates', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await listV2DrumSelectionCandidatesForLine(
      req.params.id,
      req.params.lineId,
      actor,
      {
        cuttingLengthRequirementId: req.body?.cuttingLengthRequirementId,
        cuttingLengthPlanId: req.body?.cuttingLengthPlanId,
      }
    );
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/drum-selection/preview', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await previewV2DrumPlan(req.params.id, req.params.lineId, req.body || {}, actor);
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/drum-plans', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await createDraftV2DrumPlan(
      req.params.id,
      req.params.lineId,
      req.body || {},
      actor
    );
    res.status(201).json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/drum-plans/:planId/validate', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await validateV2DrumPlan(
      req.params.id,
      req.params.lineId,
      req.params.planId,
      actor
    );
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/drum-plans/:planId/confirm', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const result = await confirmV2DrumPlan(
      req.params.id,
      req.params.lineId,
      req.params.planId,
      actor
    );
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/drum-plans', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const plans = await listV2LineDrumPlans(req.params.id, req.params.lineId, actor);
    res.json({ plans });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/drum-plans/current', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const plan = await getV2CurrentDrumPlan(req.params.id, req.params.lineId, actor);
    res.json({ plan });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/drum-plans/:planId', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const plan = await getV2DrumPlanById(req.params.id, req.params.lineId, req.params.planId, actor);
    res.json({ plan });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/drum-plans/:planId/handoff', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const handoff = await getV2DrumPlanHandoff(
      req.params.id,
      req.params.lineId,
      req.params.planId,
      actor
    );
    res.json({ handoff });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/costing-runs/preview', async (req, res) => {
  const actor = await requireCostingInquiryAuth(req, res, { unauthorizedStatus: 401 });
  if (!actor) return;
  try {
    assertCanRunV2Costing(actor);
    await assertMayViewLineCostBreakdown(actor, req.params.id);
    const result = await previewV2CostingRun(req.params.id, req.params.lineId, actor);
    res.json(v2CostingRunFor(actor, result));
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/costing-runs/calculate', async (req, res) => {
  const actor = await requireCostingInquiryAuth(req, res, { unauthorizedStatus: 401 });
  if (!actor) return;
  try {
    assertCanRunV2Costing(actor);
    await assertMayViewLineCostBreakdown(actor, req.params.id);
    const requestedResultId =
      typeof req.body?.containerStudyResultId === 'string' ? req.body.containerStudyResultId : undefined;
    const result = await calculateV2CostingRun(req.params.id, req.params.lineId, actor, {
      containerStudyResultId: requestedResultId,
    });
    res.json(v2CostingRunFor(actor, result));
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/lines/:lineId/costing-runs/current', async (req, res) => {
  const actor = await requireCostingInquiryAuth(req, res, { unauthorizedStatus: 401 });
  if (!actor) return;
  try {
    assertCanRunV2Costing(actor);
    await assertMayViewLineCostBreakdown(actor, req.params.id);
    const result = await getV2CurrentCostingRun(req.params.id, req.params.lineId, actor);
    res.json({ run: result.run && v2CostingRunFor(actor, result.run) });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get(
  '/:id/lines/:lineId/costing-runs/:calculationId/lineage',
  async (req, res) => {
    const actor = await requireV2InquiryAuth(req, res);
    if (!actor) return;
    try {
      assertCanRunV2Costing(actor);
      await assertMayViewLineCostBreakdown(actor, req.params.id);
      const result = await getV2CostingRunLineage(
        req.params.id,
        req.params.lineId,
        req.params.calculationId,
        actor
      );
      res.json(v2CostingRunFor(actor, result));
    } catch (err) {
      handleErr(err, res);
    }
  }
);

v2InquiryConfigurationRouter.post('/:id/lines/:lineId/commercial-pricing/preview', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanRunV2Costing(actor);
    assertMayReadCosts(actor);
    const body = (req.body || {}) as { pricingCurrency?: string; requestedDiscountPercentage?: number };
    const result = await previewV2CommercialPricing(req.params.id, req.params.lineId, actor, body);
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/quotation/readiness', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    if (actor.userType === 'customer') {
      res.status(403).json({ error: 'Quotation readiness is internal-only.', code: 'UNAUTHORIZED' });
      return;
    }
    const stage = (req.query.stage as string) || 'ISSUE';
    const result = await getV2QuotationReadiness(req.params.id, actor, stage as 'CREATE_DRAFT' | 'PRICE' | 'APPROVE' | 'ISSUE');
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

/** What the quotation read needs; the route passes the real ones, a test passes stubs. */
export interface V2QuotationReadDeps {
  authenticate: (req: Request, res: Response) => Promise<RequestActor | null>;
  /** Throws when the actor may not view the quotation. */
  authorizeView: (actor: RequestActor) => Promise<void>;
  getQuotation: typeof getV2CurrentQuotation;
  pricingApprovalFor: typeof salesPricingApprovalFor;
  /** B3: whether this user may make, price and issue the offer and create its Sales Order. */
  offerOwnerFor: typeof salesOfferOwnerViewFor;
}

/**
 * GET /:id/quotation. A customer gets the customer projection only (never freightAtCost or any cost); staff get the
 * quotation with each line's recorded freight at cost, who may approve its pricing (D2, B4) and whether they may
 * create, price and issue the offer and create its Sales Order (B3). Asked even before a draft exists (Create draft).
 */
export function v2QuotationReadHandler(deps: V2QuotationReadDeps) {
  return async (req: Request, res: Response) => {
    const actor = await deps.authenticate(req, res);
    if (!actor) return;
    try {
      await deps.authorizeView(actor);
      const quotation = await deps.getQuotation(req.params.id, actor);
      // Owner decision 24 Dec: a VIP quotation priced with missing data says so, to the customer and to Sales. The
      // field is sent only then: every other answer is as before. Ordinary customers get the filtered view and,
      // an ordinary customer never gets the warning field, even on a VIP-recorded inquiry.
      const vip = isInternalActor(actor) || isVipCustomer(actor) ? vipQuotationPriceWarnings(quotation) : [];
      // Staff, and the manager who approves the price among them, also read what a chosen delivery still waits for.
      const all = vip.length || !quotation || !isInternalActor(actor)
        ? vip
        : missingCarriageWarnings((quotation as { inquiry?: { commercialMetadata?: unknown } }).inquiry?.commercialMetadata, quotation.currency);
      const priceWarnings = isInternalActor(actor) ? all : customerPriceWarnings(all);
      const warned = <T extends object>(view: T | null) => (view && priceWarnings.length > 0 ? { ...view, priceWarnings } : view);
      if (!isInternalActor(actor)) {
        return res.json({ quotation: warned(projectV2QuotationForCustomer(quotation as Record<string, unknown>, isVipCustomer(actor))) });
      }
      // Who may press Approve pricing on a Sales quotation (the server checks again on approve).
      const pricingApproval = quotation ? await deps.pricingApprovalFor(req.params.id, quotation, actor) : null;
      // D12: each line's alarm codes in plain words, and whether a stored approval still covers them.
      const pricingAlarm = quotation
        ? buildPricingAlarmView(
            pricingApproval?.applies === true,
            quotation.lines.map((l) => ({ id: l.id, lineNumber: l.lineNumber, alarmCodes: (l as { alarmCodes?: unknown }).alarmCodes })),
            (quotation as { pricingAlarmApprovedCodes?: unknown }).pricingAlarmApprovedCodes
          )
        : null;
      // B3: who may press Create draft, Price, Issue and Create Sales Order (the server checks again on each step).
      const offerOwner = await deps.offerOwnerFor(req.params.id, actor);
      // Staff only: the freight at cost the Price step recorded in each line's price, so Sales sees why it is higher.
      const view = quotation ? commercialRecordFor(actor, withLinesFreightAtCost(quotation)) : quotation;
      res.json({ quotation: warned(view), pricingApproval, pricingAlarm, offerOwner });
    } catch (err) {
      handleErr(err, res);
    }
  };
}

v2InquiryConfigurationRouter.get(
  '/:id/quotation',
  v2QuotationReadHandler({
    authenticate: requireV2InquiryAuth,
    authorizeView: async (actor) => {
      await assertCustomerPortalPermission(actor, 'CUSTOMER_PORTAL:QUOTATION:VIEW');
      assertCanViewCustomerQuotation(actor);
    },
    getQuotation: getV2CurrentQuotation,
    pricingApprovalFor: salesPricingApprovalFor,
    offerOwnerFor: salesOfferOwnerViewFor,
  })
);

v2InquiryConfigurationRouter.post('/:id/calculate', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanCalculateVipInquiry(actor);
    const body = (req.body || {}) as { recalculate?: boolean };
    const calculated = await calculateInquiry(req.params.id, actor, { recalculate: body.recalculate === true });
    const result = calculateAnswerFor(actor, projectCalculateResultForActor(calculated, actor));
    const status = result.status === 'COMPLETED' ? 200 : 409;
    res.status(status).json({ result });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/quotation', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanMutateV2Quotation(actor);
    const body = (req.body || {}) as { validityDays?: number };
    const quotation = await createV2QuotationDraft(req.params.id, actor, body);
    res.status(201).json({ quotation: commercialRecordFor(actor, quotation) });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/quotation/price', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanMutateV2Quotation(actor);
    // Only these two are taken from the request: the VIP options of the function are the server's own.
    const body = (req.body || {}) as { requestedDiscountPercentage?: number; terms?: unknown };
    const quotation = await persistV2QuotationPricing(req.params.id, actor, { requestedDiscountPercentage: body.requestedDiscountPercentage, terms: body.terms });
    res.json({ quotation: commercialRecordFor(actor, quotation) });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/quotation/approve', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanMutateV2Quotation(actor);
    const body = (req.body || {}) as { alarmApprovalReason?: string };
    const quotation = await approveV2Quotation(req.params.id, actor, { alarmApprovalReason: body.alarmApprovalReason });
    res.json({ quotation: commercialRecordFor(actor, quotation) });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/quotation/return', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanMutateV2Quotation(actor);
    const body = (req.body || {}) as { reason?: string };
    const quotation = await returnV2Quotation(req.params.id, actor, String(body.reason || ''));
    res.json({ quotation: commercialRecordFor(actor, quotation) });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/quotation/customer-decision', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const body = (req.body || {}) as { decision?: string; reason?: string };
    const decision = body.decision;
    if (decision !== 'ACCEPT' && decision !== 'REJECT' && decision !== 'CLARIFICATION') {
      return res.status(400).json({ error: 'decision must be ACCEPT, REJECT, or CLARIFICATION.', code: 'VALIDATION' });
    }
    const quotation = await recordCustomerQuotationDecision(req.params.id, actor, {
      decision,
      reason: body.reason,
    });
    res.json({ quotation: isInternalActor(actor) ? commercialRecordFor(actor, quotation) : projectV2QuotationForCustomer(quotation as unknown as Record<string, unknown>, isVipCustomer(actor)) });
  } catch (err) {
    handleErr(err, res);
  }
});

/** B2: the customer's reply as Sales sees it on the Sales quotation page (record it, close as lost). */
v2InquiryConfigurationRouter.get('/:id/quotation/customer-reply', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    res.json({ reply: await getCustomerReplyState(req.params.id, actor) });
  } catch (err) {
    handleErr(err, res);
  }
});

/** B2: Sales records the customer's reply on the customer's behalf (an ordinary customer, on the portal or not). */
v2InquiryConfigurationRouter.post('/:id/quotation/customer-reply', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    res.json({ reply: await recordCustomerReplyOnBehalf(req.params.id, req.body || {}, actor) });
  } catch (err) {
    handleErr(err, res);
  }
});

/** B2: a Sales quotation the customer rejected is closed in Sales as lost. */
v2InquiryConfigurationRouter.post('/:id/quotation/close-as-lost', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    res.json({ reply: await closeSalesQuotationAsLost(req.params.id, req.body || {}, actor) });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/quotation/issue', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanMutateV2Quotation(actor);
    const quotation = await issueV2Quotation(req.params.id, actor);
    res.json({ quotation: commercialRecordFor(actor, quotation) });
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/quotation/revise', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanMutateV2Quotation(actor);
    const quotation = await reviseV2Quotation(req.params.id, actor);
    res.status(201).json({ quotation: commercialRecordFor(actor, quotation) });
  } catch (err) {
    handleErr(err, res);
  }
});

/**
 * Standalone Drum Schedule PDF for the current quotation. A separate file from the commercial offer
 * (the offer table is not changed). Lines come from the inquiry; drum specs from the active drum master.
 */
v2InquiryConfigurationRouter.get('/:id/drum-schedule/pdf', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    const quotation = await getV2CurrentQuotation(req.params.id, actor);
    if (!quotation) {
      return res.status(404).json({ error: 'No quotation found.', code: 'NOT_FOUND' });
    }
    const { getPrisma } = await import('./db');
    const prisma = getPrisma();
    if (!prisma) return res.status(503).json({ error: 'Database unavailable', code: 'UNAVAILABLE' });
    const lines = await prisma.commercialInquiryLine.findMany({
      where: { inquiryId: req.params.id },
      orderBy: { lineNumber: 'asc' },
    });
    const { buildDrumScheduleDocument } = await import('../domain/drumScheduleDocument');
    const { renderDrumSchedulePdf } = await import('./drumSchedulePdfRenderer');
    // Each line's drum schedule comes from its current V2 drum plan (V2DrumPlanLine rows). Lines without
    // a V2 plan fall back to the legacy inquiry-line schedule, and otherwise show as not yet defined.
    const scheduleInputs = await Promise.all(
      lines.map(async (l) => {
        let drumSchedule: unknown = l.drumSchedule;
        if (l.v2CurrentDrumPlanId) {
          const plan = await prisma.v2DrumPlan.findUnique({
            where: { id: l.v2CurrentDrumPlanId },
            include: { lines: { orderBy: { lineNo: 'asc' } } },
          });
          if (plan && plan.lines.length > 0) {
            drumSchedule = {
              cableTolerancePercent: Number(plan.cableTolerancePercent),
              rows: plan.lines.map((row) => ({
                drumCode: row.drumCode,
                noOfDrums: row.numberOfDrums,
                cuttingLengthM: Number(row.cuttingLengthM),
                drumTolerancePercent: Number(plan.cableTolerancePercent),
              })),
            };
          }
        }
        return {
          lineNumber: l.lineNumber,
          materialNumber: l.materialNumber,
          cableDescription: l.cableDescription,
          drumSchedule,
        };
      })
    );
    const masters = await prisma.drumMaster.findMany({ where: { status: 'ACTIVE' } });
    // R13-7B: the lagging of each cable (the quotation's choice, the cable's, each drum row's) with the lagged weights from the Drum Master.
    const { laggingForQuotation, drumFactsFromMasterRows } = await import('../domain/lagging/quotationLagging');
    const header = await prisma.commercialInquiry.findUnique({ where: { id: req.params.id }, select: { commercialMetadata: true } });
    const laggingOf = laggingForQuotation({
      commercialMetadata: header?.commercialMetadata,
      canChange: false,
      drums: drumFactsFromMasterRows(masters),
      lines: lines.map((l, i) => ({ id: l.id, configurationPayload: l.configurationPayload, drumSchedule: scheduleInputs[i].drumSchedule, cableWeightKgPerKm: null })),
    });
    // A customer's drum schedule is built without lagging (what the document shows of it is the owner's open question); internal readers see it.
    const { laggingForScheduleDocument } = await import('./lagging/laggingPlan');
    const document = buildDrumScheduleDocument(scheduleInputs.map((s, i) => ({ ...s, lagging: laggingForScheduleDocument(actor, laggingOf.byLine.get(lines[i].id)) })));
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    const drumSpecs = masters.map((m) => ({
      ...m,
      flange: Number(m.flange),
      barrel: Number(m.barrel),
      barrelWidth: num(m.barrelWidth),
      innerWidth: Number(m.innerWidth),
      outerWidth: Number(m.outerWidth),
      usableWidth: num(m.usableWidth),
      capacity: Number(m.capacity),
      maxWeight: num(m.maxWeight),
      clearanceMm: num(m.clearanceMm),
      emptyDrumNetWeightKg: num(m.emptyDrumNetWeightKg),
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
    }));
    // rc8: cable Ø / weight per line (Cable Master first, otherwise estimated from the construction) for the
    // weight-per-drum and drum-fill columns.
    const { estimateCableGeometry, constructionFromLine } = await import('../domain/cableGeometryEstimate');
    const materialNumbers = lines.map((l) => l.materialNumber).filter((m): m is string => Boolean(m));
    const masterCables = materialNumbers.length
      ? await prisma.cableMaster.findMany({ where: { materialNumber: { in: materialNumbers } }, select: { materialNumber: true, diameter: true, weight: true } })
      : [];
    const cables: Record<number, { outerDiameterMm: number | null; weightKgKm: number | null; estimated: boolean; sheathColour: string | null }> = {};
    for (const l of lines) {
      const m = masterCables.find((c) => c.materialNumber === l.materialNumber);
      const od = m ? Number(m.diameter) : 0;
      const wt = m ? Number(m.weight) : 0;
      const payload = (l.configurationPayload && typeof l.configurationPayload === 'object' ? l.configurationPayload : null) as Record<string, unknown> | null;
      const sel = (payload?.engineeringSelections && typeof payload.engineeringSelections === 'object' ? payload.engineeringSelections : payload) as Record<string, unknown> | null;
      const sheathColour = sel && typeof sel.sheathingColor === 'string' ? sel.sheathingColor : null;
      if (od > 0 && wt > 0) {
        cables[l.lineNumber] = { outerDiameterMm: od, weightKgKm: wt, estimated: false, sheathColour };
      } else {
        const g = estimateCableGeometry(constructionFromLine({ configurationPayload: payload, cableDescription: l.cableDescription }));
        if (g) cables[l.lineNumber] = { outerDiameterMm: od > 0 ? od : g.outerDiameterMm, weightKgKm: wt > 0 ? wt : g.weightKgKm, estimated: true, sheathColour };
      }
    }
    const inquiryRow = await prisma.commercialInquiry.findUnique({ where: { id: req.params.id }, select: { inquiryNumber: true } });
    const pdf = await renderDrumSchedulePdf({
      packing: !isVipFastTrackOffer({ commercialMetadata: header?.commercialMetadata }),
      // The number appears once the offer is issued; a draft offer's schedule reads "Draft".
      quotationNumber: issuedOfferNumber(quotation) ?? '',
      versionNo: quotation.versionNo,
      customerName: quotation.customerName || '',
      generatedAt: new Date().toISOString(),
      document,
      drumSpecs: drumSpecs as any,
      inquiryNumber: inquiryRow?.inquiryNumber ?? null,
      cables,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="drum-schedule-${offerFileStem(quotation, inquiryRow?.inquiryNumber)}-V${quotation.versionNo}.pdf"`);
    res.send(pdf);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/quotation/pdf', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    // Opening or downloading the offer only reads it. It never prices the inquiry: before Calculate
    // (or, on the Standard path, before Sales prepares the quotation) there is no offer to show.
    const quotation = await getV2CurrentQuotation(req.params.id, actor);
    if (!quotation) {
      return res.status(404).json({
        error: 'There is no commercial offer for this inquiry yet.',
        code: 'NOT_FOUND',
      });
    }
    // Item 15: the inquiry's recorded process decides (a sales-created Eland inquiry is Standard).
    const isVip = isVipFastTrackOffer({ commercialMetadata: quotation.inquiry?.commercialMetadata });
    const draft = req.query.draft === '1' || req.query.draft === 'true';
    if (draft && actor.userType === 'customer' && !isVip) {
      return res.status(403).json({
        error: 'Draft commercial offers are internal only.',
        code: 'UNAUTHORIZED',
      });
    }
    if (!draft && actor.userType === 'customer' && !quotation.issuedAt && !isVip) {
      return res.status(403).json({ error: 'Quotation PDF is available after issue.', code: 'UNAUTHORIZED' });
    }
    const doc = await generateV2QuotationPdf(quotation.id, actor, {
      draft: draft && !isVip,
      vipFastTrack: Boolean(isVip),
    });
    if (req.query.format === 'html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      const printScript =
        req.query.print === '1'
          ? '<script>window.addEventListener("load",function(){window.print()})</script>'
          : '';
      return res.send(doc.html + printScript);
    }
    // A numberless (pre-issue VIP) offer is named DRAFT-<inquiry>.pdf; never the draft placeholder.
    const fileName = doc.quotationNumber
      ? `${draft ? 'DRAFT-' : ''}${doc.quotationNumber}-REV${doc.versionNo}.pdf`
      : `${offerFileStem(null, quotation.inquiry?.inquiryNumber)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(doc.pdf);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/shipment-groups', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanCreateContainerStudy(actor);
    const group = await createShipmentGroup(req.params.id, req.body || {}, actor);
    res.status(201).json(group);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.post('/:id/container-studies', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanCreateContainerStudy(actor);
    const study = await createContainerStudy(req.params.id, req.body || {}, actor);
    res.status(201).json(study);
  } catch (err) {
    handleErr(err, res);
  }
});

v2InquiryConfigurationRouter.get('/:id/container-studies', async (req, res) => {
  const actor = await requireV2InquiryAuth(req, res);
  if (!actor) return;
  try {
    assertCanViewContainerStudy(actor);
    const studies = await listContainerStudiesForInquiry(req.params.id, actor);
    res.json({ studies });
  } catch (err) {
    handleErr(err, res);
  }
});
