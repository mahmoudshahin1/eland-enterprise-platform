// Import Center (generic import framework): column mapping proposals.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 5.
//
// A column is only ever proposed against a target field through that field's declared
// `aliases` -- never through its display `label` or `key`. This is what makes D1/D2 safe: a
// field such as c2_drum.maxWeight has label "Max Load kg", the exact real C2 header text, but its
// `aliases` array is deliberately empty, so it can never be auto-proposed, fuzzy matching
// included, no matter how similar the header text looks to the label.

import type { ColumnProfile } from './discovery';
import { FIELD_CATALOG, type ImportDataType, type TargetField } from './fieldCatalog';

export type MatchReason = 'PROFILE' | 'EXACT_ALIAS' | 'NORMALIZED_ALIAS' | 'FUZZY' | 'TYPE_ONLY' | 'NONE';

export interface ProposedColumn {
  sourceColumnKey: string;
  sourceHeader: string;
  targetField: string | null;
  confidence: number;
  matchReason: MatchReason;
  ambiguous: boolean;
  candidates: { field: string; confidence: number }[];
}

export interface ImportProfileDTO {
  id: string;
  code: string;
  name: string;
  dataType: ImportDataType;
  isBuiltIn: boolean;
  version: number;
  sheetNamePatterns: string[];
  headerAliases: Record<string, string[]>;
  mapping: Record<string, string>;
  valueMaps: Record<string, Record<string, string>>;
  archivedAt: string | null;
}

function normalizeAliasText(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function tokenize(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 0)
  );
}

/** Two tokens are fuzzy-equivalent if identical, or one is at least a 3-character prefix of the
 * other -- this is what lets an abbreviation like "Mat. Number" fuzzy-match the alias
 * "Material No." ("mat"/"material", "no"/"number"), which a strict Jaccard over whole tokens
 * would miss entirely. */
function tokensEquivalent(a: string, b: string): boolean {
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.length >= 2 && longer.startsWith(shorter) && shorter.length >= Math.min(3, longer.length);
}

/** A token's weight for fuzzy matching: 1 / (1 + the number of OTHER fields in this data type
 * whose aliases also use it). A token exclusive to one field (e.g. "flange", "material") carries
 * full weight; a generic unit/descriptor token that recurs across several fields' aliases (e.g.
 * "diameter", "mm") is worth much less -- it is not what tells two real-world measurements
 * apart, so it must not let, say, "Core Diameter mm" fuzzy-match the alias "Flange Diameter mm"
 * just because both happen to end in "diameter mm" (D2's whole point is that those are NOT the
 * same thing). Computed per data type, not globally, since the same word can be distinctive in
 * one data type and generic in another. */
function tokenWeights(fields: TargetField[]): Map<string, number> {
  const fieldsByToken = new Map<string, Set<string>>();
  for (const field of fields) {
    const tokensInField = new Set<string>();
    for (const alias of field.aliases) for (const t of tokenize(alias)) tokensInField.add(t);
    for (const t of tokensInField) {
      if (!fieldsByToken.has(t)) fieldsByToken.set(t, new Set());
      fieldsByToken.get(t)!.add(field.key);
    }
  }
  const weights = new Map<string, number>();
  for (const [token, fieldKeys] of fieldsByToken) weights.set(token, 1 / fieldKeys.size);
  return weights;
}

/** A weighted Dice-like coefficient over fuzzy-equivalent tokens, using `weights` (falling back
 * to 1 for a token with no recorded weight, e.g. a header-only word like "core" that never
 * appears in any alias at all -- such a word is maximally distinctive precisely because it is
 * unique to this column). */
function fuzzyTokenSimilarity(a: Set<string>, b: Set<string>, weights: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const weightOf = (t: string) => weights.get(t) ?? 1;
  const sum = (tokens: Set<string>) => [...tokens].reduce((s, t) => s + weightOf(t), 0);
  const matchedWeight = (tokens: Set<string>, other: Set<string>) =>
    [...tokens].reduce((s, t) => s + ([...other].some((u) => tokensEquivalent(t, u)) ? weightOf(t) : 0), 0);

  const aTotal = sum(a);
  const bTotal = sum(b);
  if (aTotal === 0 || bTotal === 0) return 0;
  const aMatched = matchedWeight(a, b);
  const bMatched = matchedWeight(b, a);
  return (aMatched + bMatched) / (aTotal + bTotal);
}

interface RawCandidate {
  field: string;
  confidence: number;
  reason: MatchReason;
}

function candidatesForColumn(header: string, fields: TargetField[], weights: Map<string, number>): RawCandidate[] {
  const candidates: RawCandidate[] = [];
  const headerTokens = tokenize(header);
  const normalizedHeader = normalizeAliasText(header);

  for (const field of fields) {
    let best: RawCandidate | null = null;
    for (const alias of field.aliases) {
      let candidate: RawCandidate | null = null;
      if (header === alias) {
        candidate = { field: field.key, confidence: 0.95, reason: 'EXACT_ALIAS' };
      } else if (normalizedHeader === normalizeAliasText(alias)) {
        candidate = { field: field.key, confidence: 0.9, reason: 'NORMALIZED_ALIAS' };
      } else {
        const similarity = fuzzyTokenSimilarity(headerTokens, tokenize(alias), weights);
        if (similarity >= 0.6) {
          candidate = { field: field.key, confidence: Math.min(0.75, 0.5 + 0.25 * similarity), reason: 'FUZZY' };
        }
      }
      if (candidate && (!best || candidate.confidence > best.confidence)) best = candidate;
    }
    if (best) candidates.push(best);
  }
  return candidates.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Proposes a target field for every column of a sheet already identified as `dataType`. When a
 * saved profile is given, a source header it has an exact, previously-confirmed mapping for wins
 * outright (confidence 1, matchReason 'PROFILE') -- that is how a renamed sheet or renamed column
 * stops needing a human to re-map it a second time. Two different columns proposing the same
 * field are both marked ambiguous, even if neither one individually looked uncertain.
 */
export function proposeMapping(
  dataType: ImportDataType,
  columns: ColumnProfile[],
  profile?: ImportProfileDTO
): ProposedColumn[] {
  const catalog = FIELD_CATALOG[dataType];
  const weights = tokenWeights(catalog.fields);
  const proposals: ProposedColumn[] = columns.map((column) => {
    const profiledTarget = profile?.mapping[column.header];
    if (profiledTarget && catalog.fields.some((f) => f.key === profiledTarget)) {
      return {
        sourceColumnKey: column.key,
        sourceHeader: column.header,
        targetField: profiledTarget,
        confidence: 1,
        matchReason: 'PROFILE',
        ambiguous: false,
        candidates: [{ field: profiledTarget, confidence: 1 }],
      };
    }

    if (!column.header) {
      return {
        sourceColumnKey: column.key,
        sourceHeader: column.header,
        targetField: null,
        confidence: 0,
        matchReason: 'NONE',
        ambiguous: false,
        candidates: [],
      };
    }

    const raw = candidatesForColumn(column.header, catalog.fields, weights);
    const best = raw[0];
    return {
      sourceColumnKey: column.key,
      sourceHeader: column.header,
      targetField: best ? best.field : null,
      confidence: best ? best.confidence : 0,
      matchReason: best ? best.reason : 'NONE',
      ambiguous: best ? best.reason === 'FUZZY' : false,
      candidates: raw.slice(0, 5).map((c) => ({ field: c.field, confidence: c.confidence })),
    };
  });

  // Two columns competing for the same field: both become ambiguous, even if each one's own
  // match reason (EXACT_ALIAS / NORMALIZED_ALIAS) looked confident in isolation.
  const countsByField = new Map<string, number>();
  for (const p of proposals) {
    if (!p.targetField) continue;
    countsByField.set(p.targetField, (countsByField.get(p.targetField) ?? 0) + 1);
  }
  for (const p of proposals) {
    if (p.targetField && (countsByField.get(p.targetField) ?? 0) > 1) p.ambiguous = true;
  }

  return proposals;
}

export interface DataTypeSuggestion {
  dataType: ImportDataType;
  confidence: number;
}

/**
 * Guesses which data type a sheet holds from the share of its primary-key and stage-required
 * fields that have a matching column header. Used to pre-select a data type in the Structure
 * step; the admin can always override it.
 */
export function suggestDataType(columns: ColumnProfile[]): DataTypeSuggestion[] {
  const headers = columns.map((c) => c.header).filter((h) => h.length > 0);
  const normalizedHeaders = new Set(headers.map(normalizeAliasText));

  const suggestions: DataTypeSuggestion[] = (Object.keys(FIELD_CATALOG) as ImportDataType[]).map((dataType) => {
    const catalog = FIELD_CATALOG[dataType];
    // Only fields that actually have aliases can contribute a detection signal: a D1/D2 field
    // deliberately has none (it is still required to CREATE a record, enforced elsewhere, in
    // Task 6/9 validation) and must not drag a correct data type's own confidence down just
    // because it can never be auto-detected by design.
    const required = catalog.fields.filter(
      (f) => (f.primaryKeyPart || f.requiredFor.includes('stage') || f.requiredFor.includes('create')) && f.aliases.length > 0
    );
    if (required.length === 0) return { dataType, confidence: 0 };
    const matched = required.filter((f) => f.aliases.some((a) => normalizedHeaders.has(normalizeAliasText(a))));
    return { dataType, confidence: matched.length / required.length };
  });

  return suggestions.sort((a, b) => b.confidence - a.confidence);
}
