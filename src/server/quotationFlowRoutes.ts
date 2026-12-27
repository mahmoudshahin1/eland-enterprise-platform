/**
 * /api/quotation-flow — the Technical Office path for Sales quotations.
 * Every route needs a signed-in internal user; each service function checks the role itself.
 */

import { priceWithCorrectedDesign, readCableMarks } from './cableLibrary/quotationCableMarks';
import { answerPriceRequests, askForPrices, declinePriceRequest, listPriceRequests } from './costing/materialPriceRequestService';
import { setQuotationCostingTerms, setQuotationFreight } from './costing/quotationFreightService';
import { getSalesTerms, setSalesTerms } from './costing/salesTermsService';
import { Router, type Request, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from './auth';
import { sendHttpError } from './httpErrorMapper';
import {
  getQuotationFlow,
  getTechnicalOfficeEngineerDashboard,
  getTechnicalOfficeManagerDashboard,
  listDepartmentQuotations,
  listSalesQuotationFlows,
  listTechnicalOfficeEngineers,
  listTechnicalOfficeFilterOptions,
  listTechnicalOfficeQuotations,
  QuotationFlowError,
  runQuotationFlowAction,
  setQuotationRouting,
  CONCURRENT_CHANGE_MESSAGE,
  isConcurrentChangeAbort,
} from './quotationFlowService';
import { getFlowCounters } from './quotationFlowCounters';
import { flowActorRoles } from '../domain/quotationFlow';
import { getTechnicalOfficeManagerPilot } from './technicalOfficeManagerPilot';
import { getOfficeEngineerFigures, getOfficeManagerFigures } from './dashboardStates/officeDashboardService';
import { getSalesStates } from './dashboardStates/salesStates';
import { listQuotationChat, postQuotationChat } from './quotationChatService';
import { acceptReturnRequest, declineReturnRequest } from './quotationReturnRequestService';
import { draftQuestionForCustomer, listQuotationClarifications, openCustomerClarification, replyCustomerClarification } from './quotationClarificationService';
import {
  addTechnicalOfficeLine,
  deleteTechnicalOfficeLine,
  getTechnicalOfficeQuotation,
  listQuotationFiles,
  listTechnicalActivity,
  readApprovedTds,
  readQuotationFile,
  reorderTechnicalOfficeLines,
  readTechnicalLineFile,
  readTechnicalOffer,
  readTechnicalSheet,
  recalculateTechnicalOfficeLine,
  recalculateTechnicalOfficeQuotation,
  removeTechnicalOffer,
  removeTechnicalSheet,
  searchTechnicalCables,
  suggestTechnicalOfficeDrums,
  updateTechnicalOfficeLine,
  uploadTechnicalOffer,
  uploadTechnicalSheet,
} from './quotationFlowTechnicalRepository';
import { attachmentDisposition } from './attachmentDisposition';
import { getTechnicalOfficeAssignSummary, listTechnicalOfficeAssignQueue } from './technicalOfficeAssignService';
import { getTechnicalOfficeFollowUp } from './technicalOfficeFollowUpService';
import { getTechnicalOfficeManagerInsights } from './technicalOfficeInsightsService';
import { getTechnicalOfficeManagerOverview } from './technicalOfficeManagerOverviewService';
import { getSalesDashboard } from './salesDashboardService';
import { changeQuotationSalesOwner } from './quotationSalesOwnerService';
import { takeQuotationSalesOwnership } from './salesTakeOwnershipService';
import { resolveLegacyInquiryParam } from './legacyInquiryNumber';
import { getCostingPreview } from './costingPreviewService';
import { setCostingBomScrapChoice } from './costing/costSheetBomScrapService';
import { setCostingDrumStandardLength } from './costing/costSheetDrumStandardLengthService';
import { rejectedPriceNotices } from './costing/rejectedPriceNotices';
import { decideQuotationMaterialPrice, typeQuotationDrumPrice, typeQuotationMaterialPrices } from './costing/quotationMissingPriceService';
import { listRejectReasons, saveRejectReason } from './rejectReasonService';
import { removeQuotationFile, uploadQuotationFile } from './quotationFilesService';
import { regionCoverage } from './salesRegionCoverage';
import { decideUrgent, getUrgentState, listUrgentRequests, requestUrgent } from './urgentRequestService';
import { getCombinedTechnicalOffer, previewCombinedTechnicalOffer, uploadCombinedTechnicalOffer } from './technicalOfferCombinedService';
import { listNotificationEventSettings, setNotificationEventSetting } from './notificationEventSettingService';
import { listLinePackingChoices, setTechnicalLinePacking } from './packing/linePackingService';
import { setTechnicalLagging } from './lagging/laggingService';
import { checkTechnicalContainerArrangement, getTechnicalContainerStudy, saveTechnicalContainerPlan } from './containerStudy/containerStudyService';

export const quotationFlowRouter = Router();
// Item 6: an old INQ number of a renumbered Sales quotation still opens it.
quotationFlowRouter.param('id', resolveLegacyInquiryParam);

const STATUS: Record<string, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INVALID_STATE: 409,
  VALIDATION_FAILED: 422,
  REASON_REQUIRED: 422,
  ASSIGNEE_REQUIRED: 422,
  DB_UNAVAILABLE: 503,
};

// Defined with the steps (the service maps them too); exported here as the routes always did.
export { CONCURRENT_CHANGE_MESSAGE, isConcurrentChangeAbort };

export function flowErrorStatus(err: unknown): { status: number; body: Record<string, unknown> } | null {
  if (isConcurrentChangeAbort(err)) return { status: 409, body: { error: CONCURRENT_CHANGE_MESSAGE, code: 'CONFLICT' } };
  if (err instanceof QuotationFlowError) {
    return { status: STATUS[err.code] ?? 400, body: { error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) } };
  }
  // Errors from the shared inquiry repository carry a string code.
  const code = (err as { code?: unknown })?.code;
  if (typeof code === 'string' && code === 'INVALID_STATE') return { status: 409, body: { error: (err as Error).message, code } };
  if (typeof code === 'string' && code === 'NOT_FOUND') return { status: 404, body: { error: (err as Error).message, code } };
  if (typeof code === 'string' && code === 'INVALID_REQUEST_INPUTS') return { status: 400, body: { error: (err as Error).message, code } };
  // The inquiry repository says UNAUTHORIZED for "signed in, but not yours to do" (403).
  if (typeof code === 'string' && code === 'UNAUTHORIZED') return { status: 403, body: { error: (err as Error).message, code: 'FORBIDDEN' } };
  return null;
}

function fail(res: Response, err: unknown) {
  const mapped = flowErrorStatus(err);
  if (mapped) return res.status(mapped.status).json(mapped.body);
  return sendHttpError(res, err, { authenticated: true });
}

async function actorOf(req: Request, res: Response): Promise<RequestActor | null> {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id) {
    res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    return null;
  }
  if (actor.userType === 'customer') {
    res.status(403).json({ error: 'Customers cannot use the Technical Office path.', code: 'FORBIDDEN' });
    return null;
  }
  return actor;
}

function route(handler: (req: Request, actor: RequestActor, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    const actor = await actorOf(req, res);
    if (!actor) return;
    try {
      const result = await handler(req, actor, res);
      if (!res.headersSent) res.json(result);
    } catch (err) {
      fail(res, err);
    }
  };
}

function sendFile(res: Response, row: { mimeType: string; fileName: string; content: Uint8Array | Buffer | null }) {
  res.setHeader('Content-Type', row.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', attachmentDisposition(row.fileName));
  res.send(row.content ? Buffer.from(row.content) : Buffer.alloc(0));
}

// R13-3: the Admin-kept list of reject reasons (read by Technical Office managers for the Reject dialog) and the
// per-event notification switches (Admin only). Each service checks the role itself.
quotationFlowRouter.get('/reject-reasons', route((req, actor) => listRejectReasons(actor, { includeInactive: req.query.all === 'true' }).then((reasons) => ({ reasons }))));
quotationFlowRouter.put('/reject-reasons', route((req, actor) => saveRejectReason(req.body || {}, actor).then((reason) => ({ reason }))));
quotationFlowRouter.get('/notification-settings', route((_req, actor) => listNotificationEventSettings(actor).then((settings) => ({ settings }))));
quotationFlowRouter.put('/notification-settings', route((req, actor) => setNotificationEventSetting(req.body || {}, actor)));

quotationFlowRouter.get('/engineers', route((_req, actor) => listTechnicalOfficeEngineers(actor).then((engineers) => ({ engineers }))));
quotationFlowRouter.get('/cables', route((req, actor) => searchTechnicalCables(req.query.search, actor)));

quotationFlowRouter.get('/technical-office/quotations', route((req, actor) => listTechnicalOfficeQuotations(req.query, actor)));
quotationFlowRouter.get('/technical-office/filter-options', route((_req, actor) => listTechnicalOfficeFilterOptions(actor)));
quotationFlowRouter.get('/technical-office/dashboard', route((_req, actor) => getTechnicalOfficeEngineerDashboard(actor)));
quotationFlowRouter.get('/technical-office/manager-dashboard', route((_req, actor) => getTechnicalOfficeManagerDashboard(actor)));
quotationFlowRouter.get('/technical-office/manager-overview', route((req, actor) => getTechnicalOfficeManagerOverview({ period: req.query.period }, actor)));
quotationFlowRouter.get('/technical-office/manager-insights', route((_req, actor) => getTechnicalOfficeManagerInsights(actor)));
quotationFlowRouter.get('/technical-office/assign', route((req, actor) => listTechnicalOfficeAssignQueue(req.query, actor)));
quotationFlowRouter.get('/technical-office/assign/summary', route((_req, actor) => getTechnicalOfficeAssignSummary(actor)));
quotationFlowRouter.get('/technical-office/follow-up', route((req, actor) => getTechnicalOfficeFollowUp({ scope: req.query.scope, id: req.query.id }, actor)));
quotationFlowRouter.get('/sales/dashboard', route((_req, actor) => getSalesDashboard(actor)));
quotationFlowRouter.get('/sales/quotations', route((req, actor) => listSalesQuotationFlows(req.query, actor)));
quotationFlowRouter.get('/departments/:department/quotations', route((req, actor) => listDepartmentQuotations(req.params.department, req.query, actor)));

quotationFlowRouter.get('/quotations/:id', route((req, actor) => getQuotationFlow(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/actions', route((req, actor) => runQuotationFlowAction(req.params.id, req.body || {}, actor)));
// Costing's cost preview before Costing done: computed on request, saves and locks nothing.
quotationFlowRouter.get('/quotations/:id/cost-preview', route((req, actor) => getCostingPreview(req.params.id, actor)));
// Costing's scrap rule / scrap-from-drums choice for one BOM line of a cable line, kept for the costing and Costing done.
quotationFlowRouter.put(
  '/quotations/:id/lines/:lineId/bom-scrap',
  route((req, actor) => setCostingBomScrapChoice(req.params.id, req.params.lineId, req.body || {}, actor))
);
// Costing's standard production length of one drum row of a cable line (drum scrap), kept for the costing and Costing done.
quotationFlowRouter.put(
  '/quotations/:id/lines/:lineId/drum-standard-length',
  route((req, actor) => setCostingDrumStandardLength(req.params.id, req.params.lineId, req.body || {}, actor))
);
// R13-14.5: Costing enters a missing raw material or drum price from inside the quotation; a Costing manager approves or rejects a typed price.
quotationFlowRouter.post('/quotations/:id/material-prices', route((req, actor) => typeQuotationMaterialPrices(req.params.id, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/material-prices/:priceId/decision', route((req, actor) => decideQuotationMaterialPrice(req.params.id, req.params.priceId, req.body || {}, actor)));
// D7: Costing asks Procurement for missing prices with one button; the quotation stays at Costing.
quotationFlowRouter.post('/quotations/:id/price-requests', route((req, actor) => askForPrices(req.params.id, req.body || {}, actor)));
quotationFlowRouter.get('/price-requests', route((_req, actor) => listPriceRequests(actor)));
quotationFlowRouter.post('/price-requests/answers', route((req, actor) => answerPriceRequests(req.body || {}, actor)));
quotationFlowRouter.post('/price-requests/:requestId/decline', route((req, actor) => declinePriceRequest(req.params.requestId, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/drum-prices', route((req, actor) => typeQuotationDrumPrice(req.params.id, req.body || {}, actor)));
// The freight of the whole quotation, entered by Costing as a line of its own.
quotationFlowRouter.put('/quotations/:id/freight', route((req, actor) => setQuotationFreight(req.params.id, req.body || {}, actor)));
quotationFlowRouter.put('/quotations/:id/costing-terms', route((req, actor) => setQuotationCostingTerms(req.params.id, req.body || {}, actor)));
// Delivery and VAT choices of Sales.
quotationFlowRouter.get('/quotations/:id/sales-terms', route((req, actor) => getSalesTerms(req.params.id, actor)));
quotationFlowRouter.put('/quotations/:id/sales-terms', route((req, actor) => setSalesTerms(req.params.id, req.body || {}, actor)));
// Which cables are not in the Cable Master yet, or changed after pricing: every department of the path reads it.
quotationFlowRouter.get('/quotations/:id/cable-marks', route((req, actor) => readCableMarks(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/corrected-design', route((req, actor) => priceWithCorrectedDesign(req.params.id, actor)));
quotationFlowRouter.get('/quotations/:id/rejected-prices', route((req, actor) => rejectedPriceNotices(req.params.id, actor)));
quotationFlowRouter.patch('/quotations/:id/routing', route((req, actor) => setQuotationRouting(req.params.id, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/sales-owner', route((req, actor) => changeQuotationSalesOwner(req.params.id, req.body || {}, actor)));
// B1: a Sales representative takes an unowned quotation of their region.
quotationFlowRouter.post('/quotations/:id/take-ownership', route((req, actor) => takeQuotationSalesOwnership(req.params.id, actor)));

quotationFlowRouter.get('/quotations/:id/technical', route((req, actor) => getTechnicalOfficeQuotation(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/technical/lines', route((req, actor) => addTechnicalOfficeLine(req.params.id, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/technical/lines/reorder', route((req, actor) => reorderTechnicalOfficeLines(req.params.id, req.body || {}, actor)));
quotationFlowRouter.patch('/quotations/:id/technical/lines/:lineId', route((req, actor) => updateTechnicalOfficeLine(req.params.id, req.params.lineId, req.body || {}, actor)));
quotationFlowRouter.delete('/quotations/:id/technical/lines/:lineId', route((req, actor) => deleteTechnicalOfficeLine(req.params.id, req.params.lineId, actor)));
quotationFlowRouter.post(
  '/quotations/:id/technical/lines/:lineId/recalculate',
  route((req, actor) => recalculateTechnicalOfficeLine(req.params.id, req.params.lineId, req.body || {}, actor))
);
quotationFlowRouter.post(
  '/quotations/:id/technical/lines/:lineId/suggest',
  route((req, actor) => suggestTechnicalOfficeDrums(req.params.id, req.params.lineId, req.body || {}, actor))
);
// R13-7B: the Lagging switch (the quotation, a cable or a drum row of a cable); the reply is the new technical view.
quotationFlowRouter.put(
  '/quotations/:id/technical/lagging',
  route(async (req, actor) => {
    await setTechnicalLagging(req.params.id, req.body || {}, actor);
    return { technical: await getTechnicalOfficeQuotation(req.params.id, actor) };
  })
);
// R13-7A: the Packing button of a cable (on / off, automatic or chosen by hand) and the list it chooses from.
quotationFlowRouter.put(
  '/quotations/:id/technical/lines/:lineId/packing',
  route(async (req, actor) => {
    const packing = await setTechnicalLinePacking(req.params.id, req.params.lineId, req.body || {}, actor);
    return { packing, technical: await getTechnicalOfficeQuotation(req.params.id, actor) };
  })
);
quotationFlowRouter.get('/quotations/:id/technical/lines/:lineId/packing/choices', route((req, actor) => listLinePackingChoices(req.params.id, req.params.lineId, actor)));
quotationFlowRouter.post('/quotations/:id/technical/recalculate', route((req, actor) => recalculateTechnicalOfficeQuotation(req.params.id, actor)));
// R13-8A: the container study is worked out on the server (a read), and a plan is saved only after the same checks (a write).
quotationFlowRouter.get('/quotations/:id/technical/container-study', route((req, actor) => getTechnicalContainerStudy(req.params.id, actor, { stuffing: req.query.stuffing })));
quotationFlowRouter.put('/quotations/:id/technical/container-plan', route((req, actor) => saveTechnicalContainerPlan(req.params.id, actor, req.body || {})));
// R13-8B: is this arrangement allowed? One move at a time; nothing is saved.
quotationFlowRouter.post('/quotations/:id/technical/container-plan/check', route((req, actor) => checkTechnicalContainerArrangement(req.params.id, actor, req.body || {})));
quotationFlowRouter.get('/quotations/:id/technical/activity', route((req, actor) => listTechnicalActivity(req.params.id, actor)));
quotationFlowRouter.get('/technical-office/manager-pilot', route((_req, actor) => getTechnicalOfficeManagerPilot(actor)));

// R13-15: the figures of the new dashboards (Finished, Pending, Late and the office's day). Read only.
quotationFlowRouter.get('/technical-office/manager-states', route((req, actor) => getOfficeManagerFigures({ period: req.query.period }, actor)));
quotationFlowRouter.get('/technical-office/engineer-states', route((_req, actor) => getOfficeEngineerFigures(actor)));
quotationFlowRouter.get('/sales/states', route((_req, actor) => getSalesStates(actor)));
quotationFlowRouter.get('/counters', route((req, actor) => getFlowCounters(actor, req.query.audience)));
quotationFlowRouter.get('/quotations/:id/chat', route((req, actor) => listQuotationChat(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/chat', route((req, actor) => postQuotationChat(req.params.id, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/return-requests/:requestId/accept', route((req, actor) => acceptReturnRequest(req.params.id, req.params.requestId, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/return-requests/:requestId/decline', route((req, actor) => declineReturnRequest(req.params.id, req.params.requestId, req.body || {}, actor)));
quotationFlowRouter.get('/quotations/:id/clarifications', route((req, actor) => listQuotationClarifications(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/clarifications', route((req, actor) => openCustomerClarification(req.params.id, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/clarifications/:threadId/messages', route((req, actor) => replyCustomerClarification(req.params.id, req.params.threadId, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/clarification-drafts', route((req, actor) => draftQuestionForCustomer(req.params.id, req.body || {}, actor)));
quotationFlowRouter.get(
  '/quotations/:id/technical/lines/:lineId/files/:attachmentId',
  route(async (req, actor, res) => {
    const row = await readTechnicalLineFile(req.params.id, req.params.lineId, req.params.attachmentId, actor);
    sendFile(res, row as { mimeType: string; fileName: string; content: Uint8Array | null });
  })
);
quotationFlowRouter.post(
  '/quotations/:id/technical/lines/:lineId/technical-offer',
  route((req, actor) => uploadTechnicalOffer(req.params.id, req.params.lineId, req.body || {}, actor))
);
quotationFlowRouter.delete(
  '/quotations/:id/technical/lines/:lineId/technical-offer/:attachmentId',
  route((req, actor) => removeTechnicalOffer(req.params.id, req.params.lineId, req.params.attachmentId, actor))
);
quotationFlowRouter.get(
  '/quotations/:id/technical/lines/:lineId/technical-offer/:attachmentId',
  route(async (req, actor, res) => {
    const row = await readTechnicalOffer(req.params.id, req.params.lineId, req.params.attachmentId, actor);
    sendFile(res, row as { mimeType: string; fileName: string; content: Uint8Array | null });
  })
);
quotationFlowRouter.get(
  '/quotations/:id/technical/lines/:lineId/approved-tds',
  route(async (req, actor, res) => {
    sendFile(res, await readApprovedTds(req.params.id, req.params.lineId, actor));
  })
);
quotationFlowRouter.post(
  '/quotations/:id/technical/lines/:lineId/technical-sheet',
  route((req, actor) => uploadTechnicalSheet(req.params.id, req.params.lineId, req.body || {}, actor))
);
quotationFlowRouter.delete(
  '/quotations/:id/technical/lines/:lineId/technical-sheet/:attachmentId',
  route((req, actor) => removeTechnicalSheet(req.params.id, req.params.lineId, req.params.attachmentId, actor))
);
quotationFlowRouter.get(
  '/quotations/:id/technical/lines/:lineId/technical-sheet/:attachmentId',
  route(async (req, actor, res) => {
    const row = await readTechnicalSheet(req.params.id, req.params.lineId, req.params.attachmentId, actor);
    sendFile(res, row as { mimeType: string; fileName: string; content: Uint8Array | null });
  })
);

quotationFlowRouter.get('/quotations/:id/files', route((req, actor) => listQuotationFiles(req.params.id, actor).then((files) => ({ files }))));
// R13-5: the Technical Office and Costing add (and take down) files on the quotation, INTERNAL or SALES_AND_CUSTOMER.
quotationFlowRouter.post('/quotations/:id/files', route((req, actor, res) => uploadQuotationFile(req.params.id, req.body || {}, actor).then((file) => res.status(201).json({ file }))));
quotationFlowRouter.delete('/quotations/:id/files/:attachmentId', route((req, actor) => removeQuotationFile(req.params.id, req.params.attachmentId, actor)));

// R13-5: Urgent requests (D7). The state and the request/decision of one quotation, and the manager's waiting list.
quotationFlowRouter.get('/quotations/:id/urgent', route((req, actor) => getUrgentState(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/urgent', route((req, actor) => requestUrgent(req.params.id, (req.body || {}).reason, actor)));
quotationFlowRouter.post(
  '/quotations/:id/urgent/:requestId/decision',
  route((req, actor) => decideUrgent(req.params.id, req.params.requestId, { approve: (req.body || {}).approve === true, reason: (req.body || {}).reason }, actor))
);
quotationFlowRouter.get('/urgent-requests', route((_req, actor) => listUrgentRequests(actor)));
// R13-5: regions without an active Sales Manager (administrators only; the Users page and the Sales dashboard warn).
quotationFlowRouter.get(
  '/region-coverage',
  route(async (_req, actor) => {
    if (!flowActorRoles(actor).admin) throw new QuotationFlowError('Only administrators see the region coverage.', 'FORBIDDEN');
    return regionCoverage();
  })
);

// R13-5: one combined Technical Offer PDF for several cables (Technical Office, or Costing for an approved Urgent request).
quotationFlowRouter.get('/quotations/:id/technical-offer/combined', route((req, actor) => getCombinedTechnicalOffer(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/technical-offer/combined/preview', route((req, actor) => previewCombinedTechnicalOffer(req.params.id, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/technical-offer/combined', route((req, actor) => uploadCombinedTechnicalOffer(req.params.id, req.body || {}, actor)));
quotationFlowRouter.get(
  '/quotations/:id/files/:attachmentId',
  route(async (req, actor, res) => {
    const row = await readQuotationFile(req.params.id, req.params.attachmentId, actor);
    sendFile(res, row as unknown as { mimeType: string; fileName: string; content: Uint8Array | null });
  })
);
