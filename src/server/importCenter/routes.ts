// Import Center (generic import framework): REST API.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 7.

import { Router, type Request, type Response } from 'express';
import { DomainError } from '../../platform/errors/domainError';
import { resolveRequestActor } from '../auth';
import { hasPermission, requirePermission } from '../../domain/rbacEngine';
import {
  approveBatch,
  cancelBatch,
  computeUnresolvedMapping,
  createBatch,
  executeBatch,
  getBatchDetail,
  getBatchJob,
  getCatalog,
  getIssues,
  getMappingView,
  getMapping,
  getPreview,
  getRelationsSummary,
  listBatches,
  patchSheet,
  putMapping,
  rejectBatch,
  startDryRun,
  startRollback,
  startValidate,
  submitBatch,
  uploadFileToBatch,
  type MappingColumnInput,
} from './batchService';
import { streamDryRunReport, streamRejectedRowsReport, streamValidationReport } from './reports';
import { archiveProfile, getProfile, listProfiles, saveProfile } from './profileRepository';
import type { ImportDataType } from './fieldCatalog';

export const importCenterRouter = Router();

const HTTP_STATUS_BY_CODE: Record<string, number> = {
  FILE_ALREADY_IN_BATCH: 409,
  BATCH_NOT_EDITABLE: 409,
  MAPPING_INCOMPLETE: 409,
  MAPPING_INVALID: 422,
  DUPLICATE_ACTIVE_IMPORT: 409,
  EMPTY_BATCH: 409,
  IMPORT_APPROVAL_REQUIRED: 409,
  IMPORT_FINGERPRINT_MISMATCH: 409,
  DRY_RUN_REQUIRED: 409,
  DRY_RUN_FINGERPRINT_MISMATCH: 409,
  DRY_RUN_STALE_MASTERS: 409,
  ROLLBACK_IN_PROGRESS: 409,
  MASTER_DATABASE_MISMATCH: 409,
  REASON_REQUIRED: 400,
  INVALID_DATA_TYPE: 400,
  UNSUPPORTED_FILE_TYPE: 400,
  FILE_TOO_LARGE: 400,
  CORRUPT_WORKBOOK: 400,
  ZIP_LIMIT_EXCEEDED: 400,
  ZIP_RATIO_EXCEEDED: 400,
};

function sendErr(res: Response, err: unknown) {
  if (err instanceof DomainError) {
    const detailCode = (err.details as Record<string, unknown> | undefined)?.code as string | undefined;
    if (err.code === 'UNAUTHORIZED') {
      const status = err.message.includes('Sign in') ? 401 : 403;
      return res.status(status).json({ error: err.message, code: detailCode || err.code });
    }
    if (err.code === 'NOT_FOUND') return res.status(404).json({ error: err.message, code: detailCode || 'NOT_FOUND' });
    const status = detailCode ? HTTP_STATUS_BY_CODE[detailCode] ?? 400 : err.code === 'CONFLICT' ? 409 : 400;
    return res.status(status).json({ error: err.message, code: detailCode || err.code });
  }
  // eslint-disable-next-line no-console
  console.error('[import-center]', err);
  return res.status(500).json({ error: 'Internal error' });
}

async function actorOf(req: Request) {
  return resolveRequestActor(req.headers.authorization);
}

function requireImportCreate(actor: Awaited<ReturnType<typeof actorOf>>) {
  requirePermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'CREATE');
}
function requireImportView(actor: Awaited<ReturnType<typeof actorOf>>) {
  requirePermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'VIEW');
}

importCenterRouter.get('/capabilities', async (req, res) => {
  try {
    const actor = await actorOf(req);
    res.json({
      canCreate: hasPermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'CREATE'),
      canView: hasPermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'VIEW'),
      canApprove: hasPermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'APPROVE'),
      canExecute: hasPermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'EXECUTE'),
      canRollback: hasPermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'ROLLBACK'),
      canManageProfiles: hasPermission(actor, 'MASTER_DATA', 'IMPORT_PROFILE', 'MANAGE'),
    });
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/catalog', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    res.json(getCatalog());
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportCreate(actor);
    const batch = await createBatch(actor, typeof req.body?.name === 'string' ? req.body.name : undefined);
    res.status(201).json({ batch });
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    const { batches, total } = await listBatches({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
    });
    res.json({ batches, total });
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches/:id', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    const detail = await getBatchDetail(req.params.id);
    res.json(detail);
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.put('/batches/:id/files', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportCreate(actor);
    const fileName = typeof req.query.name === 'string' ? req.query.name : 'upload.xlsx';
    const result = await uploadFileToBatch(req.params.id, actor, req, fileName);
    res.json(result);
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.patch('/batches/:id/sheets/:sheetId', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportCreate(actor);
    const result = await patchSheet(req.params.id, req.params.sheetId, {
      action: req.body?.action,
      selectedDataType: req.body?.selectedDataType,
      headerRowNumber: req.body?.headerRowNumber ? Number(req.body.headerRowNumber) : undefined,
      profileId: req.body?.profileId,
    });
    res.json(result);
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.put('/batches/:id/sheets/:sheetId/mapping', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportCreate(actor);
    const columns = (req.body?.columns ?? []) as MappingColumnInput[];
    const result = await putMapping(req.params.id, req.params.sheetId, actor, columns);
    res.json(result);
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches/:id/sheets/:sheetId/mapping', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    res.json(await getMappingView(req.params.id, req.params.sheetId));
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches/:id/sheets/:sheetId/unresolved', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    res.json(await computeUnresolvedMapping(req.params.id, req.params.sheetId));
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches/:id/sheets/:sheetId/save-profile', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'MASTER_DATA', 'IMPORT_PROFILE', 'MANAGE');
    const { sheets } = await getBatchDetail(req.params.id);
    const sheet = sheets.find((s) => s.id === req.params.sheetId);
    if (!sheet) return res.status(404).json({ error: 'Sheet not found.', code: 'NOT_FOUND' });
    const mapping = await getMapping(req.params.sheetId);
    const mappingObject: Record<string, string> = {};
    for (const m of mapping) {
      if (m.targetField) mappingObject[m.sourceHeader] = m.targetField;
    }
    const profile = await saveProfile(actor, {
      code: req.body?.code,
      name: req.body?.name || `${sheet.sheetName} profile`,
      dataType: (sheet.selectedDataType as ImportDataType) ?? 'c2_cable',
      sheetNamePatterns: [],
      headerAliases: {},
      mapping: mappingObject,
      valueMaps: {},
    });
    res.status(201).json({ profile });
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/profiles', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    const dataType = typeof req.query.dataType === 'string' ? (req.query.dataType as ImportDataType) : undefined;
    res.json({ profiles: await listProfiles(dataType) });
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/profiles/:id', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    const profile = await getProfile(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Profile not found.', code: 'NOT_FOUND' });
    res.json({ profile });
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.delete('/profiles/:id', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'MASTER_DATA', 'IMPORT_PROFILE', 'MANAGE');
    res.json({ profile: await archiveProfile(req.params.id, actor) });
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches/:id/validate', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportCreate(actor);
    const result = await startValidate(req.params.id, actor);
    res.status(202).json(result);
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches/:id/preview', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    const result = await getPreview(req.params.id, {
      sheetId: typeof req.query.sheetId === 'string' ? req.query.sheetId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
    });
    res.json(result);
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches/:id/jobs/:jobId', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    res.json({ job: await getBatchJob(req.params.id, req.params.jobId) });
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches/:id/issues', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    const q = req.query;
    res.json(
      await getIssues(req.params.id, {
        sheetId: typeof q.sheetId === 'string' && q.sheetId ? q.sheetId : undefined,
        severity: typeof q.severity === 'string' && q.severity ? q.severity : undefined,
        code: typeof q.code === 'string' && q.code ? q.code : undefined,
        page: q.page ? Number(q.page) : undefined,
        pageSize: q.pageSize ? Number(q.pageSize) : undefined,
      })
    );
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches/:id/relations', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    res.json(await getRelationsSummary(req.params.id));
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches/:id/submit', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportCreate(actor);
    res.json(await submitBatch(req.params.id, actor));
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches/:id/approve', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'APPROVE');
    res.json(await approveBatch(req.params.id, actor, typeof req.body?.reason === 'string' ? req.body.reason : undefined));
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches/:id/reject', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'APPROVE');
    res.json(await rejectBatch(req.params.id, actor, req.body?.reason));
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches/:id/execute', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'EXECUTE');
    const result = await executeBatch(req.params.id, actor, {
      approvedBatchNumber: req.body?.approvedBatchNumber,
      workbookSha256: req.body?.workbookSha256,
    });
    res.status(202).json(result);
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches/:id/cancel', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportCreate(actor);
    res.json(await cancelBatch(req.params.id, actor));
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches/:id/report.csv', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    const kind = req.query.kind === 'rejected' ? 'rejected' : 'validation';
    if (kind === 'rejected') await streamRejectedRowsReport(req.params.id, res);
    else await streamValidationReport(req.params.id, res);
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches/:id/dry-run', async (req, res) => {
  try {
    const actor = await actorOf(req);
    if (!hasPermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'CREATE') && !hasPermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'APPROVE')) {
      requirePermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'CREATE');
    }
    res.status(202).json(await startDryRun(req.params.id, actor));
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.get('/batches/:id/dry-run.csv', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requireImportView(actor);
    await streamDryRunReport(req.params.id, res);
  } catch (err) {
    sendErr(res, err);
  }
});

importCenterRouter.post('/batches/:id/rollback', async (req, res) => {
  try {
    const actor = await actorOf(req);
    requirePermission(actor, 'MASTER_DATA', 'IMPORT_BATCH', 'ROLLBACK');
    res.status(202).json(await startRollback(req.params.id, actor));
  } catch (err) {
    sendErr(res, err);
  }
});
