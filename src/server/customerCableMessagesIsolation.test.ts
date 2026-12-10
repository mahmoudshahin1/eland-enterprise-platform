import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { RequestActor } from './auth';
import {
  listCustomerCableRequests,
  listCustomerMessages,
  postCustomerMessage,
  type CableRequestRecord,
  type StoredThread,
} from './customerCableRequestService';
import { listStaffCustomerMessages, postStaffCustomerReply, type StaffCustomerMessageDeps } from './customerMessagesStaffService';
import { customerCableLifecycle, departmentLeaderTarget, NO_LIFECYCLE_FLAGS } from '../domain/customerCableLifecycle';
import type { WorkflowNotificationContext, WorkflowNotificationEvent } from '../domain/workflowNotificationPlan';
import { planWorkflowNotification } from '../domain/workflowNotificationPlan';

const SECRET_MARKERS = ['Returned to engineer: wrong insulation', 'BOM-COMPONENT-X', 'MARGIN-18', 'Engineer Ahmed Hassan', 'internal tech note'];

/** A DB row that carries every internal column the real table has; the customer DTOs must drop all of them. */
function dirtyRow(overrides: Partial<CableRequestRecord> = {}): CableRequestRecord {
  const row = {
    id: 'req-1',
    requestNumber: 'TCR-2026-000012',
    customCableState: 'COSTING_IN_PROGRESS',
    createdAt: new Date('2026-11-01T08:00:00Z'),
    customerId: 'cust-A',
    inquiry: {
      id: 'inq-1',
      inquiryNumber: 'INQ-26-11-000038',
      customerId: 'cust-A',
      customerMasterId: 'cust-A',
      customerName: 'Acme Cables',
      commercialMetadata: null,
    },
    inquiryLine: { lineNumber: 2, cableDescription: 'Cu / XLPE / PVC 1X120 mm2', requestedQuantity: '5', quantityUom: 'KM' },
    lastReason: 'Returned to engineer: wrong insulation',
    assignedTo: { fullName: 'Engineer Ahmed Hassan' },
    bom: [{ code: 'BOM-COMPONENT-X' }],
    costing: { margin: 'MARGIN-18', total: 1234 },
    ...overrides,
  };
  return row as unknown as CableRequestRecord;
}

const threads: StoredThread[] = [
  {
    visibility: 'CUSTOMER',
    messages: [
      { id: 'm1', authorRole: 'CUSTOMER', content: 'Any update?', createdAt: new Date('2026-11-02T09:00:00Z'), authorName: 'Jane Customer' },
      { id: 'm2', authorRole: 'COSTING_MANAGER', content: 'Pricing is in progress.', createdAt: new Date('2026-11-02T10:00:00Z'), authorName: 'Engineer Ahmed Hassan' },
    ],
  },
  {
    visibility: 'INTERNAL',
    messages: [{ id: 'm3', authorRole: 'TECHNICAL_OFFICE_MANAGER', content: 'internal tech note', createdAt: new Date('2026-11-02T11:00:00Z'), authorName: 'Tech Lead' }],
  },
];

interface Spy {
  notified: Array<{ event: WorkflowNotificationEvent; context: WorkflowNotificationContext }>;
  appended: Array<{ authorRole: string; content: string }>;
}

function makeDeps(rows: CableRequestRecord[], access?: Awaited<ReturnType<StaffCustomerMessageDeps['staffAccess']>>): { deps: StaffCustomerMessageDeps; spy: Spy } {
  const spy: Spy = { notified: [], appended: [] };
  const deps: StaffCustomerMessageDeps = {
    listRequestRows: async () => rows,
    findRequestRow: async (id) => rows.find((r) => r.id === id || r.requestNumber === id) ?? null,
    lifecycleFlags: async () => new Map(),
    threadSummaries: async () => new Map([['req-1', { messageCount: 2, lastMessageAt: new Date('2026-11-02T10:00:00Z') }]]),
    // Worst case: the repository hands back the INTERNAL thread too.
    listThreads: async () => threads,
    appendMessage: async ({ authorRole, content }) => {
      spy.appended.push({ authorRole, content });
      return { id: 'new', authorRole, authorName: 'Someone', content, createdAt: new Date('2026-11-03T08:00:00Z') };
    },
    findLeaders: async (department) => ({ userIds: [`leader-${department}`], roleCodes: [`ROLE-${department}`] }),
    notify: async (event, context) => {
      spy.notified.push({ event, context });
    },
    staffAccess: async () => access ?? { salesOwnerUserIds: [], isTeamManager: false, teamScopeAllows: false },
  };
  return { deps, spy };
}

const customerA: RequestActor = { id: 'user-a', userType: 'customer', customerId: 'cust-A', email: 'a@acme.test' };
const customerB: RequestActor = { id: 'user-b', userType: 'customer', customerId: 'cust-B', email: 'b@other.test' };

function assertNoSecrets(value: unknown) {
  const text = JSON.stringify(value);
  for (const marker of SECRET_MARKERS) assert.equal(text.includes(marker), false, `leaked: ${marker}`);
  for (const key of ['lastReason', 'assignedTo', 'bom', 'costing', 'margin', 'authorName', 'holderName']) {
    assert.equal(text.includes(`"${key}":`), false, `leaked key: ${key}`);
  }
}

describe('customer cable request isolation', () => {
  it('list DTO is a strict whitelist even when the row carries internal data', async () => {
    const { deps } = makeDeps([dirtyRow()]);
    const list = await listCustomerCableRequests(customerA, deps);
    assert.equal(list.length, 1);
    assert.equal(list[0].requestNumber, 'TCR-2026-000012');
    assert.equal(list[0].inquiryNumber, 'INQ-26-11-000038');
    assert.equal(list[0].lineNumber, 2);
    assert.equal(list[0].lifecycle.holderDepartment, 'COSTING');
    assertNoSecrets(list);
  });

  it('messages never include INTERNAL threads, internal notes or staff names', async () => {
    const { deps } = makeDeps([dirtyRow()]);
    const messages = await listCustomerMessages(customerA, 'req-1', deps);
    assert.deepEqual(messages.map((m) => m.id), ['m1', 'm2']);
    assert.equal(messages[0].senderLabel, 'You');
    assert.equal(messages[1].senderLabel, 'Costing');
    assertNoSecrets(messages);
  });

  it('a customer of another organization gets 404 on read and post', async () => {
    const { deps, spy } = makeDeps([dirtyRow()]);
    assert.deepEqual(await listCustomerCableRequests(customerB, deps), []);
    await assert.rejects(listCustomerMessages(customerB, 'req-1', deps), (e: Error & { code?: string }) => e.code === 'NOT_FOUND');
    await assert.rejects(postCustomerMessage(customerB, 'req-1', 'hello', deps), (e: Error & { code?: string }) => e.code === 'NOT_FOUND');
    assert.equal(spy.appended.length, 0);
    assert.equal(spy.notified.length, 0);
  });

  it('validates the message body (1..2000 trimmed chars)', async () => {
    const { deps } = makeDeps([dirtyRow()]);
    for (const bad of ['', '   ', undefined, 'x'.repeat(2001)]) {
      await assert.rejects(postCustomerMessage(customerA, 'req-1', bad, deps), (e: Error & { code?: string }) => e.code === 'VALIDATION_FAILED');
    }
    const ok = await postCustomerMessage(customerA, 'req-1', '  hello  ', deps);
    assert.equal(ok.body, 'hello');
    assert.equal(ok.from, 'customer');
  });

  it('posting notifies the leader of the current holder department with a short preview', async () => {
    const cases: Array<[string, string]> = [
      ['SUBMITTED_TO_TO', 'TECHNICAL_OFFICE'],
      ['RETURNED_TO_TO', 'TECHNICAL_OFFICE'],
      ['COSTING_IN_PROGRESS', 'COSTING'],
      ['COSTING_APPROVAL', 'COSTING'],
      ['SALES_READY', 'SALES'],
    ];
    for (const [state, department] of cases) {
      const { deps, spy } = makeDeps([dirtyRow({ customCableState: state })]);
      await postCustomerMessage(customerA, 'req-1', 'x'.repeat(500), deps);
      assert.equal(spy.notified.length, 1, state);
      assert.equal(spy.notified[0].event, 'CUSTOMER_TCR_MESSAGE');
      assert.deepEqual(spy.notified[0].context.leaderUserIds, [`leader-${department}`], state);
      assert.ok((spy.notified[0].context.messagePreview || '').length <= 140);
      const plan = planWorkflowNotification('CUSTOMER_TCR_MESSAGE', spy.notified[0].context);
      assert.deepEqual(plan.audience, { kind: 'users', userIds: [`leader-${department}`] });
      const expectedPath = { TECHNICAL_OFFICE: '/internal/technical-office?tab=custom_cables&request=req-1', COSTING: '/internal/costing?request=req-1', SALES: '/internal/quotations?request=req-1' }[department];
      assert.equal(plan.link, expectedPath, state);
    }
  });

  it('leader routing maps every holder department', () => {
    assert.deepEqual(departmentLeaderTarget('TECHNICAL_OFFICE'), { roleCodes: ['TECHNICAL_OFFICE_MANAGER'], orgDepartmentCode: 'TECHNICAL_OFFICE' });
    assert.deepEqual(departmentLeaderTarget('COSTING'), { roleCodes: ['COSTING_MANAGER'], orgDepartmentCode: 'COSTING' });
    assert.equal(departmentLeaderTarget('SALES').orgDepartmentCode, 'SALES');
    assert.equal(departmentLeaderTarget('SALES_ORDER').orgDepartmentCode, 'SALES');
    assert.equal(departmentLeaderTarget('CLOSED').orgDepartmentCode, 'TECHNICAL_OFFICE');
  });

  it('lifecycle stepper follows the holder and uses no internal wording', () => {
    const lc = (state: string, flags = NO_LIFECYCLE_FLAGS) => customerCableLifecycle(state, flags);
    assert.equal(lc('TO_IN_REVIEW').steps[0].status, 'current');
    assert.equal(lc('RETURNED_TO_TO').holderDepartment, 'TECHNICAL_OFFICE');
    assert.equal(lc('COSTING_APPROVAL').steps[1].label, 'Costing (approval)');
    assert.equal(lc('COSTING_IN_PROGRESS').steps[0].status, 'done');
    assert.equal(lc('REJECTED').steps[0].status, 'rejected');
    assert.equal(lc('SALES_READY').holderDepartment, 'SALES');
    assert.equal(lc('SALES_READY', { ...NO_LIFECYCLE_FLAGS, salesOrderExists: true }).holderDepartment, 'SALES_ORDER');
    for (const state of ['RETURNED_TO_TO', 'COSTING_APPROVAL', 'REJECTED', 'SALES_READY']) {
      assert.equal(/engineer|return/i.test(lc(state).customerLabel), false, state);
    }
  });

  it('staff: engineers get 404, leaders see only the CUSTOMER thread and replies notify the customer', async () => {
    const { deps, spy } = makeDeps([dirtyRow()]);
    const engineer: RequestActor = { id: 'eng-1', userType: 'internal', roles: ['TECHNICAL_OFFICE_ENGINEER'] };
    await assert.rejects(listStaffCustomerMessages(engineer, 'req-1', deps), (e: Error & { code?: string }) => e.code === 'NOT_FOUND');
    await assert.rejects(postStaffCustomerReply(engineer, 'req-1', 'hi', deps), (e: Error & { code?: string }) => e.code === 'NOT_FOUND');
    await assert.rejects(listStaffCustomerMessages(customerA, 'req-1', deps), (e: Error & { code?: string }) => e.code === 'UNAUTHORIZED');

    const manager: RequestActor = { id: 'mgr-1', userType: 'internal', roles: ['COSTING_MANAGER'], name: 'Costing Lead' };
    const list = await listStaffCustomerMessages(manager, 'req-1', deps);
    assert.deepEqual(list.map((m) => m.id), ['m1', 'm2']);
    assert.equal(JSON.stringify(list).includes('internal tech note'), false);

    const reply = await postStaffCustomerReply(manager, 'req-1', 'We are on it.', deps);
    assert.equal(reply.from, 'staff');
    assert.equal(spy.appended[0].authorRole, 'COSTING_MANAGER');
    assert.equal(spy.notified[0].event, 'STAFF_TCR_REPLY');
    const plan = planWorkflowNotification('STAFF_TCR_REPLY', spy.notified[0].context);
    assert.equal(plan.audience.kind, 'customer');
    assert.equal(plan.link, '/customer/cable-requests?request=req-1');
  });

  it('staff: a sales owner of the customer may reply even without a manager role', async () => {
    const { deps } = makeDeps([dirtyRow({ customCableState: 'SALES_READY' })], { salesOwnerUserIds: ['sales-1'], isTeamManager: false, teamScopeAllows: false });
    const owner: RequestActor = { id: 'sales-1', userType: 'internal', roles: ['SALES_REPRESENTATIVE'] };
    assert.equal((await listStaffCustomerMessages(owner, 'req-1', deps)).length, 2);
  });
});
