/**
 * Manual cable search and "Bind" from a search result (R13-9, rules 2 and 3).
 *
 *   searchCables        Cable Master cables by text or parameters, paged, ACTIVE and in scope. Reads only.
 *   bindSearchedCable   adds the chosen cable to the quotation as a line. Only the engineer holding the quotation; the server looks the
 *                       cable up with the quotation's rules and works the match out again from the criteria it is given.
 */
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { addTechnicalOfficeLineTo, getTechnicalOfficeQuotation, loadWritableInquiry, recordTechnicalActivity, requireEngineer } from '../quotationFlowTechnicalRepository';
import { cleanCableParams, type CableParams } from '../../domain/cableLibrary/cableParameters';
import { compareCableParams } from '../../domain/cableLibrary/cableRematch';
import { textSimilarity } from '../../domain/cableLibrary/cableTextSimilarity';
import { assertCanUseCableLibrary } from './cableLibraryAccess';
import { searchCableMaster, type CableSearchHit } from './cableLibraryRepository';
import { recomputeCableMatch } from './matchRecompute';
import { quotationLibraryContext } from './technicalQuotationCableService';

const PARAM_QUERY_KEYS = ['conductor', 'cores', 'sizeMm2', 'voltage', 'insulation', 'screen', 'armour', 'sheath', 'standard'] as const;

/** The criteria from a query string or a body: the text, and the parameters typed in the fields. */
export function searchCriteriaOf(source: Record<string, unknown>): { q: string; params: CableParams } {
  const raw: Record<string, unknown> = {};
  for (const key of PARAM_QUERY_KEYS) if (source[key] !== undefined && source[key] !== '') raw[key] = source[key];
  return { q: typeof source.q === 'string' ? source.q.slice(0, 100) : '', params: cleanCableParams(raw) };
}

export interface CableSearchResultRow extends CableSearchHit {
  /** The library's parameter score of this cable against the typed parameters (null when none were typed), and the text similarity to the text. */
  parameterScore: number | null;
  textSimilarity: number | null;
}

/** Whether a library read offers approved Cable Master cables only: decided here from the read's context (a quotation, or a quotation line). */
export function libraryReadApprovedOnly(query: Record<string, unknown>): boolean {
  return (typeof query.inquiryId === 'string' && query.inquiryId.trim() !== '') || String(query.forQuotationLine) === 'true';
}

export async function searchCables(
  query: Record<string, unknown>,
  actor: RequestActor,
  customerMasterIds: string[],
  approvedOnly: boolean
): Promise<{ total: number; page: number; pageSize: number; hits: CableSearchResultRow[] }> {
  assertCanUseCableLibrary(actor);
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const pageSize = Math.min(100, Math.max(5, Math.floor(Number(query.pageSize) || 25)));
  const criteria = searchCriteriaOf(query);
  const result = await searchCableMaster(criteria, page, pageSize, customerMasterIds, approvedOnly);
  const hasParams = Object.keys(criteria.params).length > 0;
  return {
    ...result,
    hits: result.hits.map((h) => ({
      ...h,
      parameterScore: hasParams ? compareCableParams(criteria.params, h.params).matchPercent : null,
      textSimilarity: criteria.q ? textSimilarity(criteria.q, h.description) : null,
    })),
  };
}

/** "Bind" on a search result: a new line with this Cable Master cable. */
export async function bindSearchedCable(inquiryId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const materialNumber = typeof body.materialNumber === 'string' ? body.materialNumber.trim() : '';
  if (!materialNumber) throw issue('VALIDATION_FAILED', 'Choose a cable from the search result.');
  const length = Number(body.lengthMeters);
  if (!(length > 0)) throw issue('VALIDATION_FAILED', 'Enter the length in metres.');
  const criteria = searchCriteriaOf((body.criteria && typeof body.criteria === 'object' ? body.criteria : {}) as Record<string, unknown>);
  const ctx = await quotationLibraryContext(inquiry.id, { approvedCableMasterOnly: true });
  // The cable is looked up with the quotation's rules; the percent is the server's own, from what was searched for.
  const chosen = await recomputeCableMatch({ source: 'CABLE_MASTER', id: materialNumber }, { text: criteria.q }, ctx, criteria.params);
  const line = await addTechnicalOfficeLineTo(inquiry, { materialNumber: chosen.cable.materialNumber, requestedLengthMeters: length }, actor);
  await recordTechnicalActivity(inquiry.id, actor, 'CABLE_MATCHED', `Line ${line.lineNumber}: Cable Master cable ${chosen.cable.materialNumber} bound from the manual search (${chosen.view.parameterScore}% of the typed parameters).`);
  return getTechnicalOfficeQuotation(inquiry.id, actor);
}
