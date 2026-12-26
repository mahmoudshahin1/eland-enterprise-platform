import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import {
  getQuotationFlow,
  getTechnicalOfficeEngineerDashboard,
  getTechnicalOfficeManagerDashboard,
  listDepartmentQuotations,
  listSalesQuotationFlows,
  listTechnicalOfficeQuotations,
  runQuotationFlowAction,
} from './quotationFlowService';
import { getTechnicalOfficeQuotation, updateTechnicalOfficeLine, uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import { updateInquiryLine } from './commercialRepository';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * The Technical Office path end to end: Sales sends, two engineers race to Take, Hold, Procurement,
 * Release needs every technical offer file, Costing and Planning hear about it, and the version is
 * read-only for everyone but the engineer holding it.
 */
describe('Technical Office path for Sales quotations', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `QF${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let inquiryId = '';
  let lineIds: string[] = [];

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
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.procurement = await person('proc', 'PROCUREMENT_USER');
    people.costing = await person('cost', 'COSTING_USER');
    people.planning = await person('plan', 'PLANNING_USER');
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: `INQ-${stamp}`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: `INQ-${stamp}`,
        createdBy: people.sales.name,
        lines: {
          create: [
            { lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 },
            { lineNumber: 2, cableDescription: 'NYY 4x25', requestedLengthMeters: 2000 },
          ],
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    inquiryId = inquiry.id;
    lineIds = inquiry.lines.map((l) => l.id);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('Sales must pick the region before sending', async () => {
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'send_to_technical_office' }, people.sales), /market region/);
  });

  it('Sales sends; it lands in the box, urgent, and the engineers get a bell', async () => {
    const flow = await runQuotationFlowAction(inquiryId, { action: 'send_to_technical_office', marketRegion: 'EXPORT_AFRICA', priority: 'URGENT', comment: 'Customer needs it Thursday' }, people.sales);
    assert.equal(flow.stage, 'TECHNICAL_OFFICE');
    assert.equal(flow.toStatus, 'IN_BOX');
    assert.equal(flow.priority, 'URGENT');
    assert.equal(flow.containerStudyShownByDefault, true);
    const box = await listTechnicalOfficeQuotations({ scope: 'box', search: stamp }, people.eng1);
    assert.equal(box.total, 1);
    assert.equal(box.rows[0].marketRegion, 'EXPORT_AFRICA');
    const bells = await getPrisma()!.userNotification.count({ where: { userAccountId: people.eng1.id, entityId: inquiryId } });
    assert.equal(bells, 1);
  });

  it('read-only until Take: Sales and engineers cannot change it', async () => {
    await assert.rejects(updateInquiryLine(inquiryId, lineIds[0], { notes: 'sales edit' }, people.sales as RequestActor), /with the Technical Office/);
    await assert.rejects(updateTechnicalOfficeLine(inquiryId, lineIds[0], { description2: 'x' }, people.eng1), /Take the quotation first/);
  });

  it('two engineers take at once: exactly one wins', async () => {
    const results = await Promise.allSettled([
      runQuotationFlowAction(inquiryId, { action: 'take' }, people.eng1),
      runQuotationFlowAction(inquiryId, { action: 'take' }, people.eng2),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const flow = await getQuotationFlow(inquiryId, people.manager);
    const winner = flow.holderUserId === people.eng1.id ? people.eng1 : people.eng2;
    // Keep eng1 as the holder for the rest of the story.
    if (winner.id !== people.eng1.id) {
      await runQuotationFlowAction(inquiryId, { action: 'assign', targetUserId: people.eng1.id }, people.manager);
    }
    const now = await getQuotationFlow(inquiryId, people.eng1);
    assert.equal(now.holderUserId, people.eng1.id);
    assert.ok(now.availableActions.includes('release'));
  });

  it('the holder edits the cable grid; prices never show in the technical view', async () => {
    const view = await updateTechnicalOfficeLine(inquiryId, lineIds[0], { description2: 'Armoured, UV', cuttingLengthMeters: 500 }, people.eng1);
    assert.equal(view.lines[0].description2, 'Armoured, UV');
    assert.equal(view.canEdit, true);
    const json = JSON.stringify(await getTechnicalOfficeQuotation(inquiryId, people.eng1));
    for (const word of ['materialCost', 'currency', 'paymentTerms', 'price']) assert.ok(!json.includes(word), `${word} leaked`);
  });

  it('Hold needs a comment and pauses; Procurement answers and it comes back', async () => {
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'hold' }, people.eng1), /needs a comment/);
    await runQuotationFlowAction(inquiryId, { action: 'hold', comment: 'Waiting for the drawing' }, people.eng1);
    await runQuotationFlowAction(inquiryId, { action: 'resume' }, people.eng1);
    await runQuotationFlowAction(inquiryId, { action: 'send_to_procurement', comment: 'Is XLPE 33kV compound in stock?' }, people.eng1);
    const procBox = await listDepartmentQuotations('procurement', { search: stamp }, people.procurement);
    assert.equal(procBox.total, 1);
    await assert.rejects(updateTechnicalOfficeLine(inquiryId, lineIds[0], { description2: 'y' }, people.eng1), /waiting for Procurement/);
    const back = await runQuotationFlowAction(inquiryId, { action: 'procurement_reply', answer: 'NOT_AVAILABLE', comment: 'Six weeks' }, people.procurement);
    assert.equal(back.stage, 'TECHNICAL_OFFICE');
    assert.equal(back.holderUserId, people.eng1.id);
    assert.equal(back.events[0].answer, 'NOT_AVAILABLE');
  });

  it('Release goes on without the technical offer of a cable, and says which one in the audit', async () => {
    await uploadTechnicalOffer(inquiryId, lineIds[0], { fileName: 'tds-1.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') }, people.eng1);
    const released = await runQuotationFlowAction(inquiryId, { action: 'release', comment: 'All cables standard' }, people.eng1);
    assert.equal(released.stage, 'COSTING');
    const audit = await getPrisma()!.auditEvent.findFirst({ where: { entityId: inquiryId, action: 'RELEASED_WITHOUT_TDS' } });
    assert.match(audit?.message ?? '', /on line 2\./);
    assert.equal(released.counters.technicalOfficeTone === 'DONE' || released.counters.technicalOfficeTone === 'DONE_LATE', true);
  });

  it('Costing, Planning and Sales hear about the release; Costing finishes back to Sales', async () => {
    const prisma = getPrisma()!;
    for (const who of [people.costing, people.planning, people.sales]) {
      const n = await prisma.userNotification.count({ where: { userAccountId: who.id, entityId: inquiryId, eventCode: 'QUOTATION_FLOW_RELEASE' } });
      assert.equal(n, 1, `${who.name} should hear about the release`);
    }
    const planning = await listDepartmentQuotations('planning', { search: stamp }, people.planning);
    assert.equal(planning.total, 1);
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.sales), /Only Costing/);
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    // Back with Sales after being sent: any change is a new version.
    await assert.rejects(updateInquiryLine(inquiryId, lineIds[0], { notes: 'late change' }, people.sales), /new version/);
  });

  it('dashboards and the Sales list show it', async () => {
    const mgr = await getTechnicalOfficeManagerDashboard(people.manager);
    assert.ok(mgr.receivedToday >= 1);
    assert.ok(mgr.releasedToday >= 1);
    assert.ok(mgr.receivedByRegion.EXPORT_AFRICA.new >= 1);
    const eng = await getTechnicalOfficeEngineerDashboard(people.eng1);
    assert.equal(eng.releasedToday, 1);
    const sales = await listSalesQuotationFlows({ search: stamp }, people.sales);
    assert.equal(sales.total, 1);
    assert.equal(sales.rows[0].stage, 'SALES');
    await assert.rejects(getTechnicalOfficeManagerDashboard(people.eng1), /manager/);
  });

  it('after Sales issues the offer, every "where now" says so, not "back with Sales after costing" (clean-install finding)', async () => {
    const before = await listSalesQuotationFlows({ search: stamp }, people.sales);
    assert.equal(before.rows[0].whereNow, 'Back with Sales after costing');
    await getPrisma()!.commercialInquiry.update({ where: { id: inquiryId }, data: { status: 'QUOTED' } });
    const offer = 'Offer issued · waiting for the customer';
    const sales = await listSalesQuotationFlows({ search: stamp }, people.sales);
    assert.equal(sales.rows[0].whereNow, offer, 'the Sales list');
    assert.equal(sales.rows[0].versions?.find((v) => v.id === inquiryId)?.whereNow ?? offer, offer, 'the version row');
    assert.equal((await getQuotationFlow(inquiryId, people.sales)).whereNow, offer, 'the where-now bar');
    const planning = await listDepartmentQuotations('planning', { search: stamp }, people.planning);
    for (const row of planning.rows) assert.equal(row.whereNow, offer, 'the Planning list');
  });
});
