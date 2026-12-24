import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import {
  getQuotationFlow,
  listDepartmentQuotations,
  listSalesQuotationFlows,
  listTechnicalOfficeQuotations,
  runQuotationFlowAction,
  setQuotationRouting,
} from './quotationFlowService';
import { FLOW_ACTIONS, FLOW_LOCK_META_KEY } from '../domain/quotationFlow';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Eland (VIP Fast Track) keeps its own flow: no step of the Technical Office path runs on it, for any role,
 * nothing is written to it (no path row, no event, no lock in its metadata, no notice), and it shows in
 * no list of the path. The customer pages themselves are checked in
 * src/components/customer/elandPathIsolation.test.tsx.
 */
describe('Eland (VIP) inquiries stay off the Technical Office path', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `QE${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let vip: { id: string; inquiryNumber: string; commercialMetadata: unknown };

  async function person(key: string, role: string): Promise<RequestActor> {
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
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role] };
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.engineer = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await person('cost', 'COSTING_USER');
    people.procurement = await person('proc', 'PROCUREMENT_USER');
    people.planning = await person('plan', 'PLANNING_USER');
    const number = `INQ-${stamp}-ELAND`;
    vip = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `ELAND ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'SYSTEM_DEFAULT', keep: 'me' },
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
      select: { id: true, inquiryNumber: true, commercialMetadata: true },
    });
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('every step of the path is refused, whoever asks', async () => {
    for (const action of FLOW_ACTIONS) {
      for (const who of Object.values(people)) {
        await assert.rejects(
          runQuotationFlowAction(vip.id, { action, comment: 'try', marketRegion: 'LOCAL', targetUserId: people.engineer.id, answer: 'AVAILABLE' }, who),
          /VIP Fast Track/,
          `${action} by ${who.roles?.[0]} was not refused as VIP`
        );
      }
    }
    await assert.rejects(setQuotationRouting(vip.id, { marketRegion: 'LOCAL', priority: 'URGENT' }, people.sales), /VIP Fast Track/);
  });

  it('nothing was written to the inquiry, and nobody was told', async () => {
    const prisma = getPrisma()!;
    assert.equal(await prisma.quotationFlow.count({ where: { inquiryId: vip.id } }), 0);
    assert.equal(await prisma.quotationFlowEvent.count({ where: { inquiryId: vip.id } }), 0);
    const now = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: vip.id }, select: { commercialMetadata: true, marketRegion: true, priority: true } });
    assert.deepEqual(now.commercialMetadata, vip.commercialMetadata);
    assert.equal(FLOW_LOCK_META_KEY in (now.commercialMetadata as object), false);
    assert.equal(now.marketRegion, null);
    assert.equal(now.priority, 'NORMAL');
    assert.equal(await prisma.userNotification.count({ where: { entityId: vip.id, eventCode: { startsWith: 'QUOTATION_FLOW_' } } }), 0);
  });

  it('it reads as off the path, with no buttons', async () => {
    const flow = await getQuotationFlow(vip.id, people.sales);
    assert.equal(flow.onTechnicalOfficePath, false);
    assert.deepEqual(flow.availableActions, []);
    assert.equal(flow.stage, 'SALES');
    assert.deepEqual(flow.events, []);
  });

  it('it is in no list of the path', async () => {
    const search = vip.inquiryNumber;
    assert.equal((await listSalesQuotationFlows({ search }, people.sales)).total, 0);
    for (const scope of ['box', 'mine', 'all', 'done_today']) {
      assert.equal((await listTechnicalOfficeQuotations({ scope, search }, people.manager)).total, 0, `Technical Office ${scope}`);
    }
    assert.equal((await listDepartmentQuotations('costing', { search }, people.costing)).total, 0);
    assert.equal((await listDepartmentQuotations('procurement', { search }, people.procurement)).total, 0);
    assert.equal((await listDepartmentQuotations('planning', { search }, people.planning)).total, 0);
  });
});
