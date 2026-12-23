/**
 * Matching and pre-fill helpers for DesignBom candidates (T14, T16, T17).
 * R13-9: the score is the cable library's (`compareCableParams`, the same number Rematch and the intake give for the same pair);
 * nearestCable.ts only supplies the evidence rows and the BOM overlap, which is shown apart from the score.
 */
import { cableParamsFromAttributes, type CableParams } from './cableLibrary/cableParameters';
import { compareCableParams } from './cableLibrary/cableRematch';
import { textSimilarity } from './cableLibrary/cableTextSimilarity';
import { readLineCableSpec } from './cableLibrary/lineCableSpec';
import {
  COMPARED_ATTRIBUTES,
  bomOverlapPercent,
  cableSpecOf,
  compareRows,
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
  /** The parameters the cable library holds for this design (its C2 source). When given they are used as they are. */
  params?: CableParams;
  diameterMm?: number | null;
  weightKgKm?: number | null;
}

export interface MatchedFieldsBreakdown {
  /** 0..1, the library's parameter score / 100. */
  score: number;
  matchPercent: number;
  /** R13-9: the library's weighted parameter score (0..100), separate from the text similarity and the BOM overlap. Rows saved before R13-9 lack it: read them with `readMatchedFields`. */
  parameterScore?: number;
  textSimilarity?: number;
  /** Share of BOM raw materials in common (0..100), shown apart; null when a BOM is unknown. */
  bomOverlapPercent?: number | null;
  unknown?: string[];
  /** Which rule worked the score out: absent on older rows. */
  scoring?: 'LIBRARY_PARAMETERS';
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

/** The parameters of a DesignBom: its designation read by the one parser, the C2 attribute overrides on top. */
function designBomParams(bom: DesignBomSpecInput): CableParams {
  if (bom.params) return bom.params;
  const bag: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(bom.attributeOverrides ?? {})) if (v && String(v).trim()) bag[k] = v;
  return cableParamsFromAttributes(bag, String(bom.designation || ''));
}

/** Builds a CableSpec from a DesignBom row and its DesignBomItem lines. */
export function buildCableSpecFromDesignBom(bom: DesignBomSpecInput): CableSpec {
  return cableSpecOf({
    materialNumber: String(bom.materialNumber || '').trim(),
    description: String(bom.designation || '').trim(),
    params: designBomParams(bom),
    diameterMm: numOrNull(bom.diameterMm),
    weightKgKm: numOrNull(bom.weightKgKm),
    bomCodes: bom.items.map((item) => String(item.rawMaterialCode || item.componentNo || '').trim()).filter(Boolean),
  });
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
  const description = String(line.cableDescription || '').trim();
  // The line's saved specs (a Technical Office line) count too, the way the library reads a quotation line.
  const params: CableParams = { ...cableParamsFromAttributes(bag, description), ...(readLineCableSpec(line.configurationPayload)?.params ?? {}) };
  return cableSpecOf({
    materialNumber: '__INQUIRY_LINE__',
    description,
    params,
    diameterMm: numOrNull(bag.diameterMm ?? bag.outerDiameterMm ?? bag.diameter),
    weightKgKm: numOrNull(bag.weightKgKm ?? bag.weight),
    bomCodes: line.bomCodes ?? [],
  });
}

/** An older saved breakdown (before R13-9, the score came from the nearest-cable similarity) read in today's shape. */
export function readMatchedFields(raw: unknown): MatchedFieldsBreakdown | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<MatchedFieldsBreakdown>;
  if (typeof m.score !== 'number' || !Array.isArray(m.rows)) return null;
  return {
    ...m,
    score: m.score,
    matchPercent: typeof m.matchPercent === 'number' ? m.matchPercent : Math.round(m.score * 100),
    agreedCount: m.agreedCount ?? 0,
    differedCount: m.differedCount ?? 0,
    agreed: m.agreed ?? [],
    differed: m.differed ?? [],
    rows: m.rows,
  } as MatchedFieldsBreakdown;
}

/** The library's parameter score, the text similarity and the BOM overlap (three separate figures), with the row-by-row evidence. */
export function buildMatchedFieldsBreakdown(design: CableSpec, candidate: CableSpec): MatchedFieldsBreakdown {
  const cmp = compareCableParams(design.params, candidate.params);
  const rows = compareRows(design, candidate);
  const agreed = rows.filter((r) => r.same).map((r) => r.label);
  const differed = rows.filter((r) => !r.same).map((r) => r.label);
  return {
    score: Math.round(cmp.matchPercent * 10) / 1000,
    matchPercent: cmp.matchPercent,
    parameterScore: cmp.matchPercent,
    textSimilarity: textSimilarity(design.description, candidate.description),
    bomOverlapPercent: bomOverlapPercent(design, candidate),
    unknown: cmp.unknown,
    scoring: 'LIBRARY_PARAMETERS',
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
