import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { signTestToken } from './auth';
import { technicalClarificationRouter } from './technicalClarificationRoutes';
import { randomTestPassword } from './testCredentials';
import { ensureDefaultCustomerPortalPermissions } from './customerPortalPermissions';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Q1 regression against the database with real sign-in hydration: the clarification threads need a signed-in user,
 * staff need the inquiry permissions (Sales reads and writes, Finance Manager only reads, Planning nothing), a
 * customer needs the portal inquiry permissions (a narrowed CustomerUserPermission set is refused) and reaches only
 * its own company's CUSTOMER threads, a new thread's company comes from its inquiry or the
 * customer's own company (never the body, never a fixed fallback), and only staff resolve with a known status.
 * Accounts get a random password placeholder (they never sign in with a password); everything created is removed.
 */
describe('clarification threads: access and company binding (Q1, database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CLQ${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  let server: Server;
  let base = '';
  const userIds: string[] = [];
  const customerIds: string[] = [];
  const inquiryIds: string[] = [];
  const requestIds: string[] = [];
  const company: Record<'a' | 'b', { id: string; code: string; inquiryId: string }> = {
    a: { id: '', code: '', inquiryId: '' },
    b: { id: '', code: '', inquiryId: '' },
  };
  const threads: Record<'a' | 'b' | 'internal' | 'request', string> = { a: '', b: '', internal: '', request: '' };
  type Key = 'custA' | 'custB' | 'custCatalogOnly' | 'custReadOnly' | 'sales' | 'finance' | 'planning';
  const users = {} as Record<Key, { id: string; email: string; token: string }>;

  async function sessionToken(user: { id: string; fullName: string; email: string | null; userType: string }) {
    const session = await getPrisma()!.userSession.create({
      data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    return signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: user.userType, sessionId: session.id });
  }

  async function createCompany(key: 'a' | 'b') {
    const prisma = getPrisma()!;
    const code = `C-${stamp}-${key}`.toUpperCase();
    const customer = await prisma.customer.create({ data: { code, name: `Company ${key} ${stamp}`, status: 'ACTIVE' } });
    customerIds.push(customer.id);
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${key}`.toUpperCase(),
        customerId: code,
        customerMasterId: customer.id,
        customerName: `Company ${key} ${stamp}`,
        status: 'DRAFT',
      },
    });
    inquiryIds.push(inquiry.id);
    company[key] = { id: customer.id, code, inquiryId: inquiry.id };
  }

  /**
   * A customer link gets the default portal permissions (as every creation path seeds them) unless `portal` narrows
   * the set, as a company owner can.
   */
  async function createUser(
    key: Key,
    data: { userType: 'customer' | 'internal'; roleCode?: string; customerId?: string; portal?: string[] }
  ) {
    const prisma = getPrisma()!;
    const email = `${key}-${stamp}@test.local`.toLowerCase();
    const role = data.roleCode ? await prisma.role.findUniqueOrThrow({ where: { code: data.roleCode } }) : null;
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email,
        fullName: `${key} ${stamp}`,
        passwordHash: randomTestPassword('Clarification'),
        userType: data.userType,
        ...(role ? { roles: { create: { roleId: role.id } } } : {}),
        ...(data.customerId ? { customerUsers: { create: { customerId: data.customerId, status: 'ACTIVE' } } } : {}),
      },
      include: { customerUsers: { select: { id: true } } },
    });
    userIds.push(user.id);
    for (const link of user.customerUsers) {
      if (data.portal) {
        await prisma.customerUserPermission.createMany({
          data: data.portal.map((permissionCode) => ({ customerUserId: link.id, permissionCode, createdBy: 'test' })),
        });
      } else {
        await ensureDefaultCustomerPortalPermissions(prisma, link.id, 'test');
      }
    }
    users[key] = { id: user.id, email, token: await sessionToken(user) };
  }

  const request = (path: string, token: string | null, init: RequestInit = {}) =>
    fetch(`${base}/api/commercial/clarifications${path}`, {
      ...init,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  const post = (path: string, token: string | null, body: unknown) => request(path, token, { method: 'POST', body: JSON.stringify(body) });
  const patch = (path: string, token: string | null, body: unknown) => request(path, token, { method: 'PATCH', body: JSON.stringify(body) });
  const listIds = async (res: Response) => ((await res.json()) as { threads: Array<{ id: string }> }).threads.map((t) => t.id);
  const messageCount = (threadId: string) => getPrisma()!.technicalClarificationMessage.count({ where: { threadId } });

  before(async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    await createCompany('a');
    await createCompany('b');
    await createUser('custA', { userType: 'customer', customerId: company.a.id });
    await createUser('custB', { userType: 'customer', customerId: company.b.id });
    await createUser('custCatalogOnly', { userType: 'customer', customerId: company.a.id, portal: ['CUSTOMER_PORTAL:CATALOG:VIEW'] });
    await createUser('custReadOnly', {
      userType: 'customer',
      customerId: company.a.id,
      portal: ['CUSTOMER_PORTAL:CATALOG:VIEW', 'CUSTOMER_PORTAL:INQUIRY:VIEW'],
    });
    await createUser('sales', { userType: 'internal', roleCode: 'SALES_REPRESENTATIVE' });
    await createUser('finance', { userType: 'internal', roleCode: 'FINANCE_MANAGER' });
    await createUser('planning', { userType: 'internal', roleCode: 'PLANNING_USER' });
    // R13-4: one access rule for both route sets; the Sales user of these tests owns both quotations.
    await prisma.commercialInquiry.updateMany({
      where: { id: { in: [company.a.inquiryId, company.b.inquiryId] } },
      data: { salesAssigneeUserId: users.sales.id, marketRegion: 'LOCAL' },
    });
    for (const key of ['a', 'b'] as const) {
      const row = await prisma.technicalClarificationThread.create({
        data: { inquiryId: company[key].inquiryId, customerId: company[key].id, topic: `Q1 ${key} ${stamp}`, createdByUserId: users.sales.id, visibility: 'CUSTOMER' },
      });
      threads[key] = row.id;
    }
    threads.internal = (
      await prisma.technicalClarificationThread.create({
        data: { inquiryId: company.a.inquiryId, customerId: company.a.id, topic: `Q1 internal ${stamp}`, createdByUserId: users.sales.id, visibility: 'INTERNAL' },
      })
    ).id;
    const toRequest = await prisma.technicalOfficeRequest.create({
      data: {
        requestNumber: `TCR-${stamp}`.toUpperCase(),
        canonicalStatus: 'APPROVED',
        displayStatus: 'Approved - Custom',
        configuration: {},
        reason: 'Q1 clarification access test',
        customerId: company.a.id,
        inquiryId: company.a.inquiryId,
      },
    });
    requestIds.push(toRequest.id);
    threads.request = (
      await prisma.technicalClarificationThread.create({
        data: {
          inquiryId: company.a.inquiryId,
          customerId: company.a.id,
          topic: `Q1 request ${stamp}`,
          createdByUserId: users.sales.id,
          visibility: 'CUSTOMER',
          technicalOfficeRequestId: toRequest.id,
        },
      })
    ).id;

    const app = express();
    app.use(express.json());
    app.use('/api/commercial/clarifications', technicalClarificationRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    const prisma = getPrisma()!;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    const threadWhere = { OR: [{ customerId: { in: customerIds } }, { createdByUserId: { in: userIds } }] };
    await prisma.technicalClarificationMessage.deleteMany({ where: { OR: [{ thread: threadWhere }, { authorUserId: { in: userIds } }] } });
    await prisma.technicalClarificationThread.deleteMany({ where: threadWhere });
    await prisma.technicalOfficeRequestEvent.deleteMany({ where: { requestId: { in: requestIds } } });
    await prisma.technicalOfficeRequest.deleteMany({ where: { id: { in: requestIds } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.customerUserPermission.deleteMany({ where: { customerUser: { userAccountId: { in: userIds } } } });
    await prisma.customerUser.deleteMany({ where: { userAccountId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await disconnectPrisma();
  });

  it('no sign-in: every route answers 401 and nothing changes', async () => {
    assert.equal((await request('/threads', null)).status, 401);
    assert.equal((await post('/threads', null, { topic: 'Q1', customerId: company.a.id })).status, 401);
    assert.equal((await post(`/threads/${threads.a}/messages`, null, { content: 'Hello' })).status, 401);
    assert.equal((await patch(`/threads/${threads.a}/resolve`, null, {})).status, 401);
    assert.equal(await messageCount(threads.a), 0);
    const row = await getPrisma()!.technicalClarificationThread.findUniqueOrThrow({ where: { id: threads.a } });
    assert.equal(row.status, 'OPEN');
  });

  it('a role without the inquiry permissions (Planning) gets 403 on every route', async () => {
    const token = users.planning.token;
    assert.equal((await request('/threads', token)).status, 403);
    assert.equal((await post('/threads', token, { topic: 'Q1', inquiryId: company.a.inquiryId })).status, 403);
    assert.equal((await post(`/threads/${threads.a}/messages`, token, { content: 'Hello' })).status, 403);
    assert.equal((await patch(`/threads/${threads.a}/resolve`, token, {})).status, 403);
    assert.equal(await getPrisma()!.technicalClarificationThread.count({ where: { createdByUserId: users.planning.id } }), 0);
  });

  it('a customer whose portal permissions were narrowed to the catalog gets 403 on every route and writes nothing', async () => {
    const token = users.custCatalogOnly.token;
    assert.equal((await request('/threads', token)).status, 403);
    assert.equal((await post('/threads', token, { topic: `Q1 narrowed ${stamp}`, inquiryId: company.a.inquiryId })).status, 403);
    assert.equal((await post(`/threads/${threads.a}/messages`, token, { content: 'Hello' })).status, 403);
    assert.equal(await getPrisma()!.technicalClarificationThread.count({ where: { createdByUserId: users.custCatalogOnly.id } }), 0);
    assert.equal(await getPrisma()!.technicalClarificationMessage.count({ where: { authorUserId: users.custCatalogOnly.id } }), 0);
  });

  it('a read-only customer (INQUIRY:VIEW without INQUIRY:UPDATE) lists its threads but cannot open or answer one', async () => {
    const token = users.custReadOnly.token;
    const res = await request('/threads', token);
    assert.equal(res.status, 200);
    assert.ok((await listIds(res)).includes(threads.a));
    assert.equal((await post('/threads', token, { topic: `Q1 read-only ${stamp}`, inquiryId: company.a.inquiryId })).status, 403);
    assert.equal((await post(`/threads/${threads.a}/messages`, token, { content: 'Hello' })).status, 403);
    assert.equal(await getPrisma()!.technicalClarificationThread.count({ where: { createdByUserId: users.custReadOnly.id } }), 0);
    assert.equal(await getPrisma()!.technicalClarificationMessage.count({ where: { authorUserId: users.custReadOnly.id } }), 0);
  });

  it('Finance Manager reads the threads but cannot write', async () => {
    const res = await request(`/threads?inquiryId=${company.b.inquiryId}`, users.finance.token);
    assert.equal(res.status, 200);
    assert.deepEqual(await listIds(res), [threads.b]);
    assert.equal((await post(`/threads/${threads.b}/messages`, users.finance.token, { content: 'Hello' })).status, 403);
    assert.equal((await patch(`/threads/${threads.b}/resolve`, users.finance.token, {})).status, 403);
  });

  it('Sales lists every company, never the internal or the request thread', async () => {
    const res = await request('/threads', users.sales.token);
    assert.equal(res.status, 200);
    const ids = await listIds(res);
    assert.ok(ids.includes(threads.a) && ids.includes(threads.b));
    assert.equal(ids.includes(threads.internal), false);
    assert.equal(ids.includes(threads.request), false);
  });

  it('a customer lists only its own thread and sees no staff e-mail', async () => {
    const res = await request('/threads', users.custA.token);
    assert.equal(res.status, 200);
    const text = await res.text();
    const ids = (JSON.parse(text) as { threads: Array<{ id: string }> }).threads.map((t) => t.id);
    assert.deepEqual(ids, [threads.a]);
    assert.equal(text.includes(users.sales.email), false, 'no staff e-mail is sent to the customer');
    assert.equal(text.includes(company.b.id), false);
  });

  it("a customer's thread is always on its own company; another company's inquiry is 404", async () => {
    const prisma = getPrisma()!;
    const res = await post('/threads', users.custA.token, { topic: `Q1 own ${stamp}`, customerId: company.b.id, message: 'Please confirm' });
    assert.equal(res.status, 201);
    const created = ((await res.json()) as { thread: { id: string; customerId: string } }).thread;
    assert.equal(created.customerId, company.a.id, 'the body customerId is ignored');
    const denied = await post('/threads', users.custA.token, { topic: `Q1 other ${stamp}`, inquiryId: company.b.inquiryId });
    assert.equal(denied.status, 404);
    assert.equal((await denied.text()).includes(company.b.id), false);
    assert.equal(await prisma.technicalClarificationThread.count({ where: { createdByUserId: users.custA.id, customerId: company.b.id } }), 0);
  });

  it("a customer cannot post into another company's thread or the request thread, and posts into its own", async () => {
    assert.equal((await post(`/threads/${threads.b}/messages`, users.custA.token, { content: 'Hello' })).status, 404);
    assert.equal((await post(`/threads/${threads.request}/messages`, users.custA.token, { content: 'Hello' })).status, 404);
    assert.equal((await post(`/threads/${threads.internal}/messages`, users.custA.token, { content: 'Hello' })).status, 404);
    assert.equal(await messageCount(threads.b), 0);
    assert.equal(await messageCount(threads.request), 0);
    assert.equal(await messageCount(threads.internal), 0);
    assert.equal((await post(`/threads/${threads.a}/messages`, users.custA.token, { content: 'Hello' })).status, 201);
    assert.equal(await messageCount(threads.a), 1);
  });

  it('a customer cannot resolve; Sales resolves and reopens with a known status only', async () => {
    const prisma = getPrisma()!;
    assert.equal((await patch(`/threads/${threads.a}/resolve`, users.custA.token, {})).status, 403);
    assert.equal((await prisma.technicalClarificationThread.findUniqueOrThrow({ where: { id: threads.a } })).status, 'OPEN');
    assert.equal((await patch(`/threads/${threads.b}/resolve`, users.sales.token, { status: 'DELETED' })).status, 400);
    assert.equal((await prisma.technicalClarificationThread.findUniqueOrThrow({ where: { id: threads.b } })).status, 'OPEN');
    assert.equal((await patch(`/threads/${threads.b}/resolve`, users.sales.token, {})).status, 200);
    assert.equal((await prisma.technicalClarificationThread.findUniqueOrThrow({ where: { id: threads.b } })).status, 'RESOLVED');
    assert.equal((await patch(`/threads/${threads.b}/resolve`, users.sales.token, { status: 'OPEN' })).status, 200);
    assert.equal((await prisma.technicalClarificationThread.findUniqueOrThrow({ where: { id: threads.b } })).status, 'OPEN');
    assert.equal((await patch(`/threads/${threads.request}/resolve`, users.sales.token, {})).status, 404);
  });

  it("Sales: the company comes from the inquiry; a mismatching body customer and a missing company are refused", async () => {
    const prisma = getPrisma()!;
    const res = await post('/threads', users.sales.token, { topic: `Q1 sales ${stamp}`, inquiryId: company.b.inquiryId });
    assert.equal(res.status, 201);
    assert.equal(((await res.json()) as { thread: { customerId: string } }).thread.customerId, company.b.id);
    const mismatch = await post('/threads', users.sales.token, { topic: `Q1 mismatch ${stamp}`, inquiryId: company.b.inquiryId, customerId: company.a.id });
    assert.equal(mismatch.status, 400);
    const noCompany = await post('/threads', users.sales.token, { topic: `Q1 none ${stamp}` });
    assert.equal(noCompany.status, 400);
    assert.equal(await prisma.technicalClarificationThread.count({ where: { topic: { in: [`Q1 mismatch ${stamp}`, `Q1 none ${stamp}`] } } }), 0);
    assert.equal(await prisma.technicalClarificationThread.count({ where: { createdByUserId: { in: userIds }, customerId: 'CUST-ELAND-01' } }), 0);
  });
});
