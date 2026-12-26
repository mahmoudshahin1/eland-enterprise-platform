/**
 * Cable library HTTP routes, mounted under /api/custom-cable-requests/library. Thin: each route reads the
 * request and calls one service, which checks the role.
 *
 *   POST /read                                         split uploaded files into cables, rematch each one
 *   POST /rematch                                      rematch typed specs (one or more cables)
 *   GET  /cables?q=&page=&pageSize=                    every Cable Master cable, a page at a time
 *   GET  /search?q=&conductor=&cores=&sizeMm2=&...     manual search (text or parameters), paged, active and in scope
 *   POST /quotations/:inquiryId/lines/bind-searched    Bind: a searched Cable Master cable becomes a line (the server works the match out)
 *   GET  /quotations/:inquiryId/proposals              the proposals for the item lists Sales attached
 *   POST /quotations/:inquiryId/proposals/read         read one attached item list now
 *   POST /quotations/:inquiryId/proposals/refresh      rematch the item lists (after an import)
 *   POST /quotations/:inquiryId/proposals/accept-exact the one button: items whose file names a material number of the library
 *   POST /quotations/:inquiryId/proposals/:id/use      Use this on one proposed cable
 *   POST /quotations/:inquiryId/rematch                Rematch all (or { lineId } for one cable)
 *   PUT  /quotations/:inquiryId/lines/:lineId/spec     save a custom cable's specs on its line
 *   PUT  /quotations/:inquiryId/lines/:lineId/colour   the line's colour coding (any cable)
 *   POST /quotations/:inquiryId/lines/:lineId/use      "Use this" from a rematch
 *   GET  /quotations/:inquiryId/lines/:lineId/cable-version               the cable version the line uses, the latest, and what differs (R13-10A)
 *   POST /quotations/:inquiryId/lines/:lineId/cable-version/use-latest    "Use latest": { expectedLatestVersionNo } (the engineer has seen the difference)
 *   POST /quotations/:inquiryId/cables/read            read the BOM files of C2 for review: { files, tdsNames }; writes nothing
 *   POST /quotations/:inquiryId/cables/find            the same for cables of the master by number: { numbers }
 *   POST /quotations/:inquiryId/cables/add             add the reviewed cables: { cables }
 *   POST /quotations/:inquiryId/cables/:lineId/tds     the TDS of an added cable: { fileName, contentBase64 }
 *   POST /quotations/:inquiryId/lines/bulk             add the cables of an uploaded file as lines
 *   POST /quotations/:inquiryId/lines/:lineId/new-cable          save a custom line's cable as a new cable (waits for the manager)
 *   POST /quotations/:inquiryId/lines/:lineId/new-cable/approve  the Technical Office manager approves it
 *   POST /quotations/:inquiryId/lines/:lineId/new-cable/return   sends it back to the engineer: { reason, materialNumber, builtAt, cableUpdatedAt }
 *   GET  /vip/:groupKey                                VIP Custom Cables build page of one inquiry
 *   POST /vip/prefill                                  starting values of the cable editor for "Use this"
 */
import { Router, type Request, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from '../auth';
import { sendHttpError } from '../httpErrorMapper';
import { flowErrorStatus } from '../quotationFlowRoutes';
import { browseCables, readAndMatchCableFiles, rematchSpecs } from './cableRematchService';
import { assertCanUseCableLibrary } from './cableLibraryAccess';
import {
  addQuotationCablesInBulk,
  quotationLibraryContext,
  rematchQuotationCables,
  saveQuotationLineColour,
  saveQuotationLineSpec,
  useCableMatchOnLine,
} from './technicalQuotationCableService';
import { getVipBuildGroup, vipCablePrefill } from './vipCableBuildService';
import { bindSearchedCable, libraryReadApprovedOnly, searchCables } from './cableSearchService';
import { acceptExactItemProposals, bindItemProposal, listItemProposals, readItemListNow, refreshItemProposals } from './cableProposalService';
import { addCableTds, addReviewedCables, reviewCableFiles, reviewCableNumbers } from './quotationCableUpload';
import { approveQuotationLineCable, buildQuotationLineCable, returnQuotationLineCable } from './quotationNewCableService';
import { describeLineCableVersion, useLatestCableVersionOnLine } from '../cableVersions/cableVersionLineService';
import type { CableLibraryContext } from './cableLibraryRepository';
import type { CableDocumentFile } from './cableDocumentReader';

export const cableLibraryRouter = Router();

function fail(res: Response, err: unknown) {
  const mapped = flowErrorStatus(err);
  if (mapped) return res.status(mapped.status).json(mapped.body);
  return sendHttpError(res, err, { fallbackMessage: 'The cable library request failed.', authenticated: true });
}

function route(handler: (req: Request, actor: RequestActor) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      const actor = await resolveRequestActor(req.headers.authorization);
      if (!actor.id) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
      if (actor.userType === 'customer') return res.status(403).json({ error: 'The cable library is for the Technical Office.', code: 'FORBIDDEN' });
      res.json(await handler(req, actor));
    } catch (err) {
      fail(res, err);
    }
  };
}

/** The quotation's customer and versions, when the cables are read for a quotation. */
async function contextOf(body: Record<string, unknown>): Promise<CableLibraryContext> {
  const inquiryId = typeof body.inquiryId === 'string' && body.inquiryId ? body.inquiryId : null;
  const excludeRequestIds = Array.isArray(body.excludeRequestIds) ? body.excludeRequestIds.map(String).slice(0, 50) : [];
  // Add cable on a Technical Office quotation asks for approved cables only; the VIP build page does not send it.
  const approvedCableMasterOnly = body.forQuotationLine === true;
  return { ...(inquiryId ? await quotationLibraryContext(inquiryId, { approvedCableMasterOnly }) : {}), excludeRequestIds, ...(approvedCableMasterOnly ? { approvedCableMasterOnly } : {}) };
}

cableLibraryRouter.post(
  '/read',
  route(async (req, actor) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const files = Array.isArray(body.files) ? (body.files as CableDocumentFile[]) : [];
    // The role first: the quotation is looked up only for someone allowed to read the library.
    assertCanUseCableLibrary(actor);
    return readAndMatchCableFiles(files, actor, await contextOf(body));
  })
);

cableLibraryRouter.post(
  '/rematch',
  route(async (req, actor) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const cables = Array.isArray(body.cables) ? (body.cables as Array<{ params?: unknown; materialNumber?: unknown }>) : [];
    assertCanUseCableLibrary(actor);
    return { cables: await rematchSpecs(cables, actor, await contextOf(body)) };
  })
);

cableLibraryRouter.get(
  '/cables',
  route(async (req, actor) => {
    assertCanUseCableLibrary(actor);
    const inquiryId = typeof req.query.inquiryId === 'string' ? req.query.inquiryId : '';
    const owners = inquiryId ? (await quotationLibraryContext(inquiryId)).customerMasterIds ?? [] : [];
    return browseCables(req.query, actor, owners, libraryReadApprovedOnly(req.query));
  })
);

cableLibraryRouter.get(
  '/search',
  route(async (req, actor) => {
    assertCanUseCableLibrary(actor);
    const inquiryId = typeof req.query.inquiryId === 'string' ? req.query.inquiryId : '';
    const owners = inquiryId ? (await quotationLibraryContext(inquiryId)).customerMasterIds ?? [] : [];
    return searchCables(req.query, actor, owners, libraryReadApprovedOnly(req.query));
  })
);
cableLibraryRouter.post('/quotations/:inquiryId/lines/bind-searched', route((req, actor) => bindSearchedCable(req.params.inquiryId, req.body || {}, actor)));
cableLibraryRouter.get('/quotations/:inquiryId/proposals', route((req, actor) => listItemProposals(req.params.inquiryId, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/proposals/read', route((req, actor) => readItemListNow(req.params.inquiryId, String(req.body?.attachmentId ?? ''), actor)));
cableLibraryRouter.post('/quotations/:inquiryId/proposals/refresh', route((req, actor) => refreshItemProposals(req.params.inquiryId, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/proposals/accept-exact', route((req, actor) => acceptExactItemProposals(req.params.inquiryId, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/proposals/:proposalId/use', route((req, actor) => bindItemProposal(req.params.inquiryId, req.params.proposalId, req.body || {}, actor)));

cableLibraryRouter.post(
  '/quotations/:inquiryId/rematch',
  route((req, actor) => rematchQuotationCables(req.params.inquiryId, typeof req.body?.lineId === 'string' ? req.body.lineId : null, actor))
);
cableLibraryRouter.put('/quotations/:inquiryId/lines/:lineId/colour', route((req, actor) => saveQuotationLineColour(req.params.inquiryId, req.params.lineId, req.body || {}, actor)));
cableLibraryRouter.put('/quotations/:inquiryId/lines/:lineId/spec', route((req, actor) => saveQuotationLineSpec(req.params.inquiryId, req.params.lineId, req.body || {}, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/cables/read', route((req, actor) => reviewCableFiles(req.params.inquiryId, req.body || {}, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/cables/find', route((req, actor) => reviewCableNumbers(req.params.inquiryId, req.body || {}, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/cables/add', route((req, actor) => addReviewedCables(req.params.inquiryId, req.body || {}, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/cables/:lineId/tds', route((req, actor) => addCableTds(req.params.inquiryId, req.params.lineId, req.body || {}, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/lines/bulk', route((req, actor) => addQuotationCablesInBulk(req.params.inquiryId, req.body || {}, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/lines/:lineId/use', route((req, actor) => useCableMatchOnLine(req.params.inquiryId, req.params.lineId, req.body || {}, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/lines/:lineId/new-cable', route((req, actor) => buildQuotationLineCable(req.params.inquiryId, req.params.lineId, req.body || {}, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/lines/:lineId/new-cable/approve', route((req, actor) => approveQuotationLineCable(req.params.inquiryId, req.params.lineId, req.body || {}, actor)));
cableLibraryRouter.post('/quotations/:inquiryId/lines/:lineId/new-cable/return', route((req, actor) => returnQuotationLineCable(req.params.inquiryId, req.params.lineId, req.body || {}, actor)));

cableLibraryRouter.post('/vip/prefill', route((req, actor) => vipCablePrefill(req.body || {}, actor)));
cableLibraryRouter.get('/vip/:groupKey', route((req, actor) => getVipBuildGroup(req.params.groupKey, actor)));

cableLibraryRouter.get(
  '/quotations/:inquiryId/lines/:lineId/cable-version',
  route((req, actor) => describeLineCableVersion(req.params.inquiryId, req.params.lineId, actor))
);

cableLibraryRouter.post(
  '/quotations/:inquiryId/lines/:lineId/cable-version/use-latest',
  route((req, actor) => useLatestCableVersionOnLine(req.params.inquiryId, req.params.lineId, (req.body || {}) as Record<string, unknown>, actor))
);
