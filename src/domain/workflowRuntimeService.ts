import { InquiryProcessCode } from '@prisma/client';

export const STANDARD_INQUIRY_TEMPLATE_CODE = 'STANDARD_INQUIRY_V1';
export const WORKFLOW_ENTITY_COMMERCIAL_INQUIRY = 'CommercialInquiry';

export type WorkflowTransitionCondition =
  | { type: 'inquiryProcessCode'; value: InquiryProcessCode }
  | { type: 'taskResult'; value: string }
  | { type: 'terminal'; value: boolean };

export interface WorkflowTemplateStepView {
  stepCode: string;
  name: string;
  sortOrder: number;
  isTerminal: boolean;
  allowCustomerAction: boolean;
  requiredPermission: string | null;
  handlerCode?: string;
  responsibleRoleCodes?: string[];
  departmentCode?: string | null;
  approvalLevel?: string;
  approverRoleCodes?: string[];
  slaHours?: number | null;
  rejectTargetStepCode?: string | null;
  returnTargetStepCode?: string | null;
  optional?: boolean;
}

export interface WorkflowTemplateTransitionView {
  transitionCode: string;
  fromStepCode: string;
  toStepCode: string;
  label: string | null;
  conditionJson: WorkflowTransitionCondition | null;
}

export interface WorkflowTemplateView {
  id: string;
  code: string;
  version: number;
  name: string;
  inquiryProcessCode: InquiryProcessCode | null;
  steps: WorkflowTemplateStepView[];
  transitions: WorkflowTemplateTransitionView[];
  status?: string;
  contentHash?: string | null;
  proposedById?: string | null;
  publishedById?: string | null;
  emergency?: boolean;
  emergencyReason?: string | null;
  emergencyPublishedAt?: Date | string | null;
  retrospectiveApprovalRequired?: boolean;
  retrospectiveApprovedById?: string | null;
  retrospectiveApprovedAt?: Date | string | null;
}

export interface WorkflowTransitionContext {
  inquiryProcessCode?: InquiryProcessCode | null;
  taskResult?: string | null;
}

export interface WorkflowDefinitionValidationInput {
  steps: Array<Pick<WorkflowTemplateStepView, 'stepCode'> & Partial<Pick<WorkflowTemplateStepView, 'isTerminal' | 'approvalLevel' | 'rejectTargetStepCode' | 'returnTargetStepCode'>> & { /** As stored or typed: checked here. */ approverRoleCodes?: unknown }>;
  transitions: Array<Pick<WorkflowTemplateTransitionView, 'transitionCode' | 'fromStepCode' | 'toStepCode'> & { /** As stored or typed: checked here. */ conditionJson?: unknown }>;
}

/**
 * Validates the topology and approval metadata before a definition becomes
 * executable. This intentionally stays pure so draft creation and publication
 * can share the same guard and tests do not need a database.
 */
export function validateWorkflowDefinition(input: WorkflowDefinitionValidationInput): void {
  const fail = (message: string, code = 'INVALID_WORKFLOW_DEFINITION'): never => {
    throw Object.assign(new Error(message), { http: 400, code });
  };
  const stepCodes = input.steps.map((step) => step.stepCode.trim().toUpperCase());
  const stepSet = new Set(stepCodes);
  if (!stepSet.has('SUBMITTED')) fail('Workflow definitions must declare a SUBMITTED entry step.');

  const transitions = input.transitions.map((transition) => ({
    ...transition,
    transitionCode: transition.transitionCode.trim().toUpperCase(),
    fromStepCode: transition.fromStepCode.trim().toUpperCase(),
    toStepCode: transition.toStepCode.trim().toUpperCase(),
  }));
  const starts = transitions.filter((transition) => transition.fromStepCode === 'SUBMITTED' && transition.transitionCode === 'START');
  if (starts.length !== 1) {
    fail('Workflow definitions must declare a START transition from SUBMITTED.');
  }
  for (const transition of transitions) {
    if (transition.conditionJson != null && parseTransitionCondition(transition.conditionJson) == null) {
      fail(`Workflow transition ${transition.transitionCode} has an invalid condition.`, 'INVALID_WORKFLOW_CONDITION');
    }
  }

  for (const step of input.steps) {
    const code = step.stepCode.trim().toUpperCase();
    const approvalLevel = String(step.approvalLevel || 'NONE').trim().toUpperCase();
    const approverRoles = Array.isArray(step.approverRoleCodes)
      ? step.approverRoleCodes.map((role) => String(role).trim().toUpperCase()).filter(Boolean)
      : [];
    if (approvalLevel !== 'NONE' && approverRoles.length === 0) {
      fail(`Approval step ${code} must declare at least one approver role.`, 'INVALID_WORKFLOW_APPROVAL');
    }
    for (const target of [step.rejectTargetStepCode, step.returnTargetStepCode]) {
      if (target && !stepSet.has(target.trim().toUpperCase())) {
        fail(`Workflow step ${code} references an undeclared return target.`);
      }
    }
    if (step.isTerminal && transitions.some((transition) =>
      transition.fromStepCode === code &&
      !(transition.toStepCode === code && transition.transitionCode === 'COMPLETE')
    )) {
      fail(`Terminal workflow step ${code} cannot have outgoing transitions except COMPLETE self-closure.`);
    }
  }

  const reachable = new Set(['SUBMITTED']);
  let changed = true;
  while (changed) {
    changed = false;
    for (const transition of transitions) {
      if (reachable.has(transition.fromStepCode) && !reachable.has(transition.toStepCode)) {
        reachable.add(transition.toStepCode);
        changed = true;
      }
    }
  }
  const unreachable = stepCodes.filter((code) => !reachable.has(code));
  if (unreachable.length) fail(`Workflow steps are unreachable from SUBMITTED: ${unreachable.join(', ')}.`);

  const terminalCodes = new Set(input.steps.filter((step) => step.isTerminal === true).map((step) => step.stepCode.trim().toUpperCase()));
  if (terminalCodes.size === 0) fail('Workflow definitions must declare at least one terminal step.');
  const canReachTerminal = new Set(terminalCodes);
  let canReachChanged = true;
  while (canReachChanged) {
    canReachChanged = false;
    for (const transition of transitions) {
      if (canReachTerminal.has(transition.toStepCode) && !canReachTerminal.has(transition.fromStepCode)) {
        canReachTerminal.add(transition.fromStepCode);
        canReachChanged = true;
      }
    }
  }
  const deadEnd = stepCodes.filter((code) => !canReachTerminal.has(code));
  if (deadEnd.length) fail(`Workflow steps cannot reach a terminal step: ${deadEnd.join(', ')}.`);
}

export function parseTransitionCondition(raw: unknown): WorkflowTransitionCondition | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type;
  if (type === 'inquiryProcessCode' && (obj.value === 'VIP_FAST_TRACK' || obj.value === 'STANDARD_WORKFLOW')) {
    return { type: 'inquiryProcessCode', value: obj.value };
  }
  if (type === 'taskResult' && typeof obj.value === 'string') {
    return { type: 'taskResult', value: obj.value };
  }
  if (type === 'terminal' && typeof obj.value === 'boolean') {
    return { type: 'terminal', value: obj.value };
  }
  return null;
}

export function evaluateTransitionCondition(
  condition: WorkflowTransitionCondition | null,
  context: WorkflowTransitionContext
): boolean {
  if (!condition) return true;
  if (condition.type === 'inquiryProcessCode') {
    return context.inquiryProcessCode === condition.value;
  }
  if (condition.type === 'taskResult') {
    return context.taskResult === condition.value;
  }
  if (condition.type === 'terminal') {
    return condition.value === true;
  }
  return false;
}

export function findTransition(
  template: WorkflowTemplateView,
  fromStepCode: string,
  transitionCode: string
): WorkflowTemplateTransitionView | null {
  return (
    template.transitions.find(
      (t) => t.fromStepCode === fromStepCode && t.transitionCode === transitionCode
    ) ?? null
  );
}

export function listOutgoingTransitions(
  template: WorkflowTemplateView,
  fromStepCode: string,
  context: WorkflowTransitionContext
): WorkflowTemplateTransitionView[] {
  return template.transitions.filter(
    (t) =>
      t.fromStepCode === fromStepCode &&
      evaluateTransitionCondition(t.conditionJson, context)
  );
}

export function assertTransitionAllowed(
  template: WorkflowTemplateView,
  fromStepCode: string,
  transitionCode: string,
  context: WorkflowTransitionContext
): WorkflowTemplateTransitionView {
  const transition = findTransition(template, fromStepCode, transitionCode);
  if (!transition) {
    const err = new Error(
      `Transition ${transitionCode} is not defined from step ${fromStepCode}.`
    ) as Error & { code: string };
    err.code = 'INVALID_WORKFLOW_TRANSITION';
    throw err;
  }
  if (!evaluateTransitionCondition(transition.conditionJson, context)) {
    const err = new Error(
      `Transition ${transitionCode} condition not satisfied from step ${fromStepCode}.`
    ) as Error & { code: string };
    err.code = 'WORKFLOW_CONDITION_FAILED';
    throw err;
  }
  return transition;
}

export function stepAllowsCustomerAction(
  template: WorkflowTemplateView,
  stepCode: string
): boolean {
  const step = template.steps.find((s) => s.stepCode === stepCode);
  return step?.allowCustomerAction === true;
}

export function isTerminalStep(template: WorkflowTemplateView, stepCode: string): boolean {
  const step = template.steps.find((s) => s.stepCode === stepCode);
  return step?.isTerminal === true;
}

export function taskTitleForStep(stepCode: string): string {
  const titles: Record<string, string> = {
    TECHNICAL_REVIEW: 'Technical Review',
    CUSTOMER_RESPONSE: 'Respond to clarification',
    CUSTOMER_DECISION: 'Customer quotation decision',
    CONTAINER_STUDY: 'Container study',
    COSTING: 'Costing',
    SALES_REVIEW: 'Sales review',
    QUOTATION_APPROVAL: 'Quotation approval',
    QUOTATION_ISSUE: 'Issue quotation',
    COMMERCIAL_COMMITMENT: 'Commercial commitment',
    FULFILLMENT: 'Fulfillment',
  };
  return titles[stepCode] ?? stepCode.replace(/_/g, ' ');
}

/** Maps workflow stage to inquiry business status — kept separate by design. */
export const WORKFLOW_TO_INQUIRY_STATUS_HINT: Record<string, string> = {
  SUBMITTED: 'SUBMITTED',
  TECHNICAL_REVIEW: 'ENGINEERING_REVIEW',
  NEEDS_INFORMATION: 'ENGINEERING_BLOCKED',
  CUSTOMER_CLARIFICATION: 'ENGINEERING_BLOCKED',
  CUSTOMER_RESPONSE: 'ENGINEERING_BLOCKED',
  TECHNICAL_COMPLETE: 'READY_FOR_COMMERCIAL',
  CONTAINER_STUDY: 'READY_FOR_COMMERCIAL',
  COSTING: 'READY_FOR_COMMERCIAL',
  SALES_REVIEW: 'READY_FOR_COMMERCIAL',
  QUOTATION_APPROVAL: 'READY_FOR_COMMERCIAL',
  QUOTATION_ISSUE: 'QUOTED',
  CUSTOMER_DECISION: 'QUOTED',
  COMMERCIAL_COMMITMENT: 'QUOTED',
  FULFILLMENT: 'CLOSED',
};
