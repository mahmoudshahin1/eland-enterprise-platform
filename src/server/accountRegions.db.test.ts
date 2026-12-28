/**
 * The owner, 27 December 2026: Sales and the Technical Office are split into Local, Export Africa and Export Europe, and every department
 * has a manager and a section head (the team's Supervisor). Who opens which quotation, and who gets its mail.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAccessGate } from './accessGate';
import { disconnectPrisma, getPrisma } from './db';
import { seedQuotationFlowAccounts, type FlowAccountDef, type FlowTeamDef } from './quotationFlowAccounts';
import { recipientsFor } from './quotationFlowNotifications';
import { peopleOfOtherRegions } from './regionalMail';
import { maySalesUseInquiry } from './salesRecordScope';
import type { RequestActor } from './auth';
import { getOfficeEngineerFigures, getOfficeManagerFigures, resetOfficeDashboardCache } from './dashboardStates/officeDashboardService';
import { resetTechnicalOfficeDashboardCache } from './quotationFlowService';
import { getSalesDashboard } from './salesDashboardService';
import { getTechnicalOfficeAssignSummary } from './technicalOfficeAssignService';
import { getTechnicalOfficeFollowUp } from './technicalOfficeFollowUpService';
import { getTechnicalOfficeManagerInsights, resetTechnicalOfficeInsightsCache } from './technicalOfficeInsightsService';
import { getTechnicalOfficeManagerOverview } from './technicalOfficeManagerOverviewService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('regions: who opens a quotation and who is mailed about it', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `reg${Date.now().toString(36)}`;
  const teams: FlowTeamDef[] = [
    { code: `${stamp}-TL`, name: `${stamp} TO local`, department: 'TECHNICAL_OFFICE', marketRegion: 'LOCAL' },
    { code: `${stamp}-TE`, name: `${stamp} TO europe`, department: 'TECHNICAL_OFFICE', marketRegion: 'EXPORT_EUROPE' },
    { code: `${stamp}-TA`, name: `${stamp} TO everywhere`, department: 'TECHNICAL_OFFICE', marketRegion: null },
    { code: `${stamp}-SL`, name: `${stamp} Sales local`, department: 'SALES', marketRegion: 'LOCAL' },
    { code: `${stamp}-SE`, name: `${stamp} Sales europe`, department: 'SALES', marketRegion: 'EXPORT_EUROPE' },
  ];
  const account = (name: string, role: string, team: string, position: 'MANAGER' | 'SUPERVISOR' | 'ENGINEER'): FlowAccountDef => ({
    email: `${stamp}.${name}@test.local`, username: `${stamp}.${name}`, fullName: `${stamp} ${name}`, role, department: 'Test', teams: [{ code: `${stamp}-${team}`, position }],
  });
  const accounts = [
    account('toManagerLocal', 'TECHNICAL_OFFICE_MANAGER', 'TL', 'MANAGER'),
    account('toEngineerEurope', 'TECHNICAL_OFFICE_ENGINEER', 'TE', 'ENGINEER'),
    account('toManagerAll', 'TECHNICAL_OFFICE_MANAGER', 'TA', 'MANAGER'),
    account('toHeadEurope', 'TECHNICAL_OFFICE_ENGINEER', 'TE', 'SUPERVISOR'),
    account('salesRepLocal', 'SALES_REPRESENTATIVE', 'SL', 'ENGINEER'),
    account('salesHeadEurope', 'SALES_REPRESENTATIVE', 'SE', 'SUPERVISOR'),
    account('salesManagerLocal', 'SALES_MANAGER', 'SL', 'MANAGER'),
  ];
  const ids: Record<string, string> = {};
  const inquiry: Record<'local' | 'europe' | 'none', string> = { local: '', europe: '', none: '' };
  const actor = (name: string): RequestActor => {
    const a = accounts.find((x) => x.username === `${stamp}.${name}`)!;
    return { id: ids[name], name: a.fullName, email: a.email, userType: 'internal', role: a.role, roles: [a.role] } as RequestActor;
  };
  let server: Server;
  let base = '';

  before(async () => {
    const prisma = getPrisma()!;
    await seedQuotationFlowAccounts('a-long-test-password-1', { teams, accounts });
    for (const a of accounts) ids[a.username.slice(stamp.length + 1)] = (await prisma.userAccount.findUniqueOrThrow({ where: { email: a.email } })).id;
    const make = async (key: keyof typeof inquiry, marketRegion: 'LOCAL' | 'EXPORT_EUROPE' | null, extra: object = {}) => {
      const row = await prisma.commercialInquiry.create({
        data: { inquiryNumber: `${stamp}-${key}`, customerId: stamp, customerName: stamp, status: 'DRAFT', currency: 'USD', marketRegion, commercialMetadata: {}, ...extra } as never,
      });
      inquiry[key] = row.id;
    };
    await make('local', 'LOCAL');
    await make('europe', 'EXPORT_EUROPE');
    await make('none', null);
    const app = express();
    app.use(createAccessGate({ resolveActor: async (authorization) => actor(String(authorization).replace('Bearer ', '')) }));
    app.get('/quotation-flow/quotations/:id', (_req, res) => void res.json({ ok: true }));
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    server?.close();
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.deleteMany({ where: { customerId: stamp } });
    await prisma.userAccount.deleteMany({ where: { email: { in: accounts.map((a) => a.email) } } });
    await prisma.orgTeam.deleteMany({ where: { code: { in: teams.map((t) => t.code) } } });
    await disconnectPrisma();
  });

  const opens = (who: string, key: keyof typeof inquiry, mode: 'read' | 'write' = 'read') => maySalesUseInquiry(actor(who), inquiry[key], mode);
  const status = async (who: string, key: keyof typeof inquiry) =>
    (await fetch(`${base}/quotation-flow/quotations/${inquiry[key]}`, { headers: { Authorization: `Bearer ${who}` } })).status;

  it('a regional Technical Office person opens the own region and a quotation without one, not another region, also by its link', async () => {
    assert.equal(await status('toManagerLocal', 'local'), 200);
    assert.equal(await status('toManagerLocal', 'none'), 200);
    assert.equal(await status('toManagerLocal', 'europe'), 403);
    assert.equal(await status('toEngineerEurope', 'europe'), 200);
    assert.equal(await status('toEngineerEurope', 'local'), 403);
  });

  it('a quotation given to an engineer of another region stays open to them, during their round and after it', async () => {
    const prisma = getPrisma()!;
    const flow = await prisma.quotationFlow.create({ data: { inquiryId: inquiry.local, stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: ids.toEngineerEurope, lastHolderUserId: ids.toEngineerEurope } });
    assert.equal(await status('toEngineerEurope', 'local'), 200);
    await prisma.quotationFlow.update({ where: { id: flow.id }, data: { holderUserId: null, stage: 'SALES', toStatus: 'RELEASED' } });
    assert.equal(await status('toEngineerEurope', 'local'), 200);
    await prisma.quotationFlow.delete({ where: { id: flow.id } });
    assert.equal(await status('toEngineerEurope', 'local'), 403);
  });

  it('a Technical Office manager whose team has no region keeps every quotation', async () => {
    for (const key of ['local', 'europe', 'none'] as const) assert.equal(await status('toManagerAll', key), 200, key);
  });

  it('a quotation nobody owns is taken care of by its own region; without a region by everyone', async () => {
    assert.equal(await opens('salesRepLocal', 'local', 'write'), true);
    assert.equal(await opens('salesRepLocal', 'europe'), false);
    assert.equal(await opens('salesRepLocal', 'europe', 'write'), false);
    assert.equal(await opens('salesRepLocal', 'none', 'write'), true);
    assert.equal(await opens('salesHeadEurope', 'europe', 'write'), true);
    assert.equal(await opens('salesHeadEurope', 'local'), false);
  });

  it("the home figures of a regional Technical Office manager, engineer and Sales manager count their own regions only", async () => {
    const prisma = getPrisma()!;
    const figures = async (who: string) => {
      resetOfficeDashboardCache();
      resetTechnicalOfficeDashboardCache();
      resetTechnicalOfficeInsightsCache();
      const actorOf = actor(who);
      const now = new Date();
      const own = await getOfficeManagerFigures({ period: 'week' }, actorOf, now);
      const overview = await getTechnicalOfficeManagerOverview({ period: 'week' }, actorOf, now);
      const insights = await getTechnicalOfficeManagerInsights(actorOf, now);
      const assign = await getTechnicalOfficeAssignSummary(actorOf);
      const follow = await getTechnicalOfficeFollowUp({ scope: 'office' }, actorOf, now);
      return {
        withTheOffice: own.withTheOffice,
        atProcurement: own.left.atProcurement,
        released: own.left.released,
        cameToday: own.office.came,
        overviewLocal: overview.regions.rows.find((r) => r.region === 'LOCAL')!.openNow,
        overviewEurope: overview.regions.rows.find((r) => r.region === 'EXPORT_EUROPE')!.openNow,
        waitingSinceYesterday: insights.attention.find((a) => a.key === 'waitingBox')?.count ?? 0,
        bottleneck: insights.bottleneck.departments.find((d) => d.department === 'TECHNICAL_OFFICE')!.waitingNow,
        releasedWeek: assign.cards.released_week.sales,
        followBox: follow.now.inBox,
      };
    };
    const engineerBox = async () => (await getOfficeEngineerFigures(actor('toEngineerEurope'), new Date())).inBox;
    const salesFigures = async () => {
      const d = await getSalesDashboard(actor('salesManagerLocal'));
      return d.trend.reduce((n, x) => n + x.total, 0);
    };
    const before = { local: await figures('toManagerLocal'), all: await figures('toManagerAll'), box: await engineerBox(), sends: await salesFigures() };

    const yesterday = new Date(Date.now() - 2 * 86_400_000);
    const add = async (key: string, marketRegion: 'LOCAL' | 'EXPORT_EUROPE', stage: 'TECHNICAL_OFFICE' | 'PROCUREMENT' | 'COSTING', released = false) => {
      const row = await prisma.commercialInquiry.create({ data: { inquiryNumber: `${stamp}-fig-${key}`, customerId: stamp, customerName: stamp, status: 'DRAFT', currency: 'USD', marketRegion, commercialMetadata: {} } as never });
      const flow = await prisma.quotationFlow.create({ data: { inquiryId: row.id, stage, toStatus: released ? 'RELEASED' : stage === 'TECHNICAL_OFFICE' ? 'IN_BOX' : 'IN_PROGRESS', sentToTechnicalOfficeAt: yesterday, stageEnteredAt: yesterday } });
      const step = (action: string) => prisma.quotationFlowEvent.create({ data: { flowId: flow.id, inquiryId: row.id, action, department: 'TECHNICAL_OFFICE', toStage: stage, toStatus: 'IN_BOX' } });
      await step('send_to_technical_office');
      if (released) await step('release');
    };
    for (const [prefix, region] of [['l', 'LOCAL'], ['e', 'EXPORT_EUROPE']] as const) {
      await add(`${prefix}box`, region, 'TECHNICAL_OFFICE');
      await add(`${prefix}proc`, region, 'PROCUREMENT');
      await add(`${prefix}done`, region, 'COSTING', true);
    }

    const after = { local: await figures('toManagerLocal'), all: await figures('toManagerAll'), box: await engineerBox(), sends: await salesFigures() };
    const added = (who: 'local' | 'all', key: keyof typeof before.local) => after[who][key] - before[who][key];
    for (const key of ['withTheOffice', 'atProcurement', 'released', 'waitingSinceYesterday', 'bottleneck', 'releasedWeek', 'followBox'] as const) {
      assert.equal(added('local', key), 1, `${key}: the Local one only`);
      assert.equal(added('all', key), 2, `${key}: the whole office still counts both`);
    }
    assert.equal(added('local', 'cameToday'), 3, 'arrivals today: the three Local ones');
    assert.equal(added('all', 'cameToday'), 6);
    assert.ok(added('local', 'overviewLocal') > 0 && added('local', 'overviewLocal') === added('all', 'overviewLocal'));
    assert.equal(added('local', 'overviewEurope'), 0, 'the overview shows a regional manager nothing of another region');
    assert.ok(added('all', 'overviewEurope') > 0);
    assert.equal(after.box - before.box, 1, 'the Europe engineer: the Europe box only');
    assert.equal(after.sends - before.sends, 3, 'the Local Sales manager: the Local sends only');
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `${stamp}-fig-` } } });
  });

  it('a step for a manager is mailed to the section head too, and only inside the region', async () => {
    const mailed = async (role: string, region: 'LOCAL' | 'EXPORT_EUROPE') => {
      const people = (await recipientsFor([], [role], '')).map((p) => p.id).filter((id) => Object.values(ids).includes(id));
      const out = await peopleOfOtherRegions(people, region);
      return Object.keys(ids).filter((name) => people.includes(ids[name]) && !out.has(ids[name])).sort();
    };
    assert.deepEqual(await mailed('TECHNICAL_OFFICE_MANAGER', 'LOCAL'), ['toManagerAll', 'toManagerLocal']);
    assert.deepEqual(await mailed('TECHNICAL_OFFICE_MANAGER', 'EXPORT_EUROPE'), ['toHeadEurope', 'toManagerAll']);
    assert.deepEqual(await mailed('SALES_MANAGER', 'EXPORT_EUROPE'), ['salesHeadEurope']);
    assert.deepEqual(await mailed('SALES_MANAGER', 'LOCAL'), ['salesManagerLocal']);
  });
});
