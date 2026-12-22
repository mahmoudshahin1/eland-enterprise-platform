import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { joinSalesTeam, deleteSalesTeams, testPerson } from '../costingDoneTestFixture';
import type { RequestActor } from '../auth';
import { DEFAULT_LATE_SCAN_DEPS as defaultDeps, lateStaysNow, runLateScan, type LateScanDeps } from './lateNoticeScan';
import { lateCountsByDepartment } from './lateReader';
import { lateScanSlotKey, tickLateScan } from './lateScanJob';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);
const DAY = 24 * 60 * 60 * 1000;

/**
 * R13 step 6L: the late scan on the local test database. Quotations are written straight into the path tables with
 * back-dated steps, so "late" does not depend on the day the test runs (14 days back is ten working days whatever the weekday).
 * Every scan is limited to this run's quotations (inquiryIds) and uses this run's own first-run marker, so the rest of the
 * database is not read for notices and nothing else is told.
 */
describe('R13 step 6L: the late scan tells once per stay', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `LT${Date.now().toString(36)}`;
  const baselineKey = `BASELINE-${stamp}`;
  const raceKey = `BASELINE-${stamp}-RACE`;
  const people: Record<string, RequestActor> = {};
  const created: string[] = [];
  const now = new Date();
  const ago = (days: number) => new Date(now.getTime() - days * DAY);

  async function quotation(
    name: string,
    opts: {
      stage: string;
      toStatus: string;
      holder?: RequestActor | null;
      status?: 'SUBMITTED' | 'QUOTED';
      region?: 'LOCAL' | 'EXPORT_AFRICA' | null;
      ownerUserId?: string | null;
      steps: Array<{ action: string; toStage: string; toStatus: string; at: Date }>;
    }
  ) {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${name}`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        status: opts.status ?? 'SUBMITTED',
        marketRegion: opts.region ?? null,
        inquiryGroupKey: `GRP-${stamp}-${name}`,
        commercialMetadata: opts.ownerUserId ? { createdByUserId: opts.ownerUserId } : {},
        createdAt: ago(30),
      },
    });
    const flow = await prisma.quotationFlow.create({
      data: {
        inquiryId: inquiry.id,
        inquiryGroupKey: inquiry.inquiryGroupKey,
        stage: opts.stage,
        toStatus: opts.toStatus,
        holderUserId: opts.holder?.id ?? null,
        salesUserId: opts.ownerUserId ?? null,
        sentToTechnicalOfficeAt: opts.steps.length ? opts.steps[0].at : null,
      },
    });
    created.push(inquiry.id);
    for (const step of opts.steps) await addStep(inquiry.id, flow.id, inquiry.inquiryGroupKey, step);
    return { inquiryId: inquiry.id, flowId: flow.id, groupKey: inquiry.inquiryGroupKey as string };
  }

  async function addStep(inquiryId: string, flowId: string, groupKey: string | null, step: { action: string; toStage: string; toStatus: string; at: Date }) {
    return getPrisma()!.quotationFlowEvent.create({
      data: { flowId, inquiryId, inquiryGroupKey: groupKey, action: step.action, department: step.toStage, toStage: step.toStage, toStatus: step.toStatus, createdAt: step.at },
    });
  }

  const bellsFor = (userId: string, inquiryId?: string) =>
    getPrisma()!.userNotification.findMany({ where: { userAccountId: userId, eventCode: 'QUOTATION_LATE', ...(inquiryId ? { entityId: inquiryId } : {}) } });
  const mailsFor = (inquiryId: string) => getPrisma()!.emailOutbox.count({ where: { eventCode: 'QUOTATION_LATE', entityId: inquiryId } });
  const noticeRows = (groupKey: string) => getPrisma()!.quotationLateNotice.findMany({ where: { inquiryKey: groupKey } });

  before(async () => {
    await ensureIdentitySeed();
    people.engineer1 = await testPerson(stamp, 'eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.engineer2 = await testPerson(stamp, 'eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.toManager = await testPerson(stamp, 'tomgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costingManager = await testPerson(stamp, 'costmgr', 'COSTING_MANAGER');
    people.costingUser = await testPerson(stamp, 'costusr', 'COSTING_USER');
    people.procurementManager = await testPerson(stamp, 'procmgr', 'PROCUREMENT_MANAGER');
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.salesMgr = await testPerson(stamp, 'salesmgr', 'SALES_MANAGER');
    await joinSalesTeam(stamp, people.salesMgr, 'LOCAL');
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.quotationLateNotice.deleteMany({ where: { OR: [{ inquiryKey: { contains: stamp } }, { stayKey: { in: [baselineKey, raceKey] } }] } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: Object.values(people).map((p) => p.id!) } } });
    await prisma.emailOutbox.deleteMany({ where: { entityId: { in: created } } }).catch(() => undefined);
    await prisma.notificationEventSetting.deleteMany({ where: { eventCode: 'QUOTATION_LATE', updatedBy: people.toManager?.id ?? 'none' } });
    await prisma.quotationFlowEvent.deleteMany({ where: { inquiryId: { in: created } } });
    await prisma.quotationFlow.deleteMany({ where: { inquiryId: { in: created } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: created } } });
    await deleteSalesTeams(stamp);
    await prisma.userAccount.deleteMany({ where: { id: { in: Object.values(people).map((p) => p.id!) } } });
    await disconnectPrisma();
  });

  let late1: { inquiryId: string; flowId: string; groupKey: string };
  let late2: { inquiryId: string; flowId: string; groupKey: string };
  let atCosting: { inquiryId: string; flowId: string; groupKey: string };
  let notLate: Awaited<ReturnType<typeof quotation>>;
  let draft: Awaited<ReturnType<typeof quotation>>;
  let issued: Awaited<ReturnType<typeof quotation>>;

  it('first run after deploy: each person gets ONE summary, never one notice per quotation', async () => {
    late1 = await quotation('to1', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holder: people.engineer1, steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', at: ago(14) }] });
    late2 = await quotation('to2', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', at: ago(14) }] });
    atCosting = await quotation('cost1', { stage: 'COSTING', toStatus: 'RELEASED', steps: [{ action: 'release', toStage: 'COSTING', toStatus: 'RELEASED', at: ago(14) }] });
    // Not late (one day in the department), a draft never sent, and an issued offer: none of them is told.
    notLate = await quotation('fresh', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holder: people.engineer2, steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', at: ago(0.2) }] });
    draft = await quotation('draft', { stage: 'SALES', toStatus: 'NOT_SENT', steps: [] });
    issued = await quotation('issued', { stage: 'SALES', toStatus: 'RELEASED', status: 'QUOTED', steps: [{ action: 'costing_complete', toStage: 'SALES', toStatus: 'RELEASED', at: ago(14) }] });
    const scope = created.slice();

    const first = await runLateScan({ now, inquiryIds: scope, baselineKey });
    assert.equal(first.baselineRun, true);
    assert.equal(first.late, 3, 'two at the Technical Office and one at Costing');
    assert.equal(first.noticed, 0, 'no per-quotation notices in the first run');

    const engineerBells = await bellsFor(people.engineer1.id!);
    assert.equal(engineerBells.length, 1);
    assert.equal(engineerBells[0].title, '1 quotation is late at Technical Office');
    const managerBells = await bellsFor(people.toManager.id!);
    assert.equal(managerBells.length, 1, 'the manager is told once, for both');
    assert.equal(managerBells[0].title, '2 quotations are late at Technical Office');
    assert.equal(managerBells[0].link, '/internal/technical-office');
    const costingBells = await bellsFor(people.costingManager.id!);
    assert.equal(costingBells.length, 1);
    assert.equal(costingBells[0].title, '1 quotation is late at Costing');
    assert.equal((await bellsFor(people.costingUser.id!)).length, 1, 'nobody holds it at Costing, so its users hear too');
    // The engineer with the fresh quotation, the one with nobody, and a Procurement manager (nothing late there) hear nothing.
    assert.equal((await bellsFor(people.engineer2.id!)).length, 0);
    assert.equal((await bellsFor(people.procurementManager.id!)).length, 0);
    assert.equal((await noticeRows(late1.groupKey)).length, 1, 'the stay is marked, so no notice is sent for it later');
    assert.equal((await noticeRows(notLate.groupKey)).length, 0);
    assert.equal((await noticeRows(draft.groupKey)).length, 0);
    assert.equal((await noticeRows(issued.groupKey)).length, 0);
  });

  it('a second scan right after tells nobody again', async () => {
    const again = await runLateScan({ now, inquiryIds: created.slice(), baselineKey });
    assert.equal(again.baselineRun, false);
    assert.equal(again.noticed, 0);
    assert.equal((await bellsFor(people.toManager.id!)).length, 1);
    assert.equal((await bellsFor(people.engineer1.id!)).length, 1);
  });

  it('a new late stay is one notice per recipient, even with two scans at once; the same stay is not told twice', async () => {
    const third = await quotation('to3', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holder: people.engineer2, steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', at: ago(14) }] });
    const scope = created.slice();
    const [a, b] = await Promise.all([runLateScan({ now, inquiryIds: scope, baselineKey }), runLateScan({ now, inquiryIds: scope, baselineKey })]);
    assert.equal(a.noticed + b.noticed, 1, 'one of the two scans wrote the notice row and told people');
    const rows = await noticeRows(third.groupKey);
    assert.equal(rows.length, 1);
    assert.equal((await bellsFor(people.engineer2.id!, third.inquiryId)).length, 1, 'the engineer');
    const managerBells = await bellsFor(people.toManager.id!, third.inquiryId);
    assert.equal(managerBells.length, 1, 'the Technical Office manager');
    assert.equal(managerBells[0].title, `INQ-${stamp}-to3 V1 is late at Technical Office`);
    assert.match(managerBells[0].message, /^.* has it\. Over 3 working days \(Sunday to Thursday\)\.$/);
    assert.equal(managerBells[0].link, `/internal/technical-office/quotations/${third.inquiryId}`);
    // A third scan later still tells nobody.
    const later = await runLateScan({ now: new Date(now.getTime() + 60_000), inquiryIds: scope, baselineKey });
    assert.equal(later.noticed, 0);
    assert.equal((await bellsFor(people.toManager.id!, third.inquiryId)).length, 1);
  });

  it('a return to the department is a new stay and is told again', async () => {
    const trip = await quotation('trip', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holder: people.engineer1, steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', at: ago(20) }] });
    const scope = created.slice();
    assert.equal((await runLateScan({ now, inquiryIds: scope, baselineKey })).noticed, 1);
    assert.equal((await noticeRows(trip.groupKey)).length, 1);
    // It goes to Procurement and comes back to the Technical Office ten days ago: a new stay, late again.
    await addStep(trip.inquiryId, trip.flowId, trip.groupKey, { action: 'send_to_procurement', toStage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT', at: ago(19) });
    await addStep(trip.inquiryId, trip.flowId, trip.groupKey, { action: 'procurement_reply', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', at: ago(10) });
    assert.equal((await runLateScan({ now, inquiryIds: scope, baselineKey })).noticed, 1);
    const rows = await noticeRows(trip.groupKey);
    assert.equal(rows.length, 2);
    assert.equal(new Set(rows.map((r) => r.stayKey)).size, 2);
    assert.equal((await bellsFor(people.engineer1.id!, trip.inquiryId)).length, 2, 'two stays, two notices');
  });

  it('Sales: the owner and the Sales Manager of the quotation\'s region are told; Planning never is', async () => {
    const priced = await quotation('sales1', {
      stage: 'SALES',
      toStatus: 'RELEASED',
      region: 'LOCAL',
      ownerUserId: people.sales.id!,
      steps: [{ action: 'costing_complete', toStage: 'SALES', toStatus: 'RELEASED', at: ago(14) }],
    });
    const result = await runLateScan({ now, inquiryIds: created.slice(), baselineKey });
    assert.equal(result.noticed, 1);
    const ownerBells = await bellsFor(people.sales.id!, priced.inquiryId);
    assert.equal(ownerBells.length, 1);
    assert.equal(ownerBells[0].link, `/internal/quotations?inquiry=${priced.inquiryId}`);
    assert.equal((await bellsFor(people.salesMgr.id!, priced.inquiryId)).length, 1);
    assert.equal(ownerBells[0].title, `INQ-${stamp}-sales1 V1 is late at Sales`);
  });

  /** Puts the switch row back the way it was (or removes the one this test made). */
  async function withSwitch(channel: 'BELL' | 'EMAIL', enabled: boolean, run: () => Promise<void>) {
    const prisma = getPrisma()!;
    const where = { eventCode_channel: { eventCode: 'QUOTATION_LATE', channel } };
    const before = await prisma.notificationEventSetting.findUnique({ where });
    await prisma.notificationEventSetting.upsert({
      where,
      create: { eventCode: 'QUOTATION_LATE', channel, enabled, updatedBy: people.toManager.id! },
      update: { enabled, updatedBy: people.toManager.id! },
    });
    try {
      await run();
    } finally {
      if (before) await prisma.notificationEventSetting.update({ where, data: { enabled: before.enabled, updatedBy: before.updatedBy } });
      else await prisma.notificationEventSetting.delete({ where });
    }
  }

  it('the Bell switch in Workflow notifications stops the bell for this event only', async () => {
    await withSwitch('BELL', false, async () => {
      const quiet = await quotation('to4', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holder: people.engineer1, steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', at: ago(14) }] });
      const result = await runLateScan({ now, inquiryIds: created.slice(), baselineKey });
      assert.equal(result.noticed, 1, 'the stay is still marked');
      assert.equal((await noticeRows(quiet.groupKey)).length, 1);
      assert.equal((await bellsFor(people.engineer1.id!, quiet.inquiryId)).length, 0, 'no bell while the switch is off');
      assert.ok((await mailsFor(quiet.inquiryId)) >= 1, 'the mail still goes: the Bell switch is not the Email switch');
    });
  });

  it('the Email switch stops the mail for this event only: the bell is still created, no mail is queued', async () => {
    await withSwitch('EMAIL', false, async () => {
      const quiet = await quotation('to5', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holder: people.engineer1, steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', at: ago(14) }] });
      const result = await runLateScan({ now, inquiryIds: created.slice(), baselineKey });
      assert.equal(result.noticed, 1);
      assert.equal((await bellsFor(people.engineer1.id!, quiet.inquiryId)).length, 1, 'the bell is created');
      assert.equal(await mailsFor(quiet.inquiryId), 0, 'no mail while the switch is off');
    });
  });

  it('with both switches on, the stay is told by bell and by mail', async () => {
    const loud = await quotation('to6', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holder: people.engineer1, steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', at: ago(14) }] });
    await runLateScan({ now, inquiryIds: created.slice(), baselineKey });
    assert.equal((await bellsFor(people.engineer1.id!, loud.inquiryId)).length, 1);
    assert.ok((await mailsFor(loud.inquiryId)) >= 1);
  });

  it('every reader agrees, exactly: the department counts of this run\'s quotations are the ones the fixtures say', async () => {
    const scope = created.slice();
    const counts = await lateCountsByDepartment(now, scope);
    // Late at the Technical Office: to1, to2, to3, trip (back again), to4, to5, to6. At Costing: cost1. With Sales: sales1.
    assert.deepEqual(counts, { TECHNICAL_OFFICE: 7, PROCUREMENT: 0, COSTING: 1, SALES: 1 });
    const { stays } = await lateStaysNow({ now, inquiryIds: scope });
    const byDepartment = { TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0, SALES: 0 } as Record<string, number>;
    for (const stay of stays) byDepartment[stay.department] += 1;
    assert.deepEqual(byDepartment, counts, 'the scan finds the same stays the counts do');
  });

  it('two first runs at once: one of them is the first run, and each person hears ONE summary in all', async () => {
    const racer = await testPerson(stamp, 'racer', 'TECHNICAL_OFFICE_ENGINEER');
    people.racer = racer;
    const r1 = await quotation('race1', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holder: racer, steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', at: ago(14) }] });
    const r2 = await quotation('race2', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', at: ago(14) }] });
    const scope = [r1.inquiryId, r2.inquiryId];
    const managerBefore = (await bellsFor(people.toManager.id!)).length;
    const [a, b] = await Promise.all([runLateScan({ now, inquiryIds: scope, baselineKey: raceKey }), runLateScan({ now, inquiryIds: scope, baselineKey: raceKey })]);
    assert.equal([a, b].filter((r) => r.baselineRun).length, 1, 'only one is the first run');
    assert.equal(a.noticed + b.noticed, 0, 'the loser does not tell the stays one by one either');
    assert.equal((await bellsFor(racer.id!)).length, 1, 'the engineer: one summary');
    assert.equal((await bellsFor(people.toManager.id!)).length - managerBefore, 1, 'the manager: one summary, not two');
    assert.equal((await noticeRows(r1.groupKey)).length, 1);
    assert.equal((await noticeRows(r2.groupKey)).length, 1);
  });

  it('a stay that was told already costs no lookup of owners, managers or names on the next scan', async () => {
    const calls = { names: 0, owners: 0, managers: 0 };
    const counting: LateScanDeps = {
      holderNames: async (ids) => (calls.names++, defaultDeps.holderNames(ids)),
      salesOwnersFor: async (rows) => (calls.owners++, defaultDeps.salesOwnersFor(rows)),
      regionManagersFor: async (regions) => (calls.managers++, defaultDeps.regionManagersFor(regions)),
    };
    const scope = created.slice();
    const quiet = await runLateScan({ now, inquiryIds: scope, baselineKey }, counting);
    assert.equal(quiet.noticed, 0, 'every late stay of this run was told already');
    assert.ok(quiet.late > 0, 'and they are still late');
    assert.deepEqual(calls, { names: 0, owners: 0, managers: 0 }, 'no lookup at all for stays that were told');
    // A new late stay does cost the lookups, for itself only.
    await quotation('to7', { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holder: people.engineer1, steps: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', at: ago(14) }] });
    const fresh = await runLateScan({ now, inquiryIds: created.slice(), baselineKey }, counting);
    assert.equal(fresh.noticed, 1);
    assert.equal(calls.names, 1);
  });

  it('the scan only reads quotations: it changes no flow row and no step', async () => {
    const prisma = getPrisma()!;
    const before = await prisma.quotationFlow.findMany({ where: { inquiryId: { in: created } }, orderBy: { id: 'asc' }, select: { id: true, stage: true, toStatus: true, holderUserId: true, updatedAt: true } });
    const stepsBefore = await prisma.quotationFlowEvent.count({ where: { inquiryId: { in: created } } });
    await runLateScan({ now, inquiryIds: created.slice(), baselineKey });
    const after = await prisma.quotationFlow.findMany({ where: { inquiryId: { in: created } }, orderBy: { id: 'asc' }, select: { id: true, stage: true, toStatus: true, holderUserId: true, updatedAt: true } });
    assert.deepEqual(after, before);
    assert.equal(await prisma.quotationFlowEvent.count({ where: { inquiryId: { in: created } } }), stepsBefore);
  });
});

describe('R13 step 6L: the schedule', () => {
  it('queues one job per five-minute slot and nothing when switched off', async () => {
    const queued: string[] = [];
    const t0 = new Date('2026-12-22T10:00:10Z');
    const deps = { now: () => t0, enabled: true, enqueue: async (key: string) => void queued.push(key) };
    assert.equal(await tickLateScan(deps), lateScanSlotKey(t0));
    assert.equal(await tickLateScan({ ...deps, now: () => new Date('2026-12-22T10:04:59Z') }), lateScanSlotKey(t0), 'same slot, same key, so one job');
    assert.notEqual(lateScanSlotKey(new Date('2026-12-22T10:05:01Z')), lateScanSlotKey(t0), 'the next slot has its own key');
    assert.equal(await tickLateScan({ ...deps, enabled: false }), null);
    assert.equal(queued.length, 2);
  });
});
