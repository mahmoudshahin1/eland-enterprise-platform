/**
 * Feedback item 5: every notification type opens the exact record it is about.
 *
 * The walk goes through every event code the server stores on a notification (custom cable hand-offs,
 * Technical Office path steps, order release, standard workflow and commercial events). For each one it checks
 * the link the server stores AND the page rebuilt for an old row stored without a link: both must be a page
 * of the recipient's portal that names the record (inquiry, request or sales order id).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { planWorkflowNotification, type WorkflowNotificationEvent } from './workflowNotificationPlan';
import { FLOW_ACTIONS } from './quotationFlow';
import { NOTIFICATION_EVENT_DEPARTMENT, notificationDepartment, notificationRecordPath } from './notificationTargets';
import { resolveNotificationTarget } from './notificationNavigation';
import { planQuotationFlowNotice, type QuotationFlowNotice } from '../server/quotationFlowNotifications';
import { customerInquiryIdFromPath, customerTabFromPath, internalTabFromPath } from '../app/shellRoutes';

const INQ = 'inq_walk_1';
const REQ = 'req_walk_1';
const SO = 'so_walk_1';

/** Exhaustive at compile time: a new workflow event must be listed here (and so walked). */
const WORKFLOW_EVENTS: Record<WorkflowNotificationEvent, true> = {
  CUSTOMER_TO_SALES: true,
  CUSTOMER_ACCEPTED_TO_SALES: true,
  SALES_ORDER_CREATED: true,
  SALES_ORDER_DOCUMENT_APPROVED: true,
  CUSTOMER_TO_TO_SALES_OWNER: true,
  VIP_AUTO_COSTED_TO_SALES: true,
  VIP_AUTO_COST_FALLBACK: true,
  CUSTOMER_TCR_MESSAGE: true,
  STAFF_TCR_REPLY: true,
  SALES_ASSIGNED: true,
  SALES_RELEASED: true,
  SALES_RETURNED_TO_COSTING: true,
  SALES_RETURNED_TO_TO: true,
  SALES_WON: true,
  SALES_LOST: true,
  CUSTOMER_CANCELLED_INQUIRY: true,
  CUSTOMER_CANCEL_REQUESTED: true,
  SALES_CANCEL_REQUEST_CONFIRMED: true,
  SALES_CANCEL_REQUEST_DECLINED: true,
  TO_REASSIGNED_FROM_ENGINEER: true,
  C2_BATCH_PROMOTED: true,
  WORKFLOW_EMERGENCY_PUBLICATION: true,
  CUSTOMER_TO_TO: true,
  TO_TO_COSTING: true,
  COSTING_TO_SALES: true,
  SALES_TO_CUSTOMER: true,
  CUSTOMER_APPROVED_TO_SALES: true,
  TO_REJECTED: true,
  COSTING_RETURNED_TO_TO: true,
  COSTING_TO_COSTING_APPROVAL: true,
  COSTING_APPROVAL_RETURNED: true,
  TO_ASSIGNED_TO_ENGINEER: true,
  TO_SUBMITTED_FOR_APPROVAL: true,
  TO_RETURNED_TO_ENGINEER: true,
};

/** Events whose record is not a quotation, request or order (they open their own page). */
const NO_RECORD_EVENTS = new Set(['C2_BATCH_PROMOTED', 'WORKFLOW_EMERGENCY_PUBLICATION']);

const VIP_CABLES = '/internal/technical-office/vip-cables/';

/** The path is a page the app routes for that portal (VIP Custom Cables pages are routed by WP-W). */
function assertRoutable(path: string, portal: 'internal' | 'customer', label: string) {
  const pathname = path.split('?')[0];
  if (portal === 'customer') {
    assert.ok(customerTabFromPath(pathname) !== null || customerInquiryIdFromPath(pathname) !== null, `${label}: ${path} is not a customer page`);
    return;
  }
  if (path.startsWith(VIP_CABLES)) return;
  assert.ok(internalTabFromPath(pathname) !== null, `${label}: ${path} is not an internal page`);
}

function assertOpensRecord(path: string | null, ids: string[], portal: 'internal' | 'customer', label: string) {
  assert.ok(path, `${label}: no page`);
  assert.ok(path!.startsWith(portal === 'customer' ? '/customer' : '/internal'), `${label}: ${path} is outside the ${portal} portal`);
  assert.ok(ids.some((id) => path!.includes(id)), `${label}: ${path} does not name the record (${ids.join(' or ')})`);
  assertRoutable(path!, portal, label);
}

describe('notification-type walk: custom cable and workflow hand-offs', () => {
  const ctx = {
    inquiryId: INQ,
    inquiryNumber: 'QUO26-00019',
    requestId: REQ,
    requestNumber: 'TCR-2026-000010',
    customerName: 'ELAND Cables',
    customerMasterId: 'cust-1',
    engineerUserId: 'eng-1',
    previousEngineerUserId: 'eng-0',
    salesOwnerUserIds: ['s1'],
    recipientUserIds: ['s1'],
  };

  for (const event of Object.keys(WORKFLOW_EVENTS) as WorkflowNotificationEvent[]) {
    if (event === 'CUSTOMER_APPROVED_TO_SALES') continue; // delivered by the custom cable service, not planned here; walked below as a stored row
    it(`${event}: the stored link and a link-less copy both open the record`, () => {
      const plan = planWorkflowNotification(event, ctx);
      const portal = plan.audience.kind === 'customer' ? 'customer' : 'internal';
      if (NO_RECORD_EVENTS.has(event)) {
        assertRoutable(plan.link, portal, event);
        return;
      }
      assertOpensRecord(plan.link, [INQ, REQ], portal, `${event} stored link`);
      const rebuilt = notificationRecordPath({ eventCode: event, entityType: plan.entityType, entityId: plan.entityId }, portal);
      assertOpensRecord(rebuilt, [INQ, REQ], portal, `${event} link-less`);
      if (plan.customerNotice) assertOpensRecord(plan.customerNotice.link, [INQ], 'customer', `${event} customer notice`);
    });
  }

  it('without a request id, Technical Office hand-offs open the inquiry build page (not the generic TO page)', () => {
    for (const event of ['CUSTOMER_TO_TO', 'COSTING_RETURNED_TO_TO', 'SALES_RETURNED_TO_TO', 'TO_SUBMITTED_FOR_APPROVAL'] as const) {
      const plan = planWorkflowNotification(event, { ...ctx, requestId: null });
      assert.equal(plan.link, `${VIP_CABLES}${INQ}`, event);
    }
  });

  it('Sales hand-offs open the quotation itself, never the Technical Office path tab', () => {
    for (const event of ['CUSTOMER_TO_SALES', 'COSTING_TO_SALES', 'VIP_AUTO_COSTED_TO_SALES', 'SALES_WON', 'CUSTOMER_CANCEL_REQUESTED'] as const) {
      const plan = planWorkflowNotification(event, ctx);
      assert.equal(plan.link, `/internal/quotations?inquiry=${INQ}`, event);
    }
  });
});

describe('notification-type walk: Technical Office path steps (QUOTATION_FLOW_*)', () => {
  const notice = (action: QuotationFlowNotice['action']): QuotationFlowNotice => ({
    action,
    inquiryId: INQ,
    inquiryNumber: 'QUO26-00019',
    versionNo: 2,
    customerName: 'ELAND Cables',
    actorUserId: 'actor',
    actorName: 'Actor',
    comment: '',
    answer: 'AVAILABLE',
    priority: 'NORMAL',
    marketRegion: null,
    salesUserId: 'sales-1',
    holderUserId: 'eng-1',
    previousHolderUserId: 'eng-1',
    targetUserId: 'eng-2',
    previousStage: 'COSTING',
  });

  for (const action of [...FLOW_ACTIONS, 'new_version' as const]) {
    it(`${action}: every recipient's link opens that quotation version in its own department`, () => {
      for (const r of planQuotationFlowNotice(notice(action))) {
        assertOpensRecord(r.link, [INQ], 'internal', `QUOTATION_FLOW_${action.toUpperCase()}`);
        assert.ok(!r.link.includes('tab=technical_path'), `${action}: Sales link opens the path tab`);
      }
      const code = `QUOTATION_FLOW_${action.toUpperCase()}`;
      assert.ok(notificationDepartment(code), `${code} has no department`);
      for (const roles of [['SALES_REPRESENTATIVE'], ['TECHNICAL_OFFICE_ENGINEER'], ['COSTING_USER'], ['PROCUREMENT_USER'], ['PLANNING_USER']]) {
        const rebuilt = notificationRecordPath({ eventCode: code, entityType: 'CommercialInquiry', entityId: INQ }, 'internal', roles);
        assertOpensRecord(rebuilt, [INQ], 'internal', `${code} link-less for ${roles[0]}`);
      }
    });
  }

  it('a link-less step opens the viewer department page of that version', () => {
    const code = 'QUOTATION_FLOW_RELEASE';
    const row = { eventCode: code, entityType: 'CommercialInquiry', entityId: INQ };
    assert.equal(notificationRecordPath(row, 'internal', ['TECHNICAL_OFFICE_MANAGER']), `/internal/technical-office/quotations/${INQ}`);
    assert.equal(notificationRecordPath(row, 'internal', ['COSTING_USER']), `/internal/costing?tab=quotation_box&inquiry=${INQ}`);
    assert.equal(notificationRecordPath(row, 'internal', ['PLANNING_USER']), `/internal/planning?inquiry=${INQ}`);
    assert.equal(notificationRecordPath(row, 'internal', ['SALES_MANAGER']), `/internal/quotations?inquiry=${INQ}`);
  });
});

describe('notification-type walk: every catalogued event code, stored without a link', () => {
  const entityFor = (code: string): { entityType: string; entityId: string } => {
    if (code.startsWith('ORDER_RELEASE') || code === 'AGREEMENT_RELEASED') return { entityType: 'EpcSalesOrder', entityId: SO };
    if (code === 'STAFF_TCR_REPLY') return { entityType: 'TechnicalOfficeRequest', entityId: REQ };
    return { entityType: 'CommercialInquiry', entityId: INQ };
  };

  for (const [code, department] of Object.entries(NOTIFICATION_EVENT_DEPARTMENT)) {
    it(`${code} (${department}) opens its record from the stored entity`, () => {
      const row = { eventCode: code, ...entityFor(code) };
      const portal = department === 'customer' ? 'customer' : 'internal';
      if (NO_RECORD_EVENTS.has(code)) {
        assertRoutable(notificationRecordPath(row, portal)!, portal, code);
        return;
      }
      assertOpensRecord(notificationRecordPath(row, portal), [row.entityId], portal, code);
      // and the click handler follows it (no stored link)
      const target = resolveNotificationTarget({ ...row, link: null }, portal);
      assert.equal(target.kind, 'path', code);
      if (target.kind === 'path') assertOpensRecord(target.path, [row.entityId], portal, `${code} click`);
    });
  }

  it('order hand-offs open the order: Order release for staff, the order on its Production tab for the customer', () => {
    assert.equal(notificationRecordPath({ eventCode: 'ORDER_RELEASE_PO_VALIDATED', entityType: 'EpcSalesOrder', entityId: SO }, 'internal'), `/internal/order-release?order=${SO}`);
    assert.equal(notificationRecordPath({ eventCode: 'ORDER_RELEASED_CUSTOMER', entityType: 'EpcSalesOrder', entityId: SO }, 'customer'), `/customer/sales-orders?order=${SO}&tab=prod`);
  });

  it('engineer hand-offs open the VIP build page; other Technical Office requests the request detail', () => {
    const req = (eventCode: string) => notificationRecordPath({ eventCode, entityType: 'TechnicalOfficeRequest', entityId: REQ }, 'internal');
    assert.equal(req('TO_ASSIGNED_TO_ENGINEER'), `${VIP_CABLES}request:${REQ}`);
    assert.equal(req('TO_RETURNED_TO_ENGINEER'), `${VIP_CABLES}request:${REQ}`);
    assert.equal(req('CUSTOMER_TO_TO'), `/internal/technical-office/requests/${REQ}`);
    assert.equal(req('TO_SUBMITTED_FOR_APPROVAL'), `/internal/technical-office/requests/${REQ}`);
  });

  it('a stored entity id is URL-encoded in the rebuilt page', () => {
    assert.equal(notificationRecordPath({ eventCode: 'SALES_ASSIGNED', entityType: 'CommercialInquiry', entityId: 'a b&c' }, 'internal'), '/internal/quotations?inquiry=a%20b%26c');
  });
});
