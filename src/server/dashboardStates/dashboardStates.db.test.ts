/**
 * R13-15 on a real database: every figure of the new dashboards is the number of rows of the list it opens, and each reader gets only
 * their scope. Rows carry the stamp; the test deletes only its own.
 */
import assert from 'node:assert/strict';
import { REQUEST_FILE } from '../requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import type { RequestActor } from '../auth';
import { disconnectPrisma, getPrisma } from '../db';
import { deleteSalesTeams, deleteTestInquiries, joinSalesTeam, testPerson } from '../costingDoneTestFixture';
import { ensureIdentitySeed } from '../identityService';
import { cairoDayStart, listSalesQuotationFlows, listTechnicalOfficeQuotations, runQuotationFlowAction } from '../quotationFlowService';
import { cairoYmd } from '../../domain/technicalOfficeMetrics';
import type { OfficeListKey } from '../../domain/dashboardStates';
import { listTechnicalOfficeAssignQueue } from '../technicalOfficeAssignService';
import { getOfficeEngineerFigures, getOfficeManagerFigures, resetOfficeDashboardCache } from './officeDashboardService';
import { officeScopeKey } from './officeWork';
import { getSalesStates } from './salesStates';
import { getSalesDashboard } from '../salesDashboardService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);
const DAY = 86_400_000;
type Region = 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA';

describe('R13-15 dashboard figures, their lists and their scope', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `DS${Date.now().toString(36)}`;
  const p: Record<string, RequestActor> = {};
  const id: Record<string, string> = {};

  async function draft(key: string, rep: RequestActor, region: Region) {
    const number = `INQ-${stamp}-${key}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: rep.name,
        marketRegion: region,
        commercialMetadata: { salesUserId: rep.id, inquiryProcessSource: 'CREATED_BY_SALES' },
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000, drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode: 'D1', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 0 }] } }] },
      },
    });
    id[key] = row.id;
    return row.id;
  }
  async function sent(key: string, rep: RequestActor, region: Region) {
    await draft(key, rep, region);
    await runQuotationFlowAction(id[key], { action: 'send_to_technical_office', marketRegion: region, priority: 'NORMAL' }, rep);
  }
  /** Moves a quotation's whole path to `at` (one minute a step), as if it had all happened then. */
  async function happenedAt(key: string, at: Date) {
    const prisma = getPrisma()!;
    const events = await prisma.quotationFlowEvent.findMany({ where: { inquiryId: id[key] }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    for (const [i, e] of events.entries()) await prisma.quotationFlowEvent.update({ where: { id: e.id }, data: { createdAt: new Date(at.getTime() + i * 60_000) } });
    await prisma.commercialInquiry.update({ where: { id: id[key] }, data: { createdAt: new Date(at.getTime() - 60_000) } });
    await prisma.quotationFlow.update({ where: { inquiryId: id[key] }, data: { stageEnteredAt: at, sentToTechnicalOfficeAt: at, lastActionAt: at } });
  }
  async function setStepAt(key: string, action: string, at: Date) {
    await getPrisma()!.quotationFlowEvent.updateMany({ where: { inquiryId: id[key], action }, data: { createdAt: at } });
  }
  const officeList = async (state: OfficeListKey, who: RequestActor, period = 'week') => listTechnicalOfficeQuotations({ scope: 'all', state, period, pageSize: 100 }, who);
  const salesList = async (state: string, who: RequestActor, scope: 'mine' | 'all') => listSalesQuotationFlows({ scope, state, pageSize: 100 }, who);
  const ids = (page: { rows: Array<{ inquiryId: string }> }) => page.rows.map((r) => r.inquiryId);

  before(async () => {
    await ensureIdentitySeed();
    p.rep = await testPerson(stamp, 'rep', 'SALES_REPRESENTATIVE');
    p.rep2 = await testPerson(stamp, 'rep2', 'SALES_REPRESENTATIVE');
    p.local = await testPerson(stamp, 'localmgr', 'SALES_MANAGER');
    p.africa = await testPerson(stamp, 'africamgr', 'SALES_MANAGER');
    p.none = await testPerson(stamp, 'nomgr', 'SALES_MANAGER');
    p.head = await testPerson(stamp, 'head', 'SALES_MANAGER');
    p.mgr = await testPerson(stamp, 'tomgr', 'TECHNICAL_OFFICE_MANAGER');
    p.e1 = await testPerson(stamp, 'eng1', 'TECHNICAL_OFFICE_ENGINEER');
    p.e2 = await testPerson(stamp, 'eng2', 'TECHNICAL_OFFICE_ENGINEER');
    await joinSalesTeam(stamp, p.local, 'LOCAL');
    await joinSalesTeam(stamp, p.africa, 'EXPORT_AFRICA');
    await getPrisma()!.userAccount.update({ where: { id: p.head.id as string }, data: { isHeadOfSales: true } });

    const long = new Date(Date.now() - 20 * DAY);
    await draft('DRAFT', p.rep, 'LOCAL');
    await sent('BOX', p.rep, 'LOCAL');
    await sent('BOXLATE', p.rep, 'LOCAL');
    await happenedAt('BOXLATE', long);
    await sent('MINE', p.rep, 'LOCAL');
    await runQuotationFlowAction(id.MINE, { action: 'take' }, p.e1);
    await sent('MINELATE', p.rep, 'LOCAL');
    await runQuotationFlowAction(id.MINELATE, { action: 'take' }, p.e1);
    await happenedAt('MINELATE', long);
    await sent('HOLD', p.rep2, 'LOCAL');
    await runQuotationFlowAction(id.HOLD, { action: 'take' }, p.e2);
    await runQuotationFlowAction(id.HOLD, { action: 'hold', comment: 'Waiting' }, p.e2);
    await happenedAt('HOLD', long);
    // Past the limit when it was put on hold, and on hold for more than 3 working days since.
    await setStepAt('HOLD', 'hold', new Date(Date.now() - 10 * DAY));
    await sent('RETURNED', p.rep, 'LOCAL');
    await runQuotationFlowAction(id.RETURNED, { action: 'take' }, p.e1);
    await runQuotationFlowAction(id.RETURNED, { action: 'return_to_sales', comment: 'Missing length' }, p.e1);
    await sent('AFRICA', p.rep2, 'EXPORT_AFRICA');
    // Issued to the customer this month.
    await draft('ISSUED', p.rep, 'LOCAL');
    await getPrisma()!.commercialInquiry.update({ where: { id: id.ISSUED }, data: { status: 'QUOTED' } });
    await getPrisma()!.quotationFlow.create({ data: { inquiryId: id.ISSUED, inquiryGroupKey: `INQ-${stamp}-ISSUED`, stage: 'SALES', toStatus: 'RELEASED', salesUserId: p.rep.id as string, sentToTechnicalOfficeAt: long } });
    await getPrisma()!.commercialQuotation.create({ data: { quotationNumber: `Q-${stamp}`, inquiryId: id.ISSUED, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, issuedAt: new Date() } });
  });
  after(async () => {
    const prisma = getPrisma()!;
    await prisma.emailOutbox.deleteMany({ where: { entityId: { in: Object.values(id) } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it("the manager's cards, days, needs and left lines are each the number of rows of their list", async () => {
    resetOfficeDashboardCache();
    const f = await getOfficeManagerFigures({ period: 'week' }, p.mgr);
    const check = async (key: OfficeListKey, count: number) => assert.equal((await officeList(key, p.mgr)).total, count, key);
    await check('finished', f.states.finished);
    await check('pending', f.states.pending);
    await check('late', f.states.late);
    await check('released', f.left.released);
    await check('returned', f.left.returned);
    await check('at_procurement', f.left.atProcurement);
    for (const n of f.needs) await check(n.key, n.count);
    const written = f.needs.flatMap((n) => n.rows.map((r) => r.inquiryId));
    assert.equal(new Set(written).size, written.length, 'a quotation is written once');
    for (const c of f.days) await check(c.key, c.count);
    assert.equal(f.states.pending + f.states.late, f.withTheOffice, 'Pending and Late are the open work');
    assert.equal(f.days.reduce((n, c) => n + c.count, 0), f.withTheOffice, 'the days add up to it too');
    const late = ids(await officeList('late', p.mgr));
    assert.ok(late.includes(id.BOXLATE) && late.includes(id.MINELATE));
    assert.ok(!late.includes(id.HOLD), 'on hold is pending, also past the limit');
    assert.ok(ids(await officeList('on_hold_long', p.mgr)).includes(id.HOLD));
    assert.ok(ids(await officeList('finished', p.mgr)).includes(id.RETURNED));
    assert.ok(f.states.onHoldPastLimit >= 1);
  });

  it('the other filters still narrow a counted list, and an unknown state changes nothing', async () => {
    const found = await listTechnicalOfficeQuotations({ scope: 'all', state: 'late', search: `INQ-${stamp}-BOXLATE`, pageSize: 50 }, p.mgr);
    assert.deepEqual(ids(found), [id.BOXLATE]);
    const plain = await listTechnicalOfficeQuotations({ scope: 'all', pageSize: 1 }, p.mgr);
    const unknown = await listTechnicalOfficeQuotations({ scope: 'all', state: 'constructor', pageSize: 1 }, p.mgr);
    assert.equal(unknown.total, plain.total);
  });

  it("the Assign screen keeps its own list when its request names a card's state", async () => {
    for (const view of ['open', 'unassigned']) {
      const own = await listTechnicalOfficeAssignQueue({ view, source: 'SALES', search: `INQ-${stamp}`, pageSize: 100 }, p.mgr);
      const named = await listTechnicalOfficeAssignQueue({ view, source: 'SALES', search: `INQ-${stamp}`, pageSize: 100, state: 'late', period: 'today' }, p.mgr);
      assert.ok(own.total > 2 && own.rows.some((r) => r.inquiryId === id.BOX), `${view}: more than the late ones`);
      assert.equal(named.total, own.total, view);
      assert.deepEqual(named.rows.map((r) => r.inquiryId), own.rows.map((r) => r.inquiryId));
    }
  });

  it('nothing of Sales that was not sent reaches the Technical Office, in a figure or in a list', async () => {
    const f = await getOfficeManagerFigures({ period: 'month' }, p.mgr, new Date());
    assert.ok(!JSON.stringify(f).includes(id.DRAFT) && !JSON.stringify(f).includes(id.ISSUED));
    for (const key of ['finished', 'pending', 'late', 'released', 'returned', 'at_procurement', 'in_box', 'day1'] as const) {
      const rows = ids(await officeList(key, p.mgr, 'month'));
      assert.ok(!rows.includes(id.DRAFT) && !rows.includes(id.ISSUED), key);
    }
  });

  it("an engineer's cards: their own late, the box in Pending, and never another engineer's work", async () => {
    const f = await getOfficeEngineerFigures(p.e1);
    assert.deepEqual(f.mine.map((r) => r.inquiryId), [id.MINELATE, id.MINE], 'oldest first');
    assert.equal(f.states.late, 1);
    assert.equal(f.states.finished, 1);
    assert.ok(f.boxLate >= 1);
    for (const [key, count] of [['finished', f.states.finished], ['pending', f.states.pending], ['late', f.states.late]] as const) {
      const list = await officeList(key, p.e1, 'today');
      assert.equal(list.total, count, key);
      assert.ok(!ids(list).includes(id.HOLD), `${key}: not another engineer's`);
    }
    assert.ok(ids(await officeList('pending', p.e1)).includes(id.BOXLATE), 'late in the box, nobody has it: in Pending');
    assert.equal((await getOfficeEngineerFigures(p.e2)).states.finished, 0);
  });

  it('a representative: only their own, and the card is the list', async () => {
    const s = await getSalesStates(p.rep);
    assert.equal(s.scope, 'mine');
    assert.deepEqual([s.states.finished, s.states.late], [1, 2]);
    // Open: the draft, the box, mine, returned; and the two late ones.
    assert.equal(s.states.pending, 4);
    for (const key of ['finished', 'pending', 'late'] as const) {
      const list = await salesList(key, p.rep, 'mine');
      assert.equal(list.total, s.states[key], key);
      assert.ok(!ids(list).includes(id.HOLD) && !ids(list).includes(id.AFRICA), `${key}: not another representative's`);
    }
    assert.ok(ids(await salesList('pending', p.rep, 'mine')).includes(id.DRAFT), 'a draft is pending, never late');
    assert.deepEqual(ids(await salesList('finished', p.rep, 'mine')), [id.ISSUED]);
  });

  it('a Sales manager: their regions; another region gives 0 and an empty list; the Head of Sales has every region', async () => {
    const local = await getSalesStates(p.local);
    for (const key of ['finished', 'pending', 'late'] as const) {
      const list = await salesList(key, p.local, 'all');
      assert.equal(list.total, local.states[key], key);
      assert.ok(!ids(list).includes(id.AFRICA), `${key}: no other region`);
    }
    assert.ok(ids(await salesList('pending', p.local, 'all')).includes(id.HOLD), 'on hold is pending');
    const lateAfrica = await salesList('late', p.africa, 'all');
    assert.ok(![id.BOXLATE, id.MINELATE].some((x) => ids(lateAfrica).includes(x)));
    assert.ok(ids(await salesList('pending', p.africa, 'all')).includes(id.AFRICA));

    const none = await getSalesStates(p.none);
    assert.deepEqual(none.states, { finished: 0, pending: 0, late: 0, open: 0, onHold: 0 });
    for (const key of ['finished', 'pending', 'late']) assert.equal((await salesList(key, p.none, 'all')).total, 0);

    const head = await getSalesStates(p.head);
    const headPending = ids(await listSalesQuotationFlows({ scope: 'all', state: 'pending', search: `INQ-${stamp}`, pageSize: 100 }, p.head));
    assert.ok(headPending.includes(id.AFRICA) && headPending.includes(id.BOX));
    assert.equal((await salesList('late', p.head, 'all')).total, head.states.late);
  });

  it('a priced offer that waits for Sales past the limit is late: counted beside "Priced, offer to approve" and marked in its list', async () => {
    const before = (await getSalesDashboard(p.local)).totals;
    const prisma = getPrisma()!;
    const priced = async (key: string, since: Date) => {
      await draft(key, p.rep, 'LOCAL');
      const group = `INQ-${stamp}-${key}`;
      const flow = await prisma.quotationFlow.create({ data: { inquiryId: id[key], inquiryGroupKey: group, stage: 'SALES', toStatus: 'RELEASED', salesUserId: p.rep.id as string, sentToTechnicalOfficeAt: since, stageEnteredAt: since } });
      await prisma.quotationFlowEvent.create({ data: { flowId: flow.id, inquiryId: id[key], inquiryGroupKey: group, action: 'costing_complete', department: 'COSTING', fromStage: 'COSTING', toStage: 'SALES', toStatus: 'RELEASED', createdAt: since } });
    };
    await priced('PRICEDLATE', new Date(Date.now() - 20 * DAY));
    await priced('PRICEDNEW', new Date());
    const after = await getSalesDashboard(p.local);
    assert.equal(after.totals.priced, before.priced + 2);
    assert.equal(after.totals.pricedLate, (before.pricedLate ?? 0) + 1, 'only the one past the limit');
    const list = await listSalesQuotationFlows({ scope: 'all', whereNow: 'PRICED', pageSize: 100 }, p.local);
    const mark = (key: string) => list.rows.find((r) => r.inquiryId === id[key])?.late;
    assert.deepEqual([mark('PRICEDLATE'), mark('PRICEDNEW')], [true, false]);
    assert.equal(list.rows.filter((r) => r.late).length, after.totals.pricedLate, 'the number is the marked rows');
    assert.match(after.attention.find((a) => a.key === 'PRICED')!.detail, new RegExp(`· ${after.totals.pricedLate} late$`));
    assert.equal((await getSalesStates(p.local)).states.open, after.totals.open, 'a priced offer is not open work');
  });

  it('negative: each figure refuses the other departments, and no kept figure crosses a scope', async () => {
    await assert.rejects(() => getOfficeManagerFigures({}, p.e1), /manager/i);
    await assert.rejects(() => getOfficeManagerFigures({}, p.rep), /manager/i);
    await assert.rejects(() => getOfficeEngineerFigures(p.rep), /Technical Office/);
    await assert.rejects(() => getSalesStates(p.e1), /Sales/);
    const manager = { technicalOffice: true, technicalOfficeManager: true } as never;
    const engineer = { technicalOffice: true, technicalOfficeManager: false } as never;
    assert.notEqual(officeScopeKey({ id: 'a', roles: manager }), officeScopeKey({ id: 'a', roles: engineer }));
    assert.notEqual(officeScopeKey({ id: 'a', roles: engineer }), officeScopeKey({ id: 'b', roles: engineer }));
  });

  it("the engineers' day counts Cairo days: before and after midnight", async () => {
    const midnight = cairoDayStart(cairoYmd(new Date()))!;
    const at = (minutes: number) => new Date(midnight.getTime() + minutes * 60_000);
    const finish = async (key: string) => {
      await sent(key, p.rep, 'LOCAL');
      await runQuotationFlowAction(id[key], { action: 'take' }, p.e2);
      await runQuotationFlowAction(id[key], { action: 'return_to_sales', comment: 'Missing length' }, p.e2);
    };
    // Sent 23:50 yesterday, finished 00:10 today.
    await finish('NIGHT');
    await setStepAt('NIGHT', 'send_to_technical_office', at(-10));
    await setStepAt('NIGHT', 'take', at(-5));
    await setStepAt('NIGHT', 'return_to_sales', at(10));
    // Sent 00:05 today, finished 00:20 today.
    await finish('MORNING');
    await setStepAt('MORNING', 'send_to_technical_office', at(5));
    await setStepAt('MORNING', 'take', at(6));
    await setStepAt('MORNING', 'return_to_sales', at(20));
    // Finished 23:59 yesterday: not in today's report.
    await finish('YESTERDAY');
    await setStepAt('YESTERDAY', 'send_to_technical_office', at(-60));
    await setStepAt('YESTERDAY', 'take', at(-30));
    await setStepAt('YESTERDAY', 'return_to_sales', at(-1));

    const f = await getOfficeManagerFigures({ period: 'today' }, p.mgr, at(23 * 60));
    const e2 = f.engineers.find((e) => e.id === p.e2.id)!;
    assert.deepEqual([e2.came, e2.finishedOfCame, e2.finishedEarlier, e2.assigned], [1, 1, 1, 1]);
    for (const key of ['came', 'finishedOfCame', 'finishedEarlier'] as const) {
      const rows = f.engineers.reduce((n, e) => n + e[key], 0) + (key === 'came' ? f.nobodyYet : 0);
      assert.equal(rows, f.office[key], `${key}: the rows add up to the office`);
    }
  });
});
