/**
 * The cable import routes (R13-9), mounted under /api/cable-library. Thin: each route reads the request and calls one service, which checks
 * the role and the rules.
 *
 *   GET  /import-template.xlsx      the empty Excel template
 *   GET  /imports                   the queue (what waits, what was decided, and whether the viewer may decide each batch)
 *   POST /imports                   upload the filled template: { fileName, contentBase64 }. Rows are staged, nothing is usable yet.
 *   POST /imports/files              the BOM files C2 makes, many at once: { files: [{ fileName, contentBase64 }] } (one file may be the template)
 *   POST /imports/tds-only           { fileNames }: an import for TDS PDFs of cables already in the Cable Master
 *   GET  /imports/:id/review        every column and BOM line of each row of one batch, before deciding
 *   POST /imports/:id/decision      { decision: 'APPROVE' | 'REJECT', reason?, rowIds? }; APPROVE also needs the header If-Match with the
 *                                   fingerprint of the review the approver read
 *   POST /imports/:id/tds           one TDS PDF of a waiting batch: { fileName, contentBase64 }; matched to a cable by its name
 *   POST /imports/:id/tds/:tdsId/match   { rowId }: a person says which cable it belongs to
 *   DELETE /imports/:id/tds/:tdsId  the file is removed from the import (never hard-deleted)
 *   GET  /imports/:id/tds/:tdsId/file    the PDF, Technical Office only
 *   GET  /imported-cables/:materialNumber/bom   the BOM of a cable of a Master Data import that waits (the queue lists these cables)
 *   POST /imported-cables/:batchId/decision     { decision, reason?, materialNumbers?, fingerprint }: a whole file, or the picked cables
 */
import { Router, type Request, type Response } from 'express';
import { resolveRequestActor, type RequestActor } from '../auth';
import { sendHttpError } from '../httpErrorMapper';
import { issue } from '../../platform/errors/domainError';
import { assertCanDownloadTemplate, decideCableImport, importTemplateWorkbook, listCableImports, reviewCableImport, uploadCableImport } from './cableImportService';
import { decideImportedCables, importedCableBom } from './importedCablesWaiting';
import { openTdsImport, uploadCableFiles } from './cableImportFiles';
import { addImportTds, matchImportTds, readImportTds, removeImportTds } from './cableImportTdsService';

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

cableImportRouter.get('/imported-cables/:materialNumber/bom', async (req, res) => {
  try {
    res.json(await importedCableBom(req.params.materialNumber, await actorOf(req)));
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.post('/imported-cables/:batchId/decision', async (req, res) => {
  try {
    res.json(await decideImportedCables(req.params.batchId, req.body || {}, await actorOf(req)));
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

cableImportRouter.post('/imports/files', async (req, res) => {
  try {
    res.status(201).json(await uploadCableFiles(req.body || {}, await actorOf(req)));
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.post('/imports/tds-only', async (req, res) => {
  try {
    res.status(201).json(await openTdsImport(req.body || {}, await actorOf(req)));
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.post('/imports/:id/tds', async (req, res) => {
  try {
    res.status(201).json(await addImportTds(req.params.id, req.body || {}, await actorOf(req)));
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.post('/imports/:id/tds/:tdsId/match', async (req, res) => {
  try {
    res.json(await matchImportTds(req.params.id, req.params.tdsId, req.body || {}, await actorOf(req)));
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.delete('/imports/:id/tds/:tdsId', async (req, res) => {
  try {
    res.json(await removeImportTds(req.params.id, req.params.tdsId, await actorOf(req)));
  } catch (err) {
    fail(res, err);
  }
});

cableImportRouter.get('/imports/:id/tds/:tdsId/file', async (req, res) => {
  try {
    const { fileName, content } = await readImportTds(req.params.id, req.params.tdsId, await actorOf(req));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(content.byteLength));
    res.setHeader('Content-Disposition', `inline; filename="${fileName.replace(/[^ -~]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(content);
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
