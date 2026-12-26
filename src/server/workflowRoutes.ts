import { Router } from 'express';
import { DomainError } from '../platform/errors/domainError';
import { resolveRequestActor } from './auth';
import {
  assignTask,
  cancelWorkflow,
  createWorkflowTemplate,
  completeTask,
  getCurrentStep,
  getTasks,
  getWorkflow,
  getWorkflowForEntity,
  listMyWorkflowTasks,
  listWorkflowTemplates,
  proposeWorkflowTemplate,
  publishWorkflowTemplate,
  reviewWorkflowTemplate,
  retrospectiveApproveWorkflowTemplate,
  startWorkflow,
  transitionWorkflow,
} from './workflowRuntimeRepository';
import {
  isGenericWorkflowEngineEnabled,
  STANDARD_WORKFLOW_STEP_PRESENTATION,
  vipUsesStandardInquiryTemplate,
  workflowQueues,
} from '../platform/workflow/workflowPresentationMetadata';
import { WORKFLOW_APPROVAL_LEVELS, WORKFLOW_HANDLER_CATALOG } from '../domain/workflowHandlerCatalog';

export const workflowRouter = Router();

async function actorFromRequest(req: { headers: { authorization?: string } }) {
  return resolveRequestActor(req.headers.authorization);
}

function handleErr(err: unknown, res: { status: (n: number) => { json: (b: unknown) => unknown } }) {
  if (err instanceof DomainError) {
    const status = err.code === 'UNAUTHORIZED' && /sign in/i.test(err.message) ? 401 : 403;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  const e = err as Error & { code?: string; http?: number };
  if (e.code === 'NOT_FOUND') return res.status(404).json({ error: e.message, code: e.code });
  if (e.code === 'UNAUTHORIZED' && e.http === 403) return res.status(403).json({ error: e.message, code: 'FORBIDDEN' });
  if (e.code === 'UNAUTHORIZED' || e.http === 401) {
    return res.status(401).json({ error: e.message, code: 'UNAUTHORIZED' });
  }
  if (e.code === 'INVALID_WORKFLOW_TRANSITION' || e.code === 'WORKFLOW_CONDITION_FAILED' || e.code === 'INVALID_STATE' || e.code === 'EMERGENCY_APPROVER_AVAILABLE' || e.code === 'RETROSPECTIVE_APPROVAL_REQUIRED') {
    return res.status(409).json({ error: e.message, code: e.code });
  }
  return res.status(e.http || 400).json({ error: e.message, code: e.code || 'BAD_REQUEST' });
}

workflowRouter.post('/start', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await startWorkflow({
      templateCode: String(req.body.templateCode || ''),
      entityType: String(req.body.entityType || ''),
      entityId: String(req.body.entityId || ''),
      customerMasterId: req.body.customerMasterId ?? null,
      contextJson: req.body.contextJson,
      actor,
      initialTransitionCode: req.body.initialTransitionCode,
    });
    res.status(201).json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.get('/instances/:instanceId', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await getWorkflow(req.params.instanceId, actor);
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.get('/instances/:instanceId/current-step', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await getCurrentStep(req.params.instanceId, actor);
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.get('/instances/:instanceId/tasks', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await getTasks(req.params.instanceId, actor);
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.get('/my-tasks', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const tasks = await listMyWorkflowTasks(actor);
    res.json({ tasks });
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.get('/by-entity/:entityType/:entityId', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await getWorkflowForEntity(req.params.entityType, req.params.entityId, actor);
    if (!result) return res.status(404).json({ error: 'No active workflow instance.', code: 'NOT_FOUND' });
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.post('/instances/:instanceId/transition', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await transitionWorkflow(
      req.params.instanceId,
      String(req.body.transitionCode || ''),
      actor,
      { taskResult: req.body.taskResult ?? null },
      { idempotencyKey: typeof req.body.idempotencyKey === 'string' ? req.body.idempotencyKey : null }
    );
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.post('/tasks/:taskId/assign', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await assignTask(
      req.params.taskId,
      {
        assignmentType: req.body.assignmentType,
        assigneeRef: String(req.body.assigneeRef || ''),
      },
      actor
    );
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.post('/tasks/:taskId/complete', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await completeTask(req.params.taskId, { result: req.body.result }, actor);
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.post('/instances/:instanceId/cancel', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await cancelWorkflow(req.params.instanceId, actor, req.body?.reason);
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.get('/templates', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const result = await listWorkflowTemplates(actor);
    res.json(result);
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.get('/templates/handler-catalog', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    await listWorkflowTemplates(actor);
    res.json({ handlers: WORKFLOW_HANDLER_CATALOG, approvalLevels: WORKFLOW_APPROVAL_LEVELS });
  } catch (err) { handleErr(err, res); }
});

workflowRouter.post('/templates', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    const body = req.body || {};
    const template = await createWorkflowTemplate({ ...body, actor });
    res.status(201).json({ template });
  } catch (err) {
    handleErr(err, res);
  }
});

workflowRouter.post('/templates/:templateId/propose', async (req, res) => {
  try {
    const result = await proposeWorkflowTemplate(req.params.templateId, await actorFromRequest(req));
    res.json({ template: result });
  } catch (err) { handleErr(err, res); }
});

workflowRouter.post('/templates/:templateId/review', async (req, res) => {
  try {
    const decision = String(req.body?.decision || '').toUpperCase();
    if (decision !== 'APPROVED' && decision !== 'REJECTED') return res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.', code: 'BAD_REQUEST' });
    if (decision === 'REJECTED' && !String(req.body?.comment || '').trim()) return res.status(400).json({ error: 'A rejection comment is required.', code: 'VALIDATION_FAILED' });
    const result = await reviewWorkflowTemplate(req.params.templateId, await actorFromRequest(req), decision, req.body?.comment);
    res.json({ template: result });
  } catch (err) { handleErr(err, res); }
});

workflowRouter.post('/templates/:templateId/publish', async (req, res) => {
  try {
    const result = await publishWorkflowTemplate(req.params.templateId, await actorFromRequest(req), req.body?.emergency === true, req.body?.reason);
    res.json({ template: result });
  } catch (err) { handleErr(err, res); }
});

workflowRouter.post('/templates/:templateId/retrospective-approve', async (req, res) => {
  try {
    const result = await retrospectiveApproveWorkflowTemplate(req.params.templateId, await actorFromRequest(req), req.body?.comment);
    res.json({ template: result });
  } catch (err) { handleErr(err, res); }
});

workflowRouter.get('/presentation', async (req, res) => {
  try {
    const actor = await actorFromRequest(req);
    if (!actor.id && !actor.email && !actor.name) {
      return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
    }
    res.json({
      genericEngine: isGenericWorkflowEngineEnabled(),
      vipUsesStandardTemplate: vipUsesStandardInquiryTemplate(),
      steps: STANDARD_WORKFLOW_STEP_PRESENTATION,
      queues: workflowQueues(),
    });
  } catch (err) {
    handleErr(err, res);
  }
});
