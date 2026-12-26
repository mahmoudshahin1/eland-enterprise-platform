import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationFlow, runQuotationFlowAction } from './quotationFlowService';
import { uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Notices and the tracker (plan screens 8 and 9): the manager hears about hold, reject, Procurement and
 * Return to box; Return to box needs a reason and is emailed; the release notice names the drums and
 * containers; someone with two roles hears once; the tracker carries the creator, emails and the drums.
 */
describe('Technical Office path: notices and tracker', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `QC${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let seq = 0;
  const pdf = { fileName: 'tds.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };

  async function person(key: string, roles: string[]): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const rows = await prisma.role.findMany({ where: { code: { in: roles } } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: 'x',
        userType: 'internal',
        roles: { create: rows.map((r) => ({ roleId: r.id })) },
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles };
  }

  async function inquiry(createdBy: RequestActor = people.sales) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    return getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: createdBy.name,
        commercialMetadata: {},
        lines: {
          create: [0, 1].map((i) => ({
            lineNumber: i + 1,
            cableDescription: `NYY 4x${16 + i}`,
            requestedLengthMeters: 1000,
            drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode: 'D1', noOfDrums: 2 + i, cuttingLengthM: 500, drumTolerancePercent: 0 }] },
          })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
  }

  async function taken(row: { id: string }) {
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_AFRICA', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
  }

  const bells = (user: RequestActor, inquiryId: string, eventCode: string) =>
    getPrisma()!.userNotification.findMany({ where: { userAccountId: user.id!, entityId: inquiryId, eventCode } });
  const mails = (user: RequestActor, inquiryId: string, eventCode: string) =>
    getPrisma()!.emailOutbox.count({ where: { toAddress: user.email!, entityId: inquiryId, eventCode } });

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', ['SALES_REPRESENTATIVE']);
    people.eng1 = await person('eng1', ['TECHNICAL_OFFICE_ENGINEER']);
    people.manager = await person('mgr', ['TECHNICAL_OFFICE_MANAGER']);
    people.manager2 = await person('mgr2', ['TECHNICAL_OFFICE_MANAGER']);
    people.costing = await person('cost', ['COSTING_USER']);
    people.planning = await person('plan', ['PLANNING_USER']);
    people.procurement = await person('proc', ['PROCUREMENT_USER']);
    // Sales and the Technical Office manager in one account.
    people.both = await person('both', ['SALES_REPRESENTATIVE', 'TECHNICAL_OFFICE_MANAGER']);
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    await prisma.emailOutbox.deleteMany({ where: { entityId: { in: inquiries.map((i) => i.id) } } });
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('Hold tells Sales and the manager, by bell and email', async () => {
    const row = await inquiry();
    await taken(row);
    await runQuotationFlowAction(row.id, { action: 'hold', comment: 'Waiting for the voltage' }, people.eng1);
    assert.equal((await bells(people.manager, row.id, 'QUOTATION_FLOW_HOLD')).length, 1);
    assert.equal((await bells(people.sales, row.id, 'QUOTATION_FLOW_HOLD')).length, 1);
    assert.equal(await mails(people.manager, row.id, 'QUOTATION_FLOW_HOLD'), 1);
  });

  it('Reject and Send to Procurement tell the manager too', async () => {
    const a = await inquiry();
    await taken(a);
    await runQuotationFlowAction(a.id, { action: 'send_to_procurement', comment: 'Is XLPE in stock?' }, people.eng1);
    assert.equal((await bells(people.manager, a.id, 'QUOTATION_FLOW_SEND_TO_PROCUREMENT')).length, 1);
    assert.equal((await bells(people.procurement, a.id, 'QUOTATION_FLOW_SEND_TO_PROCUREMENT')).length, 1);
    const b = await inquiry();
    await taken(b);
    await runQuotationFlowAction(b.id, { action: 'reject', comment: 'We do not make it', rejectReasonCode: 'MISSING_TECHNICAL_DATA' }, people.manager);
    // R13-3: a manager rejects; the other manager is told (the acting manager is never told of their own step).
    assert.equal((await bells(people.manager2, b.id, 'QUOTATION_FLOW_REJECT')).length, 1);
    assert.equal((await bells(people.manager, b.id, 'QUOTATION_FLOW_REJECT')).length, 0);
    assert.equal((await bells(people.sales, b.id, 'QUOTATION_FLOW_REJECT')).length, 1);
  });

  it('Return to box needs a reason, and the manager gets a bell and an email', async () => {
    const row = await inquiry();
    await taken(row);
    await assert.rejects(runQuotationFlowAction(row.id, { action: 'return_to_box' }, people.eng1), (err: Error & { code?: string }) => err.code === 'REASON_REQUIRED');
    const back = await runQuotationFlowAction(row.id, { action: 'return_to_box', comment: 'On leave tomorrow' }, people.eng1);
    assert.equal(back.toStatus, 'IN_BOX');
    const told = await bells(people.manager, row.id, 'QUOTATION_FLOW_RETURN_TO_BOX');
    assert.equal(told.length, 1);
    assert.match(told[0].message, /On leave tomorrow/);
    assert.equal(await mails(people.manager, row.id, 'QUOTATION_FLOW_RETURN_TO_BOX'), 1);
  });

  it('someone who is Sales and the manager hears about a hold once', async () => {
    const row = await inquiry(people.both);
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL' }, people.both);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'hold', comment: 'Waiting' }, people.eng1);
    assert.equal((await bells(people.both, row.id, 'QUOTATION_FLOW_HOLD')).length, 1);
    assert.equal(await mails(people.both, row.id, 'QUOTATION_FLOW_HOLD'), 1);
  });

  it('the release notice names the drums and containers, for Costing, Planning and Sales', async () => {
    const row = await inquiry();
    await taken(row);
    for (const line of row.lines) await uploadTechnicalOffer(row.id, line.id, pdf, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'release', comment: 'Drums checked' }, people.eng1);
    for (const who of [people.costing, people.planning, people.sales]) {
      const [bell] = await bells(who, row.id, 'QUOTATION_FLOW_RELEASE');
      assert.ok(bell, `${who.name} was not told`);
      assert.match(bell.message, /5 drums, no container study\./);
    }
    // Costing reads the same numbers in its box.
    const flow = await getQuotationFlow(row.id, people.costing);
    assert.equal(flow.technicalSummary?.drums, 5);
    assert.equal(flow.technicalSummary?.containers, null);
    assert.equal(flow.events.find((e) => e.action === 'release')?.comment, 'Drums checked');
  });

  it('the tracker starts at Created and carries each step’s email, with no prices', async () => {
    const row = await inquiry();
    await taken(row);
    const flow = await getQuotationFlow(row.id, people.manager);
    assert.equal(flow.created.byName, people.sales.name);
    assert.equal(flow.created.byEmail, people.sales.email);
    assert.ok(flow.created.at);
    const send = flow.events.find((e) => e.action === 'send_to_technical_office');
    assert.equal(send?.actorEmail, people.sales.email);
    assert.equal(send?.department, 'SALES');
    const take = flow.events.find((e) => e.action === 'take');
    assert.equal(take?.actorEmail, people.eng1.email);
    assert.equal(take?.department, 'TECHNICAL_OFFICE');
    assert.doesNotMatch(JSON.stringify(flow), /"[a-zA-Z]*(price|amount|currency|margin)[a-zA-Z]*":/i);
  });
});
