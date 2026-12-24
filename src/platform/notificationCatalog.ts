/**
 * Minimum in-app notification event catalog.
 * Not an enterprise messaging bus — maps to existing notifyStandardWorkflowEvent + in-app bell.
 */

export const MINIMUM_NOTIFICATION_EVENTS = [
  {
    code: 'INQUIRY_SUBMITTED',
    checklist: 'new inquiry',
    description: 'Fired when a commercial inquiry is submitted.',
  },
  {
    code: 'STANDARD_QUOTATION_ISSUED',
    checklist: 'important change / issued offer',
    description: 'Fired when a quotation is issued to the customer.',
  },
  {
    code: 'STANDARD_QUOTATION_RETURNED',
    checklist: 'approval / rejection',
    description: 'Fired when a quotation is returned or commercially rejected.',
  },
  {
    code: 'STANDARD_TO_REQUIRED',
    checklist: 'readiness',
    description: 'Fired when Technical Office work is required for STANDARD workflow.',
  },
  {
    code: 'AGREEMENT_RELEASED',
    checklist: 'released order',
    description: 'Fired when a sales-agreement release creates a confirmed sales order.',
  },
  {
    code: 'WORKFLOW_EMERGENCY_PUBLICATION',
    checklist: 'security / audit',
    description: 'Fired when a workflow template is published through the emergency path and retrospective approval is required.',
  },
] as const;

/**
 * Cross-role handoff events (Customer → Technical Office → Costing → Sales → Customer).
 * Each one is delivered BOTH as an in-app notification and as an email by workflowNotificationService.
 */
export const WORKFLOW_HANDOFF_NOTIFICATION_EVENTS = [
  { code: 'CUSTOMER_TO_SALES', checklist: 'handoff', description: 'Customer sent an inquiry to Sales.' },
  { code: 'CUSTOMER_ACCEPTED_TO_SALES', checklist: 'handoff', description: 'Customer accepted a quotation; Sales can create the Sales Order.' },
  { code: 'SALES_ORDER_CREATED', checklist: 'handoff', description: 'Sales created and confirmed the Sales Order; the customer is told.' },
  { code: 'SALES_ORDER_CREATED_TO_PLANNING', checklist: 'handoff', description: 'Sales created a Sales Order; Planning (view-only) is told with the order number and quotation version.' },
  { code: 'SALES_ORDER_CREATED_TO_TECHNICAL_OFFICE', checklist: 'handoff', description: 'Sales created a Sales Order from a quotation the Technical Office worked on; the Technical Office is told.' },
  { code: 'SALES_ORDER_AMENDED_TO_PLANNING', checklist: 'handoff', description: 'The owning Sales Rep approved a Sales Order Amendment; Planning (view-only) is told the order is at its next revision.' },
  { code: 'SALES_ORDER_DOCUMENT_APPROVED', checklist: 'handoff', description: 'Sales approved the Sales Order document; the customer receives the PDF by e-mail.' },
  { code: 'CUSTOMER_TO_TO', checklist: 'handoff', description: 'Customer requested a custom cable; Technical Office review required.' },
  { code: 'TO_TO_COSTING', checklist: 'handoff', description: 'Technical Office manager approved a custom cable; Costing required.' },
  { code: 'COSTING_TO_SALES', checklist: 'handoff', description: 'Costing completed a custom cable; Sales can update the offer.' },
  { code: 'SALES_TO_CUSTOMER', checklist: 'handoff', description: 'Sales released the cable and updated offer to the customer.' },
  { code: 'TO_REJECTED', checklist: 'approval / rejection', description: 'Technical Office could not accept a custom cable request.' },
  { code: 'COSTING_RETURNED_TO_TO', checklist: 'handoff', description: 'Costing returned a custom cable to the Technical Office.' },
] as const;
