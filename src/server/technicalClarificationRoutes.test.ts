import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { RequestActor } from './auth';
import { createTechnicalClarificationRouter, type TechnicalClarificationRouteDeps } from './technicalClarificationRoutes';
import { DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES } from './customerPortalPermissions';
import {
  CLARIFICATION_THREAD_STATUSES,
  customerPortalPermissionDenial,
  messageAuthorRole,
  parseThreadStatus,
  staffPermissionDenial,
  threadAccessDenial,
} from './technicalClarificationAccess';

/**
 * Q1: authentication, authorization, ownership and company binding of the customer clarification threads
 * (/api/commercial/clarifications). Real router, mocked Prisma; runs without a database.
 */

const VIEW = 'COMMERCIAL:INQUIRY:VIEW';
const UPDATE = 'COMMERCIAL:INQUIRY:UPDATE';

const customerActor = (key: 'a' | 'b'): RequestActor => ({
  id: `u-cust-${key}`,
  email: `buyer-${key}@test.local`,
  userType: 'customer',
  customerScopeStatus: 'resolved',
  customerId: `m-${key}`,
  customerCode: `C-${key.toUpperCase()}`,
  customerMasterIds: [`m-${key}`],
  customerScopeKeys: [`u-cust-${key}`, `buyer-${key}@test.local`, `m-${key}`, `C-${key.toUpperCase()}`],
});

const actors: Record<string, RequestActor> = {
  anonymous: {},
  // A token that names an e-mail but no account id is not a signed-in user here.
  emailOnly: { email: 'ghost@test.local', userType: 'internal' },
  sales: { id: 'u-sales', email: 'sales@test.local', userType: 'internal', role: 'SALES_REPRESENTATIVE', roles: ['SALES_REPRESENTATIVE'], permissionCodes: [VIEW, UPDATE] },
  financeViewer: { id: 'u-fin', email: 'fin@test.local', userType: 'internal', role: 'FINANCE_MANAGER', roles: ['FINANCE_MANAGER'], permissionCodes: [VIEW] },
  planning: { id: 'u-plan', email: 'plan@test.local', userType: 'internal', role: 'PLANNING_USER', roles: ['PLANNING_USER'], permissionCodes: ['REPORT:DASHBOARD:VIEW'] },
  // A hydrated account with no permission at all (no role) is refused, not let through.
  noPermissions: { id: 'u-none', email: 'none@test.local', userType: 'internal', roles: [], permissionCodes: [], permissions: {} },
  toEngineer: { id: 'u-eng', email: 'eng@test.local', userType: 'internal', role: 'TECHNICAL_OFFICE_ENGINEER', roles: ['TECHNICAL_OFFICE_ENGINEER'], permissionCodes: [VIEW, UPDATE] },
  custA: customerActor('a'),
  custB: customerActor('b'),
  // Same company as custA, but the company owner narrowed the portal permissions.
  custCatalogOnly: { ...customerActor('a'), id: 'u-cust-catalog', email: 'catalog@test.local' },
  custReadOnly: { ...customerActor('a'), id: 'u-cust-readonly', email: 'readonly@test.local' },
};

/** Customer portal permissions by account id (the default set unless narrowed). */
const portalPermissions: Record<string, string[]> = {
  'u-cust-catalog': ['CUSTOMER_PORTAL:CATALOG:VIEW'],
  'u-cust-readonly': ['CUSTOMER_PORTAL:CATALOG:VIEW', 'CUSTOMER_PORTAL:INQUIRY:VIEW', 'CUSTOMER_PORTAL:QUOTATION:VIEW'],
};

type ThreadRow = {
  id: string;
  visibility: string;
  customerId: string;
  inquiryId: string | null;
  quotationId?: string | null;
  technicalOfficeRequestId: string | null;
  status: string;
  topic: string;
};

const inquiries: Record<string, { id: string; customerId: string; customerMasterId: string | null }> = {
  'inq-a': { id: 'inq-a', customerId: 'C-A', customerMasterId: 'm-a' },
  'inq-b': { id: 'inq-b', customerId: 'C-B', customerMasterId: 'm-b' },
  'inq-nomaster': { id: 'inq-nomaster', customerId: 'LEGACY-CUSTOMER', customerMasterId: null },
};
const lines: Record<string, { id: string; inquiryId: string }> = {
  'line-a': { id: 'line-a', inquiryId: 'inq-a' },
  'line-b': { id: 'line-b', inquiryId: 'inq-b' },
};
const quotations: Record<string, { id: string; inquiryId: string }> = {
  'q-a': { id: 'q-a', inquiryId: 'inq-a' },
  'q-b': { id: 'q-b', inquiryId: 'inq-b' },
};
const customers = new Set(['m-a', 'm-b']);

function seedThreads(): Record<string, ThreadRow> {
  const t = (id: string, over: Partial<ThreadRow>): ThreadRow => ({
    id,
    visibility: 'CUSTOMER',
    customerId: 'm-a',
    inquiryId: null,
    technicalOfficeRequestId: null,
    status: 'OPEN',
    topic: `Topic ${id}`,
    ...over,
  });
  return {
    't-a': t('t-a', { inquiryId: 'inq-a' }),
    't-b': t('t-b', { customerId: 'm-b', inquiryId: 'inq-b' }),
    // Internal ticket comments / quotation chat: never served by this router.
    't-internal': t('t-internal', { visibility: 'INTERNAL', inquiryId: 'inq-a' }),
    // A custom cable request's customer conversation: served by the request pages only.
    't-tcr': t('t-tcr', { inquiryId: 'inq-a', technicalOfficeRequestId: 'r-1' }),
    // An older row whose company is A but whose inquiry belongs to B.
    't-legacy': t('t-legacy', { customerId: 'm-a', inquiryId: 'inq-b' }),
  };
}

describe('clarification threads: authentication, authorization, ownership and company binding (Q1)', () => {
  type Call = { op: string; args: any };
  const calls: Call[] = [];
  let threads: Record<string, ThreadRow> = seedThreads();
  // The Sales scope is a dependency of the router; the default here is inside the scope.
  const scopeStub = {
    inScope: true,
    needsScope: (actor: RequestActor) => actor.userType !== 'customer',
    denialForInquiry: async () => (scopeStub.inScope ? null : { status: 403 as const, code: 'FORBIDDEN' as const, error: 'This quotation belongs to another Sales owner or region.' }),
    threadWhere: async () => (scopeStub.inScope ? null : { createdByUserId: 'u-not-this-user' }),
  };

  const withInquiry = (row: ThreadRow, args: any) =>
    args?.include?.inquiry ? { ...row, inquiry: row.inquiryId ? inquiries[row.inquiryId] ?? null : null } : { ...row };

  const matches = (row: ThreadRow, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) => (row as Record<string, unknown>)[key] === value);

  const prismaMock = {
    technicalClarificationThread: {
      findMany: async (args: any) => {
        calls.push({ op: 'thread.findMany', args });
        return Object.values(threads)
          .filter((row) => matches(row, args.where))
          .map((row) => ({ ...withInquiry(row, args), messages: [], createdByUser: { id: 'u-staff', fullName: 'Staff' } }));
      },
      findUnique: async (args: any) => {
        calls.push({ op: 'thread.findUnique', args });
        const row = threads[args.where.id];
        return row ? withInquiry(row, args) : null;
      },
      create: async (args: any) => {
        calls.push({ op: 'thread.create', args });
        return { id: 't-new', ...args.data, messages: [] };
      },
      update: async (args: any) => {
        calls.push({ op: 'thread.update', args });
        const row = threads[args.where.id];
        if (args.data.status) row.status = args.data.status;
        return { ...row, messages: [] };
      },
    },
    technicalClarificationMessage: {
      create: async (args: any) => {
        calls.push({ op: 'message.create', args });
        return { id: 'msg-new', ...args.data };
      },
    },
    commercialInquiry: { findUnique: async (args: any) => inquiries[args.where.id] ?? null },
    commercialInquiryLine: { findUnique: async (args: any) => lines[args.where.id] ?? null },
    commercialQuotation: { findUnique: async (args: any) => quotations[args.where.id] ?? null },
    customer: {
      findMany: async (args: any) => (args.where.id.in as string[]).filter((id) => customers.has(id)).map((id) => ({ id })),
    },
  };

  let server: Server;
  let base = '';

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/commercial/clarifications',
      createTechnicalClarificationRouter({
        resolveActor: async (authorization) => actors[String(authorization || '').replace('Bearer ', '')] ?? {},
        getPrisma: () => prismaMock as unknown as ReturnType<TechnicalClarificationRouteDeps['getPrisma']>,
        customerPortalPermissions: async (actor) =>
          actor.userType === 'customer' ? portalPermissions[actor.id ?? ''] ?? [...DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES] : [],
        // These tests mock the database; the Sales scope runs on the real database in salesScopeBothRouteSets.db.test.ts.
        salesScope: scopeStub,
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/commercial/clarifications`;
  });

  after(() => {
    server.close();
  });

  beforeEach(() => {
    calls.length = 0;
    threads = seedThreads();
    scopeStub.inScope = true;
  });

  const call = (path: string, token: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  const post = (path: string, token: string, body: unknown) => call(path, token, { method: 'POST', body: JSON.stringify(body) });
  const patch = (path: string, token: string, body: unknown) => call(path, token, { method: 'PATCH', body: JSON.stringify(body) });
  const writes = () => calls.filter((c) => c.op === 'thread.create' || c.op === 'thread.update' || c.op === 'message.create');
  const listIds = async (res: Response) => ((await res.json()) as { threads: Array<{ id: string }> }).threads.map((t) => t.id).sort();

  async function expectStatus(res: Response, status: number, code?: string) {
    const text = await res.text();
    assert.equal(res.status, status, text);
    if (code) assert.equal((JSON.parse(text) as { code: string }).code, code);
    return text;
  }

  describe('sign-in (401) on every route', () => {
    for (const token of ['anonymous', 'emailOnly', '']) {
      it(`${token || 'no header'}: GET, POST, POST message and PATCH resolve answer 401 and touch nothing`, async () => {
        await expectStatus(await call('/threads', token), 401, 'UNAUTHORIZED');
        await expectStatus(await post('/threads', token, { topic: 'Sizing', customerId: 'm-a' }), 401, 'UNAUTHORIZED');
        await expectStatus(await post('/threads/t-a/messages', token, { content: 'Hello' }), 401, 'UNAUTHORIZED');
        await expectStatus(await patch('/threads/t-a/resolve', token, {}), 401, 'UNAUTHORIZED');
        assert.deepEqual(calls, [], 'no thread is read or written');
      });
    }
  });

  describe('staff permission (403)', () => {
    for (const token of ['planning', 'noPermissions', 'toEngineer']) {
      it(`${token}: every route answers 403 and touches nothing`, async () => {
        await expectStatus(await call('/threads', token), 403, 'FORBIDDEN');
        await expectStatus(await post('/threads', token, { topic: 'Sizing', inquiryId: 'inq-a' }), 403, 'FORBIDDEN');
        await expectStatus(await post('/threads/t-a/messages', token, { content: 'Hello' }), 403, 'FORBIDDEN');
        await expectStatus(await patch('/threads/t-a/resolve', token, {}), 403, 'FORBIDDEN');
        assert.deepEqual(calls, []);
      });
    }

    it('a view-only role (Finance Manager) reads the threads but cannot open, answer or resolve one', async () => {
      const res = await call('/threads', 'financeViewer');
      assert.equal(res.status, 200);
      assert.deepEqual(await listIds(res), ['t-a', 't-b', 't-legacy']);
      await expectStatus(await post('/threads', 'financeViewer', { topic: 'Sizing', inquiryId: 'inq-a' }), 403, 'FORBIDDEN');
      await expectStatus(await post('/threads/t-a/messages', 'financeViewer', { content: 'Hello' }), 403, 'FORBIDDEN');
      await expectStatus(await patch('/threads/t-a/resolve', 'financeViewer', {}), 403, 'FORBIDDEN');
      assert.deepEqual(writes(), []);
    });
  });

  describe('customer portal permission (403)', () => {
    it('a customer with only CATALOG:VIEW gets 403 on every route and nothing is read or created', async () => {
      await expectStatus(await call('/threads', 'custCatalogOnly'), 403, 'FORBIDDEN');
      await expectStatus(await post('/threads', 'custCatalogOnly', { topic: 'Sizing', inquiryId: 'inq-a', message: 'Hi' }), 403, 'FORBIDDEN');
      await expectStatus(await post('/threads/t-a/messages', 'custCatalogOnly', { content: 'Hello' }), 403, 'FORBIDDEN');
      await expectStatus(await patch('/threads/t-a/resolve', 'custCatalogOnly', {}), 403, 'FORBIDDEN');
      assert.deepEqual(calls, [], 'no thread is read or written');
    });

    it('a read-only customer (INQUIRY:VIEW without INQUIRY:UPDATE) lists its threads but cannot open or answer one', async () => {
      const res = await call('/threads', 'custReadOnly');
      assert.equal(res.status, 200);
      assert.deepEqual(await listIds(res), ['t-a']);
      calls.length = 0;
      const text = await expectStatus(await post('/threads', 'custReadOnly', { topic: 'Sizing', inquiryId: 'inq-a' }), 403, 'FORBIDDEN');
      assert.match(text, /CUSTOMER_PORTAL:INQUIRY:UPDATE/);
      await expectStatus(await post('/threads/t-a/messages', 'custReadOnly', { content: 'Hello' }), 403, 'FORBIDDEN');
      assert.deepEqual(calls, [], 'nothing is read or written');
    });

    it('a customer with the default portal set reads and writes (positive case)', async () => {
      assert.equal((await call('/threads', 'custA')).status, 200);
      await expectStatus(await post('/threads/t-a/messages', 'custA', { content: 'Hello' }), 201);
      assert.equal(writes().length, 2, 'the message and the thread touch');
    });
  });

  describe('GET /threads', () => {
    it('staff with the permission list every company, never INTERNAL or Technical Office request threads, with author e-mails', async () => {
      const res = await call('/threads', 'sales');
      assert.equal(res.status, 200);
      assert.deepEqual(await listIds(res), ['t-a', 't-b', 't-legacy']);
      const args = calls.find((c) => c.op === 'thread.findMany')!.args;
      assert.deepEqual(args.where, { visibility: 'CUSTOMER', technicalOfficeRequestId: null });
      assert.equal(args.include.createdByUser.select.email, true);
    });

    it('a customer lists only its own company and owned inquiries, without staff e-mails or inquiry data', async () => {
      const res = await call('/threads?customerId=m-b', 'custA');
      assert.equal(res.status, 200);
      const text = await res.text();
      const rows = (JSON.parse(text) as { threads: Array<Record<string, unknown>> }).threads;
      assert.deepEqual(rows.map((r) => r.id), ['t-a'], 'not t-b (other company), t-legacy (other inquiry), t-internal or t-tcr');
      assert.equal(rows.some((r) => 'inquiry' in r), false, 'the ownership lookup is not sent back');
      assert.equal(text.includes('m-b'), false);
      assert.equal(text.includes('inq-b'), false);
      const args = calls.find((c) => c.op === 'thread.findMany')!.args;
      assert.equal(args.where.customerId, 'm-a', 'the query cannot widen the company');
      assert.equal(args.include.createdByUser.select.email, undefined);
      assert.equal(args.include.messages.include.authorUser.select.email, undefined);
    });

    it('the other single-company customer sees only its own thread', async () => {
      const res = await call('/threads', 'custB');
      assert.deepEqual(await listIds(res), ['t-b']);
    });

    it('filters by inquiry, quotation and a known status; an unknown status is 400', async () => {
      assert.equal((await call('/threads?inquiryId=inq-b&status=OPEN', 'sales')).status, 200);
      assert.deepEqual(calls.at(-1)!.args.where, { inquiryId: 'inq-b', status: 'OPEN', visibility: 'CUSTOMER', technicalOfficeRequestId: null });
      calls.length = 0;
      await expectStatus(await call('/threads?status=DELETED', 'sales'), 400, 'VALIDATION_FAILED');
      assert.deepEqual(calls, []);
    });
  });

  describe('POST /threads (company binding)', () => {
    const created = () => calls.find((c) => c.op === 'thread.create')?.args.data;

    it("a customer's body customerId is ignored: the thread is on its own company", async () => {
      await expectStatus(await post('/threads', 'custA', { topic: 'Sizing', customerId: 'm-b', message: 'Please confirm' }), 201);
      assert.equal(created().customerId, 'm-a');
      assert.equal(created().createdByUserId, 'u-cust-a');
      assert.equal(created().messages.create[0].authorRole, 'CUSTOMER');
    });

    it('a customer opens a thread on its own inquiry, line or quotation', async () => {
      await expectStatus(await post('/threads', 'custA', { topic: 'Sizing', inquiryId: 'inq-a' }), 201);
      assert.deepEqual([created().customerId, created().inquiryId], ['m-a', 'inq-a']);
      calls.length = 0;
      await expectStatus(await post('/threads', 'custA', { topic: 'Sizing', quotationId: 'q-a', inquiryLineId: 'line-a' }), 201);
      assert.deepEqual([created().customerId, created().inquiryId, created().quotationId, created().inquiryLineId], ['m-a', 'inq-a', 'q-a', 'line-a']);
    });

    for (const [label, body] of [
      ["another company's inquiry", { inquiryId: 'inq-b' }],
      ["another company's line", { inquiryLineId: 'line-b' }],
      ["another company's quotation", { quotationId: 'q-b' }],
      ["its own inquiry with another company's quotation", { inquiryId: 'inq-a', quotationId: 'q-b' }],
      ['a missing inquiry', { inquiryId: 'inq-missing' }],
    ] as const) {
      it(`a customer naming ${label} gets 404 and nothing is created`, async () => {
        const text = await expectStatus(await post('/threads', 'custA', { topic: 'Sizing', ...body }), 404, 'NOT_FOUND');
        assert.equal(text.includes('m-b'), false);
        assert.equal(text.includes('C-B'), false);
        assert.deepEqual(writes(), []);
      });
    }

    it("staff: the company comes from the inquiry (or the quotation's inquiry), not from the body", async () => {
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing', inquiryId: 'inq-b', message: 'Reply' }), 201);
      assert.deepEqual([created().customerId, created().inquiryId], ['m-b', 'inq-b']);
      assert.equal(created().messages.create[0].authorUserId, 'u-sales');
      assert.equal(created().messages.create[0].authorRole, 'SALES_REPRESENTATIVE', "a Sales message is labelled with the author's role");
      calls.length = 0;
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing', quotationId: 'q-a' }), 201);
      assert.deepEqual([created().customerId, created().inquiryId], ['m-a', 'inq-a']);
    });

    it('staff: a body customerId that differs from the inquiry company is refused (400)', async () => {
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing', inquiryId: 'inq-b', customerId: 'm-a' }), 400, 'VALIDATION_FAILED');
      assert.deepEqual(writes(), []);
    });

    it('staff: an inquiry, line and quotation of different inquiries are refused (400)', async () => {
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing', inquiryId: 'inq-a', inquiryLineId: 'line-b' }), 400, 'VALIDATION_FAILED');
      assert.deepEqual(writes(), []);
    });

    it('staff: with no inquiry, the body customer is used only when it is a Customer Master row', async () => {
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing', customerId: 'm-b' }), 201);
      assert.equal(created().customerId, 'm-b');
      calls.length = 0;
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing', customerId: 'CUST-ELAND-01' }), 400, 'VALIDATION_FAILED');
      assert.deepEqual(writes(), []);
    });

    it('no fallback company: staff with no inquiry and no customer get 400', async () => {
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing' }), 400, 'VALIDATION_FAILED');
      assert.deepEqual(writes(), []);
    });

    it('an inquiry without a Customer Master customer cannot carry a thread (400), and a missing inquiry is 404', async () => {
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing', inquiryId: 'inq-nomaster' }), 400, 'VALIDATION_FAILED');
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing', inquiryId: 'inq-missing' }), 404, 'NOT_FOUND');
      assert.deepEqual(writes(), []);
    });

    it('a topic is required and ids must be text', async () => {
      await expectStatus(await post('/threads', 'sales', { inquiryId: 'inq-a' }), 400, 'VALIDATION_FAILED');
      await expectStatus(await post('/threads', 'sales', { topic: 'Sizing', inquiryId: ['inq-a'] }), 400, 'VALIDATION_FAILED');
      assert.deepEqual(writes(), []);
    });
  });

  describe('POST /threads/:id/messages (ownership)', () => {
    it('a customer posts into its own thread', async () => {
      await expectStatus(await post('/threads/t-a/messages', 'custA', { content: 'Hello' }), 201);
      const msg = calls.find((c) => c.op === 'message.create')!.args;
      assert.deepEqual([msg.data.threadId, msg.data.authorUserId, msg.data.authorRole], ['t-a', 'u-cust-a', 'CUSTOMER']);
      assert.equal(msg.include.authorUser.select.email, undefined);
    });

    it("a customer gets the same 404 for another company's thread, an internal or request thread and a missing one", async () => {
      const missing = await expectStatus(await post('/threads/t-missing/messages', 'custA', { content: 'Hello' }), 404, 'NOT_FOUND');
      for (const id of ['t-b', 't-internal', 't-tcr', 't-legacy']) {
        const text = await expectStatus(await post(`/threads/${id}/messages`, 'custA', { content: 'Hello' }), 404, 'NOT_FOUND');
        assert.equal(text, missing, `${id} answers exactly like a missing thread`);
      }
      assert.deepEqual(writes(), []);
    });

    it('staff with the permission answer any company thread, but not internal or request threads', async () => {
      await expectStatus(await post('/threads/t-b/messages', 'sales', { content: 'Reply' }), 201);
      const msg = calls.find((c) => c.op === 'message.create')!.args.data;
      assert.deepEqual([msg.authorUserId, msg.authorRole], ['u-sales', 'SALES_REPRESENTATIVE'], 'not labelled TECHNICAL_OFFICE');
      calls.length = 0;
      for (const id of ['t-internal', 't-tcr', 't-missing']) {
        await expectStatus(await post(`/threads/${id}/messages`, 'sales', { content: 'Reply' }), 404, 'NOT_FOUND');
      }
      assert.deepEqual(writes(), []);
    });

    it('message content is required', async () => {
      await expectStatus(await post('/threads/t-a/messages', 'custA', { content: '  ' }), 400, 'VALIDATION_FAILED');
      await expectStatus(await post('/threads/t-a/messages', 'custA', { content: 42 }), 400, 'VALIDATION_FAILED');
      assert.deepEqual(writes(), []);
    });
  });

  describe('PATCH /threads/:id/resolve', () => {
    it('staff with the permission resolve (default) and reopen a thread', async () => {
      await expectStatus(await patch('/threads/t-b/resolve', 'sales', {}), 200);
      assert.equal(threads['t-b'].status, 'RESOLVED');
      await expectStatus(await patch('/threads/t-b/resolve', 'sales', { status: 'OPEN' }), 200);
      assert.equal(threads['t-b'].status, 'OPEN');
    });

    it('a customer cannot resolve, even its own thread', async () => {
      await expectStatus(await patch('/threads/t-a/resolve', 'custA', {}), 403, 'FORBIDDEN');
      assert.deepEqual(writes(), []);
      assert.equal(threads['t-a'].status, 'OPEN');
    });

    it('an unknown status is refused (400) and nothing changes', async () => {
      for (const status of ['CLOSED', 'DELETED', '', 7, null]) {
        await expectStatus(await patch('/threads/t-a/resolve', 'sales', { status }), 400, 'VALIDATION_FAILED');
      }
      assert.deepEqual(writes(), []);
      assert.equal(threads['t-a'].status, 'OPEN');
    });

    it('missing, internal and request threads are 404', async () => {
      for (const id of ['t-missing', 't-internal', 't-tcr']) {
        await expectStatus(await patch(`/threads/${id}/resolve`, 'sales', {}), 404, 'NOT_FOUND');
      }
      assert.deepEqual(writes(), []);
    });
  });

  // R13-4: one access rule for both route sets. The rule runs on the real database in salesScopeBothRouteSets.db.test.ts;
  // here a stub proves that every route asks it before it reads or writes.
  describe('Sales scope (stubbed rule)', () => {
    it('GET /threads: the scope check and the scope filter are applied', async () => {
      scopeStub.inScope = false;
      await expectStatus(await call('/threads?inquiryId=inq-a', 'sales'), 403, 'FORBIDDEN');
      await expectStatus(await call('/threads', 'sales'), 200);
      const listCall = calls.find((c) => c.op === 'thread.findMany');
      assert.ok(listCall, 'the list ran');
      assert.deepEqual((listCall.args as { where: { AND: unknown[] } }).where.AND[1], { createdByUserId: 'u-not-this-user' });
    });

    it('POST /threads, POST messages and PATCH resolve are 403 and write nothing', async () => {
      scopeStub.inScope = false;
      await expectStatus(await post('/threads', 'sales', { topic: 'Q', inquiryId: 'inq-a' }), 403, 'FORBIDDEN');
      await expectStatus(await post('/threads/t-a/messages', 'sales', { content: 'Hello' }), 403, 'FORBIDDEN');
      await expectStatus(await patch('/threads/t-a/resolve', 'sales', {}), 403, 'FORBIDDEN');
      assert.deepEqual(writes(), []);
      assert.equal(threads['t-a'].status, 'OPEN');
    });

    it('positive: inside the scope the requests work; a customer is not asked for the staff scope', async () => {
      await expectStatus(await post('/threads', 'sales', { topic: 'Q', inquiryId: 'inq-a' }), 201);
      await expectStatus(await post('/threads/t-a/messages', 'sales', { content: 'Hello' }), 201);
      await expectStatus(await patch('/threads/t-a/resolve', 'sales', {}), 200);
      scopeStub.inScope = false;
      await expectStatus(await call('/threads', 'custA'), 200);
      await expectStatus(await post('/threads/t-a/messages', 'custA', { content: 'Hello' }), 201);
    });
  });
});

describe('technicalClarificationAccess rules (pure)', () => {
  it('the status list is the one the platform uses', () => {
    assert.deepEqual([...CLARIFICATION_THREAD_STATUSES], ['OPEN', 'RESOLVED']);
    assert.equal(parseThreadStatus('RESOLVED'), 'RESOLVED');
    assert.equal(parseThreadStatus('resolved'), null);
    assert.equal(parseThreadStatus(undefined), null);
  });

  it('staff permissions: read needs COMMERCIAL:INQUIRY:VIEW, write needs COMMERCIAL:INQUIRY:UPDATE; customers are decided elsewhere', () => {
    assert.equal(staffPermissionDenial(actors.sales, 'read'), null);
    assert.equal(staffPermissionDenial(actors.sales, 'write'), null);
    assert.equal(staffPermissionDenial(actors.financeViewer, 'read'), null);
    assert.equal(staffPermissionDenial(actors.financeViewer, 'write')?.status, 403);
    assert.equal(staffPermissionDenial(actors.noPermissions, 'read')?.status, 403);
    assert.equal(staffPermissionDenial(actors.toEngineer, 'read')?.status, 403);
    assert.equal(staffPermissionDenial(actors.custA, 'write'), null);
  });

  it('customer portal permissions: read needs INQUIRY:VIEW, write also INQUIRY:UPDATE; staff are decided elsewhere', () => {
    const defaults = [...DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES];
    assert.ok(defaults.includes('CUSTOMER_PORTAL:INQUIRY:VIEW') && defaults.includes('CUSTOMER_PORTAL:INQUIRY:UPDATE'));
    assert.equal(customerPortalPermissionDenial(actors.custA, 'read', defaults), null);
    assert.equal(customerPortalPermissionDenial(actors.custA, 'write', defaults), null);
    assert.equal(customerPortalPermissionDenial(actors.custA, 'read', [])?.status, 403);
    assert.equal(customerPortalPermissionDenial(actors.custA, 'read', ['CUSTOMER_PORTAL:CATALOG:VIEW'])?.status, 403);
    assert.equal(customerPortalPermissionDenial(actors.custA, 'read', ['CUSTOMER_PORTAL:INQUIRY:VIEW']), null);
    assert.equal(customerPortalPermissionDenial(actors.custA, 'write', ['CUSTOMER_PORTAL:INQUIRY:VIEW'])?.status, 403);
    assert.equal(customerPortalPermissionDenial(actors.custA, 'write', ['CUSTOMER_PORTAL:INQUIRY:UPDATE'])?.status, 403, 'UPDATE alone does not read');
    assert.equal(customerPortalPermissionDenial(actors.sales, 'write', []), null);
  });

  it("message author role: CUSTOMER for a customer, otherwise the author's main staff role", () => {
    assert.equal(messageAuthorRole(actors.custA), 'CUSTOMER');
    assert.equal(messageAuthorRole(actors.sales), 'SALES_REPRESENTATIVE');
    assert.equal(messageAuthorRole({ id: 'u-sm', userType: 'internal', role: 'sales_manager', roles: ['SALES_MANAGER', 'FINANCE_MANAGER'] }), 'SALES_MANAGER');
    assert.equal(messageAuthorRole({ id: 'u-x', userType: 'internal', roles: [] }), 'INTERNAL');
  });

  it('thread access: wrong visibility, request threads, other companies and unowned inquiries are 404', () => {
    const own = { visibility: 'CUSTOMER', customerId: 'm-a', technicalOfficeRequestId: null, inquiry: inquiries['inq-a'] };
    assert.equal(threadAccessDenial(actors.custA, own), null);
    assert.equal(threadAccessDenial(actors.custB, own)?.status, 404);
    assert.equal(threadAccessDenial(actors.custA, { ...own, inquiry: inquiries['inq-b'] })?.status, 404);
    assert.equal(threadAccessDenial(actors.custA, { ...own, visibility: 'INTERNAL' })?.status, 404);
    assert.equal(threadAccessDenial(actors.sales, { ...own, technicalOfficeRequestId: 'r-1' })?.status, 404);
    assert.equal(threadAccessDenial(actors.sales, { ...own, customerId: 'm-b' }), null);
    assert.equal(threadAccessDenial(actors.sales, null)?.status, 404);
  });
});
