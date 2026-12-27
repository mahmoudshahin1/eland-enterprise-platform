/**
 * The workflow notification events Admin can switch per channel (Administration > Workflows). One event per formal
 * step: the sender builds the code as QUOTATION_FLOW_<ACTION> (see quotationFlowNotifications). Pure.
 */
import { FLOW_ACTIONS, type FlowAction } from './quotationFlow';

export const NOTIFICATION_CHANNEL_LABEL = { BELL: 'Bell', EMAIL: 'Email', WHATSAPP: 'WhatsApp' } as const;
export const NOTIFICATION_CHANNEL_ORDER = ['BELL', 'EMAIL', 'WHATSAPP'] as const;

export function flowEventCode(action: FlowAction): string {
  return `QUOTATION_FLOW_${action.toUpperCase()}`;
}

/** Every step's event, in the order the steps happen. */
export function workflowNotificationEvents(): Array<{ action: FlowAction; eventCode: string }> {
  return FLOW_ACTIONS.map((action) => ({ action, eventCode: flowEventCode(action) }));
}

/**
 * R13 step 6L: the notice a quotation gets when it passes its limit in a department. It is not a flow step, so it has
 * its own row in the switches (Bell and Email on by default; the flow notices send no WhatsApp, and neither does this one).
 */
export const LATE_NOTIFICATION_EVENT = { eventCode: 'QUOTATION_LATE', label: 'A quotation is late in a department' } as const;

/** The administrator's one summary mail when Costing has finished a quotation. Email only. */
export const ADMIN_COMPLETION_EVENT = { eventCode: 'QUOTATION_COMPLETED_ADMIN', label: 'A quotation is finished: summary to the administrator' } as const;
