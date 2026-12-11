/** Unified notification gateway for declarative and legacy workflow events. */
import { WORKFLOW_HANDOFF_NOTIFICATION_EVENTS } from '../../platform/notificationCatalog';
import { notifyWorkflowTransition } from '../workflowNotificationService';
import type { WorkflowNotificationContext, WorkflowNotificationEvent } from '../../domain/workflowNotificationPlan';
import { notifyStandardWorkflowEvent, type StandardWorkflowNotificationInput } from '../standardWorkflowNotifications';

const DECLARATIVE_WORKFLOW_EVENTS = new Set<string>([
  ...WORKFLOW_HANDOFF_NOTIFICATION_EVENTS.map((event) => event.code),
  'WORKFLOW_EMERGENCY_PUBLICATION',
]);

export function isDeclarativeWorkflowEvent(eventCode: string): boolean {
  return DECLARATIVE_WORKFLOW_EVENTS.has(eventCode);
}

export type NotifyEventInput =
  | { eventCode: WorkflowNotificationEvent; workflowContext: WorkflowNotificationContext }
  | { eventCode: string; standard: Omit<StandardWorkflowNotificationInput, 'eventCode'> };

export async function notifyEvent(input: NotifyEventInput): Promise<unknown> {
  if ('workflowContext' in input || isDeclarativeWorkflowEvent(input.eventCode)) {
    if (!('workflowContext' in input)) throw new Error(`Declarative notification ${input.eventCode} requires workflowContext.`);
    return notifyWorkflowTransition(input.eventCode as WorkflowNotificationEvent, input.workflowContext);
  }
  return notifyStandardWorkflowEvent({ eventCode: input.eventCode, ...input.standard });
}
