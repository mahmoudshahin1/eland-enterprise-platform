import { Router } from 'express';
import { resolveRequestActor } from './auth';
import { DomainError } from '../platform/errors/domainError';
import { assertCanManageCostingConfiguration, assertCanManagePlatformMetadata, assertCanViewCostingFormulas, assertCanViewPlatformMetadata, assertCanViewReports } from './rbac';
import {
  createCostingLogisticsRule,
  createCostingMetalRate,
  createCostingPackingRule,
  createNotificationRule,
  createReportDefinition,
  listCostingLogisticsRules,
  listCostingMetalRates,
  listCostingPackingRules,
  listNotificationRules,
  listPlatformFieldDefinitions,
  listReportDefinitions,
  upsertPlatformFieldDefinition,
} from './platformConfigurationRepository';
import { getCompanyOverview, getMyDepartmentOverview } from './companyOverviewService';
import { runWhitelistedReport } from './reportRuntimeService';
import { ADMIN_SETTING_DEFINITIONS, listAdminSettings, setAdminSetting, type AdminSettingKey } from './platform/settingsRegistry';
import { getUiPilotR13ForActor, setUiPilotR13ForActor } from './uiPilotService';
import { listBackgroundJobs, requestJobCancellation, retryFailedJob } from './jobs/jobQueue';
import { appendServerAudit } from './serverAudit';
import { getAdminVatRates, setAdminVatRates } from './costing/salesTermsService';
import { listSquareMetreMaterials, setKgPerSquareMetre } from './costing/squareMetreMaterials';

export const platformAdminRouter = Router();

async function actorFromRequest(req: { headers: { authorization?: string } }) {
  return resolveRequestActor(req.headers.authorization);
}

platformAdminRouter.get('/settings', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanViewPlatformMetadata(actor);
    res.json({ settings: await listAdminSettings() });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.put('/settings/:key', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManagePlatformMetadata(actor);
    const key = req.params.key as AdminSettingKey;
    if (!(key in ADMIN_SETTING_DEFINITIONS)) {
      return res.status(404).json({ error: `Unknown platform setting ${key}`, code: 'NOT_FOUND' });
    }
    const setting = await setAdminSetting(key, req.body?.value, actor.id || actor.email || undefined);
    await appendServerAudit({
      actorId: actor.id || actor.email || null,
      actorName: actor.name || actor.email || null,
      entity: 'AdminSetting',
      entityId: key,
      action: 'UPDATE',
      newValue: req.body?.value,
    });
    res.json({ setting });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.get('/vat-rates', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    res.json(await getAdminVatRates(actor));
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.put('/vat-rates', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    res.json(await setAdminVatRates(req.body, actor));
  } catch (err) {
    if ((err as { code?: string }).code === 'VALIDATION_FAILED') return res.status(400).json({ error: (err as Error).message, code: 'VALIDATION_FAILED' });
    return handleAuthError(err, res);
  }
});

platformAdminRouter.get('/square-metre-materials', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManagePlatformMetadata(actor);
    res.json({ materials: await listSquareMetreMaterials() });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.put('/square-metre-materials/:code', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManagePlatformMetadata(actor);
    res.json(await setKgPerSquareMetre(req.params.code, req.body?.kgPerM2 ?? null, actor));
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.get('/jobs', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanViewPlatformMetadata(actor);
    res.json({ jobs: await listBackgroundJobs(Number(req.query.limit) || 100) });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.post('/jobs/:id/cancel', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManagePlatformMetadata(actor);
    const result = await requestJobCancellation(req.params.id);
    if (result.count === 0) return res.status(404).json({ error: 'Job not found or already terminal.', code: 'NOT_FOUND' });
    await appendServerAudit({
      actorId: actor.id || actor.email || null,
      actorName: actor.name || actor.email || null,
      entity: 'BackgroundJob',
      entityId: req.params.id,
      action: 'CANCEL',
      message: 'Background job cancellation requested by platform administrator.',
    });
    res.json({ cancelled: true });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.post('/jobs/:id/retry', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManagePlatformMetadata(actor);
    const result = await retryFailedJob(req.params.id);
    if (result.count === 0) return res.status(404).json({ error: 'Failed job not found or not eligible for retry.', code: 'NOT_FOUND' });
    await appendServerAudit({
      actorId: actor.id || actor.email || null,
      actorName: actor.name || actor.email || null,
      entity: 'BackgroundJob',
      entityId: req.params.id,
      action: 'RETRY',
      message: 'Failed background job re-queued by platform administrator.',
    });
    res.json({ retried: true });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

function handleAuthError(err: unknown, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  if (err instanceof DomainError) {
    const status =
      err.code === 'UNAUTHORIZED' && /sign in/i.test(err.message)
        ? 401
        : err.code === 'UNAUTHORIZED'
          ? 403
          : err.code === 'NOT_FOUND'
            ? 404
            : err.code === 'VALIDATION_FAILED'
              ? 400
              : 403;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  const e = err as Error & { code?: string; http?: number };
  return res.status(otherErrorStatus(e)).json({ error: e.message, code: e.code || 'FORBIDDEN' });
}

/** A database that cannot be reached is a server problem (503), not a refusal (403). */
export function otherErrorStatus(e: { code?: string; http?: number }): number {
  if (e.http) return e.http;
  return e.code === 'DB_UNAVAILABLE' ? 503 : 403;
}

// Item 30: the read-only, whole-company overview, every department's numbers. R13-1: management only
// (SYSTEM_ADMINISTRATOR, AUDITOR, REPORT_VIEWER); every other internal role reads /dashboard/my-department instead.
platformAdminRouter.get('/dashboard/overview', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    res.json({ overview: await getCompanyOverview(actor) });
  } catch (err: unknown) {
    return handleAuthError(err, res);
  }
});

// R13-1: every internal user's own department section (and only its own), for the Home page's department panel.
platformAdminRouter.get('/dashboard/my-department', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    res.json(await getMyDepartmentOverview(actor));
  } catch (err: unknown) {
    return handleAuthError(err, res);
  }
});

// R13-2 (D9): the UI_PILOT_R13 pilot look — every signed-in internal user reads and sets their own switch; the
// admin-wide kill switch is the existing 'ui.pilotR13Enabled' admin setting (GET/PUT /settings above).
platformAdminRouter.get('/ui-pilot-r13', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    res.json(await getUiPilotR13ForActor(actor));
  } catch (err: unknown) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.put('/ui-pilot-r13/mine', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    const mine = req.body?.mine;
    res.json(await setUiPilotR13ForActor(actor, mine === null ? null : Boolean(mine)));
  } catch (err: unknown) {
    return handleAuthError(err, res);
  }
});

// Metal rates
platformAdminRouter.get('/costing/metal-rates', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanViewCostingFormulas(actor);
    const rates = await listCostingMetalRates();
    res.json({ metalRates: rates });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.post('/costing/metal-rates', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManageCostingConfiguration(actor);
    const rate = await createCostingMetalRate(req.body || {}, actor);
    res.status(201).json({ metalRate: rate });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

// Logistics rules (incoterm + destination)
platformAdminRouter.get('/costing/logistics-rules', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanViewCostingFormulas(actor);
    const rules = await listCostingLogisticsRules();
    res.json({ logisticsRules: rules });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.post('/costing/logistics-rules', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManageCostingConfiguration(actor);
    const rule = await createCostingLogisticsRule(req.body || {}, actor);
    res.status(201).json({ logisticsRule: rule });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

// Packing / drum rules
platformAdminRouter.get('/costing/packing-rules', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanViewCostingFormulas(actor);
    const rules = await listCostingPackingRules();
    res.json({ packingRules: rules });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.post('/costing/packing-rules', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManageCostingConfiguration(actor);
    const rule = await createCostingPackingRule(req.body || {}, actor);
    res.status(201).json({ packingRule: rule });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

// Field definitions
platformAdminRouter.get('/fields', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanViewPlatformMetadata(actor);
    const entity = typeof req.query.entity === 'string' ? req.query.entity : undefined;
    const fields = await listPlatformFieldDefinitions(entity);
    res.json({ fields });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.post('/fields', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManagePlatformMetadata(actor);
    const field = await upsertPlatformFieldDefinition(req.body || {}, actor);
    res.json({ field });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

// Notification rules
platformAdminRouter.get('/notifications/rules', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManageCostingConfiguration(actor);
    const rules = await listNotificationRules();
    res.json({ rules });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.post('/notifications/rules', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManageCostingConfiguration(actor);
    const rule = await createNotificationRule(req.body || {}, actor);
    res.status(201).json({ rule });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

// Report definitions
platformAdminRouter.get('/reports', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanViewReports(actor);
    const reports = await listReportDefinitions();
    res.json({ reports });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.post('/reports', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanManageCostingConfiguration(actor);
    const report = await createReportDefinition(req.body || {}, actor);
    res.status(201).json({ report });
  } catch (err) {
    return handleAuthError(err, res);
  }
});

platformAdminRouter.post('/reports/:code/run', async (req, res) => {
  const actor = await actorFromRequest(req);
  try {
    assertCanViewReports(actor);
    const result = await runWhitelistedReport({ code: req.params.code, actor });
    res.json({ result });
  } catch (err) {
    return handleAuthError(err, res);
  }
});
