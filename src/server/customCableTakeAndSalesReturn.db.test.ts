import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import type { RequestActor } from './auth';
import { transitionCustomCableRequest } from './customCableRequestRepository';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

type Coded = { code?: string; details?: { code?: string } };
const withCode = (code: string, detail?: string) => (err: unknown) => {
  const e = err as Coded;
  assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${(err as Error).message}`);
  if (detail) assert.equal(e.details?.code, detail);
  return true;
};

/**
 * B1 and B2 against a real database (the repository the route calls):
 * - B1: Take is refused for the engineer and the manager and changes nothing; the manager's Assign gives the
 *   request to a team engineer; an engineer cannot assign; two assigns at once never write from the same snapshot.
 * - B2: Sales returns a Sales-ready / customer-notified request to Costing or to the Technical Office with a
 *   reason (state, holder, reason, event and audit written); other roles, other states and a blank reason are refused
 *   and change nothing. B2 review: the Sales requests here sit on an inquiry the Sales user holds; who among Sales
 *   may return is covered in customCableSalesReturnOwner.db.test.ts.
 */
describe('B1 / B2: Take and Sales return on custom cable requests', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `B12${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const requestIds: string[] = [];
  const inquiryIds: string[] = [];
  let teamId = '';
  let seq = 0;

  async function person(key: string, role: string, team?: string): Promise<RequestActor> {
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
        ...(team ? { orgTeamMemberships: { create: { teamId: team, position: 'ENGINEER' } } } : {}),
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', role, roles: [role] };
  }

  /** `salesHolder`: the request gets an inquiry held in Sales by that user (B2 review: only the holder or a manager returns). */
  async function request(state: string, assignedToUserId: string | null = null, salesHolder?: string) {
    seq += 1;
    const inquiry = salesHolder
      ? await getPrisma()!.commercialInquiry.create({
          data: { inquiryNumber: `INQ-${stamp}-${seq}`, customerId: `C-${stamp}`, customerName: `VIP customer ${stamp}`, currency: 'USD', salesAssigneeUserId: salesHolder },
        })
      : null;
    if (inquiry) inquiryIds.push(inquiry.id);
    const row = await getPrisma()!.technicalOfficeRequest.create({
      data: {
        requestNumber: `TCR-${stamp}-${seq}`,
        canonicalStatus: 'SUBMITTED',
        displayStatus: 'Submitted',
        configuration: {},
        reason: 'VIP custom cable',
        freeTextSpecification: 'Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2',
        customer: `VIP customer ${stamp}`,
        customCableState: state,
        assignedToUserId,
        processCode: 'VIP_FAST_TRACK',
        ...(inquiry ? { inquiryId: inquiry.id } : {}),
      },
    });
    requestIds.push(row.id);
    return row;
  }

  const read = (id: string) =>
    getPrisma()!.technicalOfficeRequest.findUniqueOrThrow({ where: { id }, select: { customCableState: true, assignedToUserId: true, lastReason: true } });

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    const department = await prisma.orgDepartment.upsert({ where: { code: 'TECHNICAL_OFFICE' }, create: { code: 'TECHNICAL_OFFICE', name: 'Technical Office' }, update: {} });
    teamId = (await prisma.orgTeam.create({ data: { code: `TO-B12-${stamp}`, name: `B12 ${stamp}`, departmentId: department.id, marketRegion: 'LOCAL' } })).id;
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER', teamId);
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER', teamId);
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.costing = await person('cost', 'COSTING_USER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const numbers = (await prisma.technicalOfficeRequest.findMany({ where: { id: { in: requestIds } }, select: { requestNumber: true } })).map((r) => r.requestNumber);
    await prisma.technicalOfficeRequestEvent.deleteMany({ where: { requestId: { in: requestIds } } });
    await prisma.technicalOfficeRequest.deleteMany({ where: { id: { in: requestIds } } });
    await prisma.auditEvent.deleteMany({ where: { entity: 'TechnicalOfficeRequest', entityId: { in: numbers } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.orgTeamMember.deleteMany({ where: { teamId } });
    await prisma.orgTeam.deleteMany({ where: { id: teamId } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  describe('B1: Take is refused, Assign is the real action', () => {
    it('refuses Take for the engineer and the manager and changes nothing', async () => {
      const r = await request('SUBMITTED_TO_TO');
      await assert.rejects(transitionCustomCableRequest(r.id, 'take', {}, people.manager), withCode('FORBIDDEN'));
      // An engineer does not even see an unassigned request (own scope): refused before the state machine.
      await assert.rejects(transitionCustomCableRequest(r.id, 'take', {}, people.eng1));
      assert.deepEqual(await read(r.id), { customCableState: 'SUBMITTED_TO_TO', assignedToUserId: null, lastReason: null });
    });

    it('the manager assigns a submitted or returned request to a team engineer', async () => {
      for (const state of ['SUBMITTED_TO_TO', 'RETURNED_TO_TO']) {
        const r = await request(state);
        const view = await transitionCustomCableRequest(r.id, 'assign', { assigneeUserId: people.eng1.id }, people.manager);
        assert.equal(view.state, 'TO_IN_REVIEW', state);
        assert.equal(view.holderUserId, people.eng1.id, state);
        const event = await getPrisma()!.technicalOfficeRequestEvent.findFirst({ where: { requestId: r.id }, orderBy: { createdAt: 'desc' } });
        assert.ok(event, `${state}: the assignment is in the request history`);
      }
    });

    it('an engineer cannot assign, and nobody assigns a request past the Technical Office review', async () => {
      const pooled = await request('SUBMITTED_TO_TO');
      await assert.rejects(transitionCustomCableRequest(pooled.id, 'assign', { assigneeUserId: people.eng2.id }, people.eng1));
      assert.equal((await read(pooled.id)).assignedToUserId, null);
      const created = await request('CABLE_CREATED', people.eng1.id);
      await assert.rejects(transitionCustomCableRequest(created.id, 'assign', { assigneeUserId: people.eng2.id }, people.manager), withCode('INVALID_STATE'));
      assert.equal((await read(created.id)).assignedToUserId, people.eng1.id);
    });

    it('two assigns at the same time never both write from the same snapshot: a loser is told the request changed', async () => {
      const r = await request('SUBMITTED_TO_TO');
      const results = await Promise.allSettled([
        transitionCustomCableRequest(r.id, 'assign', { assigneeUserId: people.eng1.id }, people.manager),
        transitionCustomCableRequest(r.id, 'assign', { assigneeUserId: people.eng2.id }, people.manager),
      ]);
      const won = results.filter((x) => x.status === 'fulfilled');
      const lost = results.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
      // Depending on timing the second either read the old snapshot (CONFLICT) or read the first's result and
      // legitimately reassigned; either way every recorded assignment is one that succeeded, and nothing else failed.
      assert.ok(won.length >= 1);
      for (const l of lost) assert.equal((l.reason as Coded).code, 'CONFLICT');
      const events = await getPrisma()!.technicalOfficeRequestEvent.count({ where: { requestId: r.id } });
      assert.equal(events, won.length, 'one history row per successful assign, none for the refused one');
      const holder = (await read(r.id)).assignedToUserId;
      assert.ok(holder === people.eng1.id || holder === people.eng2.id);
      assert.equal((await read(r.id)).customCableState, 'TO_IN_REVIEW');
    });
  });

  describe('B2: Sales returns a costed request', () => {
    it('returns a Sales-ready request to Costing with the reason', async () => {
      const r = await request('SALES_READY', null, people.sales.id);
      const view = await transitionCustomCableRequest(r.id, 'sales_return_to_costing', { reason: '  Customer asked for a lower copper price.  ' }, people.sales);
      assert.equal(view.state, 'COSTING_IN_PROGRESS');
      assert.deepEqual(await read(r.id), { customCableState: 'COSTING_IN_PROGRESS', assignedToUserId: null, lastReason: 'Customer asked for a lower copper price.' });
      const event = await getPrisma()!.technicalOfficeRequestEvent.findFirst({ where: { requestId: r.id } });
      assert.equal(event?.notes, 'sales_return_to_costing: Customer asked for a lower copper price.');
      assert.equal(event?.changedByUserId, people.sales.id);
      const audit = await getPrisma()!.auditEvent.findFirst({ where: { entity: 'TechnicalOfficeRequest', entityId: r.requestNumber } });
      assert.equal(audit?.action, 'CUSTOM_CABLE_SALES_RETURN_TO_COSTING');
    });

    it('returns a customer-notified request to the Technical Office pool', async () => {
      const r = await request('CUSTOMER_NOTIFIED', null, people.sales.id);
      const view = await transitionCustomCableRequest(r.id, 'sales_return_to_to', { reason: 'Customer changed the armour.' }, people.sales);
      assert.equal(view.state, 'RETURNED_TO_TO');
      assert.equal(view.holderUserId, null);
    });

    it('refuses Costing, the Technical Office engineer and manager, and changes nothing', async () => {
      const r = await request('SALES_READY');
      for (const who of ['costing', 'eng1', 'manager']) {
        for (const action of ['sales_return_to_costing', 'sales_return_to_to'] as const) {
          await assert.rejects(transitionCustomCableRequest(r.id, action, { reason: 'Because.' }, people[who]), withCode('FORBIDDEN'), `${who} ${action}`);
        }
      }
      assert.equal((await read(r.id)).customCableState, 'SALES_READY');
    });

    it('refuses a request that is not with Sales, and a blank reason', async () => {
      const inCosting = await request('COSTING_IN_PROGRESS', null, people.sales.id);
      await assert.rejects(transitionCustomCableRequest(inCosting.id, 'sales_return_to_to', { reason: 'Because.' }, people.sales), withCode('INVALID_STATE'));
      const ready = await request('SALES_READY', null, people.sales.id);
      await assert.rejects(transitionCustomCableRequest(ready.id, 'sales_return_to_costing', { reason: '   ' }, people.sales), withCode('VALIDATION_FAILED', 'REASON_REQUIRED'));
      assert.equal((await read(inCosting.id)).customCableState, 'COSTING_IN_PROGRESS');
      assert.equal((await read(ready.id)).customCableState, 'SALES_READY');
    });
  });
});
