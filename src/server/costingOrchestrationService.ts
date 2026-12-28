import { cableNotCostedReason } from '../domain/cableMasterApproval';
import { Prisma } from '@prisma/client';
import { CostingScrapScopeType } from '@prisma/client';
import { getPrisma } from './db';
import {
  calculateCableManufacturingCost,
  calculateMaterialLineCost,
  CostingContext,
  CostingRequest,
  evaluateCostingGates,
  validateCostingRequestInputs,
} from '../domain/costingEngine';
import { CostingDecimal } from '../domain/costingDecimal';
import { previewFormula } from '../domain/costingFormulaEngine';
import { selectFormulasForCable } from '../domain/costingFormulaAssignment';
import { StructuredCostingRequest } from '../services/costingRequestService';
import { pinnedBomVersionAlarm, resolveEffectiveBomVersion } from './bomVersionRepository';
import { cableVersionIdOfLine, loadPinnedCableVersion } from './cableVersions/cableVersionService';
import { cableFamilyForCosting } from './cableVersions/cableFamilyForCosting';
import {
  buildFxContextFromCommercialMetadata,
  FxSnapshotEntry,
  GovernedExchangeRateRecord,
  normalizeCostingCurrency,
  storedBuyRate,
  type FxConversionContext,
} from '../domain/currencyConversion';
import { resolveAllExtensionLayers } from './costingExtensionLayers';
import type { ExtensionLayerResult } from './costingExtensionLayers';
import { ensureEngineeringMappingApprovedForCosting } from './governanceRepository';
import { allocateNextNumberTx } from './numberSequenceService';
import { computeInquiryLineTotalValue } from '../domain/inquiryLineValue';
import { readMetalPriceDate, resolveInquiryMetalPricingForCosting } from '../domain/cableMetalPriceResolution';
import { getPublishedCableMetalQuotes, getPublishedCableMetalQuotesOnOrBefore, snapshotMissingInquiryMetalPrices } from './marketMetalPriceDefaultRepository';
import {
  buildInquiryMetalPricingFromMetadata,
  buildMetalPricingSnapshot,
  normalizePricingCategory,
  type InquiryMetalPricing,
} from '../domain/inquiryMetalPricing';
import type { V2CostingLineageStamp } from '../domain/v2CostingRequestService';
import { extractPriceIdMap } from '../domain/v2CostingRequestService';
import {
  auditCostingContainerStudyPin,
  resolveCostingContainerStudyPin,
  type CostingContainerStudyPinSuccess,
} from './costingContainerStudyPinService';
import { applyCostSheetEngine } from './costing/costSheetCostingService';
import type { CostSheetBreakdownPayload } from './costing/costSheetCostingService';
import type { CostSheetGateResult } from '../domain/costing/costSheetGates';
import { ALARM_BOM_CONFLICT, ALARM_ZERO_MATERIAL_COST, asAlarmCodeArray, mergeAlarmCodes, pricingAlarmsFromCostGates } from '../domain/pricingAlarms';
import { packingCostingFacts } from './packing/linePackingCosting';
import { laggingAlarmCodesOfLine } from './lagging/laggingPlan';
import type { CostSheetPlanDrumRow } from '../domain/costing/costSheetDrumStandardLength';

export type CostingPreviewStatus = 'READY' | 'NOT_READY';

export interface MaterialLinePreview {
  rawMaterialCode: string;
  rawMaterialDesc: string;
  baseConsumptionPerKm: number;
  scrapRate: number | null;
  scrapSource: 'BOM_LINE' | 'SCRAP_RULE' | 'NONE';
  adjustedConsumptionPerKm: number;
  totalConsumption: number;
  consumptionUom: string;
  unitPrice: number | null;
  priceCurrency: string;
  lineCost: number;
  originalLineCost?: number;
  originalCurrency?: string;
  fxRate?: number;
  fxRateSource?: string;
  priceId?: string;
  pricingSource?: string;
  masterPrice?: number | null;
  masterPriceCurrency?: string | null;
  masterPriceUom?: string | null;
  inquiryHeaderPrice?: number | null;
  inquiryHeaderPriceUom?: string | null;
  metalType?: string;
  calculationNotes: string;
}

export interface LayerPreview {
  componentCode: string;
  componentName: string;
  kind: string;
  outputVariable: string;
  value: string | null;
  status: 'CALCULATED' | 'NOT_CONFIGURED' | 'SKIPPED';
  expression?: string;
  notes?: string;
}

export interface CostingPreviewResult {
  status: CostingPreviewStatus;
  costingStatus: string;
  materialNumber: string;
  costingDate: string;
  currency: string;
  quantity: number;
  lengthMeters: number;
  blockingReasons: string[];
  calculationWarnings?: string[];
  errorCode?: string;
  materialBreakdown: MaterialLinePreview[];
  layers: LayerPreview[];
  totals: {
    materialCost: string;
    scrapAdjustmentCost: string;
    layerTotals: Record<string, string>;
    manufacturingTotal: string | null;
    /** Material + manufacturing rollup + configured logistics/packing. */
    lineTotal?: string;
  };
  scrapCostStatus: 'CONFIGURED' | 'NOT_CONFIGURED' | 'NOT_READY';
  configurationVersionId?: string;
  bomVersion?: number;
  engineeringRevision?: number;
  fxSnapshot?: FxSnapshotEntry[];
  resultCurrency?: string;
  unpricedMaterials?: Array<{ rawMaterialCode: string; message: string }>;
  partial?: boolean;
  extensionLayers?: {
    copper: ExtensionLayerResult;
    aluminium: ExtensionLayerResult;
    logistics: ExtensionLayerResult;
    packing: ExtensionLayerResult;
  };
  incotermChargeStatus?: 'CONFIGURED' | 'NOT_CONFIGURED';
  drumCostStatus?: 'CONFIGURED' | 'NOT_CONFIGURED';
  metalRateStatus?: 'CONFIGURED' | 'PARTIAL' | 'NOT_CONFIGURED';
  /** 'COSTSHEET' when the numbers come from the OneFlow CostSheet estimate port. */
  costingEngine?: 'COSTSHEET';
  /** engineering / bom / rawMaterials / prices / fx / drums gate verdicts. */
  gates?: CostSheetGateResult[];
  bomStatus?: 'READY' | 'BLOCKED';
  fxStatus?: 'READY' | 'BLOCKED';
  /** Full structured breakdown of the CostSheet estimate (input, result, errors). */
  costSheet?: CostSheetBreakdownPayload;
  assumedDrumPlan?: boolean;
  /** Container-study freight is inside this line's cost (financial offer must not add it again). */
  freightIncluded?: boolean;
}

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

type ScrapRuleRow = {
  id: string;
  code: string;
  scopeType: CostingScrapScopeType;
  scopeValue: string | null;
  materialClass: string | null;
  /** Set on a rule of the cost sheet (CONDUCTOR, XLPE, ...): it is for its own materials, whatever its scope says. */
  ruleName?: string | null;
  scrapRate: { toString(): string } | null;
  workflowStatus: string;
  priority: number;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
};

const SCRAP_SCOPE_SPECIFICITY: Record<CostingScrapScopeType, number> = {
  BOM_LINE: 5,
  CABLE: 4,
  FAMILY: 3,
  MATERIAL_CLASS: 2,
  GLOBAL: 1,
};

function isEffective(rule: ScrapRuleRow, costingDate: Date): boolean {
  if (rule.workflowStatus !== 'ACTIVE') return false;
  if (rule.effectiveFrom && costingDate < rule.effectiveFrom) return false;
  if (rule.effectiveTo && costingDate > rule.effectiveTo) return false;
  return true;
}

function normalizeScrapClass(value: string | null | undefined): string {
  return (value || '').trim().toUpperCase();
}

function scrapRuleClassKey(rule: ScrapRuleRow): string {
  return normalizeScrapClass(rule.scopeValue) || normalizeScrapClass(rule.materialClass);
}

function scrapRuleMatchesLine(
  rule: ScrapRuleRow,
  bomLine: { rawMaterialCode: string },
  cableFamily: string | null,
  materialNumber: string,
  materialCategory: string | null | undefined
): boolean {
  if (rule.scopeType === 'GLOBAL') return true;
  if (rule.scopeType === 'CABLE') return rule.scopeValue === materialNumber;
  if (rule.scopeType === 'FAMILY') return Boolean(cableFamily) && rule.scopeValue === cableFamily;
  if (rule.scopeType === 'BOM_LINE') return rule.scopeValue === bomLine.rawMaterialCode;
  if (rule.scopeType === 'MATERIAL_CLASS') {
    const ruleClass = scrapRuleClassKey(rule);
    const lineClass = normalizeScrapClass(materialCategory);
    return Boolean(ruleClass) && Boolean(lineClass) && ruleClass === lineClass;
  }
  return false;
}

export type ScrapRateResolution = {
  rate: number | null;
  source: 'BOM_LINE' | 'SCRAP_RULE' | 'NONE';
  blocking?: string;
  errorCode?: 'BUSINESS_RULE_REQUIRED';
};

/** BOM line % first; else most specific ACTIVE CostingScrapRule, then lowest priority. Equal remaining overlap is BUSINESS_RULE_REQUIRED. */
export function resolveScrapRate(
  bomLine: { scrapPercentage?: number | null; rawMaterialCode: string },
  cableFamily: string | null,
  materialNumber: string,
  rules: ScrapRuleRow[],
  costingDate: Date,
  materialCategory?: string | null
): ScrapRateResolution {
  if (bomLine.scrapPercentage != null && Number(bomLine.scrapPercentage) >= 0) {
    return { rate: Number(bomLine.scrapPercentage), source: 'BOM_LINE' };
  }

  const matches = rules.filter(
    (rule) =>
      // The cost sheet reads its own named rules, one per kind of material (and says when two share a name).
      !rule.ruleName &&
      isEffective(rule, costingDate) &&
      scrapRuleMatchesLine(rule, bomLine, cableFamily, materialNumber, materialCategory)
  );

  if (matches.length === 0) return { rate: null, source: 'NONE' };

  const maxSpecificity = Math.max(...matches.map((rule) => SCRAP_SCOPE_SPECIFICITY[rule.scopeType] || 0));
  const mostSpecific = matches.filter((rule) => (SCRAP_SCOPE_SPECIFICITY[rule.scopeType] || 0) === maxSpecificity);
  const lowestPriority = Math.min(...mostSpecific.map((rule) => rule.priority));
  const winners = mostSpecific.filter((rule) => rule.priority === lowestPriority);

  if (winners.length > 1) {
    const codes = winners.map((rule) => rule.code).sort().join(', ');
    return {
      rate: null,
      source: 'NONE',
      errorCode: 'BUSINESS_RULE_REQUIRED',
      blocking: `Overlapping ACTIVE scrap rules (${codes}) share the same scope type and priority — BUSINESS_RULE_REQUIRED.`,
    };
  }

  const best = winners[0];
  if (best.scrapRate == null) {
    return {
      rate: null,
      source: 'NONE',
      blocking: `Scrap rule ${best.code} is ACTIVE but has no governed rate — NOT_READY.`,
    };
  }

  return { rate: Number(best.scrapRate), source: 'SCRAP_RULE' };
}

async function loadGovernedExchangeRates(_costingDate: Date): Promise<GovernedExchangeRateRecord[]> {
  const prisma = requirePrisma();
  const rows = await prisma.costingExchangeRate.findMany({
    where: { isCurrent: true, status: 'ACTIVE', workflowStatus: { in: ['ACTIVE', 'APPROVED'] } },
  });
  return rows.map((r) => ({
    fromCurrency: r.fromCurrency,
    toCurrency: r.toCurrency,
    rate: Number(r.rate),
    buyRate: storedBuyRate(r),
    effectiveFrom: r.effectiveFrom,
    effectiveTo: r.effectiveTo,
    workflowStatus: r.workflowStatus,
    code: r.code,
    approvedAt: r.approvedAt,
    createdAt: r.createdAt,
  }));
}

async function metalPricingForCosting(
  metadata: Record<string, unknown> | undefined,
  currency: string
) {
  const inquiry = buildInquiryMetalPricingFromMetadata(metadata, currency);
  const metalDate = readMetalPriceDate(metadata);
  const published = metalDate
    ? await getPublishedCableMetalQuotesOnOrBefore(metalDate)
    : await getPublishedCableMetalQuotes();
  return resolveInquiryMetalPricingForCosting(inquiry, published).pricing;
}

function buildFxContextForRequest(
  request: StructuredCostingRequest,
  costingDate: Date,
  governedRates: GovernedExchangeRateRecord[]
) {
  const base = buildFxContextFromCommercialMetadata(
    request.currency,
    costingDate,
    request.commercialMetadata,
    governedRates
  );
  if (request.fxContext) {
    return { ...base, ...request.fxContext, governedRates };
  }
  return base;
}

/** What a dry run (Costing's cost preview) knows the costing write path would have made true before the costing. */
export interface CostingPreviewOverrides {
  /** The cable's engineering mapping as the costing auto-approval would leave it (nothing was written). */
  engineeringMapping?: { status: string; revision: number };
}

export async function executeCostingPreview(
  request: StructuredCostingRequest,
  overrides: CostingPreviewOverrides = {}
): Promise<CostingPreviewResult> {
  const prisma = requirePrisma();
  const matNo = request.materialNumber.trim();
  // R13-10A: a line pinned to a cable version is costed with that version's BOM version.
  const pinnedCable = await loadPinnedCableVersion(matNo, request.cableVersionId);
  const effectiveBomVersion = await resolveEffectiveBomVersion(matNo, new Date(request.costingDate), pinnedCable?.bomVersionNo ?? request.bomVersion);

  const costingReq: CostingRequest = {
    materialNumber: matNo,
    costingDate: request.costingDate,
    quantity: request.quantity,
    lengthMeters: request.lengthMeters,
    currency: request.currency,
  };

  const val = validateCostingRequestInputs(costingReq);
  const baseBlocking: string[] = [...val.errors];

  const [cable, storedMapping, governedBoms, sourceBoms, conflicts, rawMaterials, approvedPrices, scrapRules, governedExchangeRates] =
    await Promise.all([
      prisma.cableMaster.findUnique({ where: { materialNumber: matNo } }),
      prisma.cableEngineeringMapping.findFirst({ where: { materialNumber: matNo, isCurrent: true } }),
      prisma.governedBomLine.findMany({ where: { cableMaterialNumber: matNo, status: 'APPROVED', ...(effectiveBomVersion != null ? { bomVersion: effectiveBomVersion } : {}) } }),
      prisma.cableBomLine.findMany({ where: { cableMaterialNumber: matNo, ...(effectiveBomVersion != null ? { bomVersion: effectiveBomVersion } : {}) } }),
      prisma.bomDuplicateObservation.findMany({ where: { cableMaterialNumber: matNo } }),
      prisma.rawMaterial.findMany(),
      prisma.rawMaterialPrice.findMany({
        where: { status: 'ACTIVE', isCurrent: true },
      }),
      prisma.costingScrapRule.findMany({ where: { isCurrent: true, status: 'ACTIVE' } }),
      loadGovernedExchangeRates(val.costingDate),
    ]);

  if (!cable) {
    return notReadyResult(request, val, [`Cable Master "${matNo}" not found.`], 'CABLE_NOT_FOUND');
  }
  // A dry run reads the mapping as the auto-approval would leave it: created from the Cable Master when missing,
  // its empty fields filled from it, with the approved status.
  const mappingOverride = overrides.engineeringMapping;
  const mapping = mappingOverride
    ? {
        status: mappingOverride.status,
        revision: mappingOverride.revision,
        family: storedMapping?.family ?? cable.family,
        voltage: storedMapping?.voltage ?? cable.voltage,
        conductor: storedMapping?.conductor ?? cable.conductor,
        conductorSize: storedMapping?.conductorSize ?? cable.conductorSize,
        cores: storedMapping?.cores ?? cable.cores,
        insulation: storedMapping?.insulation ?? cable.insulation,
      }
    : storedMapping;

  const rmMap = new Map(
    rawMaterials.map((r) => [
      r.code.toUpperCase(),
      {
        code: r.code,
        description: r.description,
        uom: r.uom,
        pricingCategory: r.pricingCategory,
        metalType: r.metalType,
      },
    ])
  );
  const rmCategoryByCode = new Map(rawMaterials.map((r) => [r.code.toUpperCase(), r.category]));
  const rmPricingCategoryByCode = new Map(
    rawMaterials.map((r) => [r.code.toUpperCase(), normalizePricingCategory(r.pricingCategory)])
  );

  const inquiryMetalPricing = await metalPricingForCosting(
    request.commercialMetadata as Record<string, unknown> | undefined,
    request.currency
  );

  const fxContext = buildFxContextForRequest(request, val.costingDate, governedExchangeRates);

  const context: CostingContext = {
    cable: { materialNumber: cable.materialNumber, description: cable.description },
    engineeringMapping: mapping
      ? {
          status: mapping.status,
          revision: mapping.revision,
          family: mapping.family,
          voltage: mapping.voltage,
          conductor: mapping.conductor,
          conductorSize: mapping.conductorSize,
          cores: mapping.cores,
          insulation: mapping.insulation,
        }
      : null,
    governedBomLines: governedBoms.map((g) => ({
      rawMaterialCode: g.rawMaterialCode,
      rawMaterialDesc: rmMap.get(g.rawMaterialCode.toUpperCase())?.description,
      consumption: Number(g.consumption),
      uom: g.uom,
      bomVersion: g.bomVersion,
      status: g.status,
    })),
    sourceBomLines: sourceBoms.map((s) => ({
      rawMaterialCode: s.rawMaterialCode,
      rawMaterialDesc: rmMap.get(s.rawMaterialCode.toUpperCase())?.description,
      consumption: Number(s.consumption),
      uom: s.uom,
      bomVersion: s.bomVersion,
    })),
    bomConflicts: conflicts.map((c) => ({
      conflictId: c.conflictId,
      rawMaterialCode: c.rawMaterialCode,
      investigationStatus: c.investigationStatus,
    })),
    rawMaterials: rmMap,
    rawMaterialPricingCategories: rmPricingCategoryByCode,
    inquiryMetalPricing,
    approvedPrices: approvedPrices.map((p) => ({
      id: p.id,
      rawMaterialCode: p.rawMaterialCode,
      price: p.price != null ? Number(p.price) : null,
      currency: p.currency,
      uom: p.uom,
      effectiveFrom: p.effectiveFrom,
      effectiveTo: p.effectiveTo,
      supplier: p.supplier,
      source: p.source,
      priceBasis: p.priceBasis,
      workflowStatus: p.workflowStatus,
      isCurrent: p.isCurrent,
      revision: p.revision,
      temporalStatus: p.temporalStatus,
    })),
    fxContext,
    tolerateMissingRawMaterials: request.tolerateMissingRawMaterials === true,
  };

  costingReq.fxContext = fxContext;

  const gateCheck = evaluateCostingGates(matNo, val.costingDate, val.currency, context);
  const blockingReasons = [...baseBlocking, ...gateCheck.blockingReasons];

  // Gate 5 — optional published configuration
  let configVersion: {
    id: string;
    status: string;
    workflowStatus: string;
    formulas: Array<{
      code: string;
      name: string;
      outputVariableCode: string;
      assignmentScope: string;
      assignmentValue: string | null;
      assignmentPriority: number;
      status: string;
      component: { code: string; name: string; kind: string; sortOrder: number } | null;
      versions: Array<{ expression: string; status: string }>;
    }>;
  } | null = null;

  if (request.configurationVersionId) {
    configVersion = await prisma.costingConfigurationVersion.findUnique({
      where: { id: request.configurationVersionId },
      include: {
        formulas: {
          where: { status: 'ACTIVE' },
          include: {
            component: true,
            versions: { where: { status: 'ACTIVE' }, orderBy: { versionNo: 'desc' }, take: 1 },
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });

    if (!configVersion) {
      blockingReasons.push('Gate 5 Failed: Requested configuration version not found.');
    } else if (configVersion.workflowStatus !== 'ACTIVE' && configVersion.status !== 'ACTIVE') {
      blockingReasons.push(
        `Gate 5 Failed: Configuration version is not ACTIVE (workflow=${configVersion.workflowStatus}).`
      );
    }
  }

  // A line pinned to a cable version is costed with that version's family (its margin rule), not today's mapping or cable.
  const cableFamily = cableFamilyForCosting(pinnedCable, mapping, cable);
  const governedWithScrap = governedBoms.map((g) => ({
    ...g,
    scrapPercentage: g.scrapPercentage != null ? Number(g.scrapPercentage) : null,
  }));

  const materialBreakdown: MaterialLinePreview[] = [];
  let scrapBlocking: string | undefined;
  let scrapErrorCode: 'BUSINESS_RULE_REQUIRED' | undefined;
  let hasScrapApplied = false;
  let totalMaterial = CostingDecimal.zero();
  let totalScrapAdj = CostingDecimal.zero();
  let fxSnapshot: FxSnapshotEntry[] | undefined;

  let materialEngineResult: ReturnType<typeof calculateCableManufacturingCost> | null = null;
  if (gateCheck.ready && val.valid) {
    materialEngineResult = calculateCableManufacturingCost(costingReq, context);
    if (!materialEngineResult.success) {
      blockingReasons.push(...materialEngineResult.blockingReasons);
      fxSnapshot = materialEngineResult.fxSnapshot;
    } else {
      fxSnapshot = materialEngineResult.fxSnapshot;
    }
  }

  if (gateCheck.ready && val.valid && materialEngineResult?.success) {
    const effectiveBom =
      governedWithScrap.length > 0
        ? governedWithScrap
        : sourceBoms.map((s) => ({ ...s, scrapPercentage: null as number | null }));

    for (const line of effectiveBom) {
      const rm = rmMap.get(line.rawMaterialCode.toUpperCase());
      if (!rm) continue;

      const scrapRes = resolveScrapRate(
        { scrapPercentage: line.scrapPercentage, rawMaterialCode: line.rawMaterialCode },
        cableFamily,
        matNo,
        scrapRules as ScrapRuleRow[],
        val.costingDate,
        rmCategoryByCode.get(line.rawMaterialCode.toUpperCase())
      );

      if (scrapRes.blocking) scrapBlocking = scrapRes.blocking;
      if (scrapRes.errorCode) scrapErrorCode = scrapRes.errorCode;

      const baseConsumption = Number(line.consumption);
      const scrapRate = scrapRes.rate;
      const adjustedConsumption =
        scrapRate != null ? baseConsumption * (1 + scrapRate) : baseConsumption;

      if (scrapRate != null) hasScrapApplied = true;

      const baseCalc = calculateMaterialLineCost(
        baseConsumption,
        val.lengthMeters,
        val.quantity,
        line.uom,
        0,
        line.uom,
        'PER_KG'
      );

      const existingLine = materialEngineResult.costingLines.find(
        (l) => l.rawMaterialCode.toUpperCase() === line.rawMaterialCode.toUpperCase()
      );

      let unitPrice: number | null = existingLine?.price ?? null;
      let lineCost = 0;
      let priceCurrency = existingLine?.priceCurrency || val.currency;
      let priceId = existingLine?.priceId;
      let notes = baseCalc.calculationNotes;

      if (existingLine && unitPrice != null) {
        const baseLineCost = existingLine.lineCost;
        // Direct Raw Material Cost excludes scrap: Consumption × Applied Price only.
        lineCost = baseLineCost;
        notes = existingLine.calculationNotes || notes;
        if (scrapRate != null) {
          const scrapOnlyCost =
            baseConsumption > 0
              ? Math.round((baseLineCost * scrapRate + Number.EPSILON) * 100) / 100
              : 0;
          notes += ` (scrap ${(scrapRate * 100).toFixed(2)}% from ${scrapRes.source}; not included in direct RM cost)`;
          totalScrapAdj = totalScrapAdj.add(new CostingDecimal(String(scrapOnlyCost)));
        }
        totalMaterial = totalMaterial.add(new CostingDecimal(String(baseLineCost)));
      }

      materialBreakdown.push({
        rawMaterialCode: line.rawMaterialCode,
        rawMaterialDesc: rm.description,
        baseConsumptionPerKm: baseConsumption,
        scrapRate,
        scrapSource: scrapRes.source,
        adjustedConsumptionPerKm: adjustedConsumption,
        totalConsumption: baseCalc.totalConsumption,
        consumptionUom: line.uom,
        unitPrice,
        priceCurrency,
        lineCost,
        originalLineCost: existingLine?.originalLineCost,
        originalCurrency: existingLine?.originalCurrency,
        fxRate: existingLine?.fxRate,
        fxRateSource: existingLine?.fxRateSource,
        priceId,
        pricingSource: existingLine?.pricingSource,
        masterPrice: existingLine?.masterPrice,
        masterPriceCurrency: existingLine?.masterPriceCurrency,
        masterPriceUom: existingLine?.masterPriceUom,
        inquiryHeaderPrice: existingLine?.inquiryHeaderPrice,
        inquiryHeaderPriceUom: existingLine?.inquiryHeaderPriceUom,
        metalType: existingLine?.metalType || rm.metalType || 'NONE',
        calculationNotes: notes,
      });
    }
  }

  const layers: LayerPreview[] = [];
  const layerTotals: Record<string, string> = {};
  const variableValues: Record<string, string> = {
    MATERIAL_COST: totalMaterial.toString(),
    QUANTITY: String(val.quantity),
    LENGTH_METERS: String(val.lengthMeters),
    ...(request.layerInputs
      ? Object.fromEntries(Object.entries(request.layerInputs).map(([k, v]) => [k, String(v)]))
      : {}),
  };

  if (configVersion && gateCheck.ready && blockingReasons.length === 0) {
    const sortedFormulas = selectFormulasForCable(
      [...configVersion.formulas],
      { materialNumber: matNo, family: cableFamily }
    ).sort(
      (a, b) =>
        (a.assignmentPriority ?? 100) - (b.assignmentPriority ?? 100) ||
        (a.component?.sortOrder ?? 0) - (b.component?.sortOrder ?? 0)
    );

    for (const formula of sortedFormulas) {
      const activeVersion = formula.versions[0];
      const componentCode = formula.component?.code || 'OTHER';

      if (!activeVersion) {
        layers.push({
          componentCode,
          componentName: formula.component?.name || formula.name,
          kind: formula.component?.kind || 'OTHER',
          outputVariable: formula.outputVariableCode,
          value: null,
          status: 'NOT_CONFIGURED',
          notes: 'No active formula version.',
        });
        continue;
      }

      try {
        const preview = previewFormula({
          expression: activeVersion.expression,
          outputVariable: formula.outputVariableCode,
          registry: [],
          existingFormulas: [],
          variableValues,
        });

        if (preview.valid && preview.result != null) {
          variableValues[formula.outputVariableCode] = String(preview.result);
          layerTotals[componentCode] = String(preview.result);
          layers.push({
            componentCode,
            componentName: formula.component?.name || formula.name,
            kind: formula.component?.kind || 'OTHER',
            outputVariable: formula.outputVariableCode,
            value: String(preview.result),
            status: 'CALCULATED',
            expression: activeVersion.expression,
          });
        } else {
          layers.push({
            componentCode,
            componentName: formula.component?.name || formula.name,
            kind: formula.component?.kind || 'OTHER',
            outputVariable: formula.outputVariableCode,
            value: null,
            status: 'NOT_CONFIGURED',
            expression: activeVersion.expression,
            notes: preview.errors?.map((e) => e.message).join('; '),
          });
        }
      } catch (err) {
        layers.push({
          componentCode,
          componentName: formula.component?.name || formula.name,
          kind: formula.component?.kind || 'OTHER',
          outputVariable: formula.outputVariableCode,
          value: null,
          status: 'NOT_CONFIGURED',
          expression: activeVersion.expression,
          notes: err instanceof Error ? err.message : 'Evaluation failed',
        });
      }
    }
  }

  const scrapCostStatus: 'CONFIGURED' | 'NOT_CONFIGURED' | 'NOT_READY' = scrapBlocking
    ? 'NOT_READY'
    : hasScrapApplied
      ? 'CONFIGURED'
      : 'NOT_CONFIGURED';

  const optionalWarnings: string[] = [...(materialEngineResult?.warnings ?? [])];
  // A pinned BOM version that is no longer approved is read as it was, with an alarm (never a refusal).
  const pinnedBomAlarm = pinnedCable ? await pinnedBomVersionAlarm(matNo, pinnedCable.bomVersionNo) : null;
  if (pinnedBomAlarm) optionalWarnings.push(pinnedBomAlarm);
  for (const costed of materialEngineResult?.costingLines ?? []) {
    if (costed.uomWarning && !optionalWarnings.includes(costed.uomWarning)) optionalWarnings.push(costed.uomWarning);
  }
  if (scrapBlocking && scrapErrorCode === 'BUSINESS_RULE_REQUIRED') {
    blockingReasons.push(scrapBlocking);
  } else if (scrapBlocking) {
    optionalWarnings.push(scrapBlocking);
  }

  const structuralReady = blockingReasons.length === 0 && gateCheck.ready && val.valid;
  const isReady = structuralReady;
  const materialCostStr = totalMaterial.toString();

  return {
    status: isReady ? 'READY' : 'NOT_READY',
    costingStatus: !isReady ? 'BLOCKED' : optionalWarnings.length ? 'CALCULATED_WITH_WARNINGS' : 'PREVIEW_READY',
    materialNumber: matNo,
    costingDate: val.costingDate.toISOString().slice(0, 10),
    currency: normalizeCostingCurrency(val.currency) || val.currency,
    quantity: val.quantity,
    lengthMeters: val.lengthMeters,
    blockingReasons,
    calculationWarnings: optionalWarnings,
    errorCode: isReady ? undefined : scrapErrorCode || gateCheck.errorCode || 'COSTING_NOT_READY',
    materialBreakdown,
    layers,
    totals: {
      materialCost: materialCostStr,
      scrapAdjustmentCost: totalScrapAdj.toString(),
      layerTotals,
      manufacturingTotal: layers.length > 0 ? variableValues.EX_WORK_COST || materialCostStr : null,
    },
    scrapCostStatus,
    configurationVersionId: request.configurationVersionId,
    bomVersion: governedBoms[0]?.bomVersion,
    engineeringRevision: mapping?.revision,
    fxSnapshot,
    resultCurrency: normalizeCostingCurrency(val.currency) || val.currency,
    unpricedMaterials: materialEngineResult?.unpricedMaterials,
    partial: Boolean(materialEngineResult?.partial),
  };
}

export interface InquiryLineCostingResult extends CostingPreviewResult {
  calculationId?: string;
  costingRunId?: string;
  persisted: boolean;
  containerStudyResultId?: string | null;
}

export async function resolveActiveConfigurationVersion(costingDate: Date): Promise<string | undefined> {
  const prisma = requirePrisma();
  const version = await prisma.costingConfigurationVersion.findFirst({
    where: {
      workflowStatus: 'ACTIVE',
      OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: costingDate } }],
      AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: costingDate } }] }],
    },
    orderBy: [{ isCurrent: 'desc' }, { versionNo: 'desc' }],
  });
  return version?.id;
}

export interface InquiryLineCostingOptions {
  persist: boolean;
  inquiryId?: string;
  inquiryLineId?: string;
  configurationVersionId?: string;
  v2Lineage?: V2CostingLineageStamp;
  containerStudyResultId?: string | null;
}

/**
 * Costing done (Technical Office path) computes a line's costing before its drum plan is written and saves it in
 * its own transaction: these say how. Every other caller leaves them out and keeps the behaviour it always had.
 */
export interface InquiryLineCostingComputeHooks {
  /** The inquiry metadata (with missing published metal rates already filled) used instead of writing it here. */
  inquiryMetadata?: Record<string, unknown>;
  /** The drum rows of a drum plan that is not in the database yet. */
  drumPlanRows?: CostSheetPlanDrumRow[];
  /**
   * Costing's cost preview: the same computation, with the persist path's governance write (the engineering
   * mapping auto-approval) only worked out, not made. Needs inquiryMetadata so no metal rate is written either.
   */
  dryRun?: boolean;
}

type ExtensionStamp = {
  extensionLayers: Awaited<ReturnType<typeof resolveAllExtensionLayers>>;
  incotermChargeStatus: 'CONFIGURED' | 'NOT_CONFIGURED';
  drumCostStatus: 'CONFIGURED' | 'NOT_CONFIGURED';
  metalRateStatus: 'CONFIGURED' | 'PARTIAL' | 'NOT_CONFIGURED';
};

/** A line costing computed and ready to be saved (nothing of it is in the database yet). */
export interface ComputedInquiryLineCosting {
  request: StructuredCostingRequest;
  options: InquiryLineCostingOptions;
  preview: CostingPreviewResult;
  extensionStamp: ExtensionStamp;
  csPin: CostingContainerStudyPinSuccess | null;
  configVersionId: string | undefined;
  lineTotalFinal: number;
  materialCost: number;
  manufacturingTotal: number;
  inputSnapshot: Record<string, unknown>;
  referenceSnapshot: Record<string, unknown>;
  outputSnapshot: Record<string, unknown>;
  /** The metal prices and FX context the cost sheet engine was given (read by Costing's cost preview; not saved). */
  costSheetContext: { metalPricing: InquiryMetalPricing; fxContext: FxConversionContext };
}

export type InquiryLineCostingComputeOutcome =
  | { kind: 'result'; result: InquiryLineCostingResult }
  | { kind: 'notReady'; result: InquiryLineCostingResult }
  | { kind: 'ready'; computed: ComputedInquiryLineCosting };

/**
 * Computes a line costing without saving it. The persist path still has its two governance side effects here, as
 * it always had: it fills missing published metal rates on the inquiry (unless hooks.inquiryMetadata gives them)
 * and creates / approves the cable's engineering mapping from the Cable Master so Gate 1 can pass.
 */
export async function computeInquiryLineCosting(
  request: StructuredCostingRequest,
  actor: { id?: string; name?: string; email?: string },
  options: InquiryLineCostingOptions,
  hooks: InquiryLineCostingComputeHooks = {}
): Promise<InquiryLineCostingComputeOutcome> {
  const prisma = requirePrisma();

  let csPin: CostingContainerStudyPinSuccess | null = null;
  if (options.inquiryId) {
    const pin = await resolveCostingContainerStudyPin({
      inquiryId: options.inquiryId,
      inquiryLineId: options.inquiryLineId,
      requestedResultId: options.containerStudyResultId,
    });
    if (pin.ok === false) {
      const val = validateCostingRequestInputs(request);
      return {
        kind: 'result',
        result: {
          ...notReadyResult(request, val, pin.blockingReasons, pin.code),
          persisted: false,
          containerStudyResultId: null,
        },
      };
    }
    csPin = pin;
  }

  if (hooks.dryRun && !hooks.inquiryMetadata) throw new Error('A costing dry run needs the inquiry metadata.');
  if (options.inquiryId && options.persist && !request.previewOnly) {
    const snapped = hooks.inquiryMetadata ?? (await snapshotMissingInquiryMetalPrices(options.inquiryId));
    request = { ...request, commercialMetadata: snapped };
  }

  let configVersionId = request.configurationVersionId || options.configurationVersionId;
  if (!configVersionId && !request.previewOnly) {
    const costingDate = new Date(request.costingDate);
    configVersionId = await resolveActiveConfigurationVersion(costingDate);
  }

  // R13-10A: a line is costed with the cable version it was made with, whichever path built the request.
  const cableVersionId = request.cableVersionId ?? (await cableVersionIdOfLine(options.inquiryLineId, request.materialNumber.trim()));
  const previewRequest: StructuredCostingRequest = {
    ...request,
    ...(cableVersionId ? { cableVersionId } : {}),
    configurationVersionId: configVersionId,
    inquiryLineId: options.inquiryLineId,
    previewOnly: request.previewOnly,
  };

  // A cable that waits for the Technical Office after an import, or that it rejected, is not costed on any path, saved or previewed.
  const costed = await prisma.cableMaster.findUnique({ where: { materialNumber: request.materialNumber.trim() }, select: { approvalStatus: true } });
  const notCosted = cableNotCostedReason(request.materialNumber.trim(), costed?.approvalStatus);
  if (notCosted) {
    return {
      kind: 'result',
      result: {
        ...notReadyResult(previewRequest, validateCostingRequestInputs(request), [notCosted], 'CABLE_NOT_APPROVED'),
        persisted: false,
        containerStudyResultId: csPin?.containerStudyResultId ?? null,
      },
    };
  }

  const overrides: CostingPreviewOverrides = {};
  if (options.persist && !request.previewOnly) {
    const mapping = await ensureEngineeringMappingApprovedForCosting(request.materialNumber.trim(), actor, { dryRun: hooks.dryRun });
    // Every other gate is a warning on a saved cost; a mapping an engineer rejected or cancelled is not costed.
    if (mapping.status === 'BLOCKED') {
      const val = validateCostingRequestInputs(request);
      const reason = `The engineering mapping of cable ${request.materialNumber.trim()} was rejected or cancelled, so it is not costed. Technical Office: correct it under Master Data > Engineering Mapping, submit it again and approve it.`;
      return {
        kind: 'result',
        result: {
          ...notReadyResult(previewRequest, val, [reason], 'ENGINEERING_NOT_APPROVED'),
          persisted: false,
          containerStudyResultId: csPin?.containerStudyResultId ?? null,
        },
      };
    }
    if (hooks.dryRun && mapping.status === 'READY' && 'revision' in mapping) {
      overrides.engineeringMapping = { status: 'APPROVED', revision: mapping.revision };
    }
  }

  const preview = await executeCostingPreview(previewRequest, overrides);

  const costSheetMetalPricing = await metalPricingForCosting(
    request.commercialMetadata as Record<string, unknown> | undefined,
    request.currency
  );
  const costSheetDate = new Date(preview.costingDate);
  const costSheetFx = buildFxContextForRequest(request, costSheetDate, await loadGovernedExchangeRates(costSheetDate));
  const costSheet = await applyCostSheetEngine(preview, {
    // previewRequest: the same request with the line's cable version, so the cost sheet reads the BOM and weight of that version too.
    request: previewRequest,
    inquiryId: options.inquiryId,
    inquiryLineId: options.inquiryLineId,
    drumPlanId: options.v2Lineage?.drumPlanId,
    drumPlanRows: hooks.drumPlanRows,
    csPin,
    inquiryMetalPricing: costSheetMetalPricing,
    fxContext: costSheetFx,
  });

  const meta = (request.commercialMetadata || {}) as Record<string, unknown>;
  const extensionLayers = await resolveAllExtensionLayers({
    costingDate: request.costingDate,
    currency: request.currency,
    incoterm: (meta.incoterms as string) || (meta.incoterm as string) || null,
    destination: (meta.deliveryDestination as string) || null,
    drumCode: (meta.drumType as string) || null,
    copperRate: meta.copperPriceRate != null ? Number(meta.copperPriceRate) : null,
    aluminiumRate: meta.aluminiumPriceRate != null ? Number(meta.aluminiumPriceRate) : null,
  });
  const extensionStamp = {
    extensionLayers,
    incotermChargeStatus:
      extensionLayers.logistics.status === 'CONFIGURED' ? ('CONFIGURED' as const) : ('NOT_CONFIGURED' as const),
    drumCostStatus:
      extensionLayers.packing.status === 'CONFIGURED' ? ('CONFIGURED' as const) : ('NOT_CONFIGURED' as const),
    metalRateStatus:
      extensionLayers.copper.status === 'CONFIGURED' && extensionLayers.aluminium.status === 'CONFIGURED'
        ? ('CONFIGURED' as const)
        : extensionLayers.copper.status === 'CONFIGURED' || extensionLayers.aluminium.status === 'CONFIGURED'
          ? ('PARTIAL' as const)
          : ('NOT_CONFIGURED' as const),
  };

  const materialCostNumber = Number(preview.totals.materialCost);
  const manufacturingNumber = preview.totals.manufacturingTotal
    ? Number(preview.totals.manufacturingTotal)
    : null;
  const lineTotal = computeInquiryLineTotalValue({
    materialCost: Number.isFinite(materialCostNumber) ? materialCostNumber : 0,
    manufacturingTotal: manufacturingNumber,
    logisticsAmount:
      extensionLayers.logistics.status === 'CONFIGURED' ? extensionLayers.logistics.amount : null,
    packingAmount:
      extensionLayers.packing.status === 'CONFIGURED' ? extensionLayers.packing.amount : null,
  });
  // The CostSheet estimate already carries drums (packing), overheads and freight: nothing else is added to it.
  const lineTotalFinal = costSheet.ok && costSheet.lineTotal != null ? costSheet.lineTotal : lineTotal;
  preview.totals.lineTotal = String(lineTotalFinal);

  const optionalLayerWarnings: string[] = [];
  if (costSheet.ok) {
    optionalLayerWarnings.push('Logistics and packing come from the CostSheet estimate (freight, drums); separate extension-layer charges are not added.');
  } else {
    if (extensionLayers.logistics.status !== 'CONFIGURED') {
      optionalLayerWarnings.push('Logistics charge was not available and was treated as 0.');
    }
    if (extensionLayers.packing.status !== 'CONFIGURED') {
      optionalLayerWarnings.push('Packing / drum charge was not available and was treated as 0.');
    }
  }
  if (csPin?.warnings.length) {
    optionalLayerWarnings.push(...csPin.warnings);
  }
  preview.calculationWarnings = [...(preview.calculationWarnings || []), ...optionalLayerWarnings];
  if (preview.status === 'READY' && preview.calculationWarnings.length > 0) {
    preview.costingStatus = 'CALCULATED_WITH_WARNINGS';
  }

  if (!options.persist || request.previewOnly) {
    return {
      kind: 'result',
      result: {
        ...preview,
        ...extensionStamp,
        persisted: false,
        containerStudyResultId: csPin?.containerStudyResultId ?? null,
      },
    };
  }

  if (preview.status === 'NOT_READY') {
    const alarms = (preview.blockingReasons || []).filter(Boolean).map((r) => `ALARM: ${r}`);
    preview.calculationWarnings = [...(preview.calculationWarnings || []), ...alarms];
    preview.blockingReasons = [];
    preview.status = 'READY';
    preview.costingStatus = 'CALCULATED_WITH_WARNINGS';
  }

  const materialCost = Number.isFinite(materialCostNumber) ? materialCostNumber : 0;
  const manufacturingTotal = manufacturingNumber != null ? manufacturingNumber : materialCost;

  const inquiryMetalPricing = await metalPricingForCosting(
    request.commercialMetadata as Record<string, unknown> | undefined,
    request.currency
  );
  const metalPricingSnapshot = buildMetalPricingSnapshot(inquiryMetalPricing);
  const rawMaterialPriceIds = extractPriceIdMap(preview);
  // The lineage lists the governed rows of the BOM version this run used: the same filter the preview read them with.
  const usedCable = await loadPinnedCableVersion(request.materialNumber.trim(), cableVersionId);
  const usedBomVersion = await resolveEffectiveBomVersion(request.materialNumber.trim(), new Date(request.costingDate), usedCable?.bomVersionNo ?? request.bomVersion);
  const governedBomRows = await prisma.governedBomLine.findMany({
    where: { cableMaterialNumber: request.materialNumber.trim(), status: 'APPROVED', ...(usedBomVersion != null ? { bomVersion: usedBomVersion } : {}) },
    select: { id: true },
  });

  const inputSnapshot = {
    materialNumber: request.materialNumber,
    costingDate: request.costingDate,
    quantity: request.quantity,
    lengthMeters: request.lengthMeters,
    currency: request.currency,
    configurationVersionId: configVersionId,
    layerInputs: request.layerInputs,
    inquiryLineId: options.inquiryLineId,
    inquiryId: options.inquiryId,
    commercialMetadata: request.commercialMetadata,
    metalPricingSnapshot,
    fxSnapshot: preview.fxSnapshot,
    resultCurrency: preview.resultCurrency || request.currency,
    ...(options.v2Lineage
      ? {
          workflowChannel: options.v2Lineage.workflowChannel,
          v2Handoff: options.v2Lineage.v2Handoff,
        }
      : {}),
    containerStudyResultId: csPin?.containerStudyResultId ?? null,
    containerStudyShipping: csPin?.shipping ?? null,
    containerStudyPinWarnings: csPin?.warnings ?? [],
    // The cable version this run read (its design, weight and BOM); null when none. Runs saved before this have no such key.
    cableVersionId: usedCable?.id ?? null,
  };

  const referenceSnapshot = {
    bomVersion: preview.bomVersion,
    engineeringRevision: preview.engineeringRevision,
    configurationVersionId: configVersionId,
    scrapCostStatus: preview.scrapCostStatus,
    governedBomLineIds: governedBomRows.map((g) => g.id),
    rawMaterialPriceIds,
    marketMetalSnapshot: metalPricingSnapshot,
    costingEngine: preview.costingEngine ?? null,
    ...(options.v2Lineage
      ? {
          configurationSnapshotId: options.v2Lineage.configurationSnapshotId,
          cuttingLengthPlanId: options.v2Lineage.cuttingLengthPlanId,
          drumPlanId: options.v2Lineage.drumPlanId,
          drumPlanVersionNo: options.v2Lineage.drumPlanVersionNo,
          workflowChannel: options.v2Lineage.workflowChannel,
        }
      : {}),
    containerStudyResultId: csPin?.containerStudyResultId ?? null,
    containerStudyShipping: csPin?.shipping ?? null,
  };

  const outputSnapshot = {
    materialBreakdown: preview.materialBreakdown,
    layers: preview.layers,
    totals: preview.totals,
    costingStatus: preview.costingStatus,
    scrapCostStatus: preview.scrapCostStatus,
    fxSnapshot: preview.fxSnapshot,
    resultCurrency: preview.resultCurrency || request.currency,
    ...extensionStamp,
    ...(preview.costingEngine
      ? {
          costingEngine: preview.costingEngine,
          costSheet: preview.costSheet,
          gates: preview.gates,
          bomStatus: preview.bomStatus,
          fxStatus: preview.fxStatus,
          assumedDrumPlan: preview.assumedDrumPlan,
          freightIncluded: preview.freightIncluded === true,
        }
      : {}),
  };

  return {
    kind: 'ready',
    computed: {
      request,
      options,
      preview,
      extensionStamp,
      csPin,
      configVersionId,
      lineTotalFinal,
      materialCost,
      manufacturingTotal,
      inputSnapshot,
      referenceSnapshot,
      outputSnapshot,
      costSheetContext: { metalPricing: costSheetMetalPricing, fxContext: costSheetFx },
    },
  };
}

/** Costing done (Technical Office path) saves with these; every other caller leaves them out. */
export interface PersistInquiryLineCostingOptions {
  /** Numbers the caller already allocated (in this transaction, before its line writes), instead of allocating here. */
  numbers?: { calculationNumber: string; costingRunNumber: string };
  /**
   * Every earlier current run of the line stops being current, whatever its cable: the line's cable may have
   * changed since the earlier run. Without it only the runs of the same cable on the line are retired.
   */
  retireAllRunsOfLine?: boolean;
  /** Alarms of the line the caller found itself (Costing done: the cable has no BOM, or a BOM with conflicts). */
  alarmCodes?: readonly string[];
}

/** The calculation and run numbers of one line costing, allocated in the caller's transaction. */
export async function allocateInquiryLineCostingNumbersTx(tx: Prisma.TransactionClient) {
  const calculationNumber = (await allocateNextNumberTx(tx, 'COSTING_CALCULATION')).value;
  const costingRunNumber = (await allocateNextNumberTx(tx, 'COSTING_RUN')).value;
  return { calculationNumber, costingRunNumber };
}

/**
 * Saves a computed line costing: the LOCKED costing calculation, the current costing run (earlier runs of the line
 * stop being current) and the line's cost. Runs in the caller's transaction.
 */
export async function persistInquiryLineCostingTx(
  tx: Prisma.TransactionClient,
  computed: ComputedInquiryLineCosting,
  actor: { id?: string; name?: string; email?: string },
  persistOptions: PersistInquiryLineCostingOptions = {}
) {
  const { request, options, preview, csPin, configVersionId, lineTotalFinal, materialCost, manufacturingTotal, inputSnapshot, referenceSnapshot, outputSnapshot } = computed;
  const { calculationNumber, costingRunNumber } = persistOptions.numbers ?? (await allocateInquiryLineCostingNumbersTx(tx));
  const calculation = await tx.costingCalculation.create({
    data: {
      calculationNumber,
      configurationVersionId: configVersionId || null,
      inquiryId: options.inquiryId || null,
      inquiryLineId: options.inquiryLineId || null,
      materialNumber: request.materialNumber,
      costingDate: new Date(request.costingDate),
      status: 'LOCKED',
      inputSnapshot: inputSnapshot as unknown as Prisma.InputJsonValue,
      referenceSnapshot: referenceSnapshot as unknown as Prisma.InputJsonValue,
      outputSnapshot: outputSnapshot as unknown as Prisma.InputJsonValue,
      configurationSnapshotId: options.v2Lineage?.configurationSnapshotId || null,
      cuttingLengthPlanId: options.v2Lineage?.cuttingLengthPlanId || null,
      drumPlanId: options.v2Lineage?.drumPlanId || null,
      drumPlanVersionNo: options.v2Lineage?.drumPlanVersionNo ?? null,
      workflowChannel: options.v2Lineage?.workflowChannel || null,
      containerStudyResultId: csPin?.containerStudyResultId || null,
      createdBy: actor.name || actor.email || actor.id,
      snapshots: {
        create: [
          { snapshotType: 'INPUT', payload: inputSnapshot as unknown as Prisma.InputJsonValue },
          { snapshotType: 'REFERENCE', payload: referenceSnapshot as Prisma.InputJsonValue },
          {
            snapshotType: 'OUTPUT',
            payload: outputSnapshot as unknown as Prisma.InputJsonValue,
            formulaTrace: preview.layers as unknown as Prisma.InputJsonValue,
          },
        ],
      },
    },
  });

  await tx.costingRun.updateMany({
    where:
      persistOptions.retireAllRunsOfLine && options.inquiryLineId
        ? { inquiryLineId: options.inquiryLineId, isCurrent: true }
        : {
            materialNumber: request.materialNumber,
            isCurrent: true,
            ...(options.inquiryLineId ? { inquiryLineId: options.inquiryLineId } : {}),
          },
    data: { isCurrent: false },
  });

  const run = await tx.costingRun.create({
    data: {
      costingRunNumber,
      materialNumber: request.materialNumber,
      costingDate: new Date(request.costingDate),
      currency: request.currency,
      quantity: request.quantity,
      lengthMeters: request.lengthMeters,
      lengthKm: request.lengthMeters / 1000,
      engineeringRevision: preview.engineeringRevision || 1,
      bomVersion: preview.bomVersion || 1,
      status: preview.layers.length > 0 || preview.costingEngine === 'COSTSHEET' ? 'CALCULATED' : 'INCOMPLETE',
      configurationVersionId: configVersionId || null,
      materialCost,
      scrapCostStatus: preview.scrapCostStatus,
      manufacturingCost: manufacturingTotal,
      isCurrent: true,
      inquiryLineId: options.inquiryLineId || null,
      drumPlanId: options.v2Lineage?.drumPlanId || null,
      containerStudyResultId: csPin?.containerStudyResultId || null,
      createdBy: actor.name || actor.email || actor.id,
      costingLines: {
        create: preview.materialBreakdown
          .filter((line) => line.unitPrice != null)
          .map((line) => ({
            componentType: 'MATERIAL' as const,
            rawMaterialCode: line.rawMaterialCode,
            rawMaterialDesc: line.rawMaterialDesc,
            consumptionPerKm: line.baseConsumptionPerKm,
            totalConsumption: line.totalConsumption,
            consumptionUom: line.consumptionUom,
            price: line.unitPrice!,
            priceCurrency: line.priceCurrency,
            priceUom: line.consumptionUom,
            priceBasis: 'PER_KG',
            priceId: line.priceId || null,
            pricingSource: line.pricingSource || null,
            masterPrice: line.masterPrice ?? null,
            masterPriceCurrency: line.masterPriceCurrency ?? null,
            masterPriceUom: line.masterPriceUom ?? null,
            inquiryHeaderPrice: line.inquiryHeaderPrice ?? null,
            inquiryHeaderPriceUom: line.inquiryHeaderPriceUom ?? null,
            lineCost: line.lineCost,
            calculationNotes: line.calculationNotes,
          })),
      },
    },
  });

  if (options.inquiryLineId) {
    // R13-7A: a line packed in spools or coils is costed without a packing price and the alarm says so (never a refusal).
    const packed = await packingCostingFacts(tx, options.inquiryLineId);
    // Costing done finds a BOM with undecided conflicts; another costing of the line (V2 calculate) keeps that alarm.
    const before = persistOptions.alarmCodes ? null : await tx.commercialInquiryLine.findUnique({ where: { id: options.inquiryLineId }, select: { alarmCodes: true } });
    const keptAlarms = asAlarmCodeArray(before?.alarmCodes).filter((c) => c === ALARM_BOM_CONFLICT);
    await tx.commercialInquiryLine.update({
      where: { id: options.inquiryLineId },
      data: {
        costingReadinessStatus:
          (preview.calculationWarnings && preview.calculationWarnings.length) || (csPin?.warnings.length ?? 0)
            ? 'CALCULATED_WITH_WARNINGS'
            : 'READY_FOR_COSTING',
        costingRunId: run.id,
        costingCalculationId: calculation.id,
        materialCost: lineTotalFinal,
        materialCostCurrency: request.currency,
        status: 'COSTING_READY',
        // D12: the line's cost-side pricing-alarm codes (src/domain/pricingAlarms.ts), written as Prisma.JsonValue.
        alarmCodes: mergeAlarmCodes(
          persistOptions.alarmCodes ?? keptAlarms,
          pricingAlarmsFromCostGates(preview.gates),
          materialCost === 0 ? [ALARM_ZERO_MATERIAL_COST] : [],
          packed?.alarmCodes ?? [],
          // R13-7B: a lagged drum with a missing lagged weight or size, and "Lagging not priced" (the price is not given).
          await laggingAlarmCodesOfLine(tx, options.inquiryLineId)
        ) as unknown as Prisma.InputJsonValue,
      },
    });
  }

  return { calculation, run };
}

/** The audit rows of a saved line costing (after the commit). */
export async function auditInquiryLineCosting(
  computed: ComputedInquiryLineCosting,
  created: { calculation: { calculationNumber: string }; run: { id: string; costingRunNumber: string } },
  actor: { id?: string; name?: string; email?: string }
) {
  const { request, options, csPin, materialCost } = computed;
  const prismaAudit = getPrisma();
  if (prismaAudit) {
    await prismaAudit.auditEvent.create({
      data: {
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: 'CostingCalculation',
        entityId: created.calculation.calculationNumber,
        action: 'CREATE',
        newValue: {
          calculationNumber: created.calculation.calculationNumber,
          materialNumber: request.materialNumber,
          materialCost,
          inquiryLineId: options.inquiryLineId,
          containerStudyResultId: csPin?.containerStudyResultId ?? null,
        },
        message: `Inquiry line costing calculated: ${materialCost} ${request.currency} for ${request.materialNumber}`,
      },
    });
  }

  await auditCostingContainerStudyPin({
    actor,
    costingRunId: created.run.id,
    costingRunNumber: created.run.costingRunNumber,
    containerStudyResultId: csPin?.containerStudyResultId ?? null,
    inquiryId: options.inquiryId,
    inquiryLineId: options.inquiryLineId,
  });
}

export async function executeCostingForInquiryLine(
  request: StructuredCostingRequest,
  actor: { id?: string; name?: string; email?: string },
  options: InquiryLineCostingOptions,
  hooks: InquiryLineCostingComputeHooks = {}
): Promise<InquiryLineCostingResult> {
  const prisma = requirePrisma();
  const outcome = await computeInquiryLineCosting(request, actor, options, hooks);
  if (outcome.kind === 'result') return outcome.result;
  if (outcome.kind === 'notReady') {
    if (options.inquiryLineId) {
      await prisma.commercialInquiryLine.update({
        where: { id: options.inquiryLineId },
        data: {
          costingReadinessStatus: 'NOT_READY',
        },
      });
    }
    return outcome.result;
  }
  const { computed } = outcome;
  const created = await prisma.$transaction((tx) => persistInquiryLineCostingTx(tx, computed, actor));
  await auditInquiryLineCosting(computed, created, actor);

  const { preview, extensionStamp, csPin } = computed;
  return {
    ...preview,
    ...extensionStamp,
    calculationId: created.calculation.id,
    costingRunId: created.run.id,
    persisted: true,
    containerStudyResultId: csPin?.containerStudyResultId ?? null,
  };
}

function notReadyResult(
  request: StructuredCostingRequest,
  val: ReturnType<typeof validateCostingRequestInputs>,
  reasons: string[],
  errorCode: string
): CostingPreviewResult {
  return {
    status: 'NOT_READY',
    costingStatus: 'BLOCKED',
    materialNumber: request.materialNumber,
    costingDate: val.costingDate.toISOString().slice(0, 10),
    currency: val.currency,
    quantity: val.quantity,
    lengthMeters: val.lengthMeters,
    blockingReasons: reasons,
    errorCode,
    materialBreakdown: [],
    layers: [],
    totals: {
      materialCost: '0',
      scrapAdjustmentCost: '0',
      layerTotals: {},
      manufacturingTotal: null,
    },
    scrapCostStatus: 'NOT_CONFIGURED',
    configurationVersionId: request.configurationVersionId,
  };
}
