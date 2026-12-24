import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { notifySalesOwnersCopy, notifyWorkflowTransition, type WorkflowNotificationDeps } from './workflowNotificationService';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';

type Recorded = { notifications: Array<Record<string, unknown>>; emails: Array<Record<string, unknown>> };

function makeDeps(opts: {
  roleMembers?: Array<{ userId: string; email: string | null }>;
  customerUsers?: Array<{ userAccountId: string; email: string | null }>;
  users?: Array<{ id: string; email: string | null }>;
  failInApp?: boolean;
  failEmail?: boolean;
  noDb?: boolean;
}): { deps: Partial<WorkflowNotificationDeps>; rec: Recorded; queries: Array<Record<string, unknown>> } {
  const rec: Recorded = { notifications: [], emails: [] };
  const queries: Array<Record<string, unknown>> = [];
  const prisma = {
    userRole: {
      findMany: async (q: Record<string, unknown>) => {
        queries.push({ userRole: q });
        return (opts.roleMembers || []).map((m) => ({ userId: m.userId, user: { email: m.email } }));
      },
    },
    userAccount: {
      findMany: async (q: { where: { id: { in: string[] } } }) => {
        queries.push({ userAccount: q });
        return (opts.users || []).filter((u) => q.where.id.in.includes(u.id));
      },
    },
    customerUser: {
      findMany: async (q: Record<string, unknown>) => {
        queries.push({ customerUser: q });
        return (opts.customerUsers || []).map((m) => ({ userAccountId: m.userAccountId, userAccount: { email: m.email } }));
      },
    },
  };
  return {
    rec,
    queries,
    deps: {
      getPrisma: (() => (opts.noDb ? null : prisma)) as never,
      createUserNotification: (async (input: Record<string, unknown>) => {
        if (opts.failInApp) throw new Error('db down');
        rec.notifications.push(input);
        return {};
      }) as never,
      enqueueEmail: (async (input: Record<string, unknown>) => {
        if (opts.failEmail) throw new Error('smtp down');
        rec.emails.push(input);
        return {};
      }) as never,
      teamEmails: (extra: string[]) => resolveNotificationEmailRecipients({}, extra),
    },
  };
}

const ctx = { inquiryId: 'inq_1', inquiryNumber: 'INQ-26-11-000015', customerName: 'ELAND Cables', customerMasterId: 'cust-1' };

describe('notifyWorkflowTransition — in-app AND email on every handoff', () => {
  it('Customer → Sales: bell AND e-mail to every active Sales user only (rc7: no fixed team list)', async () => {
    const { deps, rec, queries } = makeDeps({
      roleMembers: [
        { userId: 'u1', email: 'rep@energya.com' },
        { userId: 'u2', email: 'mgr@energya.com' },
        { userId: 'u1', email: 'REP@energya.com' },
      ],
    });
    const result = await notifyWorkflowTransition('CUSTOMER_TO_SALES', ctx, deps);
    assert.equal(result.inAppCreated, 2);
    assert.equal(result.emailsQueued, 2);
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(rec.notifications.map((n) => n.userAccountId), ['u1', 'u2']);
    assert.ok(rec.notifications.every((n) => n.eventCode === 'CUSTOMER_TO_SALES' && n.entityType === 'CommercialInquiry' && n.entityId === 'inq_1'));
    assert.deepEqual(rec.emails.map((e) => e.toAddress), ['rep@energya.com', 'mgr@energya.com']);
    assert.ok(rec.emails.every((e) => e.eventCode === 'CUSTOMER_TO_SALES' && /INQ-26-11-000015/.test(String(e.subject))));
    const roleQuery = JSON.stringify(queries[0]);
    assert.match(roleQuery, /SALES_REPRESENTATIVE/);
    assert.match(roleQuery, /SALES_MANAGER/);
    assert.match(roleQuery, /isActive/);
  });

  it('Sales → Customer: only the customer\'s own active users are notified (isolation by customer master)', async () => {
    const { deps, rec, queries } = makeDeps({
      customerUsers: [{ userAccountId: 'c1', email: 'david@eland.com' }],
      roleMembers: [{ userId: 'sales-user', email: 'sales@energya.com' }],
    });
    const result = await notifyWorkflowTransition('SALES_TO_CUSTOMER', ctx, deps);
    assert.equal(result.inAppCreated, 1);
    assert.deepEqual(rec.notifications.map((n) => n.userAccountId), ['c1']);
    assert.deepEqual(rec.emails.map((e) => e.toAddress), ['david@eland.com']);
    assert.equal(queries.length, 1);
    assert.match(JSON.stringify(queries[0]), /"customerId":"cust-1"/);
  });

  it('a failing email provider never throws and does not remove the in-app notification', async () => {
    const { deps, rec } = makeDeps({ roleMembers: [{ userId: 'u1', email: 'a@x.com' }], failEmail: true });
    const result = await notifyWorkflowTransition('TO_TO_COSTING', ctx, deps);
    assert.equal(result.inAppCreated, 1);
    assert.equal(rec.notifications.length, 1);
    assert.equal(result.emailsQueued, 0);
    assert.ok(result.warnings.some((w) => /email to a@x\.com failed: smtp down/.test(w)));
  });

  it('a failing in-app store never throws and does not stop the email', async () => {
    const { deps, rec } = makeDeps({ roleMembers: [{ userId: 'u1', email: 'a@x.com' }], failInApp: true });
    const result = await notifyWorkflowTransition('COSTING_TO_SALES', ctx, deps);
    assert.equal(result.inAppCreated, 0);
    assert.equal(rec.emails.length, 1);
    assert.ok(result.warnings.some((w) => /in-app failed: db down/.test(w)));
  });

  it('a role with no active member gets a role-addressed bell entry and no e-mail goes to anyone else', async () => {
    const { deps, rec } = makeDeps({ roleMembers: [] });
    const result = await notifyWorkflowTransition('CUSTOMER_TO_TO', ctx, deps);
    assert.deepEqual(rec.notifications.map((n) => n.roleCode), ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER']);
    assert.equal(result.inAppCreated, 2);
    assert.deepEqual(rec.emails.map((e) => e.toAddress), []);
  });

  it('a customer without an e-mail still gets the bell; nobody else is e-mailed', async () => {
    const { deps, rec } = makeDeps({ customerUsers: [{ userAccountId: 'c1', email: null }] });
    const result = await notifyWorkflowTransition('TO_REJECTED', { ...ctx, reason: 'Not manufacturable' }, deps);
    assert.equal(rec.notifications.length, 1);
    assert.deepEqual(rec.emails.map((e) => e.toAddress), []);
    assert.ok(result.warnings.includes('no email recipient resolved'));
  });

  it('without a database the in-app entries are still attempted; with nobody resolved no e-mail is sent', async () => {
    const { deps } = makeDeps({ noDb: true });
    const result = await notifyWorkflowTransition('CUSTOMER_TO_SALES', ctx, deps);
    assert.equal(result.inAppCreated, 2); // role-addressed entries are attempted through the (faked) store
    assert.equal(result.emailsQueued, 0);
  });
});

describe('Event 2 — cable created: Costing + Sales and the customer, each in their own words', () => {
  it('event2_inAppToCostingAndCustomer_emailToCostingMembersAndCustomerOnly', async () => {
    const { deps, rec } = makeDeps({
      roleMembers: [{ userId: 'cost-1', email: 'cost@energya.com' }],
      customerUsers: [{ userAccountId: 'c1', email: 'david@eland.com' }],
    });
    const result = await notifyWorkflowTransition(
      'TO_TO_COSTING',
      { ...ctx, requestNumber: 'TCR-2026-000001', materialNumber: '10012345', constructionDescription: 'Cu / XLPE / PVC 0.6/1 kV 4X185 mm2' },
      deps
    );
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(rec.notifications.map((n) => n.userAccountId), ['cost-1', 'c1']);
    assert.equal(rec.notifications[1].message, 'Your cable TCR-2026-000001 is created as material 10012345 — you can calculate it now.');
    assert.equal(rec.notifications[0].message, 'TCR-2026-000001 created as material 10012345 for ELAND Cables — Cu / XLPE / PVC 0.6/1 kV 4X185 mm2');
    assert.deepEqual(rec.emails.map((e) => e.toAddress), ['cost@energya.com', 'david@eland.com']);
    assert.match(String(rec.emails[1].subject), /^Your cable TCR-2026-000001 is created/);
    assert.match(String(rec.emails[0].subject), /^TCR-2026-000001 created as material 10012345 for ELAND Cables/);
  });
});

describe('Sales owner information copy', () => {
  it('users audience with no ids sends nothing and never falls back to a role', async () => {
    const { deps, rec } = makeDeps({});
    const r = await notifyWorkflowTransition('CUSTOMER_TO_TO_SALES_OWNER', { salesOwnerUserIds: [] }, deps);
    assert.equal(r.inAppCreated, 0);
    assert.equal(rec.notifications.length, 0);
  });
  it('copy reaches only the linked Sales owners', async () => {
    const { deps, rec } = makeDeps({ users: [{ id: 's1', email: 's1@energya.com' }, { id: 's2', email: null }] });
    const r = await notifySalesOwnersCopy('CUSTOMER_TO_TO_SALES_OWNER', { requestNumber: 'TCR-1', customerName: 'Acme', salesOwnerUserIds: ['s1', 's2'] }, deps);
    assert.equal(r.inAppCreated, 2);
    assert.deepEqual(rec.notifications.map((n) => n.userAccountId), ['s1', 's2']);
    assert.ok(rec.emails.some((e) => e.toAddress === 's1@energya.com'));
  });
  it('copy is a no-op without Sales owners', async () => {
    const { deps, rec } = makeDeps({});
    const r = await notifySalesOwnersCopy('TO_TO_COSTING', { salesOwnerUserIds: [] }, deps);
    assert.equal(r.inAppCreated + r.emailsQueued, 0);
    assert.equal(rec.notifications.length, 0);
  });
});

describe('Deep link and entity persisted on every in-app row', () => {
  const REQ = 'ckreq0000000000000000001';
  const tcr = { ...ctx, requestId: REQ, requestNumber: 'TCR-2026-000010', constructionDescription: 'Cu / XLPE 1X120 mm2' };

  it('Technical Office rows (role fan-out) store the request link and the request entity', async () => {
    const { deps, rec } = makeDeps({ roleMembers: [{ userId: 'tl1', email: 'tl@energya.com' }, { userId: 'eng1', email: 'eng@energya.com' }] });
    await notifyWorkflowTransition('CUSTOMER_TO_TO', tcr, deps);
    assert.equal(rec.notifications.length, 2);
    for (const row of rec.notifications) {
      assert.equal(row.link, `/internal/technical-office/requests/${REQ}`);
      assert.equal(row.entityType, 'TechnicalOfficeRequest');
      assert.equal(row.entityId, REQ);
    }
  });

  it('role-addressed rows (no active member yet) carry the link too', async () => {
    const { deps, rec } = makeDeps({ roleMembers: [] });
    await notifyWorkflowTransition('TO_SUBMITTED_FOR_APPROVAL', tcr, deps);
    assert.deepEqual(rec.notifications.map((n) => n.roleCode), ['TECHNICAL_OFFICE_MANAGER']);
    assert.equal(rec.notifications[0].link, `/internal/technical-office/requests/${REQ}`);
    assert.equal(rec.notifications[0].entityType, 'TechnicalOfficeRequest');
  });

  it('Costing rows link to the Costing queue; the customer copy keeps the inquiry path and entity', async () => {
    const { deps, rec } = makeDeps({
      roleMembers: [{ userId: 'cost-1', email: 'cost@energya.com' }],
      customerUsers: [{ userAccountId: 'c1', email: 'david@eland.com' }],
    });
    const result = await notifyWorkflowTransition('TO_TO_COSTING', { ...tcr, materialNumber: '10012345' }, deps);
    assert.deepEqual(result.warnings, []);
    const [costingRow, customerRow] = rec.notifications;
    assert.equal(costingRow.userAccountId, 'cost-1');
    assert.equal(costingRow.link, `/internal/costing?request=${REQ}`);
    assert.equal(costingRow.entityType, 'TechnicalOfficeRequest');
    assert.equal(costingRow.entityId, REQ);
    assert.equal(customerRow.userAccountId, 'c1');
    assert.equal(customerRow.link, '/customer/inquiries/inq_1');
    assert.equal(customerRow.entityType, 'CommercialInquiry');
    assert.equal(customerRow.entityId, 'inq_1');
  });

  it('customer-audience events keep the inquiry entity and the customer link', async () => {
    const { deps, rec } = makeDeps({ customerUsers: [{ userAccountId: 'c1', email: 'david@eland.com' }] });
    await notifyWorkflowTransition('TO_REJECTED', { ...tcr, reason: 'Not manufacturable' }, deps);
    assert.equal(rec.notifications[0].link, '/customer/inquiries/inq_1');
    assert.equal(rec.notifications[0].entityType, 'CommercialInquiry');
    assert.equal(rec.notifications[0].entityId, 'inq_1');
  });

  it('inquiry-level events (no request) open the quotation in Sales and keep the inquiry entity', async () => {
    const { deps, rec } = makeDeps({ roleMembers: [{ userId: 'u1', email: 'rep@energya.com' }] });
    await notifyWorkflowTransition('CUSTOMER_TO_SALES', ctx, deps);
    assert.equal(rec.notifications[0].link, '/internal/quotations?inquiry=inq_1');
    assert.equal(rec.notifications[0].entityType, 'CommercialInquiry');
    assert.equal(rec.notifications[0].entityId, 'inq_1');
  });

  it('Sales owner copy: rows keep the inquiry entity and open the quotation', async () => {
    const { deps, rec } = makeDeps({ users: [{ id: 's1', email: 's1@energya.com' }] });
    await notifySalesOwnersCopy('CUSTOMER_TO_TO_SALES_OWNER', { ...tcr, salesOwnerUserIds: ['s1'] }, deps);
    assert.equal(rec.notifications[0].link, '/internal/quotations?inquiry=inq_1');
    assert.equal(rec.notifications[0].entityType, 'CommercialInquiry');
    assert.equal(rec.notifications[0].entityId, 'inq_1');
  });

  it('the e-mail keeps the inquiry entity (outbox is searched by inquiry) and the absolute Open link', async () => {
    const { deps, rec } = makeDeps({ roleMembers: [{ userId: 'tl1', email: 'tl@energya.com' }] });
    await notifyWorkflowTransition('CUSTOMER_TO_TO', { ...tcr, baseUrl: 'https://app.example.com' }, deps);
    assert.ok(rec.emails.every((e) => e.entityType === 'CommercialInquiry' && e.entityId === 'inq_1'));
    assert.ok(String(rec.emails[0].bodyText).includes(`Open: https://app.example.com/internal/technical-office/requests/${REQ}`));
  });
});

/**
 * Owner decision (18 Dec, D3): the customer is never told when an engineer is assigned or reassigned, even when an
 * administrator configured a notification rule addressed to the customer for those events.
 */
describe('engineer assignment never reaches the customer (D3)', () => {
  function withRules(rules: Array<Record<string, unknown>>) {
    const made = makeDeps({
      customerUsers: [{ userAccountId: 'c1', email: 'buyer@eland.com' }],
      users: [
        { id: 'eng-1', email: 'eng1@energya.com' },
        { id: 'eng-0', email: 'eng0@energya.com' },
      ],
      roleMembers: [{ userId: 'tl-1', email: 'lead@energya.com' }],
    });
    const getPrisma = made.deps.getPrisma as unknown as () => Record<string, unknown>;
    const prisma = getPrisma();
    made.deps.getPrisma = (() => ({
      ...prisma,
      notificationRule: {
        findMany: async (q: { where: { eventCode: string } }) => rules.filter((r) => r.eventCode === q.where.eventCode),
      },
    })) as never;
    return made;
  }
  const rule = (eventCode: string, recipientType: string, recipientValue = '') => ({
    code: `R-${eventCode}-${recipientType}`,
    eventCode,
    recipientType,
    recipientValue,
    active: true,
    status: 'ACTIVE',
  });
  const assignCtx = { ...ctx, requestNumber: 'TCR-2026-000003', engineerUserId: 'eng-1', previousEngineerUserId: 'eng-0' };

  for (const event of ['TO_ASSIGNED_TO_ENGINEER', 'TO_REASSIGNED_FROM_ENGINEER'] as const) {
    it(`${event}: a rule addressed to the customer is ignored; only the engineer hears`, async () => {
      const { deps, rec, queries } = withRules([rule(event, 'CUSTOMER'), rule(event, 'customer_users')]);
      const result = await notifyWorkflowTransition(event, assignCtx, deps);
      const engineer = event === 'TO_ASSIGNED_TO_ENGINEER' ? 'eng-1' : 'eng-0';
      assert.deepEqual(rec.notifications.map((n) => n.userAccountId), [engineer]);
      assert.deepEqual(rec.emails.map((e) => e.toAddress), [`${engineer.replace('-', '')}@energya.com`]);
      assert.ok(!queries.some((q) => 'customerUser' in q), 'the customer users are never looked up');
      assert.equal(result.inAppCreated, 1);
    });

    it(`${event}: a rule for staff still applies, and a mixed rule set still leaves the customer out`, async () => {
      const { deps, rec, queries } = withRules([rule(event, 'CUSTOMER'), rule(event, 'ROLE', 'TECHNICAL_OFFICE_MANAGER')]);
      await notifyWorkflowTransition(event, assignCtx, deps);
      assert.deepEqual(rec.notifications.map((n) => n.userAccountId), ['tl-1']);
      assert.deepEqual(rec.emails.map((e) => e.toAddress), ['lead@energya.com']);
      assert.ok(!queries.some((q) => 'customerUser' in q));
    });
  }

  it('other events keep their customer rules (Sales → Customer)', async () => {
    const { deps, rec } = withRules([rule('TO_REJECTED', 'CUSTOMER')]);
    await notifyWorkflowTransition('TO_REJECTED', assignCtx, deps);
    assert.deepEqual(rec.notifications.map((n) => n.userAccountId), ['c1']);
  });
});
