import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationFlow, listDepartmentQuotations, runQuotationFlowAction } from './quotationFlowService';
import { getTechnicalOfficeQuotation, listQuotationFiles, uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/** R13-4: Planning follows every quotation from the moment it is sent to the Technical Office; it reads the content only after release. */
describe('R13-4 Planning follows the quotation', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `PF${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let seq = 0;
  const pdf = { fileName: 'tds.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };

  async function person(key: string, roles: string[]): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const rows = await prisma.role.findMany({ where: { code: { in: roles } } });
    const user = await prisma.userAccount.create({
      data: { username: `${key}-${stamp}`.toLowerCase(), email: `${key}-${stamp}@test.local`.toLowerCase(), fullName: `${key} ${stamp}`, passwordHash: 'x', userType: 'internal', roles: { create: rows.map((r) => ({ roleId: r.id })) } },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles };
  }
  async function inquiry() {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    return getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: {},
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000, drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode: 'D1', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 0 }] } }] },
      },
      include: { lines: true },
    });
  }
  const sendToBox = (id: string) => runQuotationFlowAction(id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
  const list = (extra: Record<string, unknown> = {}) => listDepartmentQuotations('planning', { pageSize: 100, ...extra }, people.planning);

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', ['SALES_REPRESENTATIVE']);
    people.eng1 = await person('eng1', ['TECHNICAL_OFFICE_ENGINEER']);
    people.costing = await person('cost', ['COSTING_USER']);
    people.planning = await person('plan', ['PLANNING_USER']);
  });

  after(async () => {
    const prisma = getPrisma()!;
    const rows = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    const ids = rows.map((r) => r.id);
    await prisma.epcSalesOrder.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.emailOutbox.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('lists a quotation from the moment it is sent, with status, owner and engineer; a draft is not listed', async () => {
    const draft = await inquiry();
    const inBox = await inquiry();
    await sendToBox(inBox.id);
    const taken = await inquiry();
    await sendToBox(taken.id);
    await runQuotationFlowAction(taken.id, { action: 'take' }, people.eng1);
    const rows = (await list({ search: stamp })).rows;
    assert.equal(rows.some((r) => r.inquiryId === draft.id), false);
    const a = rows.find((r) => r.inquiryId === inBox.id)!;
    assert.equal(a.toStatus, 'IN_BOX');
    assert.equal(a.owner.department, 'TECHNICAL_OFFICE');
    const b = rows.find((r) => r.inquiryId === taken.id)!;
    assert.equal(b.toStatus, 'IN_PROGRESS');
    assert.equal(b.holderName, people.eng1.name);
  });

  it('lists a quotation at Costing, and the filters narrow it: status, owning department, region, Sales Order', async () => {
    const row = await inquiry();
    await sendToBox(row.id);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    for (const line of row.lines) await uploadTechnicalOffer(row.id, line.id, pdf, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'release', comment: 'Checked' }, people.eng1);
    const at = (await list({ search: row.inquiryNumber })).rows[0];
    assert.equal(at.owner.department, 'COSTING');
    assert.equal(at.salesOrder, null);
    assert.equal((await list({ search: stamp, owningDepartment: 'COSTING' })).rows.some((r) => r.inquiryId === row.id), true);
    assert.equal((await list({ search: stamp, owningDepartment: 'TECHNICAL_OFFICE' })).rows.some((r) => r.inquiryId === row.id), false);
    assert.equal((await list({ search: stamp, status: 'RELEASED' })).rows.some((r) => r.inquiryId === row.id), true);
    assert.equal((await list({ search: stamp, status: 'IN_BOX' })).rows.some((r) => r.inquiryId === row.id), false);
    assert.equal((await list({ search: stamp, region: 'EXPORT_AFRICA' })).rows.some((r) => r.inquiryId === row.id), false);
    // The Sales Order shows once there is one.
    await getPrisma()!.epcSalesOrder.create({
      data: {
        salesOrderNumber: `SO-${stamp}`,
        orderOrigin: 'QUOTATION',
        orderFulfillmentMode: 'MTO',
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryId: row.id,
        status: 'CONFIRMED',
      },
    });
    const withOrder = (await list({ search: row.inquiryNumber })).rows[0];
    assert.equal(withOrder.salesOrder?.salesOrderNumber, `SO-${stamp}`);
    assert.equal((await list({ search: stamp, hasSalesOrder: 'true' })).rows.some((r) => r.inquiryId === row.id), true);
    assert.equal((await list({ search: stamp, hasSalesOrder: 'false' })).rows.some((r) => r.inquiryId === row.id), false);
  });

  it('negative: Planning does not read the cables, files or offer before release; it reads status and history; after release it reads the content', async () => {
    const row = await inquiry();
    await sendToBox(row.id);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await assert.rejects(getTechnicalOfficeQuotation(row.id, people.planning), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
    await assert.rejects(listQuotationFiles(row.id, people.planning), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
    const flow = await getQuotationFlow(row.id, people.planning);
    assert.equal(flow.owner.department, 'TECHNICAL_OFFICE');
    assert.ok(flow.events.length > 0, 'the history is readable');
    for (const line of row.lines) await uploadTechnicalOffer(row.id, line.id, pdf, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'release', comment: 'Checked' }, people.eng1);
    assert.ok(await getTechnicalOfficeQuotation(row.id, people.planning));
    // The engineer is never refused.
    assert.ok(await getTechnicalOfficeQuotation(row.id, people.eng1));
  });

  it('negative: Sales, Costing and the Technical Office do not use the Planning list', async () => {
    for (const who of [people.sales, people.eng1, people.costing]) {
      await assert.rejects(listDepartmentQuotations('planning', {}, who), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
    }
  });
});
