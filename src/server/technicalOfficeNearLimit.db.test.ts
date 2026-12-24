import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import type { RequestActor } from './auth';
import { workingMsBetween } from '../domain/quotationFlow';
import { isNearTechnicalOfficeLimit, salesTimer } from '../domain/technicalOfficeAssign';
import {
  getTechnicalOfficeEngineerDashboard,
  getTechnicalOfficeManagerDashboard,
  listTechnicalOfficeQuotations,
  resetTechnicalOfficeDashboardCache,
} from './quotationFlowService';
import { listTechnicalOfficeAssignQueue } from './technicalOfficeAssignService';
import { followUpCacheForTests, getTechnicalOfficeFollowUp, resetTechnicalOfficeFollowUpCache } from './technicalOfficeFollowUpService';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);
const HOUR = 60 * 60 * 1000;

/** The start of a round that has exactly `workingMs` of working time (Sunday to Thursday, Cairo) up to `now`. */
function sentForWorkingTime(workingMs: number, now: Date): Date {
  let lo = now.getTime() - 14 * 24 * HOUR;
  let hi = now.getTime();
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (workingMsBetween(new Date(mid), now) > workingMs) lo = mid;
    else hi = mid;
  }
  return new Date(hi);
}

/**
 * Re-review block 4 #1: "near the limit" compares unrounded working time everywhere. A round 47.95 working hours old
 * shows 2.00 days when rounded, but is not yet within a working day of the 3-day limit: no card counts it and no
 * list shows it. A round 48.05 hours old is near on every card and in every list. Every card equals its list.
 */
describe('Near the limit: the cards and the lists count the same rounds', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `NL${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const q: Record<string, string> = {};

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

  /** A quotation the engineer took the moment it was sent, `workingHours` of working time ago. */
  async function heldRound(key: string, workingHours: number, toStatus: 'IN_PROGRESS' | 'ON_HOLD' = 'IN_PROGRESS') {
    const prisma = getPrisma()!;
    const sent = sentForWorkingTime(workingHours * HOUR, new Date());
    const number = `INQ-${stamp}-${key}`;
    const inquiry = await prisma.commercialInquiry.create({
      data: { inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: number, marketRegion: 'LOCAL', createdAt: sent },
    });
    const flow = await prisma.quotationFlow.create({
      data: {
        inquiryId: inquiry.id,
        inquiryGroupKey: number,
        stage: 'TECHNICAL_OFFICE',
        toStatus,
        holderUserId: people.eng.id,
        lastHolderUserId: people.eng.id,
        salesUserId: people.sales.id,
        sentToTechnicalOfficeAt: sent,
        stageEnteredAt: sent,
        lastAction: 'take',
        lastActionAt: sent,
        roundNo: 1,
      },
    });
    const step = (action: string, status: string) => ({
      flowId: flow.id,
      inquiryId: inquiry.id,
      inquiryGroupKey: number,
      versionNo: 1,
      action,
      department: 'TECHNICAL_OFFICE',
      toStage: 'TECHNICAL_OFFICE',
      toStatus: status,
      actorUserId: people.eng.id,
      createdAt: sent,
    });
    await prisma.quotationFlowEvent.createMany({ data: [step('send_to_technical_office', 'IN_BOX'), step('take', toStatus)] });
    q[key] = inquiry.id;
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    await heldRound('JUST_UNDER', 47.95);
    await heldRound('JUST_OVER', 48.05);
    await heldRound('HELD_ON_HOLD', 48.05, 'ON_HOLD');
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    resetTechnicalOfficeFollowUpCache();
    await disconnectPrisma();
  });

  it('the rule compares unrounded working time', () => {
    assert.equal(isNearTechnicalOfficeLimit({ workingMs: 47.95 * HOUR, late: false }, 'IN_PROGRESS'), false);
    assert.equal(isNearTechnicalOfficeLimit({ workingMs: 48 * HOUR, late: false }, 'IN_PROGRESS'), true);
    assert.equal(isNearTechnicalOfficeLimit({ workingMs: 60 * HOUR, late: false }, 'ON_HOLD'), false);
    assert.equal(isNearTechnicalOfficeLimit({ workingMs: 80 * HOUR, late: true }, 'IN_PROGRESS'), false);
  });

  it("the engineer's card, their near-limit list and their follow-up page agree: 47.95 h is not near, 48.05 h is", async () => {
    const card = (await getTechnicalOfficeEngineerDashboard(people.eng)).mineNearLimit;
    const list = await listTechnicalOfficeQuotations({ scope: 'mine', nearOnly: true }, people.eng);
    const followUp = await getTechnicalOfficeFollowUp({ scope: 'engineer', id: people.eng.id }, people.eng, new Date());
    assert.deepEqual(list.rows.map((r) => r.inquiryId), [q.JUST_OVER]);
    assert.equal(card, list.total);
    assert.equal(followUp.now.nearLimit, list.total);
  });

  it("the manager's card equals the office's near-limit list", async () => {
    resetTechnicalOfficeDashboardCache();
    const card = (await getTechnicalOfficeManagerDashboard(people.manager)).status.nearLimit;
    const list = await listTechnicalOfficeQuotations({ scope: 'all', nearOnly: true, pageSize: 100 }, people.manager);
    assert.equal(card, list.total);
    const ids = list.rows.map((r) => r.inquiryId);
    assert.ok(ids.includes(q.JUST_OVER));
    assert.ok(!ids.includes(q.JUST_UNDER) && !ids.includes(q.HELD_ON_HOLD));
  });

  it("the Assign screen's row badge says NEAR for exactly the rows the near-limit card lists (round 3, block 4)", async () => {
    const mine = new Set(Object.values(q));
    const open = await listTechnicalOfficeAssignQueue({ view: 'open', source: 'SALES', salesUserId: people.sales.id, pageSize: 100 }, people.manager);
    const tone = new Map(open.rows.filter((r) => r.inquiryId && mine.has(r.inquiryId)).map((r) => [r.inquiryId, r.timer.tone]));
    assert.equal(tone.get(q.JUST_UNDER), 'ON_TIME', '47.95 h shows 2.0 days but is not near the limit');
    assert.equal(tone.get(q.JUST_OVER), 'NEAR');
    assert.equal(tone.get(q.HELD_ON_HOLD), 'PAUSED');
    const near = await listTechnicalOfficeAssignQueue({ view: 'near_limit', source: 'SALES', salesUserId: people.sales.id, pageSize: 100 }, people.manager);
    const nearIds = near.rows.map((r) => r.inquiryId).filter((id) => id && mine.has(id));
    assert.deepEqual(nearIds, [...tone].filter(([, t]) => t === 'NEAR').map(([id]) => id));
    // The rule on its own: the rounded days alone no longer decide.
    assert.equal(salesTimer({ technicalOfficeWorkingDays: 2, technicalOfficeTone: 'ON_TIME', technicalOfficeWorkingMs: 47.9 * HOUR }, 'IN_PROGRESS').tone, 'ON_TIME');
    assert.equal(salesTimer({ technicalOfficeWorkingDays: 2, technicalOfficeTone: 'ON_TIME', technicalOfficeWorkingMs: 48 * HOUR }, 'IN_PROGRESS').tone, 'NEAR');
  });

  it('the follow-up page is kept once per page (office has no id) and expired pages are dropped (re-review block 4 #3)', async () => {
    resetTechnicalOfficeFollowUpCache();
    const a = await getTechnicalOfficeFollowUp({ scope: 'office' }, people.manager);
    const b = await getTechnicalOfficeFollowUp({ scope: 'office', id: 'anything' }, people.manager);
    assert.equal(a, b, 'an id sent with the office scope does not make another page');
    assert.equal(followUpCacheForTests.size(), 1);
    await getTechnicalOfficeFollowUp({ scope: 'engineer', id: people.eng.id }, people.manager);
    assert.equal(followUpCacheForTests.size(), 2);
    followUpCacheForTests.age(10 * 60 * 1000);
    await getTechnicalOfficeFollowUp({ scope: 'team', id: 'LOCAL' }, people.manager);
    assert.equal(followUpCacheForTests.size(), 1, 'the expired pages were removed when a new one was kept');
  });
});
