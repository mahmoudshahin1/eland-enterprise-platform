import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import type { RequestActor } from './auth';
import { resetTechnicalOfficeDashboardCache } from './quotationFlowService';
import { getTechnicalOfficeManagerOverview } from './technicalOfficeManagerOverviewService';
import { countVipDoneRows, doneSinceOf, getTechnicalOfficeAssignSummary, listTechnicalOfficeAssignQueue } from './technicalOfficeAssignService';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R3 on the server: the manager's Dashboard page (Local / Export split, each engineer's done count,
 * average working time in Sunday-to-Thursday working days, on-time share, for this week and this month)
 * and the Incoming list's Due filter (ignored on finished views), Released this week / month views
 * (the VIP count exact), the "Received today" list, and the whole office counting every round.
 *
 * The Dashboard is read "as of" Thursday 11 March 2027, 14:00 Cairo (UTC+2), a period no other test
 * writes to; the Incoming list reads the real clock, so its steps are written relative to now.
 */
describe('Technical Office manager Dashboard and Incoming list', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `MO${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const q: Record<string, string> = {};
  const NOW = new Date('2027-03-11T12:00:00.000Z');
  const SEND = 'send_to_technical_office';

  async function person(key: string, role: string, teamId?: string): Promise<RequestActor> {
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
        ...(teamId ? { orgTeamMemberships: { create: { teamId, position: 'ENGINEER' } } } : {}),
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role] };
  }

  type Step = [action: string, toStage: string, toStatus: string, actor: string | null, at: Date];

  async function quotation(key: string, region: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA', steps: Step[], holder: string | null = null) {
    const prisma = getPrisma()!;
    const number = `INQ-${stamp}-${key}`;
    const last = steps[steps.length - 1];
    const lastSend = [...steps].reverse().find((s) => s[0] === SEND);
    const inquiry = await prisma.commercialInquiry.create({
      data: { inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: number, marketRegion: region, createdAt: steps[0][4], lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16' }] } },
    });
    const flow = await prisma.quotationFlow.create({
      data: {
        inquiryId: inquiry.id,
        inquiryGroupKey: number,
        stage: last[1],
        toStatus: last[2],
        holderUserId: holder,
        lastHolderUserId: holder ?? last[3],
        salesUserId: people.sales.id,
        sentToTechnicalOfficeAt: lastSend ? lastSend[4] : null,
        stageEnteredAt: last[4],
        lastAction: last[0],
        lastActionAt: last[4],
        roundNo: steps.filter((s) => s[0] === SEND).length,
      },
    });
    for (const [action, toStage, toStatus, actor, at] of steps) {
      await prisma.quotationFlowEvent.create({ data: { flowId: flow.id, inquiryId: inquiry.id, inquiryGroupKey: number, versionNo: 1, action, department: 'TECHNICAL_OFFICE', toStage, toStatus, actorUserId: actor, createdAt: at } });
    }
    q[key] = inquiry.id;
    return { id: inquiry.id, number };
  }

  const d = (iso: string) => new Date(iso);
  let baseline: Awaited<ReturnType<typeof getTechnicalOfficeManagerOverview>>;

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    const department = await prisma.orgDepartment.upsert({ where: { code: 'TECHNICAL_OFFICE' }, create: { code: 'TECHNICAL_OFFICE', name: 'Technical Office' }, update: {} });
    const local = (await prisma.orgTeam.create({ data: { code: `TO-L-${stamp}`, name: `Local ${stamp}`, departmentId: department.id, marketRegion: 'LOCAL' } })).id;
    const europe = (await prisma.orgTeam.create({ data: { code: `TO-E-${stamp}`, name: `Europe ${stamp}`, departmentId: department.id, marketRegion: 'EXPORT_EUROPE' } })).id;
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.engL = await person('engl', 'TECHNICAL_OFFICE_ENGINEER', local);
    people.engE = await person('enge', 'TECHNICAL_OFFICE_ENGINEER', europe);
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    baseline = await getTechnicalOfficeManagerOverview({ period: 'week' }, people.manager, NOW);
    const L = people.engL.id as string;
    const E = people.engE.id as string;
    const S = people.sales.id as string;

    // Q1 Local: sent Sunday 7 March 10:00 Cairo, released Monday 10:00: 1.0 working day, on time, this week.
    await quotation('Q1', 'LOCAL', [
      [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, d('2027-03-07T08:00:00.000Z')],
      ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', L, d('2027-03-07T09:00:00.000Z')],
      ['release', 'COSTING', 'RELEASED', L, d('2027-03-08T08:00:00.000Z')],
    ]);
    // Q2 Europe: sent Wednesday 3 March, returned to Sales Wednesday 10 March: 5 working days (Friday and Saturday left out), late.
    await quotation('Q2', 'EXPORT_EUROPE', [
      [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, d('2027-03-03T08:00:00.000Z')],
      ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', E, d('2027-03-03T09:00:00.000Z')],
      ['return_to_sales', 'SALES', 'RETURNED_TO_SALES', E, d('2027-03-10T08:00:00.000Z')],
    ]);
    // Q3 Africa: in the box since Tuesday.
    await quotation('Q3', 'EXPORT_AFRICA', [[SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, d('2027-03-09T08:00:00.000Z')]]);
    // Q4 Local: held by the Local engineer now.
    await quotation(
      'Q4',
      'LOCAL',
      [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, d('2027-03-10T08:00:00.000Z')],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', L, d('2027-03-10T09:00:00.000Z')],
      ],
      L
    );
    // Q5 Local: released Tuesday 2 March, this month but not this week.
    await quotation('Q5', 'LOCAL', [
      [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, d('2027-03-01T08:00:00.000Z')],
      ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', L, d('2027-03-01T09:00:00.000Z')],
      ['release', 'COSTING', 'RELEASED', L, d('2027-03-02T08:00:00.000Z')],
    ]);
  });

  after(async () => {
    await disconnectPrisma();
  });

  it('only the manager reads the Dashboard', async () => {
    await assert.rejects(getTechnicalOfficeManagerOverview({ period: 'week' }, people.engL, NOW), /manager/);
  });

  it('splits this week by region: Local and Export received, finished and on time', async () => {
    const o = await getTechnicalOfficeManagerOverview({ period: 'week' }, people.manager, NOW);
    assert.equal(o.period, 'week');
    assert.equal(o.periodStart, '2027-03-07');
    const row = (label: string) => o.regions.rows.find((r) => r.label === label)!;
    const base = (label: string) => baseline.regions.rows.find((r) => r.label === label)!;
    assert.equal(row('Local').received, 2, 'Q1 and Q4 arrived this week');
    assert.equal(row('Local').finished, 1);
    assert.equal(row('Local').released, 1);
    assert.equal(row('Local').onTimePct, 100);
    assert.equal(row('Export Europe').received, 0, 'Q2 arrived last week');
    assert.equal(row('Export Europe').finished, 1);
    assert.equal(row('Export Europe').returned, 1);
    assert.equal(row('Export Europe').onTimePct, 0);
    assert.equal(row('Export Africa').received, 1);
    assert.equal(o.regions.exportTotal.received, 1);
    assert.equal(o.regions.exportTotal.finished, 1);
    assert.equal(o.regions.total.finished, 2);
    assert.equal(o.regions.total.onTimePct, 50);
    // Open now: Q3 waits in the Africa box, Q4 is worked on in Local (other tests may hold open rows too).
    assert.equal(row('Export Africa').inBox - base('Export Africa').inBox, 1);
    assert.equal(row('Local').working - base('Local').working, 1);
  });

  it('gives each engineer the quotations held now, the done count, the average working days and the on-time share', async () => {
    const week = await getTechnicalOfficeManagerOverview({ period: 'week' }, people.manager, NOW);
    const l = week.engineers.find((e) => e.id === people.engL.id)!;
    assert.deepEqual(
      l.current.map((c) => c.inquiryId),
      [q.Q4]
    );
    assert.equal(l.current[0].statusLabel, 'In progress');
    assert.equal(l.open, 1);
    assert.equal(l.finished, 1);
    assert.equal(l.avgWorkingDays, 1);
    assert.equal(l.onTimePct, 100);
    const e = week.engineers.find((x) => x.id === people.engE.id)!;
    assert.equal(e.open, 0);
    assert.equal(e.finished, 1);
    assert.equal(e.released, 0);
    assert.equal(e.avgWorkingDays, 5);
    assert.equal(e.onTimePct, 0);
    const month = await getTechnicalOfficeManagerOverview({ period: 'month' }, people.manager, NOW);
    assert.equal(month.periodStart, '2027-03-01');
    const today = await getTechnicalOfficeManagerOverview({ period: 'today' }, people.manager, NOW);
    assert.equal(today.periodStart, '2027-03-11');
    assert.equal(today.engineers.find((x) => x.id === people.engL.id)!.finished, 0);
    assert.equal(today.regions.total.received, 0);
    const lm = month.engineers.find((x) => x.id === people.engL.id)!;
    assert.equal(lm.finished, 2);
    assert.equal(lm.released, 2);
    assert.equal(lm.avgWorkingDays, 1);
    assert.equal(month.regions.rows.find((r) => r.label === 'Local')!.received, 3);
    assert.equal(month.regions.exportTotal.received, 2);
    assert.equal(month.regions.total.finished, 3);
  });

  it('Incoming: Released this week and this month list the versions released in the period, Sales and VIP counted on the cards', async () => {
    resetTechnicalOfficeDashboardCache();
    const now = new Date();
    const L = people.engL.id as string;
    const S = people.sales.id as string;
    const thisWeek = await quotation('R1', 'LOCAL', [
      [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, new Date(now.getTime() - 3 * 60_000)],
      ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', L, new Date(now.getTime() - 2 * 60_000)],
      ['release', 'COSTING', 'RELEASED', L, new Date(now.getTime() - 60_000)],
    ]);
    const weekStart = doneSinceOf('released_week', now);
    const monthStart = doneSinceOf('released_month', now);
    const beforeWeek = new Date(weekStart.getTime() - 60 * 60_000);
    const earlier = await quotation('R2', 'LOCAL', [
      [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, new Date(beforeWeek.getTime() - 60 * 60_000)],
      ['release', 'COSTING', 'RELEASED', L, beforeWeek],
    ]);
    const week = await listTechnicalOfficeAssignQueue({ view: 'released_week', search: stamp }, people.manager);
    const numbers = week.rows.map((r) => r.number);
    assert.ok(numbers.includes(thisWeek.number));
    assert.ok(!numbers.includes(earlier.number));
    assert.ok(!numbers.includes(`INQ-${stamp}-Q4`), 'open work is not released');
    const month = await listTechnicalOfficeAssignQueue({ view: 'released_month', search: stamp }, people.manager);
    assert.equal(month.rows.map((r) => r.number).includes(earlier.number), beforeWeek >= monthStart);
    const summary = await getTechnicalOfficeAssignSummary(people.manager);
    assert.ok(summary.cards.released_week.sales >= 1);
    assert.ok(summary.cards.released_month.total >= summary.cards.released_week.total);
    // A released list filtered to the engineer who released it.
    const mine = await listTechnicalOfficeAssignQueue({ view: 'released_week', search: stamp, engineerId: L }, people.manager);
    assert.ok(mine.rows.some((r) => r.number === thisWeek.number));
    const other = await listTechnicalOfficeAssignQueue({ view: 'released_week', search: stamp, engineerId: people.engE.id }, people.manager);
    assert.equal(other.rows.length, 0);
  });

  it('Incoming: the Due filter adds late or close to the limit on top of the status', async () => {
    const now = new Date();
    const E = people.engE.id as string;
    const S = people.sales.id as string;
    const old = new Date(now.getTime() - 12 * 24 * 60 * 60_000);
    const late = await quotation(
      'D1',
      'EXPORT_EUROPE',
      [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, old],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', E, new Date(old.getTime() + 60_000)],
      ],
      E
    );
    const fresh = await quotation(
      'D2',
      'EXPORT_EUROPE',
      [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, new Date(now.getTime() - 60_000)],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', E, new Date(now.getTime() - 30_000)],
      ],
      E
    );
    const lateInProgress = await listTechnicalOfficeAssignQueue({ view: 'in_progress', due: 'late', search: stamp }, people.manager);
    const lateNumbers = lateInProgress.rows.map((r) => r.number);
    assert.ok(lateNumbers.includes(late.number));
    assert.ok(!lateNumbers.includes(fresh.number));
    const all = await listTechnicalOfficeAssignQueue({ view: 'in_progress', search: stamp }, people.manager);
    assert.ok(all.rows.some((r) => r.number === fresh.number) && all.rows.some((r) => r.number === late.number));
    const near = await listTechnicalOfficeAssignQueue({ view: 'open', due: 'near_limit', search: stamp }, people.manager);
    assert.ok(!near.rows.some((r) => r.number === late.number || r.number === fresh.number));
    const boxLate = await listTechnicalOfficeAssignQueue({ view: 'unassigned', due: 'late', search: stamp }, people.manager);
    assert.ok(!boxLate.rows.some((r) => r.number === late.number), 'a held quotation is not in the box');
  });

  it('Incoming: the finished views ignore Due, so Sales and VIP rows list the same with or without it', async () => {
    for (const view of ['done_today', 'released_week', 'released_month']) {
      const plain = await listTechnicalOfficeAssignQueue({ view, search: stamp }, people.manager);
      for (const due of ['late', 'near_limit']) {
        const withDue = await listTechnicalOfficeAssignQueue({ view, due, search: stamp }, people.manager);
        assert.equal(withDue.total, plain.total, `${view} with ${due}`);
        assert.deepEqual(
          withDue.rows.map((r) => r.key),
          plain.rows.map((r) => r.key),
          `${view} with ${due}`
        );
      }
    }
    // On open work Due still filters.
    const open = await listTechnicalOfficeAssignQueue({ view: 'in_progress', search: stamp }, people.manager);
    const late = await listTechnicalOfficeAssignQueue({ view: 'in_progress', due: 'late', search: stamp }, people.manager);
    assert.ok(late.total < open.total);
  });

  it('Incoming: "Received today" lists the Sales versions sent today, done or not; "today_open" those still open; no VIP request', async () => {
    const all = await listTechnicalOfficeAssignQueue({ received: 'today', search: stamp, pageSize: 100 }, people.manager);
    const numbers = all.rows.map((r) => r.number);
    assert.ok(numbers.includes(`INQ-${stamp}-R1`), 'R1 was sent and released today');
    assert.ok(numbers.includes(`INQ-${stamp}-D2`), 'D2 was sent today and is worked on');
    assert.ok(!numbers.includes(`INQ-${stamp}-D1`), 'D1 was sent days ago');
    assert.ok(all.rows.every((r) => r.kind === 'SALES'));
    const open = await listTechnicalOfficeAssignQueue({ received: 'today_open', search: stamp, pageSize: 100 }, people.manager);
    const openNumbers = open.rows.map((r) => r.number);
    assert.ok(openNumbers.includes(`INQ-${stamp}-D2`));
    assert.ok(!openNumbers.includes(`INQ-${stamp}-R1`), 'released: done');
    // Status and Due do not apply to it.
    const withView = await listTechnicalOfficeAssignQueue({ received: 'today', view: 'on_hold', due: 'late', search: stamp, pageSize: 100 }, people.manager);
    assert.equal(withView.total, all.total);
  });

  it('Released this week / month: the VIP count is exact (grouped per inquiry, cancelled and returned requests left out)', async () => {
    const prisma = getPrisma()!;
    const since = doneSinceOf('released_week', new Date());
    const before = await countVipDoneRows(since);
    const inquiry = await prisma.commercialInquiry.create({
      data: { inquiryNumber: `INQ-${stamp}-VIPX`, customerId: `C-${stamp}`, customerName: `VIP ${stamp}`, inquiryGroupKey: `INQ-${stamp}-VIPX`, marketRegion: 'LOCAL' },
    });
    const request = async (key: string, inquiryId: string | null, state: string, cancelled = false) => {
      const r = await prisma.technicalOfficeRequest.create({
        data: {
          requestNumber: `TCR-${stamp}-${key}`,
          canonicalStatus: 'IN_COSTING',
          displayStatus: 'In costing',
          configuration: {},
          reason: `VIP ${stamp}`,
          customer: `VIP ${stamp}`,
          inquiryId,
          customCableState: state,
          cancelledAt: cancelled ? new Date() : null,
        },
      });
      // Sent on twice in the period: still one request.
      for (const at of [new Date(Date.now() - 120_000), new Date(Date.now() - 60_000)]) {
        await prisma.technicalOfficeRequestEvent.create({ data: { requestId: r.id, toCanonicalStatus: 'IN_COSTING', toDisplayStatus: 'In costing', metadata: { action: 'approve' }, createdAt: at } });
      }
    };
    await request('X1', inquiry.id, 'COSTING_IN_PROGRESS');
    await request('X2', inquiry.id, 'COSTING_IN_PROGRESS');
    await request('X3', null, 'COSTING_IN_PROGRESS');
    await request('X4', null, 'COSTING_IN_PROGRESS', true);
    await request('X5', null, 'RETURNED_TO_TO');
    assert.equal((await countVipDoneRows(since)) - before, 2, 'one row for the inquiry with two cables, one for the request with none');
    resetTechnicalOfficeDashboardCache();
    const summary = await getTechnicalOfficeAssignSummary(people.manager);
    assert.equal(summary.cards.released_week.vip, await countVipDoneRows(since));
    const list = await listTechnicalOfficeAssignQueue({ view: 'released_week', source: 'VIP', pageSize: 100 }, people.manager);
    if (!list.vipLimited) assert.equal(list.total, summary.cards.released_week.vip, 'the list holds them all when it is not limited');
    await prisma.technicalOfficeRequestEvent.deleteMany({ where: { request: { requestNumber: { startsWith: `TCR-${stamp}-X` } } } });
    await prisma.technicalOfficeRequest.deleteMany({ where: { requestNumber: { startsWith: `TCR-${stamp}-X` } } });
  });

  it('the whole office counts every round finished in the period, also by an engineer deactivated since (matches the regions Total)', async () => {
    const prisma = getPrisma()!;
    const gone = await person('gone', 'TECHNICAL_OFFICE_ENGINEER');
    const S = people.sales.id as string;
    // Sent Wednesday 10 March, released Thursday 11 March 08:00 Cairo by an engineer deactivated after.
    await quotation('Q6', 'LOCAL', [
      [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', S, d('2027-03-10T10:00:00.000Z')],
      ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', gone.id as string, d('2027-03-10T11:00:00.000Z')],
      ['release', 'COSTING', 'RELEASED', gone.id as string, d('2027-03-11T06:00:00.000Z')],
    ]);
    await prisma.userAccount.update({ where: { id: gone.id as string }, data: { isActive: false } });
    const o = await getTechnicalOfficeManagerOverview({ period: 'today' }, people.manager, NOW);
    assert.equal(o.engineers.some((e) => e.id === gone.id), false, 'no row for a deactivated engineer');
    assert.equal(o.total.finished, o.regions.total.finished);
    assert.ok(o.total.finished >= 1);
    assert.equal(o.total.onTimePct, o.regions.total.onTimePct);
  });
});
