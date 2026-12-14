/**
 * Matching and pre-fill helpers for DesignBom candidates (T14, T16, T17).
 * Reuses nearestCable.ts similarity() and compareRows() without modifying nearestCable.ts.
 */
import {
  COMPARED_ATTRIBUTES,
  compareRows,
  mergedAttributes,
  similarity,
  type CableSpec,
  type CompareRow,
  type ComparedAttribute,
} from './nearestCable';

export interface DesignBomSpecItem {
  position?: string | null;
  rawMaterialCode?: string | null;
  componentNo?: string | null;
  componentDesignation?: string | null;
  componentType?: string | null;
  layerPart?: string | null;
  elementCount?: unknown;
  drumSpoolCount?: unknown;
  materialType?: string | null;
}

export interface DesignBomSpecInput {
  id: string;
  materialNumber: string;
  designation?: string | null;
  variant?: string | null;
  status?: string | null;
  sourceInquiryLineId?: string | null;
  items: readonly DesignBomSpecItem[];
  attributeOverrides?: Partial<Record<ComparedAttribute, string | null>>;
  diameterMm?: number | null;
  weightKgKm?: number | null;
}

export interface MatchedFieldsBreakdown {
  score: number;
  matchPercent: number;
  agreedCount: number;
  differedCount: number;
  agreed: string[];
  differed: string[];
  rows: CompareRow[];
}

export interface RankedDesignBomMatch {
  designBomId: string;
  materialNumber: string;
  variant: string | null;
  status: string | null;
  sourceInquiryLineId: string | null;
  spec: CableSpec;
  matchScore: number;
  matchPercent: number;
  matchedFields: MatchedFieldsBreakdown;
}

function numOrNull(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function collectAttributeBag(source: unknown, target: Record<string, string>, depth = 0): void {
  if (!source || typeof source !== 'object' || Array.isArray(source) || depth > 2) return;
  for (const [k, v] of Object.entries(source as Record<string, unknown>)) {
    if (v == null || v === '') continue;
    if (typeof v === 'object') collectAttributeBag(v, target, depth + 1);
    else if (!target[k]) target[k] = String(v).trim();
  }
}

/** Builds a CableSpec from a DesignBom row and its DesignBomItem lines. */
export function buildCableSpecFromDesignBom(bom: DesignBomSpecInput): CableSpec {
  const description = String(bom.designation || '').trim();
  const attributes = mergedAttributes(bom.attributeOverrides ?? {}, description);
  const bomCodes = [
    ...new Set(
      bom.items
        .map((item) => String(item.rawMaterialCode || item.componentNo || '').trim())
        .filter(Boolean)
    ),
  ];
  return {
    materialNumber: String(bom.materialNumber || '').trim(),
    description,
    attributes,
    diameterMm: numOrNull(bom.diameterMm),
    weightKgKm: numOrNull(bom.weightKgKm),
    bomCodes,
  };
}

/** Builds a target CableSpec from an inquiry line's description and configuration payloads. */
export function buildCableSpecFromInquiryLine(line: {
  cableDescription?: string | null;
  configurationPayload?: unknown;
  requestConfiguration?: unknown;
  bomCodes?: readonly string[];
}): CableSpec {
  const bag: Record<string, string> = {};
  collectAttributeBag(line.configurationPayload, bag);
  collectAttributeBag(line.requestConfiguration, bag);

  const columns: Partial<Record<ComparedAttribute, string | null>> = {};
  for (const [key] of COMPARED_ATTRIBUTES) {
    if (bag[key]) columns[key] = bag[key];
  }
  const description = String(line.cableDescription || '').trim();
  const attributes = mergedAttributes(columns, description);
  const diameterMm = numOrNull(bag.diameterMm ?? bag.outerDiameterMm ?? bag.diameter);
  const weightKgKm = numOrNull(bag.weightKgKm ?? bag.weight);

  return {
    materialNumber: '__INQUIRY_LINE__',
    description,
    attributes,
    diameterMm,
    weightKgKm,
    bomCodes: [...new Set((line.bomCodes || []).map((c) => String(c).trim()).filter(Boolean))],
  };
}

/** Computes real weighted similarity (via nearestCable.similarity) + row-by-row explanation. */
export function buildMatchedFieldsBreakdown(design: CableSpec, candidate: CableSpec): MatchedFieldsBreakdown {
  const score = similarity(design, candidate);
  const rows = compareRows(design, candidate);
  const agreed = rows.filter((r) => r.same).map((r) => r.label);
  const differed = rows.filter((r) => !r.same).map((r) => r.label);
  return {
    score,
    matchPercent: Math.round(score * 100),
    agreedCount: agreed.length,
    differedCount: differed.length,
    agreed,
    differed,
    rows,
  };
}

/** Scores and ranks non-rejected DesignBom candidates against the requested line spec. */
export function rankDesignBomCandidates(
  targetSpec: CableSpec,
  candidates: readonly DesignBomSpecInput[],
  opts: { limit?: number; minScore?: number } = {}
): RankedDesignBomMatch[] {
  const limit = Math.max(1, Math.min(opts.limit ?? 10, 50));
  const minScore = opts.minScore ?? 0.01;
  const scored: RankedDesignBomMatch[] = [];

  for (const cand of candidates) {
    if (String(cand.status || '').toUpperCase() === 'REJECTED') continue;
    const spec = buildCableSpecFromDesignBom(cand);
    const matchedFields = buildMatchedFieldsBreakdown(targetSpec, spec);
    if (matchedFields.score < minScore) continue;
    scored.push({
      designBomId: cand.id,
      materialNumber: spec.materialNumber,
      variant: cand.variant ?? null,
      status: cand.status ?? null,
      sourceInquiryLineId: cand.sourceInquiryLineId ?? null,
      spec,
      matchScore: matchedFields.score,
      matchPercent: matchedFields.matchPercent,
      matchedFields,
    });
  }

  scored.sort((a, b) => {
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    return a.materialNumber.localeCompare(b.materialNumber);
  });

  return scored.slice(0, limit);
}

function inferBomStage(layerPart?: string | null, componentType?: string | null): string {
  const text = `${layerPart || ''} ${componentType || ''}`.toUpperCase();
  if (/ARMOU?R|SWA|STA|AWA/.test(text)) return 'ARMOURING';
  if (/SHEATH|JACKET/.test(text)) return 'SHEATHING';
  if (/INSUL|XLPE/.test(text)) return 'INSULATION';
  if (/SCREEN|TAPE|BEDDING|LAY/.test(text)) return 'ASSEMBLING';
  return 'WIRE_DRAWING';
}

export interface CustomCableMatchPrefill {
  materialNumber: string;
  description: string;
  outerDiameterMm: string;
  weightKgKm: string;
  attributes: Partial<Record<ComparedAttribute, string>>;
  bomLines: Array<{ rawMaterialCode: string; consumption: string; uom: string; stage: string }>;
}

/** T17: Converts a DesignBom match into initial values for CustomCableBomForm. */
export function designBomToCustomCablePrefill(bom: DesignBomSpecInput): CustomCableMatchPrefill {
  const spec = buildCableSpecFromDesignBom(bom);
  const attributes: Partial<Record<ComparedAttribute, string>> = {};
  for (const [key] of COMPARED_ATTRIBUTES) {
    const val = spec.attributes[key];
    if (val) attributes[key] = String(val);
  }
  const bomLines = bom.items
    .map((item) => {
      const code = String(item.rawMaterialCode || item.componentNo || '').trim();
      if (!code) return null;
      const qty = Number(item.elementCount);
      return {
        rawMaterialCode: code,
        consumption: Number.isFinite(qty) && qty > 0 ? String(qty) : '1',
        uom: 'kg',
        stage: inferBomStage(item.layerPart, item.componentType),
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  return {
    materialNumber: spec.materialNumber,
    description: spec.description,
    outerDiameterMm: spec.diameterMm != null ? String(spec.diameterMm) : '',
    weightKgKm: spec.weightKgKm != null ? String(spec.weightKgKm) : '',
    attributes,
    bomLines,
  };
}
