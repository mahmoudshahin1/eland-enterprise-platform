import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { DomainError } from '../platform/errors/domainError';
import { assertCanAccessInquiryOwnership } from './rbac';
import { notifyWorkflowTransition, type WorkflowNotificationDeps } from './workflowNotificationService';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { formatSequenceValue } from './numberSequenceService';
import { TCR_SEQUENCE_FORMAT } from './technicalOfficeRequestNumbering';
import { createTechnicalOfficeRequestRouter } from './technicalOfficeRequestRoutes';
import {
  MAX_OPEN_CABLE_REQUESTS,
  sendToTechnicalOffice,
  type CustomCableRequestDeps,
  type PersistRequestInput,
  type RequestInquiry,
  type TechnicalOfficeRequestInput,
} from './customCableRequestService';
import type { ConfiguratorSelections } from '../domain/cableConfigurator/cableConfiguratorFields';
import type { RequestActor } from './auth';

const customer: RequestActor = { id: 'u-cust', name: 'David Smith', email: 'david@eland.com', userType: 'customer', customerMasterIds: ['cust-1'] };
const otherCustomer: RequestActor = { id: 'u-other', name: 'Other Buyer', email: 'buyer@other.com', userType: 'customer', customerMasterIds: ['cust-9'] };
const sales: RequestActor = { id: 'u-sales', name: 'Eng. Mohamed Ahmed', userType: 'internal', role: 'SALES_MANAGER' };

const VALID: ConfiguratorSelections = {
  family: 'UGC Power Cable',
  voltageClass: 'MV',
  voltage: '6/10 kV',
  standard: 'IEC 60502-2',
  conductorMaterial: 'Copper (Cu)',
  conductorClass: 'Class 2 — Stranded',
  conductorSize: '120',
  cores: '1',
  coreColors: ['Black'],
  insulation: 'XLPE',
  outerSemiConductor: 'Extruded Cold Strippable (Easy-Strip)',
  screenType: 'Copper Wire',
  screenCSA: '16 mm²',
  armour: 'None',
  sheathing: 'MDPE',
};

const INPUT: TechnicalOfficeRequestInput = {
  selections: VALID,
  requesterName: 'David Smith',
  requesterEmail: 'david@eland.com',
  company: 'ELAND Cables',
  notes: 'Direct burial, 500 m drums',
};

const TEAM = [
  'mahmoud.mohamed@energyacables.com',
  'youssef.ali@energyacables.com',
  'e.maher@energyacables.com',
  'moataz.ibrahim@energyacables.com',
];

function makeWorld(over: { salesOwners?: string[]; matches?: number; open?: number; failPersist?: boolean; status?: string } = {}) {
  const inquiry: RequestInquiry = {
    id: 'inq-1',
    inquiryNumber: 'INQ-26-11-000023',
    status: over.status ?? 'DRAFT',
    customerName: 'ELAND Cables',
    customerId: 'cust-1',
    customerMasterId: 'cust-1',
  };
  // The "database": committed rows only. persist() stages writes and commits them all at the end, like $transaction.
  const db = { lines: [] as Array<Record<string, unknown>>, requests: [] as Array<Record<string, unknown>>, events: [] as Array<Record<string, unknown>> };
  const state = { notifications: [] as Array<Record<string, unknown>>, emails: [] as Array<Record<string, unknown>>, serial: 0, persisted: [] as PersistRequestInput[] };

  const workflowDeps: Partial<WorkflowNotificationDeps> = {
    getPrisma: (() => ({
      userRole: {
        findMany: async () => [
          { userId: 'to-eng', user: { email: 'to.engineer@energyacables.com' } },
          { userId: 'to-mgr', user: { email: 'to.manager@energyacables.com' } },
        ],
      },
      customerUser: { findMany: async () => [{ userAccountId: 'u-cust', userAccount: { email: 'david@eland.com' } }] },
    })) as never,
    createUserNotification: (async (input: Record<string, unknown>) => void state.notifications.push(input)) as never,
    enqueueEmail: (async (input: Record<string, unknown>) => void state.emails.push(input)) as never,
    teamEmails: (extra: string[]) => resolveNotificationEmailRecipients({}, extra),
  };

  const deps: CustomCableRequestDeps = {
    loadInquiry: async (id) => (id === inquiry.id ? { ...inquiry } : null),
    assertCanAccess: (actor, inq) => assertCanAccessInquiryOwnership(actor, inq.customerId, inq.customerMasterId),
    findCatalogMatches: async () =>
      Array.from({ length: over.matches ?? 0 }, (_, i) => ({ materialNumber: `1000${i}`, description: 'Cu/XLPE/CWS/MDPE 6/10 kV 1X120/16' })),
    countOpenRequests: async () => over.open ?? 0,
    allocateRequestNumber: async () => {
      state.serial += 1;
      return formatSequenceValue(TCR_SEQUENCE_FORMAT, 'TCR', state.serial, new Date('2026-11-25T10:00:00Z'));
    },
    persist: async (input) => {
      state.persisted.push(input);
      const staged = {
        line: { id: `line-${db.lines.length + 1}`, lineNumber: db.lines.length + 1, technicalOfficeRequestId: input.requestNumber },
        request: { id: `req-${db.requests.length + 1}`, requestNumber: input.requestNumber, customCableState: 'SUBMITTED_TO_TO' },
        event: { toCanonicalStatus: 'SUBMITTED' },
      };
      if (over.failPersist) throw new Error('transaction rolled back');
      db.lines.push(staged.line);
      db.requests.push(staged.request);
      db.events.push(staged.event);
      return { requestId: staged.request.id, requestNumber: input.requestNumber, lineId: staged.line.id, lineNumber: staged.line.lineNumber };
    },
    resolveOrgContext: async () => ({ processCode: 'STANDARD_WORKFLOW', teamId: 'team-1', salesOwnerUserIds: over.salesOwners ?? [] }),
    audit: async () => undefined,
    notify: (event, ctx) => notifyWorkflowTransition(event, ctx, workflowDeps),
  };
  return { db, state, deps };
}

async function rejects(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof DomainError, String(err));
    return err;
  }
  throw new Error('expected a rejection');
}

describe('Send to Technical Office — customCableRequestService', () => {
  it('invalid_returns422_withFieldErrors (size missing)', async () => {
    const { db, deps } = makeWorld();
    const { conductorSize: _size, ...withoutSize } = VALID;
    const err = await rejects(sendToTechnicalOffice(customer, 'inq-1', { ...INPUT, selections: withoutSize }, deps));
    assert.equal(err.code, 'VALIDATION_FAILED');
    assert.deepEqual(err.details?.fieldErrors, { conductorSize: 'Conductor Size (mm²) is required.' });
    assert.equal(db.requests.length, 0);
  });

  it('requester fields follow the legacy rules and limits', async () => {
    const { deps, state } = makeWorld();
    const err = await rejects(sendToTechnicalOffice(customer, 'inq-1', { ...INPUT, requesterName: '  ', requesterEmail: 'not-an-email', company: '' }, deps));
    assert.deepEqual(err.details?.fieldErrors, {
      requesterName: 'Requester Name is required.',
      requesterEmail: 'Requester Email must be a valid e-mail address.',
      company: 'Client / Company Name is required.',
    });
    await sendToTechnicalOffice(customer, 'inq-1', { ...INPUT, requesterName: 'x'.repeat(200), notes: 'n'.repeat(3000) }, deps);
    assert.equal(state.persisted[0].requester.name.length, 80);
    assert.equal(state.persisted[0].notes.length, 2000);
  });

  it('catalogMatch_withoutRequestAnyway_409', async () => {
    const { db, deps } = makeWorld({ matches: 2 });
    const err = await rejects(sendToTechnicalOffice(customer, 'inq-1', INPUT, deps));
    assert.equal(err.code, 'CONFLICT');
    assert.equal(err.details?.reason, 'CATALOG_MATCH_EXISTS');
    assert.equal(db.requests.length, 0);
    const anyway = await sendToTechnicalOffice(customer, 'inq-1', { ...INPUT, requestAnyway: true }, deps);
    assert.equal(anyway.requestNumber, 'TCR-2026-000001');
    assert.equal(db.requests.length, 1);
  });

  it(`more than ${MAX_OPEN_CABLE_REQUESTS} open requests is a 409`, async () => {
    const { deps } = makeWorld({ open: MAX_OPEN_CABLE_REQUESTS });
    const err = await rejects(sendToTechnicalOffice(customer, 'inq-1', INPUT, deps));
    assert.equal(err.details?.reason, 'TOO_MANY_OPEN_REQUESTS');
  });

  it('a submitted inquiry no longer takes new cable requests (409)', async () => {
    const { deps } = makeWorld({ status: 'SUBMITTED' });
    const err = await rejects(sendToTechnicalOffice(customer, 'inq-1', INPUT, deps));
    assert.equal(err.details?.reason, 'INVALID_STATE');
  });

  it('creates_lineAndRequestAtomically (a rolled-back transaction leaves nothing and notifies nobody)', async () => {
    const failing = makeWorld({ failPersist: true });
    await assert.rejects(sendToTechnicalOffice(customer, 'inq-1', INPUT, failing.deps), /transaction rolled back/);
    assert.deepEqual(failing.db, { lines: [], requests: [], events: [] });
    assert.equal(failing.state.notifications.length, 0);
    assert.equal(failing.state.emails.length, 0);

    const ok = makeWorld();
    const result = await sendToTechnicalOffice(customer, 'inq-1', INPUT, ok.deps);
    assert.equal(ok.db.lines.length, 1);
    assert.equal(ok.db.requests.length, 1);
    assert.equal(ok.db.lines[0].technicalOfficeRequestId, result.requestNumber);
    assert.equal(ok.state.persisted[0].construction, 'Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2');
  });

  it('tcrNumber_format (TCR-YYYY-NNNNNN from the sequence)', async () => {
    const { deps } = makeWorld();
    const first = await sendToTechnicalOffice(customer, 'inq-1', INPUT, deps);
    const second = await sendToTechnicalOffice(customer, 'inq-1', INPUT, deps);
    assert.match(first.requestNumber, /^TCR-\d{4}-\d{6}$/);
    assert.deepEqual([first.requestNumber, second.requestNumber], ['TCR-2026-000001', 'TCR-2026-000002']);
  });

  it('event1_userNotificationForTechnicalOffice', async () => {
    const { deps, state } = makeWorld();
    await sendToTechnicalOffice(customer, 'inq-1', INPUT, deps);
    assert.deepEqual(state.notifications.map((n) => n.userAccountId), ['to-eng', 'to-mgr']);
    assert.ok(state.notifications.every((n) => n.eventCode === 'CUSTOMER_TO_TO'));
    assert.equal(
      state.notifications[0].title,
      'TCR-2026-000001: new cable request from ELAND Cables — Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2'
    );
  });

  it('event1_emailsTheTechnicalOfficeMembersOnly (rc7: no fixed team list)', async () => {
    const { deps, state } = makeWorld();
    await sendToTechnicalOffice(customer, 'inq-1', INPUT, deps);
    assert.deepEqual(state.emails.map((e) => e.toAddress), ['to.engineer@energyacables.com', 'to.manager@energyacables.com']);
    const body = String(state.emails[0].bodyText);
    for (const line of [
      'Request ref: TCR-2026-000001',
      'Inquiry No.: INQ-26-11-000023 (line 1)',
      'Customer: ELAND Cables',
      'Requester: David Smith <david@eland.com>, ELAND Cables',
      '8. Conductor Size (mm²): 120',
      'Core colours: 1: Black',
      'Notes: Direct burial, 500 m drums',
      'Next step: review the design and create the Cable Master.',
    ]) {
      assert.ok(body.includes(line), `missing "${line}" in:\n${body}`);
    }
  });

  it('a notification failure never undoes the request', async () => {
    const { db, deps } = makeWorld();
    const result = await sendToTechnicalOffice(customer, 'inq-1', INPUT, { ...deps, notify: async () => Promise.reject(new Error('smtp down')) });
    assert.equal(db.requests.length, 1);
    assert.deepEqual(result.warnings, ['notification failed: smtp down']);
  });

  it('customerForeignInquiry_403', async () => {
    const { db, deps } = makeWorld();
    const err = await rejects(sendToTechnicalOffice(otherCustomer, 'inq-1', INPUT, deps));
    assert.equal(err.code, 'UNAUTHORIZED');
    assert.equal(db.requests.length, 0);
  });

  it('Sales may send on the customer\'s behalf', async () => {
    const { deps } = makeWorld();
    const result = await sendToTechnicalOffice(sales, 'inq-1', INPUT, deps);
    assert.equal(result.status, 'Submitted');
  });
});

describe('POST /api/inquiries/:id/technical-office-requests', () => {
  let server: Server;
  let base = '';
  const world = makeWorld();
  const actors: Record<string, RequestActor> = { customer, other: otherCustomer, sales };

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/inquiries',
      createTechnicalOfficeRequestRouter({
        resolveActor: async (a) => actors[String(a || '').replace('Bearer ', '')] ?? {},
        service: world.deps,
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/inquiries`;
  });
  after(() => void server.close());

  const post = (token: string | undefined, body: unknown, id = 'inq-1') =>
    fetch(`${base}/${id}/technical-office-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });

  it('401 / 403 / 404 / 422 / 201', async () => {
    assert.equal((await post(undefined, INPUT)).status, 401);
    assert.equal((await post('other', INPUT)).status, 403);
    assert.equal((await post('customer', INPUT, 'nope')).status, 404);
    const invalid = await post('customer', { ...INPUT, selections: { ...VALID, insulation: 'PVC' } });
    assert.equal(invalid.status, 422);
    const invalidBody = (await invalid.json()) as { details: { fieldErrors: Record<string, string> } };
    assert.match(invalidBody.details.fieldErrors.insulation, /PVC is not approved/);
    const created = await post('customer', INPUT);
    assert.equal(created.status, 201);
  });

  it('customerResponse_hasNoBomOrCostKeys', async () => {
    const created = await post('customer', INPUT);
    const body = (await created.json()) as { request: Record<string, unknown> };
    assert.deepEqual(Object.keys(body.request).sort(), ['construction', 'inquiryId', 'lineId', 'lineNumber', 'requestNumber', 'status', 'warnings']);
    const text = JSON.stringify(body).toLowerCase();
    for (const forbidden of ['bom', 'cost', 'margin', 'price', 'holder', 'rawmaterial']) {
      assert.equal(text.includes(forbidden), false, forbidden);
    }
  });
});

describe('Org snapshot and Sales owner copy at submission', () => {
  it('submission snapshots STANDARD and sends the Sales owner copy', async () => {
    const world = makeWorld({ salesOwners: ['s1'] });
    const calls: Array<{ event: string; ids?: readonly string[] | null }> = [];
    const original = world.deps.notify;
    world.deps.notify = async (event, ctx) => {
      calls.push({ event, ids: ctx.salesOwnerUserIds });
      return original(event, ctx);
    };
    await sendToTechnicalOffice(customer, 'inq-1', INPUT, world.deps);
    assert.equal(world.state.persisted[0].processCode, 'STANDARD_WORKFLOW');
    assert.equal(world.state.persisted[0].teamId, 'team-1');
    assert.deepEqual(calls.map((c) => c.event), ['CUSTOMER_TO_TO', 'CUSTOMER_TO_TO_SALES_OWNER']);
    assert.deepEqual(calls[1].ids, ['s1']);
  });
  it('no Sales owner means no second notification', async () => {
    const world = makeWorld();
    const events: string[] = [];
    const original = world.deps.notify;
    world.deps.notify = async (event, ctx) => {
      events.push(event);
      return original(event, ctx);
    };
    await sendToTechnicalOffice(customer, 'inq-1', INPUT, world.deps);
    assert.deepEqual(events, ['CUSTOMER_TO_TO']);
  });

  it('rc8: total length / drums / cutting — drums go to requestedQuantity, never km', async () => {
    const world = makeWorld();
    await sendToTechnicalOffice(customer, 'inq-1', { ...INPUT, totalLengthMeters: 15000 }, world.deps);
    await sendToTechnicalOffice(customer, 'inq-1', { ...INPUT, totalLengthMeters: 6000, drums: 3, cuttingLengthMeters: 2000 }, world.deps);
    const [a, b] = world.state.persisted;
    assert.deepEqual([a.totalLengthMeters, a.drums, a.cuttingLengthMeters], [15000, null, null]);
    assert.deepEqual([b.totalLengthMeters, b.drums, b.cuttingLengthMeters], [6000, 3, 2000]);
    const err = (await sendToTechnicalOffice(customer, 'inq-1', { ...INPUT, totalLengthMeters: 15000, drums: 15, cuttingLengthMeters: 2000 }, world.deps).catch((e) => e)) as Error;
    assert.match(err.message, /does not match the total length/);
    const half = (await sendToTechnicalOffice(customer, 'inq-1', { ...INPUT, totalLengthMeters: 1000, drums: 2 }, world.deps).catch((e) => e)) as Error;
    assert.match(half.message, /both the number of drums and the cutting length/);
  });
});
