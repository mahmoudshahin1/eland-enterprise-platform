import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import type { RequestActor } from './auth';
import { workingMsBetween } from '../domain/quotationFlow';
import { cairoYmd } from '../domain/technicalOfficeMetrics';
import {
  cairoStartOfToday,
  getTechnicalOfficeEngineerDashboard,
  getTechnicalOfficeManagerDashboard,
  listSalesQuotationFlows,
  listTechnicalOfficeFilterOptions,
  listTechnicalOfficeQuotations,
  resetTechnicalOfficeDashboardCache,
  runQuotationFlowAction,
} from './quotationFlowService';
import { getTechnicalOfficeFollowUp, resetTechnicalOfficeFollowUpCache } from './technicalOfficeFollowUpService';
import { getTechnicalOfficeAssignSummary, listTechnicalOfficeAssignQueue } from './technicalOfficeAssignService';
import { getTechnicalOfficeManagerInsights, resetTechnicalOfficeInsightsCache } from './technicalOfficeInsightsService';
import { getSalesDashboard } from './salesDashboardService';
import { getCompanyOverview, getMyDepartmentOverview, resetCompanyOverviewCache } from './companyOverviewService';
import { otherErrorStatus } from './platformAdminRoutes';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Items 15, 16, 17, 18, 30, 32, 34, 36 on the server: the Assign list (Sales quotations and VIP requests
 * together), the engineer's Done card, the manager's insights, the team follow-up metrics (with
 * Sunday-to-Thursday working time), the Sales dashboard and the company overview.
 *
 * The follow-up metrics are checked on exact numbers: the steps are written with fixed times in
 * December 2026 and the page is read "as of" Thursday 17 December 2026, 14:00 Cairo (UTC+2).
 */
describe('Technical Office dashboards, Assign screen and team follow-up', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `TD${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const q: Record<string, string> = {};
  const NOW = new Date('2026-12-17T12:00:00.000Z');
  const at = (iso: string) => new Date(iso);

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

  type Step = [action: string, toStage: string, toStatus: string, actor: string | null, iso: string];

  /**
   * A quotation with its path row and steps written directly, at fixed times. `lines` are the cables:
   * true = matched to the Cable Master (has a material number), false = built new.
   */
  async function quotation(key: string, opts: { lines: boolean[]; steps: Step[]; holder?: string | null; region?: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA' }) {
    const prisma = getPrisma()!;
    const number = `INQ-${stamp}-${key}`;
    const last = opts.steps[opts.steps.length - 1];
    const lastSend = [...opts.steps].reverse().find((s) => s[0] === 'send_to_technical_office');
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        marketRegion: opts.region ?? 'EXPORT_AFRICA',
        createdAt: at(opts.steps[0][4]),
        lines: { create: opts.lines.map((matched, i) => ({ lineNumber: i + 1, cableDescription: `NYY 4x${16 + i}`, materialNumber: matched ? `MAT-${stamp}-${key}-${i}` : null })) },
      },
    });
    const flow = await prisma.quotationFlow.create({
      data: {
        inquiryId: inquiry.id,
        inquiryGroupKey: number,
        stage: last[1],
        toStatus: last[2],
        holderUserId: opts.holder ?? null,
        lastHolderUserId: opts.holder ?? null,
        salesUserId: people.sales.id,
        sentToTechnicalOfficeAt: lastSend ? at(lastSend[4]) : null,
        stageEnteredAt: at(last[4]),
        lastAction: last[0],
        lastActionAt: at(last[4]),
        roundNo: opts.steps.filter((s) => s[0] === 'send_to_technical_office').length,
      },
    });
    for (const [action, toStage, toStatus, actor, iso] of opts.steps) {
      await prisma.quotationFlowEvent.create({
        data: { flowId: flow.id, inquiryId: inquiry.id, inquiryGroupKey: number, versionNo: 1, action, department: 'TECHNICAL_OFFICE', toStage, toStatus, actorUserId: actor, createdAt: at(iso) },
      });
    }
    q[key] = inquiry.id;
    return inquiry.id;
  }

  let teamId = '';

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    const department = await prisma.orgDepartment.upsert({ where: { code: 'TECHNICAL_OFFICE' }, create: { code: 'TECHNICAL_OFFICE', name: 'Technical Office' }, update: {} });
    teamId = (await prisma.orgTeam.create({ data: { code: `TO-AF-${stamp}`, name: `Africa ${stamp}`, departmentId: department.id, marketRegion: 'EXPORT_AFRICA' } })).id;
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.salesNever = await person('salesnever', 'SALES_REPRESENTATIVE');
    people.salesMgr = await person('salesmgr', 'SALES_MANAGER');
    // This manager has no Sales team/region membership here, so the Sales dashboard's team-wide view (rather than a
    // region-restricted one) needs the explicit D8 Head of Sales flag — the no-team-means-everything heuristic it
    // replaced is gone, on purpose.
    await prisma.userAccount.update({ where: { id: people.salesMgr.id as string }, data: { isHeadOfSales: true } });
    people.costing = await person('costing', 'COSTING_USER');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER', teamId);
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER', teamId);
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.customer = { id: 'customer-x', userType: 'customer', roles: ['CUSTOMER_USER'] };
    // R13-1: the whole-company overview is for management only; this actor is not a DB row, like `customer` above.
    people.admin = { id: 'admin-x', userType: 'internal', roles: ['SYSTEM_ADMINISTRATOR'] };
    people.auditor = { id: 'auditor-x', userType: 'internal', roles: ['AUDITOR'] };
    const e1 = people.eng1.id as string;
    const SEND = 'send_to_technical_office';

    // R1: sent Sunday 08:00, taken at 10:00 (2 working hours), released Monday 08:00: 1.0 working day. Two cables, one matched.
    await quotation('R1', {
      lines: [true, false],
      steps: [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', people.sales.id as string, '2026-12-13T08:00:00.000Z'],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', e1, '2026-12-13T10:00:00.000Z'],
        ['release', 'COSTING', 'RELEASED', e1, '2026-12-14T08:00:00.000Z'],
        ['costing_complete', 'SALES', 'RELEASED', people.costing.id as string, '2026-12-15T08:00:00.000Z'],
      ],
    });
    // R2: sent and taken Thursday 10 Dec 08:00, on hold Thursday 20:00 until Sunday 08:00, returned to Sales Wednesday 08:00.
    // Working time: 12 h on Thursday + Sunday to Wednesday 3 days = 3.5 days: late. The hold reaches 10 h into this week (Sunday 00:00 to 10:00 Cairo).
    await quotation('R2', {
      lines: [true],
      steps: [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', people.sales.id as string, '2026-12-10T08:00:00.000Z'],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', e1, '2026-12-10T08:00:00.000Z'],
        ['hold', 'TECHNICAL_OFFICE', 'ON_HOLD', e1, '2026-12-10T20:00:00.000Z'],
        ['resume', 'TECHNICAL_OFFICE', 'IN_PROGRESS', e1, '2026-12-13T08:00:00.000Z'],
        ['return_to_sales', 'SALES', 'RETURNED_TO_SALES', e1, '2026-12-16T08:00:00.000Z'],
      ],
    });
    // R3: released on 2 Dec after 1 working day, came back on 3 Dec and released again after 6 hours.
    await quotation('R3', {
      lines: [false],
      steps: [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', people.sales.id as string, '2026-12-01T08:00:00.000Z'],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', e1, '2026-12-01T08:00:00.000Z'],
        ['release', 'COSTING', 'RELEASED', e1, '2026-12-02T08:00:00.000Z'],
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', people.sales.id as string, '2026-12-03T08:00:00.000Z'],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', e1, '2026-12-03T08:00:00.000Z'],
        ['release', 'COSTING', 'RELEASED', e1, '2026-12-03T14:00:00.000Z'],
      ],
    });
    // Held now by eng1: R4 late (Sunday 08:00 to Thursday 12:00 = 4.17 days), R5 near the limit (2.08 days), R6 on hold (fresh).
    await quotation('R4', {
      lines: [true],
      holder: e1,
      steps: [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', people.sales.id as string, '2026-12-13T08:00:00.000Z'],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', e1, '2026-12-13T08:00:00.000Z'],
      ],
    });
    await quotation('R5', {
      lines: [true],
      holder: e1,
      steps: [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', people.sales.id as string, '2026-12-15T10:00:00.000Z'],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', e1, '2026-12-15T10:00:00.000Z'],
      ],
    });
    await quotation('R6', {
      lines: [true],
      holder: e1,
      steps: [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', people.sales.id as string, '2026-12-17T08:00:00.000Z'],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', e1, '2026-12-17T08:00:00.000Z'],
        ['hold', 'TECHNICAL_OFFICE', 'ON_HOLD', e1, '2026-12-17T09:00:00.000Z'],
      ],
    });
    // NEAR: held by eng2, 2.5 working days old at the real time the suite runs (the Assign list and the
    // manager's cards read the real clock).
    const realNow = new Date();
    let nearSent = realNow.getTime();
    while (workingMsBetween(new Date(nearSent), realNow) < 2.5 * 24 * 3600 * 1000) nearSent -= 30 * 60 * 1000;
    const nearIso = new Date(nearSent).toISOString();
    await quotation('NEAR', {
      lines: [true],
      holder: people.eng2.id as string,
      steps: [
        [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', people.sales.id as string, nearIso],
        ['take', 'TECHNICAL_OFFICE', 'IN_PROGRESS', people.eng2.id as string, nearIso],
      ],
    });
    // A Sales quotation waiting in the box, sent now (for the Assign list).
    const box = await prisma.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: `INQ-${stamp}-BOX`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: `INQ-${stamp}-BOX`,
        createdBy: people.sales.name,
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x25' }] },
      },
    });
    await runQuotationFlowAction(box.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'URGENT' }, people.sales);
    q.BOX = box.id;
    // eng2 takes and releases one today: the Done card.
    const today = await prisma.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: `INQ-${stamp}-TODAY`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: `INQ-${stamp}-TODAY`,
        createdBy: people.sales.name,
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x35' }] },
      },
    });
    await runQuotationFlowAction(today.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_AFRICA', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(today.id, { action: 'take' }, people.eng2);
    await runQuotationFlowAction(today.id, { action: 'return_to_sales', comment: 'Voltage missing' }, people.eng2);
    q.TODAY = today.id;
    // A Sales draft never sent (Sales dashboard).
    await prisma.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: `INQ-${stamp}-DRAFT`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: `INQ-${stamp}-DRAFT`,
        createdBy: people.sales.name,
        status: 'DRAFT',
        commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' },
        marketRegion: 'LOCAL',
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x50' }] },
      },
    });
    // VIP: one inquiry with two cable requests (one row, 2 cables), one assigned to eng1, one not.
    const vipInquiry = await prisma.commercialInquiry.create({
      data: { attachments: { create: [REQUEST_FILE] }, inquiryNumber: `INQ-${stamp}-VIP`, customerId: `C-${stamp}`, customerName: `VIP Customer ${stamp}`, inquiryGroupKey: `INQ-${stamp}-VIP`, marketRegion: 'EXPORT_EUROPE' },
    });
    q.VIP = vipInquiry.id;
    for (const [n, assigned] of [
      [1, e1],
      [2, null],
    ] as const) {
      await prisma.technicalOfficeRequest.create({
        data: {
          requestNumber: `TCR-${stamp}-${n}`,
          canonicalStatus: 'SUBMITTED',
          displayStatus: 'Submitted',
          configuration: {},
          reason: `Cu/XLPE/PVC 0.6/1 kV 3x${n * 10} ${stamp}`,
          customer: `VIP Customer ${stamp}`,
          inquiryId: vipInquiry.id,
          customCableState: assigned ? 'TO_IN_REVIEW' : 'SUBMITTED_TO_TO',
          assignedToUserId: assigned,
          requesterName: `VIP Buyer ${stamp}`,
        },
      });
    }
    resetTechnicalOfficeDashboardCache();
    resetTechnicalOfficeInsightsCache();
    resetCompanyOverviewCache();
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.technicalOfficeRequest.deleteMany({ where: { requestNumber: { startsWith: `TCR-${stamp}` } } });
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await prisma.orgTeam.deleteMany({ where: { id: teamId } });
    await disconnectPrisma();
  });

  describe('team follow-up (item 32)', () => {
    it('engineer page: now, output, time (Sunday to Thursday, hold left out), quality, SLA and reuse', async () => {
      const page = await getTechnicalOfficeFollowUp({ scope: 'engineer', id: people.eng1.id }, people.manager, NOW);
      assert.equal(page.label, people.eng1.name);
      // Now: R4 late, R5 near the limit, R6 on hold; plus one VIP request.
      assert.equal(page.now.open, 3);
      assert.equal(page.now.inProgress, 2);
      assert.equal(page.now.onHold, 1);
      assert.equal(page.now.late, 1);
      assert.equal(page.now.nearLimit, 1);
      assert.equal(page.now.vipOpen, 1);
      assert.equal(page.now.oldest[0].inquiryId, q.R4);
      assert.ok(page.now.oldest[0].late);
      assert.ok(Math.abs(page.now.oldest[0].days - 4.17) < 0.01, `R4 is 4.17 working days old, got ${page.now.oldest[0].days}`);
      // Output: this week (from Sunday 13 Dec) R1 released and R2 returned; this month 4 rounds.
      assert.deepEqual(page.output.today, { released: 0, returned: 0, rejected: 0, total: 0 });
      assert.deepEqual(page.output.week, { released: 1, returned: 1, rejected: 0, total: 2 });
      assert.deepEqual(page.output.month, { released: 3, returned: 1, rejected: 0, total: 4 });
      const trend = new Map(page.output.trend.map((t) => [t.day, t.total]));
      assert.equal(page.output.trend.length, 20);
      assert.equal(trend.get('2026-12-14'), 1);
      assert.equal(trend.get('2026-12-16'), 1);
      assert.equal(trend.get('2026-12-02'), 1);
      assert.equal(trend.get('2026-12-03'), 1);
      assert.ok(!trend.has('2026-12-11') && !trend.has('2026-12-12'), 'Friday and Saturday are not working days');
      // Time per quotation (its rounds added first; R3's two rounds are one quotation): (1 + 3.5 + (1 + 0.25)) / 3 = 1.92
      // working days; take 2 h, 0, 0, 0 = 0.5 h; 138 h over 5 cables = 27.6 h.
      assert.equal(page.time.avgWorkingDaysPerQuotation, 1.92);
      assert.equal(page.time.avgHoursToTake, 0.5);
      assert.equal(page.time.avgWorkingHoursPerCable, 27.6);
      assert.equal(page.time.holdHoursThisWeek, 13, 'R2 on hold Sunday 00:00 to 10:00 Cairo, R6 on hold 11:00 to 14:00 Cairo today');
      // Quality: of 3 releases only R1 was right first time; R3's first release came back.
      assert.equal(page.quality.rightFirstTimePct, 33.3);
      assert.equal(page.quality.cameBack, 1);
      assert.equal(page.quality.returnedToSales, 1);
      assert.equal(page.quality.versionsPerQuotation, 1);
      // SLA: R2 finished late.
      assert.equal(page.sla.onTimePct, 75);
      assert.equal(page.sla.latePct, 25);
      // Reuse: R1 (1 of 2 matched), R2 (1 of 1), R3 (0 of 1) = 2 of 4.
      assert.deepEqual(page.reuse, { cables: 4, matched: 2, built: 2, reusePct: 50 });
      assert.equal(page.load.next, null, 'no assignment hint on a single engineer page');
    });

    it('team page: the team of the region, load balance with the next-assignment hint', async () => {
      const page = await getTechnicalOfficeFollowUp({ scope: 'team', id: 'EXPORT_AFRICA' }, people.manager, NOW);
      assert.equal(page.label, 'Export Africa');
      const ids = page.people.map((p) => p.id);
      assert.ok(ids.includes(people.eng1.id as string) && ids.includes(people.eng2.id as string));
      const e1 = page.load.rows.find((r) => r.id === people.eng1.id)!;
      const e2 = page.load.rows.find((r) => r.id === people.eng2.id)!;
      assert.equal(e1.open, 4, 'three quotations and one VIP request');
      assert.equal(e1.late, 1);
      assert.equal(e1.finishedMonth, 4);
      assert.equal(e2.open, 1, 'NEAR');
      assert.ok(page.load.next, 'a hint for the next assignment');
      assert.notEqual(page.load.next!.id, people.eng1.id, 'the busiest engineer is never the hint');
      assert.ok(page.output.month.total >= 4);
    });

    it('office page compares the teams', async () => {
      const page = await getTechnicalOfficeFollowUp({ scope: 'office' }, people.manager, NOW);
      assert.deepEqual(page.teams.map((t) => t.region), ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA']);
      const africa = page.teams.find((t) => t.region === 'EXPORT_AFRICA')!;
      assert.ok(africa.finishedMonth >= 4);
      assert.ok(africa.open >= 3);
    });

    it('an engineer reads only their own page; a bad team is refused', async () => {
      const own = await getTechnicalOfficeFollowUp({ scope: 'engineer', id: people.eng1.id }, people.eng1, NOW);
      assert.equal(own.now.open, 3);
      await assert.rejects(getTechnicalOfficeFollowUp({ scope: 'engineer', id: people.eng2.id }, people.eng1, NOW), /only their own/);
      await assert.rejects(getTechnicalOfficeFollowUp({ scope: 'office' }, people.eng1, NOW), /only their own/);
      await assert.rejects(getTechnicalOfficeFollowUp({ scope: 'team', id: 'MARS' }, people.manager, NOW), /Local, Export Europe or Export Africa/);
      await assert.rejects(getTechnicalOfficeFollowUp({ scope: 'office' }, people.sales, NOW), /Only the Technical Office/);
    });
  });

  describe('engineer box (items 15, 17)', () => {
    it('the Done card counts what I finished today and this week; my near-limit, oldest and VIP work', async () => {
      const mine = await getTechnicalOfficeEngineerDashboard(people.eng2);
      assert.equal(mine.doneToday, 1);
      assert.equal(mine.returnedToday, 1);
      assert.ok(mine.doneThisWeek >= 1);
      const e1 = await getTechnicalOfficeEngineerDashboard(people.eng1);
      assert.equal(e1.myVipRequests, 1);
      assert.equal(e1.myOldest?.inquiryId, q.R4, 'R4 is the oldest held');
      assert.equal(e1.doneToday, 0);
    });
  });

  describe('Assign screen (items 1, 19, 34)', () => {
    const assign = (filter: Record<string, unknown>) => listTechnicalOfficeAssignQueue({ search: stamp, pageSize: 50, ...filter }, people.manager);

    it('lists Sales quotations and VIP requests together, one VIP row per inquiry with its cable count', async () => {
      const page = await assign({});
      const kinds = page.rows.map((r) => r.kind);
      assert.ok(kinds.includes('SALES') && kinds.includes('VIP'));
      const vip = page.rows.find((r) => r.kind === 'VIP')!;
      assert.equal(vip.cableCount, 2);
      assert.equal(vip.requestIds.length, 2);
      assert.equal(vip.status, 'unassigned', 'one of its cables has no engineer yet');
      assert.equal(vip.customerName, `VIP Customer ${stamp}`);
      assert.equal(vip.sentByName, `VIP Buyer ${stamp}`);
      assert.match(vip.timer.label, /h left of 24 h|Late by/);
      const box = page.rows.find((r) => r.inquiryId === q.BOX)!;
      assert.equal(box.kind, 'SALES');
      assert.equal(box.status, 'unassigned');
      assert.equal(box.sentByName, people.sales.name);
      assert.equal(box.cableCount, 1);
      assert.equal(page.rows[0].inquiryId, q.BOX, 'urgent first');
    });

    it('the cards filter the list, and the source picks one kind', async () => {
      const unassigned = await assign({ view: 'unassigned' });
      assert.deepEqual(unassigned.rows.map((r) => r.key).sort(), [`S:${q.BOX}`, `V:${q.VIP}`].sort());
      const vipOnly = await assign({ view: 'unassigned', source: 'VIP' });
      assert.deepEqual(vipOnly.rows.map((r) => r.kind), ['VIP']);
      const salesOnly = await assign({ source: 'SALES' });
      assert.ok(salesOnly.rows.every((r) => r.kind === 'SALES'));
      const late = await assign({ view: 'late' });
      assert.ok(late.rows.some((r) => r.inquiryId === q.R4));
      assert.ok(late.rows.every((r) => r.timer.tone === 'LATE'));
      const near = await assign({ view: 'near_limit' });
      assert.ok(near.rows.some((r) => r.inquiryId === q.NEAR));
      assert.ok(!near.rows.some((r) => r.inquiryId === q.R4 || r.inquiryId === q.R6));
      const hold = await assign({ view: 'on_hold' });
      assert.deepEqual(hold.rows.map((r) => r.inquiryId), [q.R6]);
      const done = await assign({ view: 'done_today' });
      assert.deepEqual(done.rows.map((r) => r.inquiryId), [q.TODAY]);
      // A Sales-only filter keeps VIP requests out.
      const bySales = await assign({ salesUserId: people.sales.id });
      assert.ok(bySales.rows.every((r) => r.kind === 'SALES'));
      const byEngineer = await assign({ engineerId: people.eng1.id });
      assert.ok(byEngineer.rows.every((r) => r.assigneeId === people.eng1.id));
    });

    it('the Technical Office list filters "near the limit" the same way (the engineer\'s card)', async () => {
      const mine = await listTechnicalOfficeQuotations({ scope: 'mine', nearOnly: true, search: stamp }, people.eng2);
      assert.deepEqual(mine.rows.map((r) => r.inquiryId), [q.NEAR]);
      const all = await listTechnicalOfficeQuotations({ scope: 'all', nearOnly: true, search: stamp }, people.manager);
      assert.ok(all.rows.some((r) => r.inquiryId === q.NEAR));
      assert.ok(!all.rows.some((r) => r.inquiryId === q.R4 || r.inquiryId === q.R6), 'late and on hold are not near');
    });

    it('pages the merged list in one order', async () => {
      const all = await assign({});
      const p1 = await assign({ pageSize: 2, page: 1 });
      const p2 = await assign({ pageSize: 2, page: 2 });
      assert.equal(p1.total, all.total);
      assert.deepEqual([...p1.rows, ...p2.rows].map((r) => r.key), all.rows.slice(0, 4).map((r) => r.key));
    });

    it('the summary splits each card into Sales and VIP; only the manager assigns', async () => {
      const summary = await getTechnicalOfficeAssignSummary(people.manager);
      assert.ok(summary.cards.unassigned.vip >= 1);
      assert.ok(summary.cards.unassigned.sales >= 1);
      assert.equal(summary.cards.unassigned.total, summary.cards.unassigned.sales + summary.cards.unassigned.vip);
      assert.ok(summary.cards.near_limit.sales >= 1);
      const e1 = summary.engineers.find((e) => e.id === people.eng1.id)!;
      assert.equal(e1.open, 4, 'held quotations plus VIP cables');
      // The Assign dialog never suggests a manager, so the summary says who is one (clean-run item 9).
      assert.equal(e1.isManager, false);
      assert.equal(summary.engineers.find((e) => e.id === people.manager.id)?.isManager, true);
      await assert.rejects(listTechnicalOfficeAssignQueue({}, people.eng1), /Only the Technical Office manager/);
    });

    it('the Sales agent filter lists every Sales user, also one who never sent a quotation', async () => {
      const options = await listTechnicalOfficeFilterOptions(people.manager);
      const ids = options.salesAgents.map((a) => a.id);
      assert.ok(ids.includes(people.salesNever.id as string));
      assert.ok(ids.includes(people.salesMgr.id as string));
      assert.ok(options.engineers.some((e) => e.id === people.eng1.id));
    });
  });

  describe('manager dashboard (items 16, 36)', () => {
    it('received today per region carries done and not done', async () => {
      resetTechnicalOfficeDashboardCache();
      const d = await getTechnicalOfficeManagerDashboard(people.manager);
      const africa = d.receivedByRegion.EXPORT_AFRICA;
      assert.ok(africa.new + africa.updates >= 1);
      assert.ok(africa.done >= 1, 'TODAY was received and returned today');
      assert.ok(d.status.nearLimit >= 1);
    });

    it('insights: attention items with their targets, the forecast and the bottleneck', async () => {
      resetTechnicalOfficeInsightsCache();
      const i = await getTechnicalOfficeManagerInsights(people.manager);
      const keys = i.attention.map((a) => a.key);
      assert.ok(keys.includes('late'));
      assert.ok(keys.includes('vipUnassigned'));
      assert.deepEqual(i.attention.find((a) => a.key === 'vipUnassigned')!.target, { screen: 'assign', view: 'unassigned', source: 'VIP' });
      assert.ok(i.vip.open >= 1 && i.vip.unassigned >= 1);
      assert.ok(i.forecast.receivedToday >= 1);
      assert.deepEqual(i.bottleneck.departments.map((d) => d.department), ['SALES', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING']);
      const to = i.bottleneck.departments.find((d) => d.department === 'TECHNICAL_OFFICE')!;
      assert.ok(to.waitingNow >= 4);
      await assert.rejects(getTechnicalOfficeManagerInsights(people.eng1), /manager/);
    });
  });

  describe('Sales dashboard (item 18)', () => {
    it('a rep sees their own quotations by where they are now and by region', async () => {
      const d = await getSalesDashboard(people.sales);
      assert.equal(d.scope, 'mine');
      const where = Object.fromEntries(d.byWhereNow.map((w) => [w.key, w.count]));
      assert.ok(where.DRAFT >= 1, 'the draft never sent');
      assert.ok(where.TECHNICAL_OFFICE >= 5, 'R4, R5, R6, NEAR and BOX are at the office');
      assert.ok(where.COSTING >= 1, 'R3 is with Costing');
      assert.ok(where.RETURNED >= 2, 'R2 and TODAY are back with Sales');
      assert.ok(where.PRICED >= 1, 'R1 was priced');
      assert.ok(d.byRegion.some((r) => r.region === 'EXPORT_AFRICA' && r.open >= 1));
      assert.ok(d.totals.sentMonth >= 2);
      assert.equal(d.reps.length, 0, 'a rep has no team table');
      assert.ok(d.attention.some((a) => a.key === 'RETURNED'));
    });

    it('the manager sees the team with a row per rep; others are refused', async () => {
      const d = await getSalesDashboard(people.salesMgr);
      assert.equal(d.scope, 'team');
      assert.ok(d.reps.some((r) => r.id === people.sales.id));
      await assert.rejects(getSalesDashboard(people.eng1), /Only Sales/);
    });
  });

  describe('company overview (item 30, restricted to management by R13-1)', () => {
    it('the system administrator and the Auditor read the same whole-company overview; customers are refused', async () => {
      resetCompanyOverviewCache();
      const forAdmin = await getCompanyOverview(people.admin);
      const forAuditor = await getCompanyOverview(people.auditor);
      assert.deepEqual(forAdmin.sections.map((s) => s.key), ['sales', 'technicalOffice', 'procurement', 'costing', 'orders', 'masterData']);
      assert.deepEqual(forAuditor.sections, forAdmin.sections);
      const to = forAdmin.sections.find((s) => s.key === 'technicalOffice')!;
      // VIP requests count once per inquiry (the fixture's two requests share one inquiry).
      assert.ok((to.cards.find((c) => c.key === 'vip')?.value ?? 0) >= 1);
      assert.ok((to.cards.find((c) => c.key === 'late')?.value ?? 0) >= 1);
      await assert.rejects(getCompanyOverview(people.customer), /Customer users/);
    });

    it('R13-1: every other internal role is refused the whole-company overview', async () => {
      for (const actor of [people.sales, people.salesMgr, people.eng1, people.manager, people.costing]) {
        await assert.rejects(getCompanyOverview(actor), /not authorized to view the whole-company overview/);
      }
    });

    it('R13-1: /dashboard/my-department gives each role only its own section, computed from the same numbers', async () => {
      resetCompanyOverviewCache();
      const forAdmin = await getCompanyOverview(people.admin);
      const costingSection = forAdmin.sections.find((s) => s.key === 'costing')!;
      const forCosting = await getMyDepartmentOverview(people.costing);
      assert.deepEqual(forCosting.section, costingSection);
      assert.deepEqual(Object.keys(forCosting).sort(), ['attention', 'generatedAt', 'section'], 'own section only, never the whole-company payload');
      // Sales reads its own dashboard instead (no overviewSection): my-department gives it nothing to show.
      const forSales = await getMyDepartmentOverview(people.sales);
      assert.equal(forSales.section, null);
      assert.deepEqual(forSales.attention, []);
      await assert.rejects(getMyDepartmentOverview(people.customer), /Customer users/);
    });
  });
  /**
   * Review fx-4: every number opens the list it counts. Each dashboard count is compared with the total
   * of the list its link opens, read the same moment from the same database (whatever else it holds).
   */
  describe('a number equals the list it opens (review fx-4 #1, #3, #4, #6, #7, #8, #9, #10, #13, #17)', () => {
    const SEND = 'send_to_technical_office';
    const today = (h: number) => new Date(cairoStartOfToday(new Date()).getTime() + h * 3600_000).toISOString();

    before(async () => {
      const prisma = getPrisma()!;
      const s = people.sales.id as string;
      const c = people.costing.id as string;
      // Priced, then the commercial quotation made from it (status QUOTED): no longer "ready for the customer".
      await quotation('PQ', {
        lines: [true],
        region: 'LOCAL',
        steps: [
          [SEND, 'TECHNICAL_OFFICE', 'IN_BOX', s, '2026-12-14T08:00:00.000Z'],
          ['release', 'COSTING', 'RELEASED', people.eng2.id as string, '2026-12-14T12:00:00.000Z'],
          ['costing_complete', 'SALES', 'RELEASED', c, '2026-12-15T09:00:00.000Z'],
        ],
      });
      await prisma.commercialInquiry.update({ where: { id: q.PQ }, data: { status: 'QUOTED' } });
      // Three in the box sent the same instant earlier today, and one sent yesterday (the paging tie and "since yesterday").
      for (const k of ['TIE1', 'TIE2', 'TIE3']) {
        await quotation(k, { lines: [true], region: 'LOCAL', steps: [[SEND, 'TECHNICAL_OFFICE', 'IN_BOX', s, today(0.5)]] });
      }
      await quotation('YEST', { lines: [true], region: 'LOCAL', steps: [[SEND, 'TECHNICAL_OFFICE', 'IN_BOX', s, new Date(cairoStartOfToday(new Date()).getTime() - 3 * 3600_000).toISOString()]] });
      // A VIP request the office sent on to Costing today (the workflow's approve step).
      const vipInquiry = await prisma.commercialInquiry.create({
        data: { attachments: { create: [REQUEST_FILE] }, inquiryNumber: `INQ-${stamp}-VIPDONE`, customerId: `C-${stamp}`, customerName: `VIP Done ${stamp}`, inquiryGroupKey: `INQ-${stamp}-VIPDONE`, marketRegion: 'LOCAL' },
      });
      const done = await prisma.technicalOfficeRequest.create({
        data: {
          requestNumber: `TCR-${stamp}-DONE`,
          canonicalStatus: 'IN_COSTING',
          displayStatus: 'In costing',
          configuration: {},
          reason: `Done ${stamp}`,
          customer: `VIP Done ${stamp}`,
          inquiryId: vipInquiry.id,
          customCableState: 'COSTING_IN_PROGRESS',
          assignedToUserId: people.eng1.id as string,
          // Touched long after the office step: "done today" must read the step, not updatedAt.
          updatedAt: new Date(Date.now() + 1000),
        },
      });
      await prisma.technicalOfficeRequestEvent.create({
        data: { requestId: done.id, toCanonicalStatus: 'IN_COSTING', toDisplayStatus: 'In costing', metadata: { action: 'approve' }, createdAt: new Date(today(1)) },
      });
      resetTechnicalOfficeDashboardCache();
      resetTechnicalOfficeInsightsCache();
      resetCompanyOverviewCache();
      resetTechnicalOfficeFollowUpCache();
    });

    it('Sales dashboard: each "where now" group, open, sent this month and a customer bar equal the list they open', async () => {
      for (const who of [people.salesMgr, people.sales]) {
        const d = await getSalesDashboard(who);
        const scope = d.scope === 'team' ? 'all' : 'mine';
        const total = async (f: Record<string, unknown>) => (await listSalesQuotationFlows({ scope, pageSize: 1, ...f }, who)).total;
        for (const w of d.byWhereNow) assert.equal(await total({ whereNow: w.key }), w.count, `${d.scope} ${w.key}`);
        assert.equal(await total({ whereNow: 'OPEN' }), d.totals.open, `${d.scope} open`);
        assert.equal(await total({ sentFrom: d.totals.sentMonthFrom }), d.totals.sentMonth, `${d.scope} sent this month`);
        for (const c of d.customers.slice(0, 2)) assert.equal(await total({ customer: c.name, dateFrom: d.customersFrom }), c.quotations, `${d.scope} ${c.name}`);
        for (const r of d.byRegion) assert.equal(await total({ whereNow: 'OPEN', region: r.region ?? 'NONE' }), r.open, `${d.scope} region ${r.region}`);
      }
    });

    it('"Priced, ready for the customer" leaves out a quotation already made into a commercial quotation', async () => {
      const priced = await listSalesQuotationFlows({ scope: 'all', whereNow: 'PRICED', search: `INQ-${stamp}-`, pageSize: 50 }, people.salesMgr);
      const ids = priced.rows.map((r) => r.inquiryId);
      assert.ok(ids.includes(q.R1), 'R1 is priced and not quoted yet');
      assert.ok(!ids.includes(q.PQ), 'PQ was quoted: off the priced count');
    });

    it('company overview: the Sales cards and the flow bars equal the Sales list they open', async () => {
      resetCompanyOverviewCache();
      const o = await getCompanyOverview(people.admin);
      const total = async (f: Record<string, unknown>) => (await listSalesQuotationFlows({ scope: 'all', pageSize: 1, ...f }, people.salesMgr)).total;
      const sales = o.sections.find((x) => x.key === 'sales')!;
      const card = (k: string) => sales.cards.find((c) => c.key === k)!.value;
      assert.equal(await total({ whereNow: 'DRAFT' }), card('drafts'));
      assert.equal(await total({ whereNow: 'RETURNED' }), card('returned'));
      assert.equal(await total({ whereNow: 'PRICED' }), card('priced'));
      assert.equal(await total({ sentFrom: cairoYmd(new Date()) }), card('sentToday'));
      for (const f of o.flow) if (f.groups.length) assert.equal(await total({ whereNow: f.groups.join(',') }), f.value, f.key);
      for (const a of o.attention) assert.ok(a.count > 0 && a.section && a.card, a.key);
    });

    it('follow-up "Now" cards equal the Assign list filtered by holder: an engineer, a team or anyone', async () => {
      const cases: Array<[{ scope: string; id?: string }, Record<string, unknown>]> = [
        [{ scope: 'office' }, { holder: 'any' }],
        [{ scope: 'team', id: 'EXPORT_AFRICA' }, { holder: 'team:EXPORT_AFRICA' }],
        [{ scope: 'engineer', id: people.eng1.id as string }, { engineerId: people.eng1.id }],
      ];
      for (const [page, filter] of cases) {
        const f = await getTechnicalOfficeFollowUp(page, people.manager, new Date());
        const total = async (view: string, source: string) => (await listTechnicalOfficeAssignQueue({ view, source, pageSize: 1, ...filter }, people.manager)).total;
        assert.equal(await total('open', 'SALES'), f.now.open, `${page.scope} open`);
        assert.equal(await total('on_hold', 'SALES'), f.now.onHold, `${page.scope} on hold`);
        assert.equal(await total('at_procurement', 'SALES'), f.now.atProcurement, `${page.scope} at Procurement`);
        assert.equal(await total('open', 'VIP'), f.now.vipOpen, `${page.scope} VIP`);
      }
    });

    it('the follow-up page is cached per scope and id; the access check still runs every time (review fx-4 #13)', async () => {
      resetTechnicalOfficeFollowUpCache();
      const a = await getTechnicalOfficeFollowUp({ scope: 'office' }, people.manager);
      const b = await getTechnicalOfficeFollowUp({ scope: 'office' }, people.manager);
      assert.equal(a, b, 'the second read comes from the cache');
      const team = await getTechnicalOfficeFollowUp({ scope: 'team', id: 'EXPORT_AFRICA' }, people.manager);
      assert.notEqual(team, a);
      await assert.rejects(getTechnicalOfficeFollowUp({ scope: 'office' }, people.eng1), /only their own/);
      resetTechnicalOfficeFollowUpCache();
      assert.notEqual(await getTechnicalOfficeFollowUp({ scope: 'office' }, people.manager), a);
    });

    it('Assign: rows sent the same instant keep one order across pages; past the deepest page the server says so', async () => {
      const keys: string[] = [];
      for (let page = 1; page <= 3; page += 1) {
        const r = await listTechnicalOfficeAssignQueue({ view: 'unassigned', search: `INQ-${stamp}-TIE`, page, pageSize: 1 }, people.manager);
        assert.equal(r.total, 3);
        keys.push(...r.rows.map((x) => x.key));
      }
      assert.equal(new Set(keys).size, 3, 'no row skipped or repeated');
      const deep = await listTechnicalOfficeAssignQueue({ view: 'open', page: 9999, pageSize: 25 }, people.manager);
      assert.equal(deep.maxPage, 21);
      assert.equal(deep.page, 21, 'the page served, not the page asked');
    });

    it('"In the box since yesterday" equals the box sent before today; the received-today list holds today\'s arrivals', async () => {
      const insights = await getTechnicalOfficeManagerInsights(people.manager);
      const item = insights.attention.find((a) => a.key === 'waitingBox');
      assert.ok(item && item.target.screen === 'assign');
      const sentBefore = (item!.target as { sentBefore?: string }).sentBefore;
      assert.equal(sentBefore, cairoYmd(new Date()));
      const list = await listTechnicalOfficeAssignQueue({ view: 'unassigned', source: 'SALES', sentBefore, pageSize: 100 }, people.manager);
      assert.equal(list.total, item!.count);
      const mine = await listTechnicalOfficeAssignQueue({ view: 'unassigned', source: 'SALES', sentBefore, search: `INQ-${stamp}-`, pageSize: 100 }, people.manager);
      const ids = mine.rows.map((r) => r.inquiryId);
      assert.ok(ids.includes(q.YEST) && !ids.includes(q.TIE1), 'yesterday in, today out');

      const received = await listTechnicalOfficeQuotations({ scope: 'received_today', search: `INQ-${stamp}-`, pageSize: 100 }, people.manager);
      const got = received.rows.map((r) => r.inquiryId);
      assert.ok(got.includes(q.TIE1) && got.includes(q.TIE2) && !got.includes(q.YEST));
      const africa = await listTechnicalOfficeQuotations({ scope: 'received_today', region: 'EXPORT_AFRICA', search: `INQ-${stamp}-TIE`, pageSize: 100 }, people.manager);
      assert.equal(africa.total, 0, 'the ring of another region lists none of them');
      const open = await listTechnicalOfficeQuotations({ scope: 'received_today_open', search: `INQ-${stamp}-TIE`, pageSize: 100 }, people.manager);
      assert.equal(open.total, 3, 'still in the box: not done');
    });

    it('the overview answers 503, not 403, when the database cannot be reached (review fx-4 optional)', () => {
      assert.equal(otherErrorStatus({ code: 'DB_UNAVAILABLE' }), 503);
      assert.equal(otherErrorStatus({ code: 'FORBIDDEN' }), 403);
      assert.equal(otherErrorStatus({ code: 'X', http: 409 }), 409);
    });

    it('VIP "done today" reads the office\'s step to Costing, not the last update', async () => {
      const done = await listTechnicalOfficeAssignQueue({ view: 'done_today', source: 'VIP', search: `VIP Done ${stamp}`, pageSize: 10 }, people.manager);
      assert.equal(done.total, 1);
      const row = done.rows[0];
      assert.equal(row.status, 'done');
      assert.equal(new Date(row.lastActionAt as string).toISOString(), today(1));
      assert.deepEqual(row.assignableRequestIds, [], 'a request with Costing is not assigned from here');
    });
  });
});
