import { Router } from 'express';
import { resolveActorVisibility } from './orgStructureRepository';
import { listAssignableEngineers } from './orgStructureAdminRepository';
import { technicalOfficeRequestWhere } from './technicalOfficeVisibilityWhere';
import { assertLegacyTcrEditable } from './legacyTcrGuard';
import { customCableActorFrom } from '../domain/customCableWorkflow';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor, RequestActor } from './auth';
import { assertCanApproveCustomCable, assertCanProcessTechnicalOffice, assertCanWriteCableMaster } from './rbac';
import { notifyWorkflowTransition } from './workflowNotificationService';
import { evaluateCableAuthority } from '../domain/cableAuthority';
import { validateCableParameters } from '../domain/cableParameterRules';
import { evaluateConfiguratorSelections } from './configuratorEvaluationService';
import { countConfiguratorCatalog, findConfiguratorCatalogMatches, loadConfiguratorCatalogSnapshots } from './configuratorCatalogRepository';
import { allocateTechnicalOfficeRequestNumber } from './technicalOfficeRequestNumbering';
import { resolveTechnicalOfficeRequestScope } from './technicalOfficeRequestScope';
import { prismaTechnicalOfficeRequestScopeLookups } from './technicalOfficeRequestScopeDeps';
import { isClosedForApprovalTcrStatus, toCanonicalTcrStatus } from '../domain/tcrStatus';
import { TCR_CABLE_MASTER_PUBLISH_ENABLED } from '../domain/tcrCableMasterPublishPolicy';
import { customerCompanyGateDenial, resolveCustomerScope } from './customerScope';
import { assertCustomerScopeStatus, isCustomerScopeForbidden } from './customerScopeGuard';
import { applyLegacyRequestAssignment } from './customCableRequestRepository';
import { sendHttpError } from './httpErrorMapper';
import {
  getEngineerMyWork,
  getManagerOverviewDashboard,
  getSectionHeadDashboard,
} from './technicalOfficeMetricsRepository';
import { createDelegation, listDelegations, revokeDelegation } from './delegationRepository';
import {
  createTechnicalOfficeRequest,
  evaluatePersistedCable,
  getTechnicalOfficeRequest,
  listCompatibility,
  listTechnicalOfficeRequests,
  PersistenceUnavailableError,
  searchCables,
  transitionTechnicalOfficeRequest,
} from './masterDataRepository';

export const cableAuthorityRouter = Router();
export const technicalOfficeRouter = Router();

function sendDomain(res: { status: (n: number) => { json: (b: unknown) => unknown } }, err: unknown) {
  if (err instanceof PersistenceUnavailableError) {
    return res.status(503).json({ error: 'Cable Master is temporarily unavailable.', code: 'DATA_REQUIRED' });
  }
  if (err instanceof DomainError) {
    return res
      .status(err.code === 'UNAUTHORIZED' || isCustomerScopeForbidden(err) ? 403 : 400)
      .json({ error: err.message, code: err.code, details: err.details });
  }
  const coded = err as { code?: string; message?: string };
  if (coded?.code === 'NOT_FOUND') return res.status(404).json({ error: coded.message, code: 'NOT_FOUND' });
  if (coded?.code === 'INVALID_STATE') return res.status(409).json({ error: coded.message, code: 'INVALID_STATE' });
  return res.status(500).json({ error: 'A Cable Master request failed.', code: 'VALIDATION_FAILED' });
}

cableAuthorityRouter.get('/search', async (req, res) => {
  try {
    const actor = await resolveRequestActor(req.headers.authorization);
    if (!actor.id && !actor.email && !actor.name) {
      return res.status(401).json({ error: 'Sign in is required to search Cable Master.', code: 'UNAUTHORIZED' });
    }
    // P4: a customer with no or several companies never falls back to a customerCode from the query string.
    assertCustomerScopeStatus(actor);
    let customerCode = typeof req.query.customerCode === 'string' ? req.query.customerCode : undefined;
    if (actor.userType === 'customer' && actor.id) {
      const scope = await resolveCustomerScope(actor);
      customerCode = scope.primaryCode || actor.customerCode || customerCode;
    }
    const result = await searchCables({
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      customerCode,
      itemCode: typeof req.query.itemCode === 'string' ? req.query.itemCode : undefined,
      materialNumber: typeof req.query.materialNumber === 'string' ? req.query.materialNumber : undefined,
      family: typeof req.query.family === 'string' ? req.query.family : undefined,
      voltage: typeof req.query.voltage === 'string' ? req.query.voltage : undefined,
      conductor: typeof req.query.conductor === 'string' ? req.query.conductor : undefined,
      cores: typeof req.query.cores === 'string' ? req.query.cores : undefined,
      diameter: typeof req.query.diameter === 'string' ? req.query.diameter : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : 25,
      excludeTestCables: actor.userType === 'customer',
    });
    res.json({
      ...result,
      customerScopeApplied: actor.userType === 'customer' ? customerCode || null : null,
    });
  } catch (err) {
    sendDomain(res, err);
  }
});

cableAuthorityRouter.get('/compatibility', async (_req, res) => {
  try {
    res.json({ rules: await listCompatibility() });
  } catch (err) {
    sendDomain(res, err);
  }
});

cableAuthorityRouter.post('/evaluate', async (req, res) => {
  try {
    const actor = await resolveRequestActor(req.headers.authorization);
    // P4: a customer with no or several companies is denied before any customer-scoped evaluation.
    assertCustomerScopeStatus(actor);
    // Configurator: legacy validation (per-core colours required) + verdict + exact catalog matches, per field.
    if (req.body?.selections && typeof req.body.selections === 'object') {
      const evaluation = await evaluateConfiguratorSelections(
        req.body.selections,
        { customerMasterIds: actor.userType === 'customer' ? actor.customerMasterIds ?? [] : null },
        {
          findMatches: findConfiguratorCatalogMatches,
          countCatalog: countConfiguratorCatalog,
          // Build via parameters (rc7) asks for per-option counts of released cables that still match.
          ...(req.body.withFacets ? { loadSnapshots: (scope: { customerMasterIds: string[] | null }) => loadConfiguratorCatalogSnapshots(scope) } : {}),
        }
      );
      return res.json(evaluation);
    }
    const body = req.body?.config || req.body || {};
    const config = { ...body };
    if (actor.userType === 'customer' && actor.id) {
      const scope = await resolveCustomerScope(actor);
      config.customerCode = scope.primaryCode || actor.customerCode || config.customerCode;
    } else if (actor.userType === 'customer') {
      delete config.customerCode;
    }
    const decision = await evaluatePersistedCable(config, {
      customerMasterIds: actor.userType === 'customer' ? actor.customerMasterIds ?? [] : null,
    });
    const engineering = config.engineeringSelections && typeof config.engineeringSelections === 'object' ? config.engineeringSelections : null;
    const validation = engineering ? validateCableParameters(engineering, { requireCoreColors: true }) : null;
    res.json({
      decision,
      validation,
      evaluationMode: actor.id ? (actor.userType === 'customer' ? 'CUSTOMER_SCOPED' : 'AUTHENTICATED') : 'PUBLIC',
      customerScopeApplied:
        actor.userType === 'customer' ? config.customerCode || null : null,
    });
  } catch (err) {
    sendDomain(res, err);
  }
});

technicalOfficeRouter.post('/requests', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email) {
    return res.status(401).json({ error: 'Sign in is required to submit a Technical Office request.', code: 'UNAUTHORIZED' });
  }
  try {
    // P4 second guard: a customer with no or several companies (or no company id) cannot file a request with no company.
    const denied = await customerCompanyGateDenial(actor);
    if (denied) return res.status(403).json({ error: denied.message, code: denied.code });
    const body = req.body || {};
    const { customerId, inquiryId, inquiryLineId, assignedToUserId } = await resolveTechnicalOfficeRequestScope(
      actor,
      body,
      prismaTechnicalOfficeRequestScopeLookups
    );
    const requestNumber = await allocateTechnicalOfficeRequestNumber(actor);
    const displayStatus = String(body.status || 'Submitted');

    const row = await createTechnicalOfficeRequest({
      requestNumber,
      canonicalStatus: toCanonicalTcrStatus(displayStatus),
      displayStatus,
      configuration: body.configuration || {},
      customer: body.customer,
      quantity: body.quantity != null ? String(body.quantity) : undefined,
      cuttingLength: body.cuttingLength != null ? String(body.cuttingLength) : undefined,
      requestedDate: body.requestedDate,
      requesterId: actor.id,
      requesterName: body.requesterName || actor.name,
      requesterEmail: body.requesterEmail || actor.email,
      reason: String(body.reason || 'Technically valid configuration — Cable Master record not found.'),
      customerId,
      inquiryId,
      inquiryLineId,
      assignedToUserId,
      source: body.source || 'BUILDER',
      freeTextSpecification: body.freeTextSpecification,
      codedMaterialNumber: body.codedMaterialNumber,
      advarisReference: body.advarisReference,
    });

    // Notify the Technical Office (in-app + email) through the shared notification service: recipients come
    // from active Technical Office role members, never from addresses written in code.
    await notifyWorkflowTransition('CUSTOMER_TO_TO', {
      inquiryId,
      requestId: row.id,
      requestNumber,
      customerName: body.customer || actor.name,
      customerMasterId: customerId,
    });

    res.status(201).json({ request: row });
  } catch (err) {
    sendDomain(res, err);
  }
});

technicalOfficeRouter.get('/requests', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  try {
    assertCanProcessTechnicalOffice(actor);
    const { getPrisma } = await import('./db');
    const prisma = getPrisma();
    if (!prisma) {
      return res.json({ requests: await listTechnicalOfficeRequests() });
    }
    const where: any = {};
    if (actor.userType === 'customer' && actor.customerId) {
      where.customerId = actor.customerId;
    } else {
      // Org-scoped: supervisors see their teams, engineers their own work and customers.
      Object.assign(where, technicalOfficeRequestWhere(await resolveActorVisibility(actor)));
    }
    const requests = await prisma.technicalOfficeRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        customerRef: { select: { id: true, name: true, code: true } },
        assignedTo: { select: { id: true, fullName: true, email: true } },
        approvedCable: true,
      },
    });
    res.json({ requests });
  } catch (err) {
    sendDomain(res, err);
  }
});

technicalOfficeRouter.post('/requests/:id/approve-custom', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  try {
    assertCanApproveCustomCable(actor);
    await assertLegacyTcrEditable(req.params.id, actor);
    const { getPrisma } = await import('./db');
    const prisma = getPrisma();
    if (!prisma) return res.status(503).json({ error: 'Database unavailable' });

    const { id } = req.params;
    const body = req.body || {};
    const existing = await prisma.technicalOfficeRequest.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Request not found' });

    const advarisCode = String(body.advarisCode || body.materialNumber || `ADV-${Date.now()}`);
    const customerId = existing.customerId || body.customerId || 'default-customer';

    // Standalone ApprovedCustomCable table write ONLY — Cable Master is strictly untouched!
    const customCable = await prisma.approvedCustomCable.create({
      data: {
        technicalOfficeRequestId: id,
        customerId,
        inquiryId: existing.inquiryId,
        inquiryLineId: existing.inquiryLineId,
        advarisCode,
        customerCode: body.customerCode || existing.customer,
        itemCode: body.itemCode || `ITEM-${advarisCode}`,
        description: body.description || String(existing.reason),
        designParameters: (body.designParameters || existing.configuration || {}) as any,
        bomStructure: body.bomStructure ? (body.bomStructure as any) : undefined,
        outerDiameter: body.outerDiameter ? Number(body.outerDiameter) : 30.0,
        weightKgKm: body.weightKgKm ? Number(body.weightKgKm) : 1500.0,
        conductorWeightKgKm: body.conductorWeightKgKm ? Number(body.conductorWeightKgKm) : null,
        status: 'APPROVED_CUSTOM',
        visibility: 'CUSTOMER_ONLY',
        approvedByUserId: actor.id || 'system-to',
        approvedByUserName: actor.name || 'Technical Office Engineer',
      },
    });

    // Update TCR
    await prisma.technicalOfficeRequest.update({
      where: { id },
      data: {
        canonicalStatus: 'APPROVED',
        displayStatus: 'Approved - Custom',
        codedMaterialNumber: advarisCode,
        advarisReference: body.advarisReference || advarisCode,
      },
    });

    // Audit Event
    await prisma.technicalOfficeRequestEvent.create({
      data: {
        requestId: id,
        fromCanonicalStatus: existing.canonicalStatus,
        toCanonicalStatus: 'APPROVED',
        fromDisplayStatus: existing.displayStatus,
        toDisplayStatus: 'Approved - Custom',
        changedByUserId: actor.id,
        changedByUserName: actor.name,
        notes: `Approved as Custom Cable with Advaris Code ${advarisCode}`,
      },
    });

    res.status(201).json({ ok: true, customCable });
  } catch (err) {
    sendDomain(res, err);
  }
});

technicalOfficeRouter.get('/approved-custom-cables', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  try {
    // P4 second guard: a customer with no or several companies never gets an unfiltered list of every company's cables.
    const denied = await customerCompanyGateDenial(actor);
    if (denied) return res.status(403).json({ error: denied.message, code: denied.code });
    const { getPrisma } = await import('./db');
    const prisma = getPrisma();
    if (!prisma) return res.json({ cables: [] });

    const customerId = actor.userType === 'customer' ? actor.customerId : (req.query.customerId as string | undefined);
    const scope =
      actor.userType === 'customer' || !customCableActorFrom(actor).canWorkTechnicalOffice
        ? {}
        : { technicalOfficeRequest: technicalOfficeRequestWhere(await resolveActorVisibility(actor)) };
    const cables = await prisma.approvedCustomCable.findMany({
      where: { ...(customerId ? { customerId } : {}), ...scope },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ cables });
  } catch (err) {
    sendDomain(res, err);
  }
});

technicalOfficeRouter.patch('/requests/:id/status', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  try {
    assertCanProcessTechnicalOffice(actor);
    await assertLegacyTcrEditable(req.params.id, actor);
    const body = req.body || {};
    const displayStatus = typeof body.status === 'string' ? body.status.trim() : '';
    if (!displayStatus) {
      return res.status(400).json({ error: 'A target status is required.', code: 'VALIDATION_FAILED' });
    }
    const canonicalStatus = toCanonicalTcrStatus(displayStatus);
    // Approval has its own endpoint so it always goes through the Cable Master publish policy.
    if (canonicalStatus === 'APPROVED') {
      return res.status(400).json({
        error: 'Use the approve action to approve a Technical Office request.',
        code: 'VALIDATION_FAILED',
      });
    }
    // "Released" means the cable exists in Cable Master — only possible once publishing is enabled.
    if (canonicalStatus === 'IMPLEMENTED' && !TCR_CABLE_MASTER_PUBLISH_ENABLED) {
      return res.status(400).json({
        error: 'Cable Master publishing is disabled during the test phase; requests cannot be released.',
        code: 'VALIDATION_FAILED',
      });
    }
    const configurationPatch: Record<string, unknown> = {};
    // The assignee is a real team member picked by a supervisor (no free-text names).
    let assigneeId: string | null = null;
    if (typeof body.assignedToUserId === 'string' && body.assignedToUserId.trim()) {
      const allowed = await listAssignableEngineers(actor);
      const pick = allowed.find((e) => e.userId === body.assignedToUserId.trim());
      if (!pick) {
        return res.status(403).json({ error: 'You can only assign engineers of your own team.', code: 'UNAUTHORIZED' });
      }
      assigneeId = pick.userId;
      configurationPatch.assignedEngineer = pick.name;
    }
    const row = await transitionTechnicalOfficeRequest({
      id: req.params.id,
      canonicalStatus,
      displayStatus,
      changedByUserId: actor.id,
      changedByUserName: actor.name || actor.email,
      notes: typeof body.comments === 'string' && body.comments.trim() ? body.comments.trim() : undefined,
      configurationPatch: Object.keys(configurationPatch).length ? configurationPatch : undefined,
    });
    if (!row) return res.status(404).json({ error: 'Technical Office request not found.', code: 'NOT_FOUND' });
    // T7: Route assignment through customCableRequestRepository's shared event + notification path
    // rather than writing assignedToUserId silently (legacy TCRs have customCableState == null so they
    // cannot go through transitionCustomCableRequest directly).
    const updated = assigneeId
      ? await applyLegacyRequestAssignment({
          requestId: row.id,
          assigneeUserId: assigneeId,
          actor,
          notes: typeof body.comments === 'string' && body.comments.trim() ? body.comments.trim() : null,
        })
      : row;
    res.json({ request: updated ?? row });
  } catch (err) {
    sendDomain(res, err);
  }
});

/**
 * Approves a TCR. TEST PHASE: records the approval on the request only — never writes Cable Master.
 * Publishing into Cable Master stays behind TCR_CABLE_MASTER_PUBLISH_ENABLED (currently false).
 */
technicalOfficeRouter.post('/requests/:id/approve', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  try {
    assertCanApproveCustomCable(actor);
    await assertLegacyTcrEditable(req.params.id, actor);
    const existing = await getTechnicalOfficeRequest(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Technical Office request not found.', code: 'NOT_FOUND' });
    if (isClosedForApprovalTcrStatus(existing.canonicalStatus)) {
      return res.status(409).json({
        error: `Request is already ${existing.displayStatus} and cannot be approved.`,
        code: 'INVALID_STATE',
      });
    }
    const body = req.body || {};
    const row = await transitionTechnicalOfficeRequest({
      id: existing.id,
      canonicalStatus: 'APPROVED',
      displayStatus: 'Approved',
      changedByUserId: actor.id,
      changedByUserName: actor.name || actor.email,
      notes: typeof body.comments === 'string' && body.comments.trim() ? body.comments.trim() : 'Approved by Technical Office',
      configurationPatch: {
        approvedBy: actor.name || actor.email || null,
        approvalDate: new Date().toISOString().split('T')[0],
      },
      metadata: {
        cableMasterPublish: TCR_CABLE_MASTER_PUBLISH_ENABLED ? 'PENDING_CLIENT_PUBLISH' : 'DISABLED_TEST_PHASE',
      },
    });
    res.json({ request: row, cableMasterPublishEnabled: TCR_CABLE_MASTER_PUBLISH_ENABLED });
  } catch (err) {
    sendDomain(res, err);
  }
});

/** S1 Section Head Dashboard (managers, supervisors, admins). */
technicalOfficeRouter.get('/dashboard/section-head', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  try {
    res.json(await getSectionHeadDashboard(actor, { scope: req.query.scope === 'all' ? 'all' : 'open' }));
  } catch (err) {
    sendHttpError(res, err, { fallbackMessage: 'Failed to load Section Head Dashboard.', authenticated: true });
  }
});

/** S5 Technical Manager View (confirmed Department Head or System Administrator only). */
technicalOfficeRouter.get('/dashboard/manager', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  try {
    res.json(await getManagerOverviewDashboard(actor));
  } catch (err) {
    sendHttpError(res, err, { fallbackMessage: 'Failed to load Technical Manager View.', authenticated: true });
  }
});

/** S6 Engineer My Work (assigned + active delegated requests only). */
technicalOfficeRouter.get('/my-work', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  try {
    res.json(await getEngineerMyWork(actor));
  } catch (err) {
    sendHttpError(res, err, { fallbackMessage: 'Failed to load My Work.', authenticated: true });
  }
});

/** Delegations list / create / revoke. */
technicalOfficeRouter.get('/delegations', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  try {
    const activeOnly = req.query.activeOnly === 'true';
    const workOwnerUserId = typeof req.query.workOwnerUserId === 'string' ? req.query.workOwnerUserId : undefined;
    res.json({ delegations: await listDelegations(actor, { workOwnerUserId, activeOnly }) });
  } catch (err) {
    sendHttpError(res, err, { fallbackMessage: 'Failed to load delegations.', authenticated: true });
  }
});

technicalOfficeRouter.post('/delegations', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  try {
    const delegation = await createDelegation(actor, req.body || {});
    res.status(201).json({ delegation });
  } catch (err) {
    sendHttpError(res, err, { fallbackMessage: 'Failed to create delegation.', authenticated: true });
  }
});

technicalOfficeRouter.post('/delegations/:id/revoke', async (req, res) => {
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id) return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const delegation = await revokeDelegation(actor, req.params.id, reason);
    res.json({ delegation });
  } catch (err) {
    sendHttpError(res, err, { fallbackMessage: 'Failed to revoke delegation.', authenticated: true });
  }
});

export function evaluateOffline(config: Parameters<typeof evaluateCableAuthority>[0], ctx: Parameters<typeof evaluateCableAuthority>[1]) {
  return evaluateCableAuthority(config, ctx);
}

export function enforceCableMasterWrite(actor: RequestActor) {
  assertCanWriteCableMaster(actor);
}
