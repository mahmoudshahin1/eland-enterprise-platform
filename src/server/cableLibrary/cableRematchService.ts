/**
 * Rematch and cable history for the Technical Office: read uploaded cable files, rank the library for each
 * cable, and give each cable's history. Used by Add cable and Rematch on the quotation page and by the VIP
 * Custom Cables build page. Reads only; the writes are in technicalQuotationCableService and vipCableBuildService.
 */
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { flowActorRoles } from '../../domain/quotationFlow';
import { customCableActorFrom } from '../../domain/customCableWorkflow';
import { cleanCableParams, describeCableParams, isEmptyCableParams, type CableParams } from '../../domain/cableLibrary/cableParameters';
import { buildCableHistory, rankCableCandidates, type CableHistory, type LibraryCable, type RematchCandidate } from '../../domain/cableLibrary/cableRematch';
import type { CableDocumentEntry } from '../../domain/cableLibrary/cableDocumentSplit';
import { browseCableMaster, loadCableLibrary, type CableLibraryContext } from './cableLibraryRepository';
import { readCableDocuments, type CableDocumentFile } from './cableDocumentReader';

/** Technical Office engineers and managers (and administrators). */
export function assertCanUseCableLibrary(actor: RequestActor): void {
  if (!actor.id && !actor.email && !actor.name) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'The cable library is for the Technical Office.');
  const roles = flowActorRoles(actor);
  const caps = customCableActorFrom(actor);
  if (!roles.technicalOffice && !caps.canWorkTechnicalOffice && !caps.canApproveCustomCable) {
    throw issue('UNAUTHORIZED', 'Only the Technical Office can rematch cables.');
  }
}

export interface CableMatchTarget {
  materialNumber?: string | null;
  params: CableParams;
}

export interface CableMatchResult {
  candidates: RematchCandidate[];
  history: CableHistory;
}

/** Ranks the library and builds the history for each cable, reading the library once. */
export async function matchCables(targets: CableMatchTarget[], ctx: CableLibraryContext, opts: { limit?: number } = {}): Promise<CableMatchResult[]> {
  if (targets.length === 0) return [];
  const library = await loadCableLibrary(ctx);
  return targets.map((t) => matchAgainst(t, library, opts.limit));
}

export function matchAgainst(target: CableMatchTarget, library: readonly LibraryCable[], limit = 6): CableMatchResult {
  const params = cleanCableParams(target.params);
  return {
    candidates: isEmptyCableParams(params) ? [] : rankCableCandidates(params, library, { limit }),
    history: buildCableHistory({ materialNumber: target.materialNumber ?? null, params }, library),
  };
}

export interface ReadCableFilesResult {
  entries: Array<CableDocumentEntry & CableMatchResult>;
  warnings: string[];
}

/** Upload: split each file into cables, read each cable's parameters, then rematch each one. */
export async function readAndMatchCableFiles(files: CableDocumentFile[], actor: RequestActor, ctx: CableLibraryContext): Promise<ReadCableFilesResult> {
  assertCanUseCableLibrary(actor);
  if (!Array.isArray(files) || files.length === 0) throw issue('VALIDATION_FAILED', 'Choose at least one file.');
  const { entries, warnings } = await readCableDocuments(files);
  const results = await matchCables(entries.map((e) => ({ params: e.params })), ctx);
  return { entries: entries.map((e, i) => ({ ...e, ...results[i] })), warnings };
}

/** Rematch the specs the engineer typed (one or more cables). */
export async function rematchSpecs(
  cables: Array<{ params?: unknown; materialNumber?: unknown }>,
  actor: RequestActor,
  ctx: CableLibraryContext
): Promise<Array<CableMatchResult & { params: CableParams; description: string }>> {
  assertCanUseCableLibrary(actor);
  const targets = (Array.isArray(cables) ? cables : []).slice(0, 100).map((c) => ({
    params: cleanCableParams(c.params),
    materialNumber: typeof c.materialNumber === 'string' && c.materialNumber.trim() ? c.materialNumber.trim() : null,
  }));
  if (targets.length === 0) throw issue('VALIDATION_FAILED', 'Enter the cable specs first.');
  if (targets.every((t) => isEmptyCableParams(t.params))) throw issue('VALIDATION_FAILED', 'Enter at least one cable parameter (for example cores and size) to rematch.');
  const results = await matchCables(targets, ctx);
  return results.map((r, i) => ({ ...r, params: targets[i].params, description: describeCableParams(targets[i].params) }));
}

/** Every Cable Master cable, a page at a time (Add cable: choose from all cables). */
export async function browseCables(query: { q?: unknown; page?: unknown; pageSize?: unknown }, actor: RequestActor, customerMasterIds: string[] = []) {
  assertCanUseCableLibrary(actor);
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const pageSize = Math.min(100, Math.max(5, Math.floor(Number(query.pageSize) || 25)));
  return browseCableMaster(typeof query.q === 'string' ? query.q : '', page, pageSize, customerMasterIds);
}
