import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { signTestToken, type RequestActor } from './auth';
import { flowActorRoles } from '../domain/quotationFlow';
import { assertSalesScope, salesScopeWhere } from './quotationChatAccess';
import { technicalClarificationRouter } from './technicalClarificationRoutes';
import { listQuotationClarifications, openCustomerClarification, replyCustomerClarification } from './quotationClarificationService';
import { deleteSalesTeams, joinSalesTeam } from './costingDoneTestFixture';
import { randomTestPassword } from './testCredentials';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-4: one access rule for both route sets. The quotation routes (/api/quotation-flow/quotations/:id/clarifications,
 * called through their services) and the customer clarification routes (/api/commercial/clarifications, called over HTTP
 * with real sign-in tokens) give the same answers for the owner, a manager of the region, the Head of Sales, an
 * administrator, another rep and a manager of another region. Local test database only; everything created is removed.
 */
describe('one access rule for both route sets', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SSC${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  let server: Server;
  let base = '';
  const userIds: string[] = [];
  const inquiryIds: string[] = [];
  const people = {} as Record<'owner' | 'otherRep' | 'mgrLocal' | 'mgrEurope' | 'head' | 'admin', RequestActor & { token: string }>;
  let customerId = '';
  // Two quotations of the same owner: one in LOCAL, one in EXPORT_EUROPE. A third belongs to the other rep (LOCAL).
  const q = {} as Record<'local' | 'europe' | 'othersLocal', { id: string; thread: string }>;
  let unanchoredThread = '';

  async function person(key: keyof typeof people, roleCode: string, head = false) {
    const prisma = getPrisma()!;
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: randomTestPassword('SalesScope'),
        userType: 'internal',
        isHeadOfSales: head,
        roles: { create: { roleId: role.id } },
      },
    });
    userIds.push(user.id);
    const session = await prisma.userSession.create({ data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) } });
    const token = signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: 'internal', sessionId: session.id });
    people[key] = { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [roleCode], token };
  }

  async function quotation(key: keyof typeof q, owner: keyof typeof people, region: 'LOCAL' | 'EXPORT_EUROPE') {
    const prisma = getPrisma()!;
    const number = `INQ-${stamp}-${key}`.toUpperCase();
    const row = await prisma.commercialInquiry.create({
      data: { inquiryNumber: number, inquiryGroupKey: number, customerId, customerName: `Company ${stamp}`, status: 'DRAFT', marketRegion: region, salesAssigneeUserId: people[owner].id, createdBy: people[owner].name || 'x', commercialMetadata: {} },
    });
    inquiryIds.push(row.id);
    const thread = await prisma.technicalClarificationThread.create({
      data: { inquiryId: row.id, customerId, topic: `Q ${key} ${stamp}`, createdByUserId: people[owner].id!, visibility: 'CUSTOMER', messages: { create: [{ authorUserId: people[owner].id!, authorRole: 'SALES_REPRESENTATIVE', content: 'Hello' }] } },
    });
    q[key] = { id: row.id, thread: thread.id };
  }

  const request = (path: string, who: keyof typeof people, init: RequestInit = {}) =>
    fetch(`${base}/api/commercial/clarifications${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${people[who].token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  const post = (path: string, who: keyof typeof people, body: unknown) => request(path, who, { method: 'POST', body: JSON.stringify(body) });
  const patch = (path: string, who: keyof typeof people, body: unknown) => request(path, who, { method: 'PATCH', body: JSON.stringify(body) });
  const listIds = async (who: keyof typeof people, query = '') => {
    const res = await request(`/threads${query}`, who);
    assert.equal(res.status, 200);
    return ((await res.json()) as { threads: Array<{ id: string }> }).threads.map((t) => t.id);
  };
  const messageCount = (threadId: string) => getPrisma()!.technicalClarificationMessage.count({ where: { threadId } });
  const forbidden = (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN';

  before(async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    customerId = (await prisma.customer.create({ data: { code: `SSC${stamp}`.toUpperCase(), name: `Company ${stamp}`, status: 'ACTIVE' } })).id;
    await person('owner', 'SALES_REPRESENTATIVE');
    await person('otherRep', 'SALES_REPRESENTATIVE');
    await person('mgrLocal', 'SALES_MANAGER');
    await person('mgrEurope', 'SALES_MANAGER');
    await person('head', 'SALES_MANAGER', true);
    await person('admin', 'SYSTEM_ADMINISTRATOR');
    await joinSalesTeam(stamp, people.mgrLocal, 'LOCAL');
    await joinSalesTeam(stamp, people.mgrEurope, 'EXPORT_EUROPE');
    await quotation('local', 'owner', 'LOCAL');
    await quotation('europe', 'owner', 'EXPORT_EUROPE');
    await quotation('othersLocal', 'otherRep', 'LOCAL');
    // A thread opened on a customer alone (no quotation): it belongs to the rep who opened it.
    unanchoredThread = (
      await prisma.technicalClarificationThread.create({
        data: { customerId, topic: `Q none ${stamp}`, createdByUserId: people.owner.id!, visibility: 'CUSTOMER' },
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
    const threadWhere = { OR: [{ customerId }, { createdByUserId: { in: userIds } }, { inquiryId: { in: inquiryIds } }] };
    await prisma.technicalClarificationMessage.deleteMany({ where: { OR: [{ thread: threadWhere }, { authorUserId: { in: userIds } }] } });
    await prisma.technicalClarificationThread.deleteMany({ where: threadWhere });
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: inquiryIds } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await deleteSalesTeams(stamp);
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await disconnectPrisma();
  });

  describe('customer clarification routes (/api/commercial/clarifications)', () => {
    it('the owner, a manager of the region, the Head of Sales and an administrator read the thread', async () => {
      for (const who of ['owner', 'mgrLocal', 'head', 'admin'] as const) {
        assert.ok((await listIds(who, `?inquiryId=${q.local.id}`)).includes(q.local.thread), `${who} reads the LOCAL thread`);
      }
      assert.ok((await listIds('mgrEurope', `?inquiryId=${q.europe.id}`)).includes(q.europe.thread), 'the Europe manager reads the Europe thread');
    });

    it('a list without a filter holds the threads of the user\'s own quotations and regions', async () => {
      const owner = await listIds('owner');
      assert.ok(owner.includes(q.local.thread) && owner.includes(q.europe.thread) && owner.includes(unanchoredThread));
      assert.equal(owner.includes(q.othersLocal.thread), false);
      const other = await listIds('otherRep');
      assert.deepEqual(other.filter((id) => [q.local.thread, q.europe.thread, q.othersLocal.thread, unanchoredThread].includes(id)), [q.othersLocal.thread]);
      const local = await listIds('mgrLocal');
      assert.ok(local.includes(q.local.thread) && local.includes(q.othersLocal.thread));
      assert.equal(local.includes(q.europe.thread), false, 'the LOCAL manager does not see the Europe quotation');
      assert.equal(local.includes(unanchoredThread), false, 'a thread without a quotation stays with the rep who opened it');
      const europe = await listIds('mgrEurope');
      assert.ok(europe.includes(q.europe.thread));
      assert.equal(europe.includes(q.local.thread) || europe.includes(q.othersLocal.thread), false);
      const head = await listIds('head');
      for (const id of [q.local.thread, q.europe.thread, q.othersLocal.thread, unanchoredThread]) assert.ok(head.includes(id), 'the Head of Sales reads every region');
    });

    it('negative: another rep is refused on every route and nothing is written', async () => {
      assert.equal((await request(`/threads?inquiryId=${q.local.id}`, 'otherRep')).status, 403);
      assert.equal((await post(`/threads/${q.local.thread}/messages`, 'otherRep', { content: 'Hello' })).status, 403);
      assert.equal((await patch(`/threads/${q.local.thread}/resolve`, 'otherRep', {})).status, 403);
      assert.equal((await post('/threads', 'otherRep', { topic: `Q other-rep ${stamp}`, inquiryId: q.local.id })).status, 403);
      assert.equal((await post(`/threads/${unanchoredThread}/messages`, 'otherRep', { content: 'Hello' })).status, 403);
      assert.equal(await messageCount(q.local.thread), 1);
      assert.equal(await messageCount(unanchoredThread), 0);
      assert.equal((await getPrisma()!.technicalClarificationThread.findUniqueOrThrow({ where: { id: q.local.thread } })).status, 'OPEN');
      assert.equal(await getPrisma()!.technicalClarificationThread.count({ where: { topic: `Q other-rep ${stamp}` } }), 0);
    });

    it('negative: a manager of another region is refused on every route and nothing is written', async () => {
      assert.equal((await request(`/threads?inquiryId=${q.local.id}`, 'mgrEurope')).status, 403);
      assert.equal((await post(`/threads/${q.local.thread}/messages`, 'mgrEurope', { content: 'Hello' })).status, 403);
      assert.equal((await patch(`/threads/${q.local.thread}/resolve`, 'mgrEurope', {})).status, 403);
      assert.equal((await post('/threads', 'mgrEurope', { topic: `Q region ${stamp}`, inquiryId: q.local.id })).status, 403);
      assert.equal((await post(`/threads/${q.europe.thread}/messages`, 'mgrLocal', { content: 'Hello' })).status, 403);
      assert.equal((await patch(`/threads/${q.europe.thread}/resolve`, 'mgrLocal', {})).status, 403);
      assert.equal(await messageCount(q.local.thread), 1);
      assert.equal(await messageCount(q.europe.thread), 1);
      assert.equal(await getPrisma()!.technicalClarificationThread.count({ where: { topic: `Q region ${stamp}` } }), 0);
    });

    it('positive: the owner, the manager of the region, the Head of Sales and an administrator answer and resolve', async () => {
      for (const who of ['owner', 'mgrLocal', 'head', 'admin'] as const) {
        assert.equal((await post(`/threads/${q.local.thread}/messages`, who, { content: `Answer from ${who}` })).status, 201, `${who} answers`);
      }
      assert.equal(await messageCount(q.local.thread), 5);
      assert.equal((await patch(`/threads/${q.local.thread}/resolve`, 'mgrLocal', {})).status, 200);
      assert.equal((await patch(`/threads/${q.local.thread}/resolve`, 'owner', { status: 'OPEN' })).status, 200);
      const opened = await post('/threads', 'mgrEurope', { topic: `Q europe ${stamp}`, inquiryId: q.europe.id, message: 'Please confirm' });
      assert.equal(opened.status, 201);
      assert.equal((await post(`/threads/${unanchoredThread}/messages`, 'head', { content: 'Head answers' })).status, 201);
    });
  });

  describe('quotation routes (/api/quotation-flow/quotations/:id/clarifications)', () => {
    it('negative: another rep and a manager of another region are refused to read, open and answer', async () => {
      await assert.rejects(listQuotationClarifications(q.local.id, people.otherRep), forbidden);
      await assert.rejects(listQuotationClarifications(q.local.id, people.mgrEurope), forbidden);
      await assert.rejects(openCustomerClarification(q.local.id, { topic: 'Length', message: 'Please confirm 1000 m' }, people.otherRep), forbidden);
      await assert.rejects(openCustomerClarification(q.local.id, { topic: 'Length', message: 'Please confirm 1000 m' }, people.mgrEurope), forbidden);
      await assert.rejects(replyCustomerClarification(q.local.id, q.local.thread, { content: 'Hello' }, people.otherRep), forbidden);
      await assert.rejects(replyCustomerClarification(q.local.id, q.local.thread, { content: 'Hello' }, people.mgrEurope), forbidden);
      await assert.rejects(listQuotationClarifications(q.europe.id, people.mgrLocal), forbidden);
      assert.equal(await getPrisma()!.technicalClarificationThread.count({ where: { inquiryId: q.local.id, topic: 'Length' } }), 0);
    });

    it('positive: the owner, the manager of the region, the Head of Sales and an administrator reach the thread', async () => {
      for (const who of ['owner', 'mgrLocal', 'head', 'admin'] as const) {
        const list = await listQuotationClarifications(q.local.id, people[who]);
        assert.ok(list.threads.some((t) => t.id === q.local.thread), `${who} reads it`);
      }
      const opened = await openCustomerClarification(q.local.id, { topic: 'Length', message: 'Please confirm 1000 m' }, people.mgrLocal);
      assert.equal(opened.kind, 'CUSTOMER');
      assert.ok(await replyCustomerClarification(q.local.id, q.local.thread, { content: 'Thank you' }, people.owner));
    });
  });

  describe('one rule', () => {
    it('assertSalesScope and the list filter agree for every user and quotation', async () => {
      const prisma = getPrisma()!;
      for (const who of Object.keys(people) as Array<keyof typeof people>) {
        const actor = people[who];
        const roles = flowActorRoles(actor);
        const filter = await salesScopeWhere(actor, roles);
        for (const key of Object.keys(q) as Array<keyof typeof q>) {
          const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: q[key].id }, select: { id: true, marketRegion: true } });
          let allowed = true;
          try {
            await assertSalesScope(actor, roles, row);
          } catch {
            allowed = false;
          }
          const viaFilter = filter === null ? true : (await prisma.commercialInquiry.count({ where: { AND: [{ id: row.id }, filter] } })) > 0;
          assert.equal(viaFilter, allowed, `${who} on ${key}`);
        }
      }
    });
  });
});
