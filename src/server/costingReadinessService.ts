import { executeCostingForInquiryLine } from './costingOrchestrationService';
import { buildCostingRequestFromPreviewPayload } from '../services/costingRequestService';

/** Identities from ELAND Cost Sheet Required.xlsx — regression only, not imported as master prices. */
export const ELAND_REGRESSION_CABLES = ['10009487', '10009546', '10010347', '10010439'] as const;

/** Consecutive Energya identities for live costing probes (header metal prices required). */
export const ENERGYA_COSTING_PROBE_CABLES = ['10009487', '10009488', '10009489', '10009490'] as const;

export interface CostingReadinessMatrixRow {
  materialNumber: string;
  status: string;
  costingStatus?: string;
  errorCode?: string;
  bom: boolean;
  rawMaterials: boolean;
  prices: boolean;
  scrap: boolean;
  formula: boolean;
  logistics: boolean;
  packing: boolean;
  missing: string[];
  calculationId?: string;
  persisted: boolean;
}

function reasonMatches(reasons: string[], pattern: RegExp): boolean {
  return reasons.some((reason) => pattern.test(reason));
}

export function summarizeReadinessFromPreview(preview: {
  materialNumber?: string;
  status?: string;
  costingStatus?: string;
  errorCode?: string;
  blockingReasons?: string[];
  materialBreakdown?: unknown[];
  layers?: unknown[];
  scrapCostStatus?: string;
  extensionLayers?: {
    logistics?: { status?: string };
    packing?: { status?: string };
  };
  persisted?: boolean;
  calculationId?: string;
}): CostingReadinessMatrixRow {
  const reasons = preview.blockingReasons || [];
  const missing = [...reasons];
  const bomOk =
    !reasonMatches(reasons, /BOM|conflict/i) &&
    ((preview.materialBreakdown && preview.materialBreakdown.length > 0) || preview.status === 'READY');
  const pricesOk = !reasonMatches(reasons, /UNPRICED|PRICE_NOT_CONFIGURED|No approved price/i);
  const rmOk = !reasonMatches(reasons, /RAW_MATERIAL_NOT_FOUND|unknown raw material/i);
  const scrapOk = preview.scrapCostStatus !== 'NOT_READY';
  const formulaOk = !reasonMatches(reasons, /FORMULA|Gate 5/i);
  const logisticsOk = preview.extensionLayers?.logistics?.status === 'CONFIGURED';
  const packingOk = preview.extensionLayers?.packing?.status === 'CONFIGURED';

  if (!logisticsOk && !missing.some((m) => /logistics|incoterm/i.test(m))) {
    missing.push('LOGISTICS_NOT_CONFIGURED');
  }
  if (!packingOk && !missing.some((m) => /packing|drum/i.test(m))) {
    missing.push('PACKING_NOT_CONFIGURED');
  }

  return {
    materialNumber: preview.materialNumber || '',
    status: preview.status || 'NOT_READY',
    costingStatus: preview.costingStatus,
    errorCode: preview.errorCode,
    bom: Boolean(bomOk),
    rawMaterials: Boolean(rmOk),
    prices: Boolean(pricesOk),
    scrap: Boolean(scrapOk),
    formula: Boolean(formulaOk),
    logistics: logisticsOk,
    packing: packingOk,
    missing,
    calculationId: preview.calculationId,
    persisted: Boolean(preview.persisted),
  };
}

export async function evaluateCostingReadinessForCables(
  materialNumbers: string[],
  actor: { id?: string; name?: string; email?: string },
  options?: {
    lengthMeters?: number;
    quantity?: number;
    currency?: string;
    copperPriceRate?: number;
    aluminiumPriceRate?: number;
  }
) {
  const rows: CostingReadinessMatrixRow[] = [];
  for (const materialNumber of materialNumbers) {
    const built = buildCostingRequestFromPreviewPayload({
      materialNumber,
      quantity: options?.quantity ?? 1,
      lengthMeters: options?.lengthMeters ?? 1000,
      currency: options?.currency ?? 'USD',
      copperPriceRate: options?.copperPriceRate,
      aluminiumPriceRate: options?.aluminiumPriceRate,
    });
    if ('error' in built) {
      rows.push({
        materialNumber,
        status: 'NOT_READY',
        errorCode: 'INVALID_REQUEST',
        bom: false,
        rawMaterials: false,
        prices: false,
        scrap: false,
        formula: false,
        logistics: false,
        packing: false,
        missing: [built.error],
        persisted: false,
      });
      continue;
    }
    const preview = await executeCostingForInquiryLine(built, actor, { persist: false });
    rows.push(
      summarizeReadinessFromPreview({
        ...preview,
        materialNumber,
      })
    );
  }
  return rows;
}
