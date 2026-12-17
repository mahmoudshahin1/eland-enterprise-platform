import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationFlow, runQuotationFlowAction } from './quotationFlowService';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Item 0 (owner decision, 17 Dec): only the quotation's Sales owner sends it to the Technical Office.
 * The owner is the Sales user assigned to it, whoever sent a version of it, or the creator of its first version.
 * A Sales manager who is not the owner may not send; a system administrator keeps the platform override.
 */
describe('Technical Office path: only the Sales owner sends', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `QO${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const groups: string[] = [];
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

  async function quotation(createdBy: RequestActor, extra: { salesAssigneeUserId?: string } = {}) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    groups.push(number);
    return getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        projectName: `P-${stamp}-${seq}`,
        inquiryGroupKey: number,
        createdBy: createdBy.name,
        salesAssigneeUserId: extra.salesAssigneeUserId ?? null,
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' },
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
    });
  }

  const send = (id: string, who: RequestActor) =>
    runQuotationFlowAction(id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, who);
  const ownerOnly = (err: Error & { code?: string }) => err.code === 'FORBIDDEN' && /Sales owner sends it/.test(err.message);

  before(async () => {
    await ensureIdentitySeed();
    people.rep = await person('rep', 'SALES_REPRESENTATIVE');
    people.rep2 = await person('rep2', 'SALES_REPRESENTATIVE');
    people.manager = await person('smgr', 'SALES_MANAGER');
    people.admin = await person('admin', 'SYSTEM_ADMINISTRATOR');
    people.eng = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.deleteMany({ where: { OR: [{ inquiryGroupKey: { in: groups } }, { customerName: { contains: stamp } }] } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('another Sales rep and a Sales manager who are not the owner are refused, and see no Send button', async () => {
    const row = await quotation(people.rep);
    await assert.rejects(send(row.id, people.rep2), ownerOnly);
    await assert.rejects(send(row.id, people.manager), ownerOnly);
    for (const who of [people.rep2, people.manager]) {
      const flow = await getQuotationFlow(row.id, who);
      assert.equal(flow.availableActions.includes('send_to_technical_office'), false);
      assert.match(String(flow.sendToTechnicalOfficeBlockedReason), /Sales owner sends it/);
    }
    // Nothing moved: the quotation is still with Sales, not sent.
    const owner = await getQuotationFlow(row.id, people.rep);
    assert.equal(owner.stage, 'SALES');
    assert.equal(owner.toStatus, 'NOT_SENT');
  });

  it('the creator of the first version sends it, and sees the Send button with no note', async () => {
    const row = await quotation(people.rep);
    const before = await getQuotationFlow(row.id, people.rep);
    assert.ok(before.availableActions.includes('send_to_technical_office'));
    assert.equal(before.sendToTechnicalOfficeBlockedReason, null);
    const sent = await send(row.id, people.rep);
    assert.equal(sent.stage, 'TECHNICAL_OFFICE');
  });

  it('the Sales user assigned to the quotation is its owner', async () => {
    const row = await quotation(people.manager, { salesAssigneeUserId: people.rep2.id });
    const sent = await send(row.id, people.rep2);
    assert.equal(sent.stage, 'TECHNICAL_OFFICE');
  });

  it("a Sales manager sends a quotation of their own; a system administrator keeps the override", async () => {
    const own = await quotation(people.manager);
    assert.equal((await send(own.id, people.manager)).stage, 'TECHNICAL_OFFICE');
    const other = await quotation(people.rep);
    assert.equal((await send(other.id, people.admin)).stage, 'TECHNICAL_OFFICE');
  });

  it('after a return to Sales only the owner sends it again', async () => {
    const row = await quotation(people.rep);
    await send(row.id, people.rep);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng);
    await runQuotationFlowAction(row.id, { action: 'return_to_sales', comment: 'Voltage missing' }, people.eng);
    await assert.rejects(send(row.id, people.manager), ownerOnly);
    await assert.rejects(send(row.id, people.rep2), ownerOnly);
    assert.equal((await send(row.id, people.rep)).stage, 'TECHNICAL_OFFICE');
  });
});
