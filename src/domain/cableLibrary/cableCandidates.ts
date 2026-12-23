/**
 * The one way a cable item (a line of a customer's list, a typed description) is matched against the cable library (pure).
 * R13-9. Used by the intake agent, the automatic proposals for an attached item list, Rematch and the DesignBom suggestions, so the
 * same pair always gets the same numbers.
 *
 * A candidate carries three separate figures and never one blended number:
 *   - exact material number: the item names the cable's material number (a Material No. column, or a word of the text). Shown as 100%.
 *   - parameter score: the weighted share of the stated parameters the candidate meets (the library weights, `compareCableParams`).
 *   - text similarity: how alike the two descriptions read (its own column).
 * plus the parameters that matched, that differ and that the candidate does not state. At most three candidates are given. Nothing is
 * chosen here: choosing is the engineer's "Use this" click, and the server works the numbers out again when it is clicked.
 */
import { cleanCableParams, isEmptyCableParams, readCableParameters, type CableParams } from './cableParameters';
import { compareCableParams, type CableLibrarySourceKind, type LibraryCable, type ParamDifference } from './cableRematch';
import { descriptionWords, textSimilarity } from './cableTextSimilarity';

export const MAX_CABLE_CANDIDATES = 3;

export interface CableCandidateView {
  source: CableLibrarySourceKind;
  id: string;
  materialNumber: string | null;
  description: string;
  reference: string | null;
  /** The item names this cable's material number. */
  exactMaterialNumber: boolean;
  /** What is shown and stored as the match percent: 100 for an exact material number, else the parameter score. */
  matchPercent: number;
  parameterScore: number;
  textSimilarity: number;
  /** Every stated parameter met, the core included. */
  exact: boolean;
  coreMatch: boolean;
  matched: string[];
  differences: ParamDifference[];
  unknown: string[];
  /** The material number matches but the item states a core parameter that differs: it is not offered for "accept all". */
  materialNumberConflict: boolean;
}

export interface CableItemInput {
  text: string;
  /** A Material No. column of the item list, when it has one. */
  materialNumber?: string | null;
}

export interface CableItemProposal {
  params: CableParams;
  /** The material number the item names, as the library knows it. */
  namedMaterialNumber: string | null;
  candidates: CableCandidateView[];
}

const SOURCE_ORDER: Record<CableLibrarySourceKind, number> = { CABLE_MASTER: 0, C2_LIBRARY: 1, QUOTATION: 2, VIP_REQUEST: 3 };
const norm = (v: string | null | undefined) => String(v ?? '').trim().toUpperCase();

/**
 * The material number the item names: the Material No. column when it is one the library knows, else a word of the text that is one
 * (case does not matter). Only a number the library holds counts: a word that merely looks like a code names nothing.
 */
export function namedMaterialNumber(item: CableItemInput, library: readonly LibraryCable[]): string | null {
  const held = prepareLibrary(library).holdersByNumber;
  // Only a cable of the Cable Master counts as a named material number; a number found only on an earlier quotation line or a VIP request names nothing.
  const known = (key: string) => held.get(key)?.find((c) => c.source === 'CABLE_MASTER')?.materialNumber ?? null;
  const column = norm(item.materialNumber);
  if (column && known(column)) return known(column);
  // A word of the text counts only when it is long enough to be a material number and the library holds it.
  for (const word of descriptionWords(item.text)) if (word.length >= 6 && /\d/.test(word) && known(word)) return known(word);
  return null;
}

function viewOf(cable: LibraryCable, params: CableParams, itemText: string, exactMaterialNumber: boolean): CableCandidateView {
  const cmp = compareCableParams(params, cable.params);
  const coreDiffers = cmp.differences.some((d) => ['conductor', 'cores', 'sizeMm2', 'voltage'].includes(d.key));
  return {
    source: cable.source,
    id: cable.id,
    materialNumber: cable.materialNumber,
    description: cable.description,
    reference: cable.reference ?? null,
    exactMaterialNumber,
    matchPercent: exactMaterialNumber ? 100 : cmp.matchPercent,
    parameterScore: cmp.matchPercent,
    textSimilarity: textSimilarity(itemText, cable.description),
    exact: cmp.exact,
    coreMatch: cmp.coreMatch,
    matched: cmp.matched,
    differences: cmp.differences,
    unknown: cmp.unknown,
    materialNumberConflict: exactMaterialNumber && coreDiffers,
  };
}

/**
 * The parameters the item states: its text read by the one reader (`readCableParameters`, the same one the library's cables and Rematch use,
 * so "600/1000V", an outer diameter or a weight in the text count the same everywhere), with the typed parameters given by the caller on top.
 */
export function itemParams(item: CableItemInput, extra?: CableParams | null): CableParams {
  return cleanCableParams({ ...readCableParameters(item.text), ...(extra ?? {}) });
}

/** What every item of one list needs from the library, worked out once per library (one pass; never again per item). */
interface PreparedLibrary {
  /** One row per material number (the Cable Master's row, then C2, quotations, VIP requests), rows without a number all kept. */
  oneRowPerNumber: LibraryCable[];
  /** The rows of each material number, the Cable Master's row first. */
  holdersByNumber: Map<string, LibraryCable[]>;
}
const preparedLibraries = new WeakMap<readonly LibraryCable[], PreparedLibrary>();

function prepareLibrary(library: readonly LibraryCable[]): PreparedLibrary {
  const found = preparedLibraries.get(library);
  if (found) return found;
  const bySource = [...library].sort((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source]);
  const holdersByNumber = new Map<string, LibraryCable[]>();
  const oneRowPerNumber: LibraryCable[] = [];
  for (const c of bySource) {
    const key = norm(c.materialNumber);
    if (!key) {
      oneRowPerNumber.push(c);
      continue;
    }
    const held = holdersByNumber.get(key);
    if (held) held.push(c);
    else {
      holdersByNumber.set(key, [c]);
      oneRowPerNumber.push(c);
    }
  }
  const prepared = { oneRowPerNumber, holdersByNumber };
  preparedLibraries.set(library, prepared);
  return prepared;
}

export function proposeCableCandidates(
  item: CableItemInput,
  library: readonly LibraryCable[],
  opts: { limit?: number; params?: CableParams | null } = {}
): CableItemProposal {
  const limit = Math.max(1, Math.min(opts.limit ?? MAX_CABLE_CANDIDATES, 10));
  const params = itemParams(item, opts.params);
  const named = namedMaterialNumber(item, library);
  const views: CableCandidateView[] = [];
  const prepared = prepareLibrary(library);
  if (named) {
    // The cable of that number: the Cable Master's own row first, then the other sources.
    const holder = prepared.holdersByNumber.get(norm(named))?.find((c) => c.source === 'CABLE_MASTER');
    if (holder) views.push(viewOf(holder, params, item.text, true));
  }
  // Parameter candidates need the item to say what cable it is: its cores and size at least. One stated word (a conductor, a voltage)
  // would put every cable of that kind at 100%, so such an item is left for the person to complete.
  if (!isEmptyCableParams(params) && params.cores && params.sizeMm2) {
    const taken = new Set(views.map((v) => norm(v.materialNumber)).filter(Boolean));
    const seen = new Set<string>();
    // One material number is one cable: when several sources hold it, the Cable Master's row (then C2, quotations, VIP requests) speaks for it.
    const rest = prepared.oneRowPerNumber
      .filter((c) => !(c.materialNumber && taken.has(norm(c.materialNumber))))
      .map((c) => viewOf(c, params, item.text, false))
      .filter((v) => v.parameterScore > 0)
      .sort(
        (a, b) =>
          Number(b.exact) - Number(a.exact) ||
          Number(b.coreMatch) - Number(a.coreMatch) ||
          b.parameterScore - a.parameterScore ||
          a.differences.length - b.differences.length ||
          b.textSimilarity - a.textSimilarity ||
          SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source]
      )
      .filter((v) => {
        // One row per cable (the same released cable may be quoted many times, or sit in two sources).
        const key = v.materialNumber ? `M|${norm(v.materialNumber)}` : `${v.source}|${v.id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    views.push(...rest);
  }
  return { params, namedMaterialNumber: named, candidates: views.slice(0, limit) };
}

/**
 * One chosen cable against one item, worked out again (the server does this when the person chooses, whatever numbers the browser
 * showed or sent). The item names the cable's material number only if its Material No. column or its text does.
 */
export function evaluateCandidate(item: CableItemInput, cable: LibraryCable, extraParams?: CableParams | null): CableCandidateView {
  const named = namedMaterialNumber(item, [cable]);
  return viewOf(cable, itemParams(item, extraParams), item.text, Boolean(named && norm(named) === norm(cable.materialNumber)));
}

/** The candidates the screen may accept in one go: the item names the material number and nothing it states about the core differs. */
export function acceptableAsExactMaterialNumber(c: Pick<CableCandidateView, 'exactMaterialNumber' | 'materialNumberConflict'>): boolean {
  return c.exactMaterialNumber && !c.materialNumberConflict;
}
