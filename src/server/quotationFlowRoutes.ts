/**
 * /api/quotation-flow — the Technical Office path for Sales quotations.
 * Every route needs a signed-in internal user; each service function checks the role itself.
 */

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
} from './quotationFlowService';
import {
  addTechnicalOfficeLine,
  deleteTechnicalOfficeLine,
  getTechnicalOfficeQuotation,
  listQuotationChat,
  listQuotationFiles,
  listTechnicalActivity,
  postQuotationChat,
  readQuotationFile,
  reorderTechnicalOfficeLines,
  readTechnicalLineFile,
  readTechnicalOffer,
  recalculateTechnicalOfficeLine,
  recalculateTechnicalOfficeQuotation,
  removeTechnicalOffer,
  searchTechnicalCables,
  stampTechnicalContainerStudy,
  suggestTechnicalOfficeDrums,
  updateTechnicalOfficeLine,
  uploadTechnicalOffer,
} from './quotationFlowTechnicalRepository';
import { getTechnicalOfficeAssignSummary, listTechnicalOfficeAssignQueue } from './technicalOfficeAssignService';
import { getTechnicalOfficeFollowUp } from './technicalOfficeFollowUpService';
import { getTechnicalOfficeManagerInsights } from './technicalOfficeInsightsService';
import { getSalesDashboard } from './salesDashboardService';
import { changeQuotationSalesOwner } from './quotationSalesOwnerService';
import { resolveLegacyInquiryParam } from './legacyInquiryNumber';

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

export const CONCURRENT_CHANGE_MESSAGE = 'Someone else changed this quotation at the same moment. Try again.';

/**
 * Postgres gave up on one of two steps that met on the same rows (a deadlock, 40P01, or a serialization
 * failure, 40001). Prisma reports it as P2034, or as P2010 with the Postgres code for a raw query.
 */
export function isConcurrentChangeAbort(err: unknown): boolean {
  const e = err as { code?: unknown; meta?: { code?: unknown }; message?: unknown } | null;
  if (!e || typeof e !== 'object') return false;
  if (e.code === 'P2034' || e.code === '40P01' || e.code === '40001') return true;
  if (e.meta && (e.meta.code === '40P01' || e.meta.code === '40001')) return true;
  return typeof e.message === 'string' && /\b40P01\b|deadlock detected/i.test(e.message);
}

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
  res.setHeader('Content-Disposition', `attachment; filename="${row.fileName.replace(/["\r\n]/g, '')}"`);
  res.send(row.content ? Buffer.from(row.content) : Buffer.alloc(0));
}

quotationFlowRouter.get('/engineers', route((_req, actor) => listTechnicalOfficeEngineers(actor).then((engineers) => ({ engineers }))));
quotationFlowRouter.get('/cables', route((req, actor) => searchTechnicalCables(req.query.search, actor)));

quotationFlowRouter.get('/technical-office/quotations', route((req, actor) => listTechnicalOfficeQuotations(req.query, actor)));
quotationFlowRouter.get('/technical-office/filter-options', route((_req, actor) => listTechnicalOfficeFilterOptions(actor)));
quotationFlowRouter.get('/technical-office/dashboard', route((_req, actor) => getTechnicalOfficeEngineerDashboard(actor)));
quotationFlowRouter.get('/technical-office/manager-dashboard', route((_req, actor) => getTechnicalOfficeManagerDashboard(actor)));
quotationFlowRouter.get('/technical-office/manager-insights', route((_req, actor) => getTechnicalOfficeManagerInsights(actor)));
quotationFlowRouter.get('/technical-office/assign', route((req, actor) => listTechnicalOfficeAssignQueue(req.query, actor)));
quotationFlowRouter.get('/technical-office/assign/summary', route((_req, actor) => getTechnicalOfficeAssignSummary(actor)));
quotationFlowRouter.get('/technical-office/follow-up', route((req, actor) => getTechnicalOfficeFollowUp({ scope: req.query.scope, id: req.query.id }, actor)));
quotationFlowRouter.get('/sales/dashboard', route((_req, actor) => getSalesDashboard(actor)));
quotationFlowRouter.get('/sales/quotations', route((req, actor) => listSalesQuotationFlows(req.query, actor)));
quotationFlowRouter.get('/departments/:department/quotations', route((req, actor) => listDepartmentQuotations(req.params.department, req.query, actor)));

quotationFlowRouter.get('/quotations/:id', route((req, actor) => getQuotationFlow(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/actions', route((req, actor) => runQuotationFlowAction(req.params.id, req.body || {}, actor)));
quotationFlowRouter.patch('/quotations/:id/routing', route((req, actor) => setQuotationRouting(req.params.id, req.body || {}, actor)));
quotationFlowRouter.post('/quotations/:id/sales-owner', route((req, actor) => changeQuotationSalesOwner(req.params.id, req.body || {}, actor)));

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
quotationFlowRouter.post('/quotations/:id/technical/recalculate', route((req, actor) => recalculateTechnicalOfficeQuotation(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/technical/container-study/calculated', route((req, actor) => stampTechnicalContainerStudy(req.params.id, actor, req.body || {})));
quotationFlowRouter.get('/quotations/:id/technical/activity', route((req, actor) => listTechnicalActivity(req.params.id, actor)));
quotationFlowRouter.get('/quotations/:id/chat', route((req, actor) => listQuotationChat(req.params.id, actor)));
quotationFlowRouter.post('/quotations/:id/chat', route((req, actor) => postQuotationChat(req.params.id, req.body || {}, actor)));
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

quotationFlowRouter.get('/quotations/:id/files', route((req, actor) => listQuotationFiles(req.params.id, actor).then((files) => ({ files }))));
quotationFlowRouter.get(
  '/quotations/:id/files/:attachmentId',
  route(async (req, actor, res) => {
    const row = await readQuotationFile(req.params.id, req.params.attachmentId, actor);
    sendFile(res, row as unknown as { mimeType: string; fileName: string; content: Uint8Array | null });
  })
);
