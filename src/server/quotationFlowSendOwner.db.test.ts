import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationFlow, runQuotationFlowAction, setQuotationRouting } from './quotationFlowService';
import { changeQuotationSalesOwner } from './quotationSalesOwnerService';
import { createInquiryRevision } from './commercialRepository';
import { CREATED_BY_USER_ID_KEY } from '../domain/quotationSalesOwner';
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

  async function person(key: string, role: string, opts: { fullName?: string; userType?: 'internal' | 'customer' } = {}): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const userType = opts.userType ?? 'internal';
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: opts.fullName ?? `${key} ${stamp}`,
        passwordHash: 'x',
        userType,
        roles: { create: { roleId: roleRow.id } },
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType, roles: [role] };
  }

  async function quotation(
    createdBy: RequestActor,
    extra: { salesAssigneeUserId?: string; status?: 'DRAFT' | 'SUBMITTED'; source?: string; storeCreatorId?: boolean } = {}
  ) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    groups.push(number);
    return getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        projectName: `P-${stamp}-${seq}`,
        inquiryGroupKey: number,
        createdBy: createdBy.name,
        status: extra.status ?? 'DRAFT',
        salesAssigneeUserId: extra.salesAssigneeUserId ?? null,
        commercialMetadata: {
          inquiryProcessCode: 'STANDARD_WORKFLOW',
          inquiryProcessSource: extra.source ?? 'CREATED_BY_SALES',
          ...(extra.storeCreatorId ? { [CREATED_BY_USER_ID_KEY]: createdBy.id } : {}),
        },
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
    people.leaver = await person('leaver', 'SALES_REPRESENTATIVE');
    people.twinA = await person('twina', 'SALES_REPRESENTATIVE', { fullName: `Twin ${stamp}` });
    people.twinB = await person('twinb', 'SALES_REPRESENTATIVE', { fullName: `Twin ${stamp}` });
    const customerRole = (await getPrisma()!.role.findFirst({ where: { code: { in: ['CUSTOMER_USER', 'CUSTOMER'] } } }))?.code ?? 'SALES_REPRESENTATIVE';
    people.customer = await person('cust', customerRole, { userType: 'customer' });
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
  it('a customer inquiry copied by the Sales manager: the copy has an owner (the manager who made it), not a dead end', async () => {
    // Created by the customer, submitted, nobody took it: no Sales user owns the family.
    const row = await quotation(people.customer, { status: 'SUBMITTED', source: 'CUSTOMER_PORTAL' });
    const copy = await createInquiryRevision(row.id, people.manager);
    const copied = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: copy.id } });
    assert.equal((copied.commercialMetadata as Record<string, unknown>)[CREATED_BY_USER_ID_KEY], people.manager.id);
    await assert.rejects(send(copy.id, people.rep2), ownerOnly);
    const flow = await getQuotationFlow(copy.id, people.manager);
    assert.equal(flow.salesOwner?.userId, people.manager.id);
    assert.ok(flow.availableActions.includes('send_to_technical_office'));
    assert.equal((await send(copy.id, people.manager)).stage, 'TECHNICAL_OFFICE');
  });

  it('the owner is on leave: the Sales manager changes the owner, the new owner sends, nobody else does', async () => {
    const row = await quotation(people.leaver);
    await getPrisma()!.userAccount.update({ where: { id: people.leaver.id }, data: { isActive: false } });
    await assert.rejects(send(row.id, people.manager), ownerOnly);
    // Only a Sales manager changes the owner, and only to an active Sales user.
    await assert.rejects(changeQuotationSalesOwner(row.id, { userId: people.rep2.id }, people.rep), (e: Error & { code?: string }) => e.code === 'FORBIDDEN');
    await assert.rejects(changeQuotationSalesOwner(row.id, { userId: people.leaver.id }, people.manager), (e: Error & { code?: string }) => e.code === 'VALIDATION_FAILED');
    await assert.rejects(changeQuotationSalesOwner(row.id, { userId: people.eng.id }, people.manager), (e: Error & { code?: string }) => e.code === 'VALIDATION_FAILED');

    const managerView = await changeQuotationSalesOwner(row.id, { userId: people.rep2.id }, people.manager);
    assert.equal(managerView.salesOwner?.userId, people.rep2.id);
    assert.equal(managerView.salesOwner?.changedByManager, true);
    assert.equal(managerView.canChangeSalesOwner, true);
    // The manager still does not send: they are not the owner.
    assert.equal(managerView.availableActions.includes('send_to_technical_office'), false);
    await assert.rejects(send(row.id, people.manager), ownerOnly);
    await assert.rejects(send(row.id, people.rep), ownerOnly);
    const repView = await getQuotationFlow(row.id, people.rep2);
    assert.equal(repView.canChangeSalesOwner, false);
    assert.ok(repView.availableActions.includes('send_to_technical_office'));
    const audit = await getPrisma()!.auditEvent.findFirst({ where: { action: 'SALES_OWNER_CHANGED', entityId: row.inquiryNumber } });
    assert.ok(audit, 'the change is audited');
    assert.equal((await send(row.id, people.rep2)).stage, 'TECHNICAL_OFFICE');
    await getPrisma()!.userAccount.update({ where: { id: people.leaver.id }, data: { isActive: true } });
  });

  it('the changed owner carries to a new version, and a manager who sent does not stay owner after the owner changes', async () => {
    const row = await quotation(people.rep);
    await changeQuotationSalesOwner(row.id, { userId: people.manager.id }, people.manager);
    assert.equal((await send(row.id, people.manager)).stage, 'TECHNICAL_OFFICE');
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng);
    await runQuotationFlowAction(row.id, { action: 'return_to_sales', comment: 'Voltage missing' }, people.eng);
    await changeQuotationSalesOwner(row.id, { userId: people.rep2.id }, people.manager);
    // The manager sent a version, but a manager's send does not make an owner.
    await assert.rejects(send(row.id, people.manager), ownerOnly);
    const copy = await createInquiryRevision(row.id, people.manager);
    const flow = await getQuotationFlow(copy.id, people.rep2);
    assert.equal(flow.salesOwner?.userId, people.rep2.id);
    await assert.rejects(send(copy.id, people.manager), ownerOnly);
    assert.equal((await send(copy.id, people.rep2)).stage, 'TECHNICAL_OFFICE');
  });

  it('the creator is matched by user id: another Sales user with the same name is not the owner', async () => {
    const row = await quotation(people.twinA, { storeCreatorId: true });
    await assert.rejects(send(row.id, people.twinB), ownerOnly);
    assert.equal((await send(row.id, people.twinA)).stage, 'TECHNICAL_OFFICE');
  });

  it('only the owner sets the region and the priority before the send', async () => {
    const row = await quotation(people.rep);
    await assert.rejects(setQuotationRouting(row.id, { marketRegion: 'EXPORT_EUROPE' }, people.rep2), ownerOnly);
    await assert.rejects(setQuotationRouting(row.id, { priority: 'URGENT' }, people.manager), ownerOnly);
    const saved = await setQuotationRouting(row.id, { marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }, people.rep);
    assert.equal(saved.marketRegion, 'EXPORT_EUROPE');
    assert.equal(saved.priority, 'URGENT');
  });
});
