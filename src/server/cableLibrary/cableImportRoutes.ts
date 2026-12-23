/**
 * The cable import routes (R13-9), mounted under /api/cable-library. Thin: each route reads the request and calls one service, which checks
 * the role and the rules.
 *
 *   GET  /import-template.xlsx      the empty Excel template
 *   GET  /imports                   the queue (what waits, what was decided, and whether the viewer may decide each batch)
 *   POST /imports                   upload the filled template: { fileName, contentBase64 }. Rows are staged, nothing is usable yet.
 *   GET  /imports/:id/review        every column and BOM line of each row of one batch, before deciding
 *   POST /imports/:id/decision      { decision: 'APPROVE' | 'REJECT', reason?, rowIds? }; APPROVE also needs the header If-Match with the
 *                                   fingerprint of the review the approver read
 */
import { Router, type Request, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from '../auth';
import { sendHttpError } from '../httpErrorMapper';
import { issue } from '../../platform/errors/domainError';
import { assertCanDownloadTemplate, decideCableImport, importTemplateWorkbook, listCableImports, reviewCableImport, uploadCableImport } from './cableImportService';

export const cableImportRouter = Router();

async function actorOf(req: Request): Promise<RequestActor> {
  return resolveRequestActor(req.headers.authorization);
}

function fail(res: Response, err: unknown) {
  return sendHttpError(res, err, { fallbackMessage: 'The cable import request failed.', authenticated: true });
}

cableImportRouter.get('/import-template.xlsx', async (req, res) => {
  try {
    assertCanDownloadTemplate(await actorOf(req));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="cable-import-template.xlsx"');
    res.send(importTemplateWorkbook());
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.get('/imports', async (req, res) => {
  try {
    res.json(await listCableImports(await actorOf(req)));
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.post('/imports', async (req, res) => {
  try {
    res.status(201).json(await uploadCableImport(req.body || {}, await actorOf(req)));
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.get('/imports/:id/review', async (req, res) => {
  try {
    res.json(await reviewCableImport(req.params.id, await actorOf(req)));
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.post('/imports/:id/decision', async (req, res) => {
  try {
    const actor = await actorOf(req);
    const seen = String(req.headers['if-match'] ?? '').replace(/"/g, '').trim();
    const approving = String(req.body?.decision ?? '').toUpperCase() === 'APPROVE';
    if (approving && !seen) throw issue('VALIDATION_FAILED', 'Open the cables of this import and look at them before approving: the approval does not say what you saw.');
    res.json(await decideCableImport(req.params.id, req.body || {}, actor, approving ? { fingerprint: seen } : {}));
  } catch (err) {
    fail(res, err);
  }
});
