import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { signTestToken, type RequestActor } from './auth';
import { transitionCustomCableRequest } from './customCableRequestRepository';
import { customCableRouter } from './customCableRequestRoutes';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

type Coded = { code?: string };
const withCode = (code: string) => (err: unknown) => {
  assert.equal((err as Coded).code, code, `expected ${code}, got ${(err as Coded).code}: ${(err as Error).message}`);
  return true;
};

/**
 * B2 review (Ehab, 19 Dec: "All tenant and ownership checks must be enforced server-side and fail closed"): the custom
 * cable drawer's Return to Costing / Return to Technical Office follow the Sales workbench's owner rule, in the
 * repository (transitionCustomCableRequest) and so through the route POST /api/custom-cable-requests/:id/:action:
 * the inquiry's assigned Sales user, a Sales manager, or (inquiry unheld) a rep whose Sales team owns the customer.
 * Another rep and a customer are refused (403) and nothing changes. The rule without a database is in
 * customCableSalesReturnAccess.test.ts.
 */
describe('B2 review: only the holder, a Sales manager or the owning team returns a custom cable from Sales', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `B2O${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const tokens: Record<string, string> = {};
  const requestIds: string[] = [];
  const inquiryIds: string[] = [];
  let customerMasterId = '';
  let teamId = '';
  let seq = 0;

  async function person(key: string, role: string, salesTeam?: string): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: 'x',
        userType: 'internal',
        roles: { create: { roleId: roleRow.id } },
        ...(salesTeam ? { orgTeamMemberships: { create: { teamId: salesTeam, position: 'ENGINEER' } } } : {}),
      },
    });
    const session = await prisma.userSession.create({
      data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    tokens[key] = signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: 'internal', sessionId: session.id });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', role, roles: [role] };
  }

  /** A Sales-ready custom cable on an inquiry of the test customer, held in Sales by `holder` (or nobody). */
  async function request(holder: string | null, state = 'SALES_READY', withInquiry = true) {
    seq += 1;
    const prisma = getPrisma()!;
    const inquiry = withInquiry
      ? await prisma.commercialInquiry.create({
          data: {
            inquiryNumber: `INQ-${stamp}-${seq}`,
            customerId: `C-${stamp}`,
            customerMasterId,
            customerName: `Owner customer ${stamp}`,
            currency: 'USD',
            salesAssigneeUserId: holder,
            salesAssignedAt: holder ? new Date() : null,
          },
        })
      : null;
    if (inquiry) inquiryIds.push(inquiry.id);
    const row = await prisma.technicalOfficeRequest.create({
      data: {
        requestNumber: `TCR-${stamp}-${seq}`,
        canonicalStatus: 'SUBMITTED',
        displayStatus: 'Submitted',
        configuration: {},
        reason: 'VIP custom cable',
        freeTextSpecification: 'Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2',
        customer: `Owner customer ${stamp}`,
        customCableState: state,
        processCode: 'VIP_FAST_TRACK',
        ...(inquiry ? { inquiryId: inquiry.id } : {}),
      },
    });
    requestIds.push(row.id);
    return row;
  }

  const stateOf = async (id: string) =>
    (await getPrisma()!.technicalOfficeRequest.findUniqueOrThrow({ where: { id }, select: { customCableState: true } })).customCableState;
  const events = (id: string) => getPrisma()!.technicalOfficeRequestEvent.count({ where: { requestId: id } });

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    customerMasterId = (await prisma.customer.create({ data: { code: `C-${stamp}`, name: `Owner customer ${stamp}`, status: 'ACTIVE' } })).id;
    const department = await prisma.orgDepartment.upsert({ where: { code: 'SALES' }, create: { code: 'SALES', name: 'Sales' }, update: {} });
    teamId = (await prisma.orgTeam.create({ data: { code: `S-${stamp}`, name: `Sales ${stamp}`, departmentId: department.id, marketRegion: 'LOCAL' } })).id;
    await prisma.orgTeamCustomer.create({ data: { teamId, customerId: customerMasterId } });
    people.holder = await person('holder', 'SALES_REPRESENTATIVE');
    people.other = await person('other', 'SALES_REPRESENTATIVE');
    people.owner = await person('owner', 'SALES_REPRESENTATIVE', teamId);
    people.manager = await person('mgr', 'SALES_MANAGER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const numbers = (await prisma.technicalOfficeRequest.findMany({ where: { id: { in: requestIds } }, select: { requestNumber: true } })).map((r) => r.requestNumber);
    await prisma.technicalOfficeRequestEvent.deleteMany({ where: { requestId: { in: requestIds } } });
    await prisma.technicalOfficeRequest.deleteMany({ where: { id: { in: requestIds } } });
    await prisma.auditEvent.deleteMany({ where: { entity: 'TechnicalOfficeRequest', entityId: { in: numbers } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.orgTeamCustomer.deleteMany({ where: { teamId } });
    await prisma.orgTeamMember.deleteMany({ where: { teamId } });
    await prisma.orgTeam.deleteMany({ where: { id: teamId } });
    await prisma.customer.deleteMany({ where: { id: customerMasterId } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    const userIds = users.map((u) => u.id);
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: userIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await disconnectPrisma();
  });

  describe('in the repository', () => {
    it('the inquiry\'s assigned Sales user returns it, to Costing and to the Technical Office', async () => {
      const a = await request(people.holder.id!);
      assert.equal((await transitionCustomCableRequest(a.id, 'sales_return_to_costing', { reason: 'Lower copper price.' }, people.holder)).state, 'COSTING_IN_PROGRESS');
      const b = await request(people.holder.id!, 'CUSTOMER_NOTIFIED');
      assert.equal((await transitionCustomCableRequest(b.id, 'sales_return_to_to', { reason: 'Armour changed.' }, people.holder)).state, 'RETURNED_TO_TO');
    });

    it('another rep is refused (403) and nothing changes, even a rep whose team owns the customer', async () => {
      const r = await request(people.holder.id!);
      for (const who of ['other', 'owner']) {
        for (const action of ['sales_return_to_costing', 'sales_return_to_to'] as const) {
          await assert.rejects(transitionCustomCableRequest(r.id, action, { reason: 'Because.' }, people[who]), withCode('FORBIDDEN'), `${who} ${action}`);
        }
      }
      assert.equal(await stateOf(r.id), 'SALES_READY');
      assert.equal(await events(r.id), 0);
    });

    it('a Sales manager returns a request another rep holds', async () => {
      const r = await request(people.holder.id!);
      assert.equal((await transitionCustomCableRequest(r.id, 'sales_return_to_costing', { reason: 'Recheck the price.' }, people.manager)).state, 'COSTING_IN_PROGRESS');
    });

    it('an unheld inquiry: the rep whose Sales team owns the customer returns it, another rep is refused', async () => {
      const r = await request(null);
      await assert.rejects(transitionCustomCableRequest(r.id, 'sales_return_to_costing', { reason: 'Because.' }, people.other), withCode('FORBIDDEN'));
      assert.equal(await stateOf(r.id), 'SALES_READY');
      assert.equal((await transitionCustomCableRequest(r.id, 'sales_return_to_costing', { reason: 'Customer asked.' }, people.owner)).state, 'COSTING_IN_PROGRESS');
    });

    it('fails closed: a request with no inquiry is refused for a rep (a Sales manager may still return it)', async () => {
      const r = await request(null, 'SALES_READY', false);
      await assert.rejects(transitionCustomCableRequest(r.id, 'sales_return_to_to', { reason: 'Because.' }, people.holder), withCode('FORBIDDEN'));
      assert.equal(await stateOf(r.id), 'SALES_READY');
      assert.equal((await transitionCustomCableRequest(r.id, 'sales_return_to_to', { reason: 'Recheck.' }, people.manager)).state, 'RETURNED_TO_TO');
    });

    it('an inquiry given to another rep between the check and the write: the in-transaction re-check refuses', async () => {
      const r = await request(people.holder.id!);
      // Simulates the race end state: the holder changed before the write transaction re-read it.
      await getPrisma()!.commercialInquiry.update({ where: { id: r.inquiryId! }, data: { salesAssigneeUserId: people.other.id } });
      await assert.rejects(transitionCustomCableRequest(r.id, 'sales_return_to_costing', { reason: 'Because.' }, people.holder), withCode('FORBIDDEN'));
      assert.equal(await stateOf(r.id), 'SALES_READY');
    });
  });

  describe('through the route', () => {
    async function withServer(fn: (base: string) => Promise<void>) {
      const app = express();
      app.use(express.json());
      app.use('/api/custom-cable-requests', customCableRouter);
      const server = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/custom-cable-requests`);
      } finally {
        await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
      }
    }
    const post = (url: string, auth: string, body: unknown) =>
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` }, body: JSON.stringify(body) });

    it('another rep 403, the assigned rep 200, a Sales manager 200, a customer 403', async () => {
      const customer = signTestToken({ id: `buyer-${stamp}`, name: 'Buyer', email: `buyer-${stamp}@test.local`, userType: 'customer', roles: ['CUSTOMER_USER'] });
      await withServer(async (base) => {
        const r1 = await request(people.holder.id!);
        const refused = await post(`${base}/${r1.id}/sales_return_to_costing`, tokens.other, { reason: 'Because.' });
        assert.equal(refused.status, 403);
        const body = (await refused.json()) as { code?: string; error?: string };
        assert.equal(body.code, 'FORBIDDEN');
        assert.equal(body.error, 'Only the assigned Sales user or a Sales manager can do this.');
        const cust = await post(`${base}/${r1.id}/sales_return_to_costing`, customer, { reason: 'Because.' });
        assert.equal(cust.status, 403);
        assert.equal(await stateOf(r1.id), 'SALES_READY');

        const ok = await post(`${base}/${r1.id}/sales_return_to_to`, tokens.holder, { reason: 'Armour changed.' });
        assert.equal(ok.status, 200, await ok.clone().text());
        assert.equal(await stateOf(r1.id), 'RETURNED_TO_TO');

        const r2 = await request(people.holder.id!);
        const mgr = await post(`${base}/${r2.id}/sales_return_to_costing`, tokens.manager, { reason: 'Recheck the price.' });
        assert.equal(mgr.status, 200, await mgr.clone().text());
        assert.equal(await stateOf(r2.id), 'COSTING_IN_PROGRESS');
      });
    });
  });
});
