import { createHash } from 'node:crypto';
import {
  Prisma,
  WorkflowAssignmentType,
  WorkflowEventType,
  WorkflowInstanceStatus,
  WorkflowTaskStatus,
} from '@prisma/client';
import { getPrisma } from './db';
import { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import {
  assertCanAssignWorkflow,
  assertCanCancelWorkflow,
  assertCanCompleteWorkflowTask,
  assertCanStartWorkflow,
  assertCanTransitionWorkflow,
  assertCanViewWorkflow,
  assertCanAdminWorkflow,
  assertCanEmergencyPublishWorkflow,
} from './rbac';
import { getAdminSetting } from './platform/settingsRegistry';
import { assertCanAccessInquiryOwnership } from './rbac';
import {
  STANDARD_INQUIRY_TEMPLATE_CODE,
  WORKFLOW_ENTITY_COMMERCIAL_INQUIRY,
  WorkflowTemplateView,
  assertTransitionAllowed,
  isTerminalStep,
  parseTransitionCondition,
  stepAllowsCustomerAction,
  taskTitleForStep,
  validateWorkflowDefinition,
} from '../domain/workflowRuntimeService';
import { getInquiryProcessCode } from '../domain/inquiryProcessCommands';
import { readInquiryProcessFromMetadata } from '../domain/inquiryProcessResolver';
import { assertWorkflowHandlerCode, WORKFLOW_APPROVAL_LEVELS, WORKFLOW_HANDLER_CATALOG } from '../domain/workflowHandlerCatalog';
import { OTHER_SALES_OWNER_MESSAGE, maySalesUseInquiry, type SalesScopeMode } from './salesRecordScope';
import { notifyWorkflowTransition } from './workflowNotificationService';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) {
    const err = new Error('Database is not configured.');
    (err as Error & { code: string }).code = 'DB_UNAVAILABLE';
    throw err;
  }
  return prisma;
}

const instanceInclude = {
  template: { include: { steps: true, transitions: true } },
  tasks: { include: { assignments: true }, orderBy: { createdAt: 'asc' as const } },
  events: { orderBy: { createdAt: 'asc' as const } },
  stageTimings: { orderBy: { startedAt: 'asc' as const } },
} satisfies Prisma.WorkflowInstanceInclude;

async function recordStageExit(
  tx: Prisma.TransactionClient,
  instanceId: string,
  stepCode: string,
  owner?: string | null
) {
  const open = await tx.workflowStageTiming.findFirst({
    where: { instanceId, stepCode, completedAt: null },
    orderBy: { startedAt: 'desc' },
  });
  if (!open) return;
  const completedAt = new Date();
  const durationSeconds = Math.max(0, Math.round((completedAt.getTime() - open.startedAt.getTime()) / 1000));
  await tx.workflowStageTiming.update({
    where: { id: open.id },
    data: {
      completedAt,
      durationSeconds,
      owner: owner ?? open.owner,
    },
  });
}

async function recordStageEnter(
  tx: Prisma.TransactionClient,
  instanceId: string,
  stepCode: string,
  owner?: string | null
) {
  await tx.workflowStageTiming.create({
    data: {
      instanceId,
      stepCode,
      startedAt: new Date(),
      owner: owner ?? null,
    },
  });
}

function toTemplateView(template: {
  id: string;
  code: string;
  version: number;
  name: string;
  inquiryProcessCode: string | null;
  status?: string;
  contentHash?: string | null;
  proposedById?: string | null;
  publishedById?: string | null;
  emergency?: boolean;
  emergencyReason?: string | null;
  emergencyPublishedAt?: Date | null;
  retrospectiveApprovalRequired?: boolean;
  retrospectiveApprovedById?: string | null;
  retrospectiveApprovedAt?: Date | null;
  steps: Array<{
    stepCode: string;
    name: string;
    sortOrder: number;
    isTerminal: boolean;
    allowCustomerAction: boolean;
    requiredPermission: string | null;
    handlerCode?: string;
    responsibleRoleCodes?: unknown;
    departmentCode?: string | null;
    approvalLevel?: string;
    approverRoleCodes?: unknown;
    slaHours?: number | null;
    rejectTargetStepCode?: string | null;
    returnTargetStepCode?: string | null;
    optional?: boolean;
  }>;
  transitions: Array<{
    transitionCode: string;
    fromStepCode: string;
    toStepCode: string;
    label: string | null;
    conditionJson: unknown;
  }>;
}): WorkflowTemplateView {
  return {
    id: template.id,
    code: template.code,
    version: template.version,
    name: template.name,
    inquiryProcessCode: template.inquiryProcessCode as WorkflowTemplateView['inquiryProcessCode'],
    status: template.status,
    contentHash: template.contentHash,
    proposedById: template.proposedById,
    publishedById: template.publishedById,
    emergency: template.emergency,
    emergencyReason: template.emergencyReason,
    emergencyPublishedAt: template.emergencyPublishedAt,
    retrospectiveApprovalRequired: template.retrospectiveApprovalRequired,
    retrospectiveApprovedById: template.retrospectiveApprovedById,
    retrospectiveApprovedAt: template.retrospectiveApprovedAt,
    steps: template.steps.map((s) => ({
      ...s,
      responsibleRoleCodes: Array.isArray(s.responsibleRoleCodes) ? s.responsibleRoleCodes.filter((x): x is string => typeof x === 'string') : [],
      approverRoleCodes: Array.isArray(s.approverRoleCodes) ? s.approverRoleCodes.filter((x): x is string => typeof x === 'string') : [],
    })),
    transitions: template.transitions.map((t) => ({
      ...t,
      conditionJson: parseTransitionCondition(t.conditionJson),
    })),
  };
}

function workflowContentHash(input: {
  code: string;
  name: string;
  description?: string | null;
  inquiryProcessCode?: string | null;
  steps: Array<Record<string, unknown>>;
  transitions: Array<Record<string, unknown>>;
}) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

async function appendWorkflowEvent(
  tx: Prisma.TransactionClient,
  input: {
    instanceId: string;
    eventType: WorkflowEventType;
    fromStepCode?: string | null;
    toStepCode?: string | null;
    taskId?: string | null;
    actor?: RequestActor;
    payloadJson?: unknown;
    idempotencyKey?: string | null;
  }
) {
  await tx.workflowEvent.create({
    data: {
      instanceId: input.instanceId,
      eventType: input.eventType,
      fromStepCode: input.fromStepCode ?? null,
      toStepCode: input.toStepCode ?? null,
      taskId: input.taskId ?? null,
      actorId: input.actor?.id ?? null,
      actorName: input.actor?.name || input.actor?.email || null,
      payloadJson: input.payloadJson === undefined ? undefined : (input.payloadJson as Prisma.InputJsonValue),
      idempotencyKey: input.idempotencyKey ?? null,
    },
  });
}

async function createStepTask(
  tx: Prisma.TransactionClient,
  input: {
    instanceId: string;
    stepCode: string;
    actor?: RequestActor;
    assignRole?: string;
  }
) {
  const task = await tx.workflowTask.create({
    data: {
      instanceId: input.instanceId,
      stepCode: input.stepCode,
      title: taskTitleForStep(input.stepCode),
      status: 'PENDING',
    },
    include: { assignments: true },
  });

  if (input.assignRole) {
    await tx.workflowAssignment.create({
      data: {
        taskId: task.id,
        assignmentType: 'ROLE',
        assigneeRef: input.assignRole,
      },
    });
  }

  await appendWorkflowEvent(tx, {
    instanceId: input.instanceId,
    eventType: 'TASK_CREATED',
    toStepCode: input.stepCode,
    taskId: task.id,
    actor: input.actor,
    payloadJson: { stepCode: input.stepCode, title: task.title },
  });

  return task;
}

async function assertWorkflowScope(actor: RequestActor, instance: { customerMasterId: string | null; entityType: string; entityId: string }, mode: SalesScopeMode = 'read') {
  if (instance.entityType === WORKFLOW_ENTITY_COMMERCIAL_INQUIRY) {
    const prisma = requirePrisma();
    const inquiry = await prisma.commercialInquiry.findFirst({
      where: { OR: [{ id: instance.entityId }, { inquiryNumber: instance.entityId }] },
      select: { customerId: true, customerMasterId: true },
    });
    if (inquiry) {
      assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
      if (!(await maySalesUseInquiry(actor, instance.entityId, mode))) throw Object.assign(new Error(OTHER_SALES_OWNER_MESSAGE), { code: 'UNAUTHORIZED', http: 403 });
      return;
    }
  }
  if (actor.userType === 'customer' && instance.customerMasterId) {
    const keys = new Set(
      [
        actor.customerId,
        actor.customerCode,
        actor.id,
        actor.email,
        ...(actor.customerScopeKeys || []),
        ...(actor.customerMasterIds || []),
      ].filter((v): v is string => Boolean(v))
    );
    if (keys.has(instance.customerMasterId)) {
      return;
    }
  }
  if (actor.userType === 'customer') {
    const err = new Error('Access denied: workflow instance is outside your customer scope.') as Error & {
      code: string;
    };
    err.code = 'UNAUTHORIZED';
    throw err;
  }
}

export async function getWorkflowTemplateByCode(code: string, version?: number) {
  const prisma = requirePrisma();
  const template = await prisma.workflowTemplate.findFirst({
    where: version ? { code, version } : { code, isActive: true },
    orderBy: version ? undefined : { version: 'desc' },
    include: { steps: { orderBy: { sortOrder: 'asc' } }, transitions: true },
  });
  if (!template) {
    const err = new Error(`Workflow template ${code} not found.`) as Error & { code: string };
    err.code = 'NOT_FOUND';
    throw err;
  }
  return toTemplateView(template);
}

export async function listWorkflowTemplates(actor: RequestActor) {
  assertCanAdminWorkflow(actor);
  const prisma = requirePrisma();
  const templates = await prisma.workflowTemplate.findMany({
    include: { steps: { orderBy: { sortOrder: 'asc' } }, transitions: true },
    orderBy: [{ code: 'asc' }, { version: 'desc' }],
  });
  return templates.map(toTemplateView);
}

export async function createWorkflowTemplate(input: {
  code: string;
  name: string;
  description?: string | null;
  inquiryProcessCode?: 'VIP_FAST_TRACK' | 'STANDARD_WORKFLOW' | null;
  steps: Array<{
    stepCode: string;
    name: string;
    sortOrder?: number;
    isTerminal?: boolean;
    allowCustomerAction?: boolean;
    requiredPermission?: string | null;
    handlerCode?: string;
    responsibleRoleCodes?: string[];
    departmentCode?: string | null;
    approvalLevel?: string;
    approverRoleCodes?: string[];
    slaHours?: number | null;
    rejectTargetStepCode?: string | null;
    returnTargetStepCode?: string | null;
    optional?: boolean;
  }>;
  transitions: Array<{
    transitionCode: string;
    fromStepCode: string;
    toStepCode: string;
    label?: string | null;
    conditionJson?: unknown;
    actionCode?: string | null;
  }>;
  actor: RequestActor;
}) {
  assertCanAdminWorkflow(input.actor);
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!code || !name || !Array.isArray(input.steps) || input.steps.length === 0) {
    throw Object.assign(new Error('Workflow code, name, and at least one step are required.'), { http: 400 });
  }
  const stepCodes = input.steps.map((step) => step.stepCode.trim().toUpperCase());
  if (stepCodes.some((step) => !step) || new Set(stepCodes).size !== stepCodes.length) {
    throw Object.assign(new Error('Workflow step codes must be non-empty and unique.'), { http: 400 });
  }
  for (const step of input.steps) {
    const handlerCode = String(step.handlerCode || 'LEGACY_ORCHESTRATOR').trim().toUpperCase();
    assertWorkflowHandlerCode(handlerCode);
    const approvalLevel = String(step.approvalLevel || 'NONE').trim().toUpperCase();
    if (!WORKFLOW_APPROVAL_LEVELS.includes(approvalLevel as typeof WORKFLOW_APPROVAL_LEVELS[number])) {
      throw Object.assign(new Error(`Invalid workflow approval level: ${approvalLevel}.`), { http: 400, code: 'INVALID_WORKFLOW_APPROVAL' });
    }
    if (step.slaHours != null && (!Number.isInteger(Number(step.slaHours)) || Number(step.slaHours) < 0)) {
      throw Object.assign(new Error('Workflow slaHours must be a non-negative integer.'), { http: 400, code: 'INVALID_WORKFLOW_SLA' });
    }
  }
  const stepSet = new Set(stepCodes);
  const transitions = input.transitions.map((transition) => ({
    ...transition,
    transitionCode: transition.transitionCode.trim().toUpperCase(),
    fromStepCode: transition.fromStepCode.trim().toUpperCase(),
    toStepCode: transition.toStepCode.trim().toUpperCase(),
  }));
  if (transitions.some((t) => !t.transitionCode || !stepSet.has(t.fromStepCode) || !stepSet.has(t.toStepCode))) {
    throw Object.assign(new Error('Workflow transitions must use declared step codes.'), { http: 400 });
  }
  if (new Set(transitions.map((t) => `${t.fromStepCode}:${t.transitionCode}`)).size !== transitions.length) {
    throw Object.assign(new Error('Workflow transition codes must be unique per source step.'), { http: 400 });
  }
  validateWorkflowDefinition({ steps: input.steps, transitions });
  const prisma = requirePrisma();
  const contentHash = workflowContentHash({
    code,
    name,
    description: input.description?.trim() || null,
    inquiryProcessCode: input.inquiryProcessCode ?? null,
    steps: input.steps.map((step, index) => ({
      stepCode: stepCodes[index], name: step.name.trim(), sortOrder: step.sortOrder ?? index,
      isTerminal: step.isTerminal ?? false, allowCustomerAction: step.allowCustomerAction ?? false,
      requiredPermission: step.requiredPermission?.trim() || null,
      handlerCode: String(step.handlerCode || 'LEGACY_ORCHESTRATOR').trim().toUpperCase(),
      responsibleRoleCodes: (step.responsibleRoleCodes || []).map((r) => String(r).trim().toUpperCase()).filter(Boolean),
      departmentCode: step.departmentCode?.trim() || null,
      approvalLevel: String(step.approvalLevel || 'NONE').trim().toUpperCase(),
      approverRoleCodes: (step.approverRoleCodes || []).map((r) => String(r).trim().toUpperCase()).filter(Boolean),
      slaHours: step.slaHours == null ? null : Number(step.slaHours),
      rejectTargetStepCode: step.rejectTargetStepCode?.trim().toUpperCase() || null,
      returnTargetStepCode: step.returnTargetStepCode?.trim().toUpperCase() || null,
      optional: step.optional ?? false,
    })),
    transitions: transitions.map((transition) => ({
      transitionCode: transition.transitionCode, fromStepCode: transition.fromStepCode,
      toStepCode: transition.toStepCode, label: transition.label?.trim() || null,
      conditionJson: transition.conditionJson ?? null,
    })),
  });
  const created = await prisma.$transaction(async (tx) => {
    const latest = await tx.workflowTemplate.findFirst({ where: { code }, orderBy: { version: 'desc' }, select: { version: true } });
    return tx.workflowTemplate.create({
      data: {
        code,
        version: (latest?.version ?? 0) + 1,
        name,
        description: input.description?.trim() || null,
        inquiryProcessCode: input.inquiryProcessCode ?? null,
        isActive: false,
        status: 'DRAFT',
        contentHash,
        proposedById: input.actor.id || input.actor.email || null,
        proposedAt: new Date(),
        steps: { create: input.steps.map((step, index) => ({
          stepCode: stepCodes[index],
          name: step.name.trim(),
          sortOrder: step.sortOrder ?? index,
          isTerminal: step.isTerminal ?? false,
          allowCustomerAction: step.allowCustomerAction ?? false,
          requiredPermission: step.requiredPermission?.trim() || null,
          handlerCode: String(step.handlerCode || 'LEGACY_ORCHESTRATOR').trim().toUpperCase(),
          responsibleRoleCodes: (step.responsibleRoleCodes || []).map((r) => String(r).trim().toUpperCase()).filter(Boolean) as Prisma.InputJsonValue,
          departmentCode: step.departmentCode?.trim() || null,
          approvalLevel: String(step.approvalLevel || 'NONE').trim().toUpperCase(),
          approverRoleCodes: (step.approverRoleCodes || []).map((r) => String(r).trim().toUpperCase()).filter(Boolean) as Prisma.InputJsonValue,
          slaHours: step.slaHours == null ? null : Number(step.slaHours),
          rejectTargetStepCode: step.rejectTargetStepCode?.trim().toUpperCase() || null,
          returnTargetStepCode: step.returnTargetStepCode?.trim().toUpperCase() || null,
          optional: step.optional ?? false,
        })) },
        transitions: { create: transitions.map((transition) => ({
          transitionCode: transition.transitionCode,
          fromStepCode: transition.fromStepCode,
          toStepCode: transition.toStepCode,
          label: transition.label?.trim() || null,
          actionCode: transition.actionCode?.trim().toUpperCase() || null,
          conditionJson: transition.conditionJson == null ? undefined : transition.conditionJson as Prisma.InputJsonValue,
        })) },
      },
      include: { steps: { orderBy: { sortOrder: 'asc' } }, transitions: true },
    });
  });
  await appendServerAudit({
    actorId: input.actor.id || input.actor.email || null,
    actorName: input.actor.name || input.actor.email || null,
    entity: 'WorkflowTemplate',
    entityId: created.id,
    action: 'CREATE_VERSION_DRAFT',
    newValue: { code, version: created.version, contentHash },
  });
  return toTemplateView(created);
}

export async function proposeWorkflowTemplate(templateId: string, actor: RequestActor) {
  assertCanAdminWorkflow(actor);
  const prisma = requirePrisma();
  const template = await prisma.workflowTemplate.findUnique({
    where: { id: templateId },
    include: { steps: true, transitions: true },
  });
  if (!template) throw Object.assign(new Error('Workflow template not found.'), { code: 'NOT_FOUND' });
  if (template.status !== 'DRAFT' && template.status !== 'REJECTED') {
    throw Object.assign(new Error('Only draft or rejected workflow versions can be proposed.'), { code: 'INVALID_STATE', http: 409 });
  }
  const updated = await prisma.workflowTemplate.update({
    where: { id: templateId },
    data: { status: 'IN_REVIEW', proposedById: actor.id || actor.email || null, proposedAt: new Date() },
    include: { steps: { orderBy: { sortOrder: 'asc' } }, transitions: true },
  });
  await appendServerAudit({ actorId: actor.id || actor.email || null, actorName: actor.name || actor.email || null, entity: 'WorkflowTemplate', entityId: templateId, action: 'PROPOSE_VERSION', newValue: { version: template.version, contentHash: template.contentHash } });
  return toTemplateView(updated);
}

export async function reviewWorkflowTemplate(templateId: string, actor: RequestActor, decision: 'APPROVED' | 'REJECTED', comment?: string | null) {
  assertCanAdminWorkflow(actor);
  if (decision === 'REJECTED' && !comment?.trim()) {
    throw Object.assign(new Error('Rejecting a workflow version requires a review comment.'), { code: 'VALIDATION_FAILED', http: 400 });
  }
  const prisma = requirePrisma();
  const template = await prisma.workflowTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw Object.assign(new Error('Workflow template not found.'), { code: 'NOT_FOUND' });
  if (template.status !== 'IN_REVIEW') throw Object.assign(new Error('Only workflow versions in review can be reviewed.'), { code: 'INVALID_STATE', http: 409 });
  if (template.proposedById && template.proposedById === (actor.id || actor.email)) throw Object.assign(new Error('The proposer cannot review the same workflow version.'), { code: 'INVALID_STATE', http: 409 });
  const updated = await prisma.$transaction(async (tx) => {
    await tx.workflowTemplateReview.create({ data: { templateId, version: template.version, contentHash: template.contentHash, reviewerId: actor.id || actor.email || 'unknown', decision, comment: comment?.trim() || null } });
    return tx.workflowTemplate.update({ where: { id: templateId }, data: { status: decision === 'APPROVED' ? 'APPROVED' : 'REJECTED' }, include: { steps: { orderBy: { sortOrder: 'asc' } }, transitions: true } });
  });
  await appendServerAudit({ actorId: actor.id || actor.email || null, actorName: actor.name || actor.email || null, entity: 'WorkflowTemplate', entityId: templateId, action: `REVIEW_${decision}`, newValue: { version: template.version, comment: comment?.trim() || null } });
  return toTemplateView(updated);
}

async function assertEmergencyApproverUnavailable(
  template: { steps: Array<{ approvalLevel: string; approverRoleCodes: unknown }> },
  actor: RequestActor,
) {
  const roleCodes = [...new Set(template.steps.flatMap((step) =>
    step.approvalLevel !== 'NONE' && Array.isArray(step.approverRoleCodes)
      ? step.approverRoleCodes.filter((value): value is string => typeof value === 'string').map((value) => value.trim().toUpperCase())
      : []
  ).filter(Boolean))];
  if (roleCodes.length === 0) return;
  const prisma = requirePrisma();
  const holders = await prisma.userRole.findMany({
    where: { role: { code: { in: roleCodes }, isActive: true }, user: { isActive: true, isLocked: false } },
    select: { userId: true, user: { select: { email: true } } },
  });
  const actorKeys = new Set([actor.id, actor.email].filter((value): value is string => Boolean(value)));
  const other = holders.find((holder) => !actorKeys.has(holder.userId) && !actorKeys.has(holder.user.email || ''));
  if (other) {
    throw Object.assign(new Error('Emergency publication is allowed only when no other active approver holds an approval role.'), {
      code: 'EMERGENCY_APPROVER_AVAILABLE',
      http: 409,
    });
  }
}

export async function publishWorkflowTemplate(templateId: string, actor: RequestActor, emergency = false, reason?: string | null) {
  if (emergency) assertCanEmergencyPublishWorkflow(actor);
  else assertCanAdminWorkflow(actor);
  if (emergency) {
    if (!(await getAdminSetting<boolean>('workflow.emergencyPublishEnabled'))) throw Object.assign(new Error('Emergency workflow publication is disabled by platform policy.'), { code: 'INVALID_STATE', http: 409 });
    if (!reason || reason.trim().length < 20) throw Object.assign(new Error('Emergency publication requires a reason of at least 20 characters.'), { code: 'VALIDATION_FAILED', http: 400 });
  }
  const prisma = requirePrisma();
  const template = await prisma.workflowTemplate.findUnique({
    where: { id: templateId },
    include: { steps: true, transitions: true, reviews: { orderBy: { createdAt: 'desc' } } },
  });
  if (!template) throw Object.assign(new Error('Workflow template not found.'), { code: 'NOT_FOUND' });
  if (!emergency && template.status !== 'APPROVED') throw Object.assign(new Error('Only approved workflow versions can be published.'), { code: 'INVALID_STATE', http: 409 });
  if (emergency && template.status !== 'IN_REVIEW' && template.status !== 'APPROVED') throw Object.assign(new Error('Emergency publication requires a workflow version in review or approved.'), { code: 'INVALID_STATE', http: 409 });
  if (!emergency) {
    const pendingRetrospective = await prisma.workflowTemplate.findFirst({ where: { code: template.code, retrospectiveApprovalRequired: true } });
    if (pendingRetrospective) {
      throw Object.assign(new Error(`Normal publication is blocked until emergency version ${pendingRetrospective.code} v${pendingRetrospective.version} receives retrospective approval.`), { code: 'RETROSPECTIVE_APPROVAL_REQUIRED', http: 409 });
    }
  }
  if (emergency) await assertEmergencyApproverUnavailable(template, actor);
  if (!emergency) {
    const approval = template.reviews.find((review) =>
      review.decision === 'APPROVED' &&
      review.contentHash === template.contentHash &&
      review.reviewerId !== template.proposedById
    );
    if (!approval) {
      throw Object.assign(new Error('Publication requires an independent approval for the current workflow content.'), { code: 'WORKFLOW_APPROVAL_REQUIRED', http: 409 });
    }
  }
  validateWorkflowDefinition({
    steps: template.steps,
    transitions: template.transitions.map((transition) => ({
      ...transition,
      conditionJson: parseTransitionCondition(transition.conditionJson),
    })),
  });
  const updated = await prisma.$transaction(async (tx) => {
    await tx.workflowTemplate.updateMany({ where: { code: template.code, isActive: true }, data: { isActive: false } });
    return tx.workflowTemplate.update({ where: { id: templateId }, data: { isActive: true, status: 'PUBLISHED', emergency, emergencyReason: emergency ? reason?.trim() || null : null, emergencyPublishedAt: emergency ? new Date() : null, retrospectiveApprovalRequired: emergency, retrospectiveApprovedById: null, retrospectiveApprovedAt: null, publishedById: actor.id || actor.email || null, publishedAt: new Date() }, include: { steps: { orderBy: { sortOrder: 'asc' } }, transitions: true } });
  });
  await appendServerAudit({ actorId: actor.id || actor.email || null, actorName: actor.name || actor.email || null, entity: 'WorkflowTemplate', entityId: templateId, action: emergency ? 'EMERGENCY_PUBLISH_VERSION' : 'PUBLISH_VERSION', newValue: { version: template.version, emergency, reason: reason?.trim() || null }, message: emergency ? `Emergency publication reason: ${reason?.trim()}` : undefined });
  if (emergency) {
    await notifyWorkflowTransition('WORKFLOW_EMERGENCY_PUBLICATION', {
      reason: reason?.trim() || null,
      workflowTemplateCode: template.code,
      workflowTemplateVersion: template.version,
      baseUrl: process.env.APP_BASE_URL || process.env.PUBLIC_APP_URL || null,
    });
  }
  return toTemplateView(updated);
}

export async function retrospectiveApproveWorkflowTemplate(templateId: string, actor: RequestActor, comment?: string | null) {
  assertCanAdminWorkflow(actor);
  const prisma = requirePrisma();
  const template = await prisma.workflowTemplate.findUnique({ where: { id: templateId }, include: { steps: true, transitions: true } });
  if (!template) throw Object.assign(new Error('Workflow template not found.'), { code: 'NOT_FOUND' });
  if (template.status !== 'PUBLISHED' || !template.emergency || !template.retrospectiveApprovalRequired) {
    throw Object.assign(new Error('Only an emergency-published version awaiting retrospective approval can be approved.'), { code: 'INVALID_STATE', http: 409 });
  }
  const reviewer = actor.id || actor.email || 'unknown';
  if (template.publishedById && template.publishedById === reviewer) {
    throw Object.assign(new Error('The emergency publisher cannot provide the retrospective approval.'), { code: 'INVALID_STATE', http: 409 });
  }
  const updated = await prisma.$transaction(async (tx) => {
    await tx.workflowTemplateReview.create({ data: { templateId, version: template.version, contentHash: template.contentHash, reviewerId: reviewer, decision: 'RETROSPECTIVE_APPROVED', comment: comment?.trim() || null } });
    return tx.workflowTemplate.update({ where: { id: templateId }, data: { retrospectiveApprovalRequired: false, retrospectiveApprovedById: reviewer, retrospectiveApprovedAt: new Date() }, include: { steps: { orderBy: { sortOrder: 'asc' } }, transitions: true } });
  });
  await appendServerAudit({ actorId: actor.id || actor.email || null, actorName: actor.name || actor.email || null, entity: 'WorkflowTemplate', entityId: templateId, action: 'RETROSPECTIVE_APPROVE_EMERGENCY_VERSION', newValue: { version: template.version, comment: comment?.trim() || null } });
  return toTemplateView(updated);
}

export async function startWorkflow(input: {
  templateCode: string;
  entityType: string;
  entityId: string;
  customerMasterId?: string | null;
  contextJson?: Record<string, unknown>;
  actor: RequestActor;
  initialTransitionCode?: string;
}) {
  assertCanStartWorkflow(input.actor);
  await assertWorkflowScope(input.actor, { customerMasterId: input.customerMasterId ?? null, entityType: input.entityType, entityId: input.entityId }, 'write');
  return startWorkflowCore(input);
}

async function startWorkflowCore(input: {
  templateCode: string;
  entityType: string;
  entityId: string;
  customerMasterId?: string | null;
  contextJson?: Record<string, unknown>;
  actor: RequestActor;
  initialTransitionCode?: string;
}) {
  const prisma = requirePrisma();

  const existing = await prisma.workflowInstance.findFirst({
    where: {
      entityType: input.entityType,
      entityId: input.entityId,
      status: 'ACTIVE',
    },
    include: instanceInclude,
  });
  if (existing) {
    return serializeInstance(existing);
  }

  const template = await getWorkflowTemplateByCode(input.templateCode);
  const templateView = template;
  const startTransition = assertTransitionAllowed(
    templateView,
    'SUBMITTED',
    input.initialTransitionCode ?? 'START',
    {
      inquiryProcessCode: (input.contextJson?.inquiryProcessCode as never) ?? null,
    }
  );

  const instance = await prisma.$transaction(async (tx) => {
    const created = await tx.workflowInstance.create({
      data: {
        templateId: template.id,
        templateCode: template.code,
        templateVersion: template.version,
        entityType: input.entityType,
        entityId: input.entityId,
        currentStepCode: 'SUBMITTED',
        status: 'ACTIVE',
        contextJson: input.contextJson as Prisma.InputJsonValue,
        customerMasterId: input.customerMasterId ?? null,
        startedBy: input.actor.id || input.actor.email || input.actor.name || null,
      },
    });

    await appendWorkflowEvent(tx, {
      instanceId: created.id,
      eventType: 'INSTANCE_STARTED',
      toStepCode: 'SUBMITTED',
      actor: input.actor,
      payloadJson: { templateCode: template.code, templateVersion: template.version },
    });
    await recordStageEnter(tx, created.id, 'SUBMITTED', input.actor.name || input.actor.email || null);
    await recordStageExit(tx, created.id, 'SUBMITTED', input.actor.name || input.actor.email || null);

    const updated = await tx.workflowInstance.update({
      where: { id: created.id },
      data: { currentStepCode: startTransition.toStepCode },
    });

    await appendWorkflowEvent(tx, {
      instanceId: created.id,
      eventType: 'TRANSITION',
      fromStepCode: 'SUBMITTED',
      toStepCode: startTransition.toStepCode,
      actor: input.actor,
      payloadJson: { transitionCode: startTransition.transitionCode },
    });
    await recordStageEnter(
      tx,
      created.id,
      startTransition.toStepCode,
      input.actor.name || input.actor.email || null
    );

    await createStepTask(tx, {
      instanceId: created.id,
      stepCode: startTransition.toStepCode,
      actor: input.actor,
      assignRole: startTransition.toStepCode === 'TECHNICAL_REVIEW' ? 'TECHNICAL_OFFICE_ENGINEER' : undefined,
    });

    return updated;
  });

  await appendServerAudit({
    actorId: input.actor.id,
    actorName: input.actor.name || input.actor.email,
    entity: 'WorkflowInstance',
    entityId: instance.id,
    action: 'WORKFLOW_STARTED',
    newValue: {
      templateCode: template.code,
      templateVersion: template.version,
      entityType: input.entityType,
      entityId: input.entityId,
      currentStepCode: startTransition.toStepCode,
    },
    message: `Started workflow ${template.code} v${template.version} for ${input.entityType}:${input.entityId}`,
  });

  return getWorkflow(instance.id, input.actor);
}

export async function getWorkflow(instanceId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const instance = await prisma.workflowInstance.findFirst({
    where: { OR: [{ id: instanceId }, { entityId: instanceId, status: 'ACTIVE' }] },
    include: instanceInclude,
    orderBy: { createdAt: 'desc' },
  });
  if (!instance) {
    const err = new Error(`Workflow instance ${instanceId} not found.`) as Error & { code: string };
    err.code = 'NOT_FOUND';
    throw err;
  }
  assertCanViewWorkflow(actor);
  await assertWorkflowScope(actor, instance);
  return serializeInstance(instance);
}

export async function findActiveWorkflowForEntity(entityType: string, entityId: string) {
  const prisma = requirePrisma();
  return prisma.workflowInstance.findFirst({
    where: { entityType, entityId, status: 'ACTIVE' },
    include: instanceInclude,
  });
}

export async function getWorkflowForEntity(entityType: string, entityId: string, actor: RequestActor) {
  const instance = await findActiveWorkflowForEntity(entityType, entityId);
  if (!instance) return null;
  assertCanViewWorkflow(actor);
  await assertWorkflowScope(actor, instance);
  return serializeInstance(instance);
}

export async function getCurrentStep(instanceId: string, actor: RequestActor) {
  const wf = await getWorkflow(instanceId, actor);
  const step = wf.template.steps.find((s) => s.stepCode === wf.currentStepCode);
  return { instanceId: wf.id, currentStepCode: wf.currentStepCode, step: step ?? null };
}

export async function getTasks(instanceId: string, actor: RequestActor) {
  const wf = await getWorkflow(instanceId, actor);
  return wf.tasks;
}

export async function assignTask(
  taskId: string,
  input: { assignmentType: WorkflowAssignmentType; assigneeRef: string },
  actor: RequestActor
) {
  assertCanAssignWorkflow(actor);
  const prisma = requirePrisma();
  const task = await prisma.workflowTask.findUnique({
    where: { id: taskId },
    include: { instance: true, assignments: true },
  });
  if (!task) {
    const err = new Error(`Workflow task ${taskId} not found.`) as Error & { code: string };
    err.code = 'NOT_FOUND';
    throw err;
  }
  await assertWorkflowScope(actor, task.instance, 'write');

  const assignment = await prisma.$transaction(async (tx) => {
    await tx.workflowAssignment.deleteMany({ where: { taskId } });
    const created = await tx.workflowAssignment.create({
      data: {
        taskId,
        assignmentType: input.assignmentType,
        assigneeRef: input.assigneeRef,
      },
    });
    await tx.workflowTask.update({
      where: { id: taskId },
      data: { status: task.status === 'PENDING' ? 'IN_PROGRESS' : task.status },
    });
    await appendWorkflowEvent(tx, {
      instanceId: task.instanceId,
      eventType: 'TASK_ASSIGNED',
      taskId,
      actor,
      payloadJson: input,
    });
    return created;
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'WorkflowTask',
    entityId: taskId,
    action: 'WORKFLOW_TASK_ASSIGNED',
    newValue: input,
  });

  return assignment;
}

/** A step given to a person or a role is done by them (or the administrator). A step given to nobody is open to whoever may do workflow steps. */
function assertStepIsTheirs(actor: RequestActor, assignments: ReadonlyArray<{ assigneeRef: string }>): void {
  if (assignments.length === 0) return;
  const mine = [...(actor.roles ?? []), actor.role, actor.id, actor.email].filter((v): v is string => Boolean(v));
  if (mine.includes('SYSTEM_ADMINISTRATOR') || assignments.some((a) => mine.includes(a.assigneeRef))) return;
  throw Object.assign(new Error('This step is assigned to someone else.'), { code: 'UNAUTHORIZED', http: 403 });
}

export async function completeTask(
  taskId: string,
  input: { result?: Record<string, unknown> },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const task = await prisma.workflowTask.findUnique({
    where: { id: taskId },
    include: { assignments: { select: { assigneeRef: true } }, instance: { include: { template: { include: { steps: true, transitions: true } } } } },
  });
  if (!task) {
    const err = new Error(`Workflow task ${taskId} not found.`) as Error & { code: string };
    err.code = 'NOT_FOUND';
    throw err;
  }
  // Somebody the step was given to by name finishes it, also on a colleague's quotation.
  const givenToThem = task.assignments.some((a) => a.assigneeRef === actor.id || a.assigneeRef === actor.email);
  await assertWorkflowScope(actor, task.instance, givenToThem ? 'read' : 'write');

  const templateView = toTemplateView(task.instance.template);
  const customerStep = stepAllowsCustomerAction(templateView, task.stepCode);
  if (customerStep) {
    assertCanCompleteWorkflowTask(actor, { customerAction: true });
    if (actor.userType !== 'customer') {
      const err = new Error('Only customer users may complete customer-action workflow tasks.') as Error & {
        code: string;
      };
      err.code = 'UNAUTHORIZED';
      throw err;
    }
  } else {
    assertCanCompleteWorkflowTask(actor, { customerAction: false });
    assertStepIsTheirs(actor, task.assignments);
  }

  if (task.status === 'COMPLETED' || task.status === 'CANCELLED') {
    const err = new Error(`Task ${taskId} is already ${task.status}.`) as Error & { code: string };
    err.code = 'INVALID_STATE';
    throw err;
  }

  await prisma.$transaction(async (tx) => {
    await tx.workflowTask.update({
      where: { id: taskId },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        completedBy: actor.id || actor.email || actor.name || null,
        resultJson: input.result as Prisma.InputJsonValue,
      },
    });
    await appendWorkflowEvent(tx, {
      instanceId: task.instanceId,
      eventType: 'TASK_COMPLETED',
      taskId,
      actor,
      payloadJson: input.result,
    });
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'WorkflowTask',
    entityId: taskId,
    action: 'WORKFLOW_TASK_COMPLETED',
    newValue: input.result,
  });

  const resultCode = typeof input.result?.result === 'string' ? input.result.result : null;
  if (task.stepCode === 'CUSTOMER_RESPONSE' && resultCode === 'RESPONDED') {
    return transitionWorkflow(task.instanceId, 'CUSTOMER_RESPONDED', actor, { taskResult: 'RESPONDED' });
  }
  if (task.stepCode === 'CUSTOMER_DECISION' && resultCode === 'ACCEPTED') {
    return transitionWorkflow(task.instanceId, 'TO_COMMITMENT', actor, { taskResult: 'ACCEPTED' });
  }

  return getWorkflow(task.instanceId, actor);
}

export async function transitionWorkflow(
  instanceId: string,
  transitionCode: string,
  actor: RequestActor,
  context: { taskResult?: string | null } = {},
  options?: { orchestrator?: boolean; idempotencyKey?: string | null }
) {
  const prisma = requirePrisma();
  const idempotencyKey = options?.idempotencyKey?.trim() || null;
  if (idempotencyKey) {
    const previous = await prisma.workflowEvent.findFirst({
      where: { instanceId, idempotencyKey },
    });
    if (previous) return getWorkflow(instanceId, actor);
  }
  const instance = await prisma.workflowInstance.findUnique({
    where: { id: instanceId },
    include: { template: { include: { steps: true, transitions: true } }, tasks: { include: { assignments: { select: { assigneeRef: true } } } } },
  });
  if (!instance) {
    const err = new Error(`Workflow instance ${instanceId} not found.`) as Error & { code: string };
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (instance.status !== 'ACTIVE') {
    const err = new Error(`Workflow instance ${instanceId} is ${instance.status}.`) as Error & { code: string };
    err.code = 'INVALID_STATE';
    throw err;
  }

  await assertWorkflowScope(actor, instance, options?.orchestrator ? 'read' : 'write');

  const templateView = toTemplateView(instance.template);
  const currentStep = templateView.steps.find((s) => s.stepCode === instance.currentStepCode);
  const customerStep = currentStep?.allowCustomerAction === true;

  if (!options?.orchestrator) {
    if (customerStep) {
      if (actor.userType !== 'customer') {
        const err = new Error('Customer-action steps may only be advanced by customer users.') as Error & {
          code: string;
        };
        err.code = 'UNAUTHORIZED';
        throw err;
      }
      assertCanCompleteWorkflowTask(actor, { customerAction: true });
    } else {
      assertCanTransitionWorkflow(actor);
      const open = instance.tasks.filter((t) => t.stepCode === instance.currentStepCode && (t.status === 'PENDING' || t.status === 'IN_PROGRESS'));
      assertStepIsTheirs(actor, open.flatMap((t) => t.assignments));
    }
  }

  const inquiryProcessCode =
    instance.entityType === WORKFLOW_ENTITY_COMMERCIAL_INQUIRY
      ? await resolveInquiryProcessForEntity(instance.entityId)
      : null;

  const transition = assertTransitionAllowed(templateView, instance.currentStepCode, transitionCode, {
    inquiryProcessCode,
    taskResult: context.taskResult ?? null,
  });

  const terminal = transition.transitionCode === 'COMPLETE' || isTerminalStep(templateView, transition.toStepCode);

  try {
    await prisma.$transaction(async (tx) => {
    await tx.workflowTask.updateMany({
      where: { instanceId, stepCode: instance.currentStepCode, status: { in: ['PENDING', 'IN_PROGRESS'] } },
      data: { status: 'COMPLETED', completedAt: new Date(), completedBy: actor.id || actor.email || null },
    });
    await recordStageExit(tx, instanceId, instance.currentStepCode, actor.name || actor.email || actor.id || null);

    await appendWorkflowEvent(tx, {
      instanceId,
      eventType: 'TRANSITION',
      fromStepCode: instance.currentStepCode,
      toStepCode: transition.toStepCode,
      actor,
      idempotencyKey,
      payloadJson: { transitionCode, orchestrator: options?.orchestrator === true },
    });

    if (terminal) {
      await tx.workflowInstance.update({
        where: { id: instanceId },
        data: {
          currentStepCode: transition.toStepCode,
          status: 'COMPLETED',
          completedAt: new Date(),
        },
      });
      await appendWorkflowEvent(tx, {
        instanceId,
        eventType: 'INSTANCE_COMPLETED',
        toStepCode: transition.toStepCode,
        actor,
      });
      await recordStageEnter(tx, instanceId, transition.toStepCode, actor.name || actor.email || null);
      await recordStageExit(tx, instanceId, transition.toStepCode, actor.name || actor.email || null);
    } else {
      await tx.workflowInstance.update({
        where: { id: instanceId },
        data: { currentStepCode: transition.toStepCode },
      });
      if (transition.toStepCode !== instance.currentStepCode) {
        await createStepTask(tx, {
          instanceId,
          stepCode: transition.toStepCode,
          actor,
          assignRole: roleForStep(transition.toStepCode),
        });
        await recordStageEnter(tx, instanceId, transition.toStepCode, actor.name || actor.email || null);
      }
    }
    });
  } catch (error) {
    if (idempotencyKey && (error as { code?: string }).code === 'P2002') {
      return getWorkflow(instanceId, actor);
    }
    throw error;
  }

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'WorkflowInstance',
    entityId: instanceId,
    action: 'WORKFLOW_TRANSITION',
    oldValue: { fromStepCode: instance.currentStepCode },
    newValue: { toStepCode: transition.toStepCode, transitionCode, orchestrator: options?.orchestrator === true },
  });

  if (options?.orchestrator) {
    const refreshed = await prisma.workflowInstance.findUnique({
      where: { id: instanceId },
      include: instanceInclude,
    });
    return serializeInstance(refreshed!);
  }

  return getWorkflow(instanceId, actor);
}

export async function cancelWorkflow(instanceId: string, actor: RequestActor, reason?: string) {
  assertCanCancelWorkflow(actor);
  const prisma = requirePrisma();
  const instance = await prisma.workflowInstance.findUnique({ where: { id: instanceId } });
  if (!instance) {
    const err = new Error(`Workflow instance ${instanceId} not found.`) as Error & { code: string };
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (instance.status !== 'ACTIVE') {
    const err = new Error(`Workflow instance ${instanceId} is already ${instance.status}.`) as Error & { code: string };
    err.code = 'INVALID_STATE';
    throw err;
  }
  await assertWorkflowScope(actor, instance, 'write');

  await prisma.$transaction(async (tx) => {
    await tx.workflowTask.updateMany({
      where: { instanceId, status: { in: ['PENDING', 'IN_PROGRESS'] } },
      data: { status: 'CANCELLED' },
    });
    await tx.workflowInstance.update({
      where: { id: instanceId },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
    await appendWorkflowEvent(tx, {
      instanceId,
      eventType: 'INSTANCE_CANCELLED',
      fromStepCode: instance.currentStepCode,
      actor,
      payloadJson: { reason },
    });
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'WorkflowInstance',
    entityId: instanceId,
    action: 'WORKFLOW_CANCELLED',
    newValue: { reason },
  });

  return getWorkflow(instanceId, actor);
}

export async function listMyWorkflowTasks(actor: RequestActor) {
  assertCanViewWorkflow(actor);
  const prisma = requirePrisma();
  const roleCodes = actor.roles?.filter(Boolean) || (actor.role ? [actor.role] : []);
  const assigneeRefs = [...roleCodes, actor.id, actor.email].filter((v): v is string => Boolean(v));
  const tasks = await prisma.workflowTask.findMany({
    where: {
      status: { in: ['PENDING', 'IN_PROGRESS'] },
      instance: { status: 'ACTIVE' },
      ...(actor.userType === 'customer'
        ? {
            instance: {
              status: 'ACTIVE',
              customerMasterId: { in: actor.customerMasterIds || [] },
            },
            stepCode: { in: ['CUSTOMER_RESPONSE', 'CUSTOMER_DECISION'] },
          }
        : {
            OR: [
              { assignments: { some: { assigneeRef: { in: assigneeRefs } } } },
              { assignments: { none: {} } },
            ],
          }),
    },
    include: {
      assignments: true,
      instance: {
        select: {
          id: true,
          entityType: true,
          entityId: true,
          currentStepCode: true,
          customerMasterId: true,
          templateCode: true,
          startedAt: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
    // Looked through for the ones this person may open; the page shows 50.
    take: 200,
  });

  const scoped = [];
  for (const task of tasks) {
    if (scoped.length === 50) break;
    try {
      await assertWorkflowScope(actor, task.instance);
      scoped.push(task);
    } catch {
      // skip out-of-scope
    }
  }

  return scoped.map((task) => ({
    id: task.id,
    stepCode: task.stepCode,
    title: task.title,
    status: task.status,
    createdAt: task.createdAt.toISOString(),
    assignments: task.assignments,
    instanceId: task.instance.id,
    entityType: task.instance.entityType,
    entityId: task.instance.entityId,
    currentStepCode: task.instance.currentStepCode,
    templateCode: task.instance.templateCode,
  }));
}

function roleForStep(stepCode: string): string | undefined {
  if (stepCode === 'TECHNICAL_REVIEW') return 'TECHNICAL_OFFICE_ENGINEER';
  if (stepCode === 'COSTING') return 'COSTING_USER';
  if (stepCode === 'SALES_REVIEW' || stepCode === 'QUOTATION_APPROVAL' || stepCode === 'QUOTATION_ISSUE') {
    return 'SALES_MANAGER';
  }
  return undefined;
}

async function resolveInquiryProcessForEntity(entityId: string) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: entityId }, { inquiryNumber: entityId }] },
    select: { commercialMetadata: true },
  });
  if (!inquiry) return null;
  return getInquiryProcessCode(inquiry);
}

function serializeInstance(instance: {
  id: string;
  templateId: string;
  templateCode: string;
  templateVersion: number;
  entityType: string;
  entityId: string;
  currentStepCode: string;
  status: WorkflowInstanceStatus;
  contextJson: unknown;
  customerMasterId: string | null;
  startedAt: Date;
  completedAt: Date | null;
  startedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  template: {
    id: string;
    code: string;
    version: number;
    name: string;
    inquiryProcessCode: string | null;
    steps: Array<{
      stepCode: string;
      name: string;
      sortOrder: number;
      isTerminal: boolean;
      allowCustomerAction: boolean;
      requiredPermission: string | null;
    }>;
    transitions: Array<{
      transitionCode: string;
      fromStepCode: string;
      toStepCode: string;
      label: string | null;
      conditionJson: unknown;
    }>;
  };
  tasks: Array<{
    id: string;
    stepCode: string;
    title: string;
    status: WorkflowTaskStatus;
    resultJson: unknown;
    dueAt: Date | null;
    completedAt: Date | null;
    completedBy: string | null;
    createdAt: Date;
    assignments: Array<{
      id: string;
      assignmentType: WorkflowAssignmentType;
      assigneeRef: string;
    }>;
  }>;
  events: Array<{
    id: string;
    eventType: WorkflowEventType;
    fromStepCode: string | null;
    toStepCode: string | null;
    taskId: string | null;
    actorId: string | null;
    actorName: string | null;
    payloadJson: unknown;
    createdAt: Date;
  }>;
  stageTimings?: Array<{
    id: string;
    stepCode: string;
    startedAt: Date;
    completedAt: Date | null;
    durationSeconds: number | null;
    owner: string | null;
  }>;
}) {
  const template = toTemplateView(instance.template);
  const currentStep = template.steps.find((s) => s.stepCode === instance.currentStepCode) ?? null;
  const openTasks = instance.tasks.filter((t) => t.status === 'PENDING' || t.status === 'IN_PROGRESS');
  const now = Date.now();
  const stageTimings = (instance.stageTimings || []).map((t) => {
    const elapsed =
      t.durationSeconds ??
      Math.max(0, Math.round((now - t.startedAt.getTime()) / 1000));
    return {
      id: t.id,
      stepCode: t.stepCode,
      name: template.steps.find((s) => s.stepCode === t.stepCode)?.name ?? t.stepCode,
      startedAt: t.startedAt.toISOString(),
      completedAt: t.completedAt?.toISOString() ?? null,
      durationSeconds: t.completedAt ? t.durationSeconds : elapsed,
      owner: t.owner,
      isCurrent: t.stepCode === instance.currentStepCode && !t.completedAt,
    };
  });
  const totalDurationSeconds = Math.max(
    0,
    Math.round((now - instance.startedAt.getTime()) / 1000)
  );
  return {
    id: instance.id,
    templateCode: instance.templateCode,
    templateVersion: instance.templateVersion,
    entityType: instance.entityType,
    entityId: instance.entityId,
    currentStepCode: instance.currentStepCode,
    currentStep,
    status: instance.status,
    contextJson: instance.contextJson,
    customerMasterId: instance.customerMasterId,
    startedAt: instance.startedAt.toISOString(),
    completedAt: instance.completedAt?.toISOString() ?? null,
    startedBy: instance.startedBy,
    totalDurationSeconds,
    stageTimings,
    template,
    tasks: instance.tasks.map((t) => ({
      id: t.id,
      stepCode: t.stepCode,
      title: t.title,
      status: t.status,
      resultJson: t.resultJson,
      dueAt: t.dueAt?.toISOString() ?? null,
      completedAt: t.completedAt?.toISOString() ?? null,
      completedBy: t.completedBy,
      createdAt: t.createdAt.toISOString(),
      assignments: t.assignments,
    })),
    openTasks: openTasks.map((t) => ({
      id: t.id,
      stepCode: t.stepCode,
      title: t.title,
      status: t.status,
      assignments: t.assignments,
    })),
    events: instance.events.map((e) => ({
      id: e.id,
      eventType: e.eventType,
      fromStepCode: e.fromStepCode,
      toStepCode: e.toStepCode,
      taskId: e.taskId,
      actorId: e.actorId,
      actorName: e.actorName,
      payloadJson: e.payloadJson,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

/** Start STANDARD_INQUIRY_V1 for a submitted commercial inquiry (STANDARD_WORKFLOW only). */
export async function startStandardInquiryWorkflow(
  inquiry: { id: string; inquiryNumber: string; customerMasterId: string | null; commercialMetadata?: unknown },
  actor: RequestActor
) {
  if (!(await getAdminSetting<boolean>('workflow.engine.standard'))) {
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialInquiry',
      entityId: inquiry.inquiryNumber,
      action: 'STANDARD_WORKFLOW_ENGINE_DISABLED',
      newValue: { flow: 'standard' },
      message: `STANDARD workflow engine switch is off for ${inquiry.inquiryNumber}`,
    });
    return null;
  }
  const process = readInquiryProcessFromMetadata(inquiry.commercialMetadata);
  if (process?.processCode !== 'STANDARD_WORKFLOW') {
    return null;
  }
  return startWorkflowCore({
    templateCode: STANDARD_INQUIRY_TEMPLATE_CODE,
    entityType: WORKFLOW_ENTITY_COMMERCIAL_INQUIRY,
    entityId: inquiry.id,
    customerMasterId: inquiry.customerMasterId,
    contextJson: {
      inquiryProcessCode: 'STANDARD_WORKFLOW',
      inquiryNumber: inquiry.inquiryNumber,
    },
    actor,
  });
}

/** VIP_FAST_TRACK boundary — workflow runtime not started; audit stub only. */
export async function noteVipFastTrackWorkflowBoundary(
  inquiry: { id: string; inquiryNumber: string },
  actor: RequestActor
) {
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'VIP_FAST_TRACK_WORKFLOW_BOUNDARY',
    newValue: { workflowTemplate: null, note: 'VIP fast track bypasses STANDARD_INQUIRY_V1 runtime (05I-C orchestrator pending)' },
    message: `VIP fast track boundary recorded for ${inquiry.inquiryNumber}`,
  });
}
