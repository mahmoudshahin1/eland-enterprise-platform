import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { cairoDayStart, getQuotationFlow, listSalesQuotationFlows, listTechnicalOfficeQuotations, runQuotationFlowAction } from './quotationFlowService';
import { cancelInquiry, createInquiry } from './commercialRepository';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * The Sales list shows every quotation Sales works on: ones never sent ("With Sales, not sent"),
 * new versions made after a return (at once), and ones on the path. VIP (Eland) inquiries stay out.
 * Each row has its versions, newest first, and the counter of the department it is in now.
 */
describe('Sales quotation list', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `QS${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const made: string[] = [];
  let seq = 0;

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

  /** A quotation as Sales makes it, with two cables. */
  async function salesQuotation(metadata: Record<string, unknown> = { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' }) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        projectName: `Project ${seq}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: metadata as object,
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
    });
    made.push(row.id);
    return row;
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.sales2 = await person('sales2', 'SALES_REPRESENTATIVE');
    people.eng = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.deleteMany({ where: { OR: [{ inquiryNumber: { startsWith: `INQ-${stamp}` } }, { customerName: { contains: stamp } }, { id: { in: made } }] } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('a quotation Sales just created is listed as With Sales, not sent', async () => {
    const created = await createInquiry({ customerName: `Customer ${stamp} new`, projectName: 'Fresh' } as never, people.sales);
    made.push(created.id);
    const list = await listSalesQuotationFlows({ search: `${stamp} new` }, people.sales);
    assert.equal(list.total, 1);
    const row = list.rows[0];
    assert.equal(row.inquiryId, created.id);
    assert.equal(row.stage, 'SALES');
    assert.equal(row.toStatus, 'NOT_SENT');
    assert.equal(row.whereNow, 'With Sales');
    assert.equal(row.departmentNow.department, 'SALES');
    assert.equal(row.departmentNow.label, 'Sales');
    assert.equal(row.versions.length, 1);
    assert.equal(row.versions[0].isCurrent, true);
    // Mine: the one who created it, before anything was sent.
    assert.equal((await listSalesQuotationFlows({ search: `${stamp} new`, scope: 'mine' }, people.sales)).total, 1);
    assert.equal((await listSalesQuotationFlows({ search: `${stamp} new`, scope: 'mine' }, people.sales2)).total, 0);
    // The With Sales stage filter keeps it; another stage does not.
    assert.equal((await listSalesQuotationFlows({ search: `${stamp} new`, status: 'SALES' }, people.sales)).total, 1);
    assert.equal((await listSalesQuotationFlows({ search: `${stamp} new`, status: 'TECHNICAL_OFFICE' }, people.sales)).total, 0);
  });

  it('VIP (Eland) and customer-made inquiries are not listed until they are on the path; cancelled ones never', async () => {
    const vip = await salesQuotation({ inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' });
    const customerMade = await salesQuotation({ inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CUSTOMER_SEGMENT' });
    const noMetadata = await salesQuotation({});
    const cancelled = await salesQuotation();
    await cancelInquiry(cancelled.id, people.sales, { reason: 'not needed' });
    const ids = (await listSalesQuotationFlows({ search: stamp, pageSize: 100 }, people.sales)).rows.map((r) => r.inquiryId);
    for (const hidden of [vip.id, customerMade.id, noMetadata.id, cancelled.id]) assert.ok(!ids.includes(hidden), `${hidden} is not listed`);
  });

  it('a new version made after a return is listed at once, with every version newest first', async () => {
    const v1 = await salesQuotation();
    await runQuotationFlowAction(v1.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    let row = (await listSalesQuotationFlows({ search: v1.inquiryNumber }, people.sales)).rows[0];
    assert.equal(row.stage, 'TECHNICAL_OFFICE');
    assert.equal(row.departmentNow.department, 'TECHNICAL_OFFICE');
    await runQuotationFlowAction(v1.id, { action: 'take' }, people.eng);
    await runQuotationFlowAction(v1.id, { action: 'return_to_sales', comment: 'Voltage missing' }, people.eng);
    row = (await listSalesQuotationFlows({ search: v1.inquiryNumber }, people.sales)).rows[0];
    assert.equal(row.toStatus, 'RETURNED_TO_SALES');
    assert.equal(row.departmentNow.department, 'SALES');

    const v2 = await copyInquiryToNewVersion(v1.id, people.sales, { mode: 'STAFF' });
    made.push(v2.id);
    const list = await listSalesQuotationFlows({ search: v1.inquiryNumber }, people.sales);
    assert.equal(list.total, 1, 'one row per quotation: the current version');
    row = list.rows[0];
    assert.equal(row.inquiryId, v2.id);
    assert.equal(row.versionNo, 2);
    assert.equal(row.toStatus, 'NOT_SENT');
    assert.equal(row.isUpdate, true);
    assert.deepEqual(
      row.versions.map((v) => [v.versionNo, v.isCurrent]),
      [
        [2, true],
        [1, false],
      ]
    );
    assert.equal(row.versions[1].whereNow, 'Replaced by a newer version');
    // Sent again: still one row, now at the Technical Office.
    await runQuotationFlowAction(v2.id, { action: 'send_to_technical_office' }, people.sales);
    row = (await listSalesQuotationFlows({ search: v1.inquiryNumber }, people.sales)).rows[0];
    assert.equal(row.inquiryId, v2.id);
    assert.equal(row.stage, 'TECHNICAL_OFFICE');
  });

  it('every version shows the quotation number, as in Inquiries & Quotes', async () => {
    const created = await createInquiry({ customerName: `Customer ${stamp} number`, projectName: 'Numbered' } as never, people.sales);
    made.push(created.id);
    const number = created.inquiryNumber;
    await getPrisma()!.commercialInquiryLine.create({ data: { inquiryId: created.id, lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 } });
    await getPrisma()!.commercialInquiryAttachment.create({ data: { inquiryId: created.id, ...REQUEST_FILE } });
    await runQuotationFlowAction(created.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales);
    await runQuotationFlowAction(created.id, { action: 'take' }, people.eng);
    await runQuotationFlowAction(created.id, { action: 'return_to_sales', comment: 'Port missing' }, people.eng);
    const v2 = await copyInquiryToNewVersion(created.id, people.sales, { mode: 'STAFF' });
    made.push(v2.id);
    const stored = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v2.id }, select: { inquiryNumber: true } });
    assert.notEqual(stored.inquiryNumber, number, 'V2 keeps its own stored number');

    const row = (await listSalesQuotationFlows({ search: number }, people.sales)).rows[0];
    assert.equal(row.inquiryId, v2.id);
    assert.equal(row.inquiryNumber, number, 'the list shows the quotation number on V2');
    assert.deepEqual(row.versions.map((v) => v.inquiryNumber), [number, number]);
    const detail = await getQuotationFlow(v2.id, people.sales);
    assert.equal(detail.inquiryNumber, number);
    assert.deepEqual(detail.versions.map((v) => v.inquiryNumber), [number, number]);

    await runQuotationFlowAction(v2.id, { action: 'send_to_technical_office' }, people.sales);
    const box = await listTechnicalOfficeQuotations({ scope: 'all', search: number }, people.eng);
    const boxRow = box.rows.find((r) => r.inquiryId === v2.id);
    assert.ok(boxRow, 'the Technical Office finds V2 by the quotation number');
    assert.equal(boxRow.inquiryNumber, number);
    const byRef = await listTechnicalOfficeQuotations({ scope: 'all', refNo: number }, people.eng);
    assert.ok(byRef.rows.some((r) => r.inquiryId === v2.id), 'the Ref No filter finds V2 too');
  });

  it('a new version copied from a customer-made quotation that was on the path is listed too', async () => {
    const v1 = await salesQuotation({ inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CUSTOMER_SEGMENT' });
    await runQuotationFlowAction(v1.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE' }, people.sales);
    await runQuotationFlowAction(v1.id, { action: 'take' }, people.eng);
    await runQuotationFlowAction(v1.id, { action: 'return_to_sales', comment: 'Size unclear' }, people.eng);
    const v2 = await copyInquiryToNewVersion(v1.id, people.sales, { mode: 'STAFF' });
    made.push(v2.id);
    const row = (await listSalesQuotationFlows({ search: v1.inquiryNumber }, people.sales)).rows[0];
    assert.equal(row.inquiryId, v2.id);
    assert.equal(row.toStatus, 'NOT_SENT');
    assert.equal(row.marketRegion, 'EXPORT_EUROPE');
  });
  it('a quotation already quoted before the path stays off the list and cannot be sent', async () => {
    const legacy = await salesQuotation();
    await getPrisma()!.commercialInquiry.update({ where: { id: legacy.id }, data: { status: 'QUOTED' } });
    const ids = (await listSalesQuotationFlows({ search: legacy.inquiryNumber }, people.sales)).rows.map((r) => r.inquiryId);
    assert.ok(!ids.includes(legacy.id), 'an old quoted quotation is not shown as With Sales, not sent');
    await assert.rejects(
      runQuotationFlowAction(legacy.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.sales),
      /Only a draft quotation can be sent/
    );
    const flow = await getQuotationFlow(legacy.id, people.sales);
    assert.ok(!flow.availableActions.includes('send_to_technical_office'), 'no Send button for it either');
  });

  it('a Cairo day starts at Cairo midnight in winter and in summer time', () => {
    assert.equal(cairoDayStart('2026-01-15')!.toISOString(), '2026-01-14T22:00:00.000Z');
    assert.equal(cairoDayStart('2026-07-01')!.toISOString(), '2026-06-30T21:00:00.000Z');
    // Egypt's clock changes: spring forward on the last Friday of April (00:00 becomes 01:00), back on the last Thursday of October.
    assert.equal(cairoDayStart('2026-04-24')!.toISOString(), '2026-04-23T22:00:00.000Z');
    assert.equal(cairoDayStart('2026-10-30')!.toISOString(), '2026-10-29T22:00:00.000Z');
    assert.equal(cairoDayStart('not a date'), null);
  });
});
