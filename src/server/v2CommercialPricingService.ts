/**
 * V2 commercial pricing boundary — reads frozen engineering materialCost; never recalculates Direct RM.
 */

import { getPrisma } from './db';
import { costBaseLabel, costingEngineOf, freightForPrice, pricingBoundaryNote, salesPriceCostBase, withFreightOnTop } from '../domain/costing/salesPriceCostBase';
import type { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { loadV2InquiryScoped } from './v2InquiryConfigurationRepository';
import { v2CostingLineQuantity } from './v2CostingRunRepository';
import { salesPricingApprovalApplies } from '../domain/salesPricingApproval';
import {
  calculateCommercialSellingPrice,
  type PricingResolutionRequest,
} from '../domain/commercialPricingEngine';
import {
  DECISION5_STATUS,
  V2_COSTING_WORKFLOW_CHANNEL,
} from '../domain/v2CostingRequestService';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

export interface V2CommercialPricingPreview {
  materialCost: number;
  /** The cost the price is built on: materials + drums with overheads (CostSheet engine), else materialCost. */
  costBase: number;
  /** COSTSHEET_COST: costBase is the manufacturing cost; MATERIAL_COST: it is materialCost. */
  costBaseBasis: 'COSTSHEET_COST' | 'MATERIAL_COST';
  /** How costBase is labelled on screen. */
  costBaseLabel: string;
  /** Freight the CostSheet costing included, added on top of the price at cost (0 when none). */
  freight: number;
  costingCurrency: string;
  pricingCurrency: string;
  finalSellingPrice: number | null;
  baseSellingPrice: number | null;
  unitSellingPrice: number | null;
  pricingStatus: string;
  blockingReasons: string[];
  errorCode?: string;
  costingRunId: string | null;
  costingCalculationId: string | null;
  drumPlanId: string | null;
  decision5Status: string;
  boundaryNote: string;
}

export async function previewV2CommercialPricing(
  inquiryId: string,
  lineId: string,
  actor: RequestActor,
  options?: { pricingCurrency?: string; requestedDiscountPercentage?: number }
): Promise<V2CommercialPricingPreview> {
  const inquiry = await loadV2InquiryScoped(inquiryId, actor);
  const line = inquiry.lines.find((l) => l.id === lineId);
  if (!line) {
    const err = new Error(`Line ${lineId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  const prisma = requirePrisma();
  const calculation = await prisma.costingCalculation.findFirst({
    where: {
      inquiryLineId: line.id,
      workflowChannel: V2_COSTING_WORKFLOW_CHANNEL,
    },
    orderBy: { createdAt: 'desc' },
  });

  if (!calculation || !line.costingRunId) {
    const err = new Error('V2 commercial pricing requires a persisted V2 costing run.');
    (err as Error & { code: string }).code = 'COSTING_REQUIRED';
    throw err;
  }

  const run = await prisma.costingRun.findUnique({ where: { id: line.costingRunId } });
  const materialCost = Number(run?.materialCost ?? line.materialCost ?? 0);
  // Owner decision (OneFlow): price on materials + drums with the overheads when the CostSheet engine costed the line.
  // The engine is read from the calculation saved with the line's run (line.costingCalculationId), as the persist path does.
  const runCalculation =
    run && line.costingCalculationId
      ? calculation.id === line.costingCalculationId
        ? calculation
        : await prisma.costingCalculation.findUnique({ where: { id: line.costingCalculationId }, select: { outputSnapshot: true } })
      : null;
  const costingCurrency = run?.currency ?? line.materialCostCurrency ?? inquiry.currency;
  const pricingCurrency = (options?.pricingCurrency || inquiry.currency).toUpperCase();
  // As the Price: freight the costing included goes on top, after the margin and the discount (no profit on freight).
  const base = run
    ? salesPriceCostBase(
        {
          materialCost,
          manufacturingCost: run.manufacturingCost,
          costingEngine: costingEngineOf(runCalculation?.outputSnapshot),
          costingOutputSnapshot: runCalculation?.outputSnapshot,
          currency: run.currency,
        },
        pricingCurrency
      )
    : null;
  const costBaseBasis = base?.basis === 'COSTSHEET_COST' ? 'COSTSHEET_COST' : 'MATERIAL_COST';
  const costBase = base?.basis === 'COSTSHEET_COST' ? base.cost : materialCost;
  const freightBase = base?.basis === 'COSTSHEET_COST' ? base : null;

  const pricingRules = await prisma.commercialPricingRule.findMany({
    where: { isCurrent: true, workflowStatus: 'APPROVED' },
  });

  const request: PricingResolutionRequest = {
    materialCost: costBase,
    currency: pricingCurrency,
    materialNumber: line.materialNumber || undefined,
    customerId: inquiry.customerMasterId || inquiry.customerId,
    pricingDate: inquiry.inquiryDate,
    // The quantity the run was costed with, so the price per km matches the cost.
    quantity: run ? Number(run.quantity) : v2CostingLineQuantity(inquiry, line),
    lengthMeters: Number(run?.lengthMeters ?? line.requestedLengthMeters),
    requestedDiscountPercentage: options?.requestedDiscountPercentage,
    exactCurrency: !salesPricingApprovalApplies(inquiry),
  };

  const priced = calculateCommercialSellingPrice(request, {
    approvedPricingRules: pricingRules.map((r) => ({
      id: r.id,
      ruleCode: r.ruleCode,
      ruleName: r.ruleName,
      scope: r.scope,
      ruleType: r.ruleType,
      customerId: r.customerId,
      customerTierCode: r.customerTierCode,
      cableMaterialNumber: r.cableMaterialNumber,
      percentageValue: Number(r.percentageValue),
      currency: r.currency,
      priority: r.priority,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo,
      workflowStatus: r.workflowStatus,
      isCurrent: r.isCurrent,
      revision: r.revision,
      minMarginThreshold: r.minMarginThreshold != null ? Number(r.minMarginThreshold) : null,
      maxDiscountAllowed: r.maxDiscountAllowed != null ? Number(r.maxDiscountAllowed) : null,
    })),
  });
  // The insurance part of the freight is worked out on this final price (OneFlow insures the price).
  const freight = priced.success ? freightForPrice(freightBase, priced.finalSellingPriceExact || priced.finalSellingPrice) : freightBase?.freight ?? 0;
  const result = priced.success ? withFreightOnTop(priced, freight) : priced;

  const preview: V2CommercialPricingPreview = {
    materialCost,
    costBase,
    freight,
    costBaseBasis,
    costBaseLabel: costBaseLabel(costBaseBasis),
    costingCurrency,
    pricingCurrency,
    finalSellingPrice: result.success ? result.finalSellingPrice : null,
    baseSellingPrice: result.success ? result.baseSellingPrice : null,
    unitSellingPrice: result.success ? result.unitSellingPrice : null,
    pricingStatus: result.pricingStatus,
    blockingReasons: result.blockingReasons,
    errorCode: result.errorCode,
    costingRunId: line.costingRunId,
    costingCalculationId: calculation.id,
    drumPlanId: calculation.drumPlanId,
    decision5Status: DECISION5_STATUS,
    boundaryNote: pricingBoundaryNote(costBaseBasis),
  };

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'V2CommercialPricing',
    entityId: calculation.calculationNumber,
    action: result.success ? 'PREVIEW' : 'PREVIEW_BLOCKED',
    newValue: {
      materialCost,
      costBase,
      costBaseBasis,
      freight,
      costingCurrency,
      pricingCurrency,
      finalSellingPrice: preview.finalSellingPrice,
      blockingReasons: preview.blockingReasons,
    },
    message: `V2 commercial pricing preview for ${inquiry.inquiryNumber} line ${line.lineNumber}`,
  });

  return preview;
}
