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
