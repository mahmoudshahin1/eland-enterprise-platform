import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COSTING_ROLE_CODES,
  SALES_ROLE_CODES,
  TECHNICAL_OFFICE_ROLE_CODES,
  distinctEmailAddresses,
  planWorkflowNotification,
  type WorkflowNotificationEvent,
} from './workflowNotificationPlan';

const ctx = {
  inquiryId: 'inq_1',
  inquiryNumber: 'INQ-26-11-000015',
  customerName: 'ELAND Cables',
  customerMasterId: 'cust-1',
  materialNumber: '10009999',
  lineNumber: 2,
  baseUrl: 'https://app.example.com/',
};

describe('planWorkflowNotification — every handoff targets exactly the receiving role', () => {
  const cases: Array<[WorkflowNotificationEvent, 'roles' | 'customer', readonly string[] | null, string]> = [
    // rc6: Sales links always focus the inquiry in the Sales workbench (the drawer opens on click).
    ['CUSTOMER_TO_SALES', 'roles', SALES_ROLE_CODES, '/internal/quotations?inquiry=inq_1'],
    ['CUSTOMER_TO_TO', 'roles', TECHNICAL_OFFICE_ROLE_CODES, '/internal/technical-office/vip-cables/inq_1'],
    ['TO_TO_COSTING', 'roles', COSTING_ROLE_CODES, '/internal/costing?inquiry=inq_1'],
    ['COSTING_TO_SALES', 'roles', SALES_ROLE_CODES, '/internal/quotations?inquiry=inq_1'],
    ['SALES_TO_CUSTOMER', 'customer', null, '/customer/inquiries/inq_1'],
    ['TO_REJECTED', 'customer', null, '/customer/inquiries/inq_1'],
    ['COSTING_RETURNED_TO_TO', 'roles', TECHNICAL_OFFICE_ROLE_CODES, '/internal/technical-office/vip-cables/inq_1'],
  ];

  for (const [event, kind, roles, link] of cases) {
    it(`${event} → ${kind === 'customer' ? 'customer users' : roles?.join(', ')}`, () => {
      const plan = planWorkflowNotification(event, { ...ctx, reason: 'BOM line missing' });
      assert.equal(plan.eventCode, event);
      assert.equal(plan.audience.kind, kind);
      if (plan.audience.kind === 'roles') assert.deepEqual([...plan.audience.roleCodes], [...(roles || [])]);
      else assert.equal(plan.audience.customerMasterId, 'cust-1');
      assert.equal(plan.link, link);
      assert.ok(plan.title.includes('INQ-26-11-000015'));
      // both channels carry the same facts
      assert.equal(plan.emailSubject, plan.title);
      assert.ok(plan.emailBody.includes(plan.message));
      assert.ok(plan.emailBody.includes(`Open: https://app.example.com${link}`), plan.emailBody);
    });
  }

  it('a customer is never told about another department\'s internals, costs or BOM', () => {
    for (const event of ['SALES_TO_CUSTOMER', 'TO_REJECTED'] as const) {
      const plan = planWorkflowNotification(event, { ...ctx, reason: 'Not manufacturable' });
      const text = `${plan.title} ${plan.message} ${plan.emailBody}`;
      for (const forbidden of [/\bcost(ing)?\b/i, /\bBOM\b/i, /margin/i, /Technical Office approved/i, /Costing/]) {
        assert.equal(forbidden.test(text), false, `${event}: ${forbidden}`);
      }
    }
  });

  it('rejection carries the reason to the customer; return carries it to the Technical Office', () => {
    assert.match(planWorkflowNotification('TO_REJECTED', { ...ctx, reason: 'Not manufacturable' }).message, /Reason: Not manufacturable/);
    assert.match(planWorkflowNotification('COSTING_RETURNED_TO_TO', { ...ctx, reason: 'BOM line missing' }).message, /Reason: BOM line missing/);
    assert.doesNotMatch(planWorkflowNotification('TO_REJECTED', ctx).message, /Reason:/);
  });

  it('works with a missing base URL (site-relative link) and missing optional context', () => {
    const plan = planWorkflowNotification('CUSTOMER_TO_SALES', { inquiryNumber: 'INQ-1' });
    assert.ok(plan.emailBody.includes('Open: /internal/quotations'));
    assert.equal(plan.message, 'A customer sent inquiry INQ-1 to Sales for review and offer.');
  });

  it('distinctEmailAddresses drops blanks and malformed values and de-duplicates case-insensitively', () => {
    assert.deepEqual(
      distinctEmailAddresses(['A@x.com', 'a@X.com ', '', null, undefined, 'not-an-email', 'b@y.org']),
      ['a@x.com', 'b@y.org']
    );
  });
});

describe('Sales Order hand-off events', () => {
  const orderCtx = {
    inquiryId: 'inq_1',
    inquiryNumber: 'INQ-26-11-000023',
    inquiryVersion: 1,
    customerName: 'ELAND Cables',
    customerMasterId: 'cust-1',
    quotationNumber: 'QUO26-00004',
    quotationVersion: 1,
    fulfillmentLabel: 'Direct Sales Order',
    grandTotalLabel: '351,978.19 USD',
    salesOrderNumber: 'SO26-00001',
  };

  it('Event A: customer accepted the quotation, Sales is asked to create the Sales Order', () => {
    const plan = planWorkflowNotification('CUSTOMER_ACCEPTED_TO_SALES', orderCtx);
    assert.deepEqual(plan.audience, { kind: 'roles', roleCodes: SALES_ROLE_CODES });
    assert.equal(plan.emailSubject, 'Quotation QUO26-00004 V1 accepted by ELAND Cables — ready for Sales Order');
    for (const line of [
      'Customer: ELAND Cables',
      'Inquiry No.: INQ-26-11-000023 (V1)',
      'Quotation: QUO26-00004 V1',
      'Fulfillment path: Direct Sales Order',
      'Grand total: 351,978.19 USD',
      'Next step: review and create the Sales Order.',
    ]) {
      assert.ok(plan.emailBody.includes(line), line);
    }
  });

  it('Event B: customer is told the Sales Order is confirmed, with no cost detail', () => {
    const plan = planWorkflowNotification('SALES_ORDER_CREATED', orderCtx);
    assert.deepEqual(plan.audience, { kind: 'customer', customerMasterId: 'cust-1' });
    assert.equal(plan.emailSubject, 'Sales Order SO26-00001 confirmed — INQ-26-11-000023');
    for (const line of ['Sales Order No.: SO26-00001', 'Quotation: QUO26-00004 V1', 'Inquiry No.: INQ-26-11-000023', 'Status: Confirmed', 'Grand total: 351,978.19 USD']) {
      assert.ok(plan.emailBody.includes(line), line);
    }
    assert.match(plan.emailBody, /Next step:/);
    assert.doesNotMatch(plan.emailBody, /cost|margin|BOM/i);
    assert.equal(plan.link, '/customer/inquiries/inq_1');
  });
});

describe('Event 1 / Event 2 — custom cable request wording (OneFlow cablereq.js)', () => {
  const tcr = {
    ...ctx,
    requestNumber: 'TCR-2026-000001',
    materialNumber: '10012345',
    constructionDescription: 'Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2',
  };

  it('event1_subjectNamesTcrCustomerAndConstruction', () => {
    const plan = planWorkflowNotification('CUSTOMER_TO_TO', { ...tcr, requesterLabel: 'David <d@eland.com>', specificationLines: ['1. Cable Family: UGC Power Cable'] });
    assert.equal(plan.emailSubject, 'TCR-2026-000001: new cable request from ELAND Cables — Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2');
    assert.deepEqual(plan.audience, { kind: 'roles', roleCodes: TECHNICAL_OFFICE_ROLE_CODES });
    assert.match(plan.emailBody, /Requested specification:\n1\. Cable Family: UGC Power Cable/);
    assert.match(plan.emailBody, /Next step: review the design and create the Cable Master\./);
  });

  it('event2_customerMessage_matchesOneFlowWording', () => {
    const plan = planWorkflowNotification('TO_TO_COSTING', tcr);
    assert.equal(plan.customerNotice?.message, 'Your cable TCR-2026-000001 is created as material 10012345 — you can calculate it now.');
    assert.equal(plan.customerNotice?.customerMasterId, 'cust-1');
    assert.equal(plan.customerNotice?.link, '/customer/inquiries/inq_1');
    assert.equal(plan.message, 'TCR-2026-000001 created as material 10012345 for ELAND Cables — Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2');
    assert.deepEqual(plan.audience, { kind: 'roles', roleCodes: COSTING_ROLE_CODES });
    const customerText = `${plan.customerNotice?.title} ${plan.customerNotice?.emailBody}`;
    for (const forbidden of [/\bBOM\b/i, /margin/i, /Costing/]) assert.equal(forbidden.test(customerText), false, String(forbidden));
  });
});

describe('Costing approval and Sales owner notices', () => {
  it('costingApprovalNoticeGoesToCostingManagersOnly', () => {
    const plan = planWorkflowNotification('COSTING_TO_COSTING_APPROVAL', { inquiryNumber: 'INQ26-00010' });
    assert.deepEqual(plan.audience, { kind: 'roles', roleCodes: ['COSTING_MANAGER'] });
    assert.equal(plan.customerNotice, undefined);
    assert.match(plan.title, /Costing approval required: INQ26-00010/);
  });
  it('TO_TO_COSTING no longer goes to every Sales role', () => {
    const plan = planWorkflowNotification('TO_TO_COSTING', { requestNumber: 'TCR-2026-000001', materialNumber: 'M1' });
    assert.deepEqual(plan.audience, { kind: 'roles', roleCodes: ['COSTING_USER', 'COSTING_MANAGER'] });
  });
  it('Sales owner copy is addressed to the linked users', () => {
    const plan = planWorkflowNotification('CUSTOMER_TO_TO_SALES_OWNER', { requestNumber: 'TCR-2026-000002', customerName: 'Acme', salesOwnerUserIds: ['s1', 's2'] });
    assert.deepEqual(plan.audience, { kind: 'users', userIds: ['s1', 's2'] });
    assert.match(plan.title, /TCR-2026-000002: Acme sent a custom cable request to Technical Office/);
  });
  it('returned costing notice goes to the Costing team with the reason', () => {
    const plan = planWorkflowNotification('COSTING_APPROVAL_RETURNED', { requestNumber: 'TCR-1', reason: 'Copper price outdated' });
    assert.deepEqual(plan.audience, { kind: 'roles', roleCodes: COSTING_ROLE_CODES });
    assert.match(plan.message, /Copper price outdated/);
  });
});

describe('Tech Lead and Technical Engineer handoffs', () => {
  it('assignment notifies only the assigned engineer', () => {
    const plan = planWorkflowNotification('TO_ASSIGNED_TO_ENGINEER', { requestNumber: 'TCR-2026-000003', customerName: 'Acme', engineerUserId: 'eng-1' });
    assert.deepEqual(plan.audience, { kind: 'users', userIds: ['eng-1'] });
    assert.equal(plan.link, '/internal/technical-office');
    assert.match(plan.title, /TCR-2026-000003 assigned to you/);
  });
  it('T8: reassignment notifies the displaced previous engineer without telling them it was assigned to them', () => {
    const plan = planWorkflowNotification('TO_REASSIGNED_FROM_ENGINEER', {
      requestNumber: 'TCR-2026-000003',
      customerName: 'Acme',
      engineerUserId: 'eng-2',
      previousEngineerUserId: 'eng-1',
    });
    assert.deepEqual(plan.audience, { kind: 'users', userIds: ['eng-1'] });
    assert.equal(plan.link, '/internal/technical-office');
    assert.match(plan.title, /TCR-2026-000003 reassigned to another engineer/);
    assert.match(plan.message, /reassigned from you/i);
  });
  it('submission for approval notifies the Tech Lead (Technical Office manager) only', () => {
    const plan = planWorkflowNotification('TO_SUBMITTED_FOR_APPROVAL', { requestNumber: 'TCR-2026-000003', materialNumber: 'M1' });
    assert.deepEqual(plan.audience, { kind: 'roles', roleCodes: ['TECHNICAL_OFFICE_MANAGER'] });
    assert.match(plan.title, /Cable awaiting approval: TCR-2026-000003/);
    assert.equal(plan.customerNotice, undefined);
  });
  it('return to engineer notifies that engineer with the reason', () => {
    const plan = planWorkflowNotification('TO_RETURNED_TO_ENGINEER', { requestNumber: 'TCR-2026-000003', reason: 'Fix the armour layer', engineerUserId: 'eng-1' });
    assert.deepEqual(plan.audience, { kind: 'users', userIds: ['eng-1'] });
    assert.match(plan.message, /Fix the armour layer/);
  });
  it('no engineer means no recipients (never falls back to a role)', () => {
    const plan = planWorkflowNotification('TO_RETURNED_TO_ENGINEER', { requestNumber: 'TCR-1' });
    assert.deepEqual(plan.audience, { kind: 'users', userIds: [] });
  });
});

describe('Notification deep links and stored entity', () => {
  const REQ = 'ckreq0000000000000000001';
  const base = { ...ctx, requestId: REQ, requestNumber: 'TCR-2026-000010', engineerUserId: 'eng-1', previousEngineerUserId: 'eng-0', salesOwnerUserIds: ['s1'] };
  const technicalOffice = `/internal/technical-office/requests/${REQ}`;
  const engineerBuild = `/internal/technical-office/vip-cables/request:${REQ}`;
  const costing = `/internal/costing?request=${REQ}`;
  // Sales opens the quotation itself (feedback item 5), not the Sales workbench request.
  const sales = '/internal/quotations?inquiry=inq_1';

  const expectations: Array<[WorkflowNotificationEvent, string, 'TechnicalOfficeRequest' | 'CommercialInquiry']> = [
    ['CUSTOMER_TO_TO', technicalOffice, 'TechnicalOfficeRequest'],
    ['TO_ASSIGNED_TO_ENGINEER', engineerBuild, 'TechnicalOfficeRequest'],
    ['TO_REASSIGNED_FROM_ENGINEER', technicalOffice, 'TechnicalOfficeRequest'],
    ['TO_SUBMITTED_FOR_APPROVAL', technicalOffice, 'TechnicalOfficeRequest'],
    ['TO_RETURNED_TO_ENGINEER', engineerBuild, 'TechnicalOfficeRequest'],
    ['COSTING_RETURNED_TO_TO', technicalOffice, 'TechnicalOfficeRequest'],
    ['TO_TO_COSTING', costing, 'TechnicalOfficeRequest'],
    ['COSTING_TO_COSTING_APPROVAL', costing, 'TechnicalOfficeRequest'],
    ['COSTING_APPROVAL_RETURNED', costing, 'TechnicalOfficeRequest'],
    ['COSTING_TO_SALES', sales, 'CommercialInquiry'],
    ['CUSTOMER_TO_TO_SALES_OWNER', sales, 'CommercialInquiry'],
  ];

  for (const [event, link, entityType] of expectations) {
    it(`${event} links to ${link.split('?')[0]} with the request id and stores ${entityType}`, () => {
      const plan = planWorkflowNotification(event, base);
      assert.equal(plan.link, link);
      assert.equal(plan.entityType, entityType);
      assert.equal(plan.entityId, entityType === 'TechnicalOfficeRequest' ? REQ : 'inq_1');
      // the e-mail carries the same destination as an absolute link
      assert.ok(plan.emailBody.includes(`Open: https://app.example.com${link}`), plan.emailBody);
    });
  }

  it('customer-facing recipients keep the customer inquiry path and the inquiry entity (never the request id)', () => {
    for (const event of ['SALES_TO_CUSTOMER', 'TO_REJECTED', 'SALES_ORDER_CREATED'] as const) {
      const plan = planWorkflowNotification(event, base);
      assert.equal(plan.link, '/customer/inquiries/inq_1', event);
      assert.equal(plan.entityType, 'CommercialInquiry', event);
      assert.equal(plan.entityId, 'inq_1', event);
      assert.ok(!plan.link.includes(REQ));
    }
    const notice = planWorkflowNotification('TO_TO_COSTING', { ...base, materialNumber: '10012345' }).customerNotice;
    assert.equal(notice?.link, '/customer/inquiries/inq_1');
  });

  it('without a request id the link opens the inquiry in that department and the entity is the inquiry', () => {
    const noRequest = { ...ctx, requestNumber: 'TCR-2026-000010' };
    for (const [event, landing] of [
      ['CUSTOMER_TO_TO', '/internal/technical-office/vip-cables/inq_1'],
      ['TO_TO_COSTING', '/internal/costing?inquiry=inq_1'],
      ['COSTING_TO_SALES', '/internal/quotations?inquiry=inq_1'],
      ['CUSTOMER_TO_SALES', '/internal/quotations?inquiry=inq_1'],
    ] as const) {
      const plan = planWorkflowNotification(event, noRequest);
      assert.equal(plan.link, landing, event);
      assert.equal(plan.entityType, 'CommercialInquiry', event);
      assert.equal(plan.entityId, 'inq_1', event);
    }
  });

  it('the request id is URL-encoded and a blank id counts as missing', () => {
    assert.equal(planWorkflowNotification('CUSTOMER_TO_TO', { ...ctx, requestId: 'a b&c' }).link, '/internal/technical-office/requests/a%20b%26c');
    assert.equal(planWorkflowNotification('CUSTOMER_TO_TO', { ...ctx, requestId: '  ' }).link, '/internal/technical-office/vip-cables/inq_1');
    assert.equal(planWorkflowNotification('CUSTOMER_TO_TO', { requestId: '  ' }).link, '/internal/technical-office');
  });
});

describe('VIP auto-costing notifications', () => {
  const withRequest = { ...ctx, requestId: 'req_9', requestNumber: 'TCR-2026-000009' };

  it('VIP_AUTO_COSTED_TO_SALES goes to the Sales manager and opens the quotation in Sales', () => {
    const plan = planWorkflowNotification('VIP_AUTO_COSTED_TO_SALES', withRequest);
    assert.equal(plan.audience.kind, 'roles');
    if (plan.audience.kind === 'roles') assert.deepEqual([...plan.audience.roleCodes], ['SALES_MANAGER']);
    assert.equal(plan.link, '/internal/quotations?inquiry=inq_1');
    assert.equal(planWorkflowNotification('VIP_AUTO_COSTED_TO_SALES', { requestId: 'req_9' }).link, '/internal/quotations?request=req_9');
  });

  it('VIP_AUTO_COST_FALLBACK goes to Costing with the reason, and a copy goes to the Tech Lead', () => {
    const costingPlan = planWorkflowNotification('VIP_AUTO_COST_FALLBACK', { ...withRequest, reason: 'Gate 2 Failed: no BOM' });
    assert.equal(costingPlan.audience.kind, 'roles');
    if (costingPlan.audience.kind === 'roles') assert.deepEqual([...costingPlan.audience.roleCodes], [...COSTING_ROLE_CODES]);
    assert.equal(costingPlan.link, '/internal/costing?request=req_9');
    assert.match(costingPlan.message, /Reason: Gate 2 Failed: no BOM/);
    const leadPlan = planWorkflowNotification('VIP_AUTO_COST_FALLBACK', { ...withRequest, reason: 'x', recipientGroup: 'tech_lead' });
    if (leadPlan.audience.kind === 'roles') assert.deepEqual([...leadPlan.audience.roleCodes], ['TECHNICAL_OFFICE_MANAGER']);
    assert.equal(leadPlan.link, '/internal/technical-office/requests/req_9');
  });
});

describe('Emergency workflow publication notifications', () => {
  it('addresses administrators and explains the retrospective approval gate', () => {
    const plan = planWorkflowNotification('WORKFLOW_EMERGENCY_PUBLICATION', {
      reason: 'Production outage requires immediate controlled publication.',
      workflowTemplateCode: 'STANDARD_INQUIRY_V1',
      workflowTemplateVersion: 4,
      baseUrl: 'https://app.example.com',
    });
    assert.deepEqual(plan.audience, { kind: 'roles', roleCodes: ['SYSTEM_ADMINISTRATOR'] });
    assert.equal(plan.link, '/internal/administration?tab=workflows');
    assert.match(plan.message, /retrospective approval/i);
    assert.match(plan.emailBody, /Production outage requires immediate controlled publication/);
  });
});

describe('T15 — C2 Import Center promotion notification', () => {
  it('C2_BATCH_PROMOTED targets TECHNICAL_OFFICE_ROLE_CODES and opens VIP Custom Cables, where Rematch reads the library', () => {
    const plan = planWorkflowNotification('C2_BATCH_PROMOTED', {
      batchNumber: 'IC-20261214-AABB',
      promotedRowCount: 42,
      baseUrl: 'https://app.example.com',
    });
    assert.deepEqual(plan.audience, { kind: 'roles', roleCodes: TECHNICAL_OFFICE_ROLE_CODES });
    assert.equal(plan.link, '/internal/technical-office/vip-cables');
    assert.match(plan.title, /IC-20261214-AABB/);
    assert.match(plan.message, /42 records promoted/);
    assert.match(plan.message, /Rematch/);
    assert.doesNotMatch(plan.message, /Design Workbench|Uploaded Cables/);
  });
});
