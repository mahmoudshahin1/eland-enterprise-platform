import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationFlow, listSalesQuotationFlows, runQuotationFlowAction } from './quotationFlowService';
import { changeQuotationSalesOwner } from './quotationSalesOwnerService';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { getSalesDashboard } from './salesDashboardService';
import { assignIfUnassigned } from './salesWorkbenchRepository';
import { lockSalesOwnerFamily, syncFamilyFlowSalesUser } from './quotationSalesOwnerRepository';
import { CONCURRENT_CHANGE_MESSAGE, flowErrorStatus } from './quotationFlowRoutes';
import { SALES_OWNER_CHANGE_KEY, readSalesOwnerChange } from '../domain/quotationSalesOwner';
import type { RequestActor } from './auth';
import { isActionRequired } from '../domain/notificationCenter';
import { deleteSalesTeams, joinSalesTeam } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);
const MIGRATION = new URL('../../prisma/migrations/20261217230000_fx2_14_sales_owner_flow_sync/migration.sql', import.meta.url);

/**
 * Change owner reaches everything that reads the owner (re-review block 1 #1, #4, #5 and block 4 #2): the path rows,
 * the "mine" list, the Sales dashboard and the Technical Office's notifications to Sales.
 */
describe('Change owner: the new owner gets the list, the counts and the notifications', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CO${Date.now().toString(36)}`;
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

  async function quotation(createdBy: RequestActor, status: 'DRAFT' | 'QUOTED' = 'DRAFT') {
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
        status,
        marketRegion: 'LOCAL',
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' },
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
    });
  }

  const send = (id: string, who: RequestActor) =>
    runQuotationFlowAction(id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, who);
  const mine = async (who: RequestActor) =>
    (await listSalesQuotationFlows({ scope: 'mine', pageSize: 100 }, who)).rows.map((r) => r.inquiryId);
  const returnedBells = (who: RequestActor, inquiryId: string) =>
    getPrisma()!.userNotification.count({ where: { userAccountId: who.id!, entityId: inquiryId, eventCode: 'QUOTATION_FLOW_RETURN_TO_SALES' } });

  before(async () => {
    await ensureIdentitySeed();
    people.repA = await person('repa', 'SALES_REPRESENTATIVE');
    people.repB = await person('repb', 'SALES_REPRESENTATIVE');
    people.repC = await person('repc', 'SALES_REPRESENTATIVE');
    people.manager = await person('smgr', 'SALES_MANAGER');
    people.eng = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
    // The Sales list shows a manager the regions they manage (the dashboard's scope): this manager manages Local, where these quotations are.
    await joinSalesTeam(stamp, people.manager, 'LOCAL');
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteSalesTeams(stamp);
    await prisma.commercialInquiry.deleteMany({ where: { OR: [{ inquiryGroupKey: { in: groups } }, { customerName: { contains: stamp } }] } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('rep A sends, the Technical Office takes it, the manager names rep B, the Technical Office returns it: B hears and lists it, A does not', async () => {
    const row = await quotation(people.repA);
    await send(row.id, people.repA);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng);
    await changeQuotationSalesOwner(row.id, { userId: people.repB.id }, people.manager);
    const flowRow = await getPrisma()!.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } });
    assert.equal(flowRow.salesUserId, people.repB.id, 'the path row names the new owner');

    await runQuotationFlowAction(row.id, { action: 'return_to_sales', comment: 'Voltage missing' }, people.eng);
    assert.equal(await returnedBells(people.repB, row.id), 1, 'the return goes to the new owner');
    assert.equal(await returnedBells(people.repA, row.id), 0, 'and not to the earlier owner');

    assert.ok((await mine(people.repB)).includes(row.id));
    assert.equal((await mine(people.repA)).includes(row.id), false);
    const dashB = await getSalesDashboard(people.repB);
    const dashA = await getSalesDashboard(people.repA);
    assert.equal(dashB.totals.waitingOnSales, 1);
    assert.equal(dashA.totals.waitingOnSales, 0);
    assert.ok(dashB.oldest.some((o) => o.inquiryId === row.id), 'the oldest list reads the path row too');
    assert.equal(dashA.oldest.some((o) => o.inquiryId === row.id), false);
    // The new owner sends it again.
    assert.equal((await send(row.id, people.repB)).stage, 'TECHNICAL_OFFICE');
  });

  it('Change owner tells the new owner (an action, opening the quotation) and the earlier owner, not the manager (clean-install finding)', async () => {
    const prisma = getPrisma()!;
    const row = await quotation(people.repA);
    await send(row.id, people.repA);
    await changeQuotationSalesOwner(row.id, { userId: people.repC.id }, people.manager);
    const bells = await prisma.userNotification.findMany({ where: { entityId: row.id, eventCode: { in: ['SALES_OWNER_ASSIGNED', 'SALES_OWNER_REMOVED'] } } });
    const toC = bells.filter((b) => b.userAccountId === people.repC.id);
    const toA = bells.filter((b) => b.userAccountId === people.repA.id);
    assert.equal(toC.length, 1, 'the new owner hears once');
    assert.equal(toC[0].eventCode, 'SALES_OWNER_ASSIGNED');
    assert.equal(toC[0].link, `/internal/quotations?inquiry=${row.id}`);
    assert.match(toC[0].title, /is now yours/);
    assert.equal(isActionRequired({ id: toC[0].id, read: false, eventCode: toC[0].eventCode, link: toC[0].link }), true);
    assert.equal(toA.length, 1, 'the earlier owner hears once');
    assert.equal(toA[0].eventCode, 'SALES_OWNER_REMOVED');
    assert.equal(isActionRequired({ id: toA[0].id, read: false, eventCode: toA[0].eventCode, link: toA[0].link }), false);
    assert.equal(bells.some((b) => b.userAccountId === people.manager.id), false, 'never for your own step');
    // The register's Quotation Owner column shows the new owner.
    assert.equal((await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: row.id } })).quotationOwner, people.repC.name);

    // The Sales list's Owner column shows the new owner, for a manager reading every quotation.
    const listed = await listSalesQuotationFlows({ search: row.inquiryNumber, pageSize: 10 }, people.manager);
    assert.equal(listed.rows.find((r) => r.inquiryId === row.id)?.salesOwnerName, people.repC.name);

    // Naming the same owner again changes nothing and tells nobody again.
    await changeQuotationSalesOwner(row.id, { userId: people.repC.id }, people.manager);
    assert.equal(await prisma.userNotification.count({ where: { entityId: row.id, eventCode: 'SALES_OWNER_ASSIGNED' } }), 1);
  });

  it('a row changed before the fix (its path row still names A) is B\'s in the list and the counts, and the data step brings the path row in line', async () => {
    const atTo = async (who: RequestActor) => (await getSalesDashboard(who)).byWhereNow.find((w) => w.key === 'TECHNICAL_OFFICE')?.count ?? 0;
    const [aBefore, bBefore] = [await atTo(people.repA), await atTo(people.repB)];
    const row = await quotation(people.repA);
    await send(row.id, people.repA);
    assert.equal(await atTo(people.repA), aBefore + 1);
    await changeQuotationSalesOwner(row.id, { userId: people.repB.id }, people.manager);
    // As the earlier code left it: the path row still names A.
    await getPrisma()!.quotationFlow.update({ where: { inquiryId: row.id }, data: { salesUserId: people.repA.id } });

    assert.ok((await mine(people.repB)).includes(row.id));
    assert.equal((await mine(people.repA)).includes(row.id), false);
    assert.equal(await atTo(people.repB), bBefore + 1);
    assert.equal(await atTo(people.repA), aBefore);

    await getPrisma()!.$executeRawUnsafe(readFileSync(MIGRATION, 'utf8'));
    const flowRow = await getPrisma()!.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } });
    assert.equal(flowRow.salesUserId, people.repB.id);
  });

  it('the Sales list names the owner of a quotation never sent (its creator) (clean-install finding)', async () => {
    const row = await quotation(people.repA);
    const listed = await listSalesQuotationFlows({ search: row.inquiryNumber, pageSize: 10 }, people.manager);
    assert.equal(listed.rows.find((r) => r.inquiryId === row.id)?.salesOwnerName, people.repA.name);
    await send(row.id, people.repA);
    const sent = await listSalesQuotationFlows({ search: row.inquiryNumber, pageSize: 10 }, people.manager);
    assert.equal(sent.rows.find((r) => r.inquiryId === row.id)?.salesOwnerName, people.repA.name, 'after sending: the sender on the path row');
  });

  it('a quotation never sent: the named owner lists it, its creator does not', async () => {
    const row = await quotation(people.repA);
    assert.ok((await mine(people.repA)).includes(row.id));
    await changeQuotationSalesOwner(row.id, { userId: people.repB.id }, people.manager);
    assert.ok((await mine(people.repB)).includes(row.id));
    assert.equal((await mine(people.repA)).includes(row.id), false);
    assert.equal((await getSalesDashboard(people.repA)).totals.drafts, 0);
  });

  it('a Sales assignment made after a Change owner replaces it: the change is cleared and the path rows follow the assignee', async () => {
    const row = await quotation(people.repA);
    await send(row.id, people.repA);
    await changeQuotationSalesOwner(row.id, { userId: people.repB.id }, people.manager);
    // The workbench releases the quotation, then assigns it to C.
    await getPrisma()!.commercialInquiry.update({ where: { id: row.id }, data: { salesAssigneeUserId: null } });
    assert.equal(await assignIfUnassigned(row.id, people.repC.id), true);

    const saved = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(readSalesOwnerChange(saved.commercialMetadata), null);
    assert.equal(SALES_OWNER_CHANGE_KEY in (saved.commercialMetadata as Record<string, unknown>), false);
    assert.equal((await getQuotationFlow(row.id, people.manager)).salesOwner?.userId, people.repC.id);
    assert.equal((await getPrisma()!.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } })).salesUserId, people.repC.id);
    assert.ok((await mine(people.repC)).includes(row.id));
    assert.equal((await mine(people.repB)).includes(row.id), false);
  });

  it('an assignment and a Change owner at the same moment wait for each other instead of deadlocking (round 3, block 1)', async () => {
    const prisma = getPrisma()!;
    const v1 = await quotation(people.repA);
    await prisma.commercialInquiry.update({ where: { id: v1.id }, data: { isCurrent: false } });
    const v2 = await prisma.commercialInquiry.create({
      data: { attachments: { create: [REQUEST_FILE] }, inquiryNumber: `${v1.inquiryNumber}-V2`, customerId: v1.customerId, customerName: v1.customerName, inquiryGroupKey: v1.inquiryGroupKey, versionNo: 2, isCurrent: true, status: 'DRAFT' },
    });
    // The older version carries an earlier change, so the assignment has to clear it there too.
    const [low, high] = [v1.id, v2.id].sort();
    const change = { userId: people.repB.id, at: new Date().toISOString(), byUserId: people.manager.id, byName: null, previousUserId: null };
    await prisma.commercialInquiry.update({ where: { id: low }, data: { commercialMetadata: { [SALES_OWNER_CHANGE_KEY]: change } } });

    // Change owner's lock, step by step: it holds the lower id and then asks for the higher one, while the
    // assignment of the higher one runs.
    let assigned: Promise<boolean> | null = null;
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${low} FOR UPDATE`;
        assigned = assignIfUnassigned(high, people.repC.id);
        await new Promise((resolve) => setTimeout(resolve, 400));
        await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${high} FOR UPDATE`;
      },
      { timeout: 15_000 }
    );
    assert.equal(await assigned!, true, 'the assignment went through after Change owner finished');
    const rows = await prisma.commercialInquiry.findMany({ where: { id: { in: [low, high] } } });
    assert.ok(rows.every((r) => readSalesOwnerChange(r.commercialMetadata) === null), 'and cleared the change on every version');
    await prisma.commercialInquiry.delete({ where: { id: v2.id } });
  });

  it('two changes at the same moment are applied one after the other, each reading the other', async () => {
    const row = await quotation(people.repA);
    await Promise.all([
      changeQuotationSalesOwner(row.id, { userId: people.repB.id }, people.manager),
      changeQuotationSalesOwner(row.id, { userId: people.repC.id }, people.manager),
    ]);
    const saved = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: row.id } });
    const last = readSalesOwnerChange(saved.commercialMetadata)!;
    const other = last.userId === people.repB.id ? people.repC.id : people.repB.id;
    assert.equal(last.previousUserId, other, 'the later change saw the earlier one');
    assert.equal(saved.salesAssigneeUserId, last.userId);
    const audits = await getPrisma()!.auditEvent.count({ where: { action: 'SALES_OWNER_CHANGED', entityId: row.inquiryNumber } });
    assert.equal(audits, 2);
  });

  it('an engineer\'s Take and a manager\'s Change owner at the same moment wait for each other instead of deadlocking (fx4 #1)', async () => {
    const prisma = getPrisma()!;
    const row = await quotation(people.repA);
    await send(row.id, people.repA);
    // Change owner's locks, step by step: it holds the quotation family, then writes the path row, while the Take runs.
    let taken: Promise<unknown> | null = null;
    await prisma.$transaction(
      async (tx) => {
        await lockSalesOwnerFamily(tx, row.id);
        taken = runQuotationFlowAction(row.id, { action: 'take' }, people.eng);
        await new Promise((resolve) => setTimeout(resolve, 400));
        await syncFamilyFlowSalesUser(tx, [row.id], people.repB.id);
      },
      { timeout: 15_000 }
    );
    const after = (await taken!) as { stage: string };
    assert.equal(after.stage, 'TECHNICAL_OFFICE');
    const flowRow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } });
    assert.equal(flowRow.holderUserId, people.eng.id, 'the Take went through after Change owner finished');
    assert.equal(flowRow.salesUserId, people.repB.id, 'and kept the new owner on the path row');
  });

  it('Take and Change owner raced several times: neither fails (fx4 #1)', async () => {
    for (let round = 0; round < 6; round += 1) {
      const row = await quotation(people.repA);
      await send(row.id, people.repA);
      await Promise.all([
        runQuotationFlowAction(row.id, { action: 'take' }, people.eng),
        changeQuotationSalesOwner(row.id, { userId: people.repB.id }, people.manager),
      ]);
      const flowRow = await getPrisma()!.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } });
      assert.equal(flowRow.holderUserId, people.eng.id);
      assert.equal(flowRow.salesUserId, people.repB.id);
    }
  });

  it('a step Postgres stops as a deadlock answers 409 with a plain message, not a 500 (fx4 #1)', async () => {
    const prisma = getPrisma()!;
    const row = await quotation(people.repA);
    await send(row.id, people.repA);
    const flow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } });
    // The old lock order of a flow step (path row, then quotation row) against a real Change owner: Postgres stops one.
    const errors: unknown[] = [];
    let change: Promise<unknown> | null = null;
    await prisma
      .$transaction(
        async (tx) => {
          await tx.quotationFlow.updateMany({ where: { id: flow.id }, data: { lastComment: 'x' } });
          change = changeQuotationSalesOwner(row.id, { userId: people.repB.id }, people.manager).catch((e) => errors.push(e));
          await new Promise((resolve) => setTimeout(resolve, 400));
          await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${row.id} FOR UPDATE`;
        },
        { timeout: 15_000 }
      )
      .catch((e) => errors.push(e));
    await change;
    assert.equal(errors.length, 1, 'Postgres stopped one of the two');
    const mapped = flowErrorStatus(errors[0]);
    assert.deepEqual(mapped, { status: 409, body: { error: CONCURRENT_CHANGE_MESSAGE, code: 'CONFLICT' } });
    assert.equal(CONCURRENT_CHANGE_MESSAGE, 'Someone else changed this quotation at the same moment. Try again.');
    assert.deepEqual(flowErrorStatus({ code: 'P2034', message: 'Transaction failed due to a write conflict or a deadlock' })?.status, 409);
  });

  it('copying an older version keeps the newest Change owner, made on a later version (fx3 #1, case A)', async () => {
    const v1 = await quotation(people.repA);
    await send(v1.id, people.repA);
    const v2 = await copyInquiryToNewVersion(v1.id, people.repA, { mode: 'STAFF' });
    await send(v2.id, people.repA);
    await changeQuotationSalesOwner(v2.id, { userId: people.repB.id }, people.manager);
    const draftsB = (await getSalesDashboard(people.repB)).totals.drafts;
    const v3 = await copyInquiryToNewVersion(v1.id, people.manager, { mode: 'STAFF' });

    assert.equal(readSalesOwnerChange(v3.commercialMetadata)?.userId, people.repB.id);
    assert.equal((await getQuotationFlow(v3.id, people.manager)).salesOwner?.userId, people.repB.id);
    assert.ok((await mine(people.repB)).includes(v3.id), 'the owner the send rules name lists the copy');
    assert.equal((await mine(people.repA)).includes(v3.id), false);
    assert.equal((await getSalesDashboard(people.repB)).totals.drafts, draftsB + 1, 'and counts it as a draft');
  });

  it('copying an older version that carries an older Change owner takes the newest one (fx3 #1, case B)', async () => {
    const v1 = await quotation(people.repA);
    await send(v1.id, people.repA);
    await changeQuotationSalesOwner(v1.id, { userId: people.repB.id }, people.manager);
    const v2 = await copyInquiryToNewVersion(v1.id, people.repB, { mode: 'STAFF' });
    await changeQuotationSalesOwner(v2.id, { userId: people.repC.id }, people.manager);
    await send(v2.id, people.repC);
    const draftsB = (await getSalesDashboard(people.repB)).totals.drafts;
    const v3 = await copyInquiryToNewVersion(v1.id, people.manager, { mode: 'STAFF' });

    assert.equal(readSalesOwnerChange(v3.commercialMetadata)?.userId, people.repC.id);
    assert.equal((await getQuotationFlow(v3.id, people.repC)).salesOwner?.userId, people.repC.id);
    assert.ok((await mine(people.repC)).includes(v3.id));
    assert.equal((await mine(people.repB)).includes(v3.id), false, 'the older change does not come back with the copy');
    assert.equal((await getSalesDashboard(people.repB)).totals.drafts, draftsB);
    assert.equal((await send(v3.id, people.repC)).stage, 'TECHNICAL_OFFICE', 'the owner the list shows may send it');
  });

  it('a quotation off the Sales path: no Change owner on the page, and the server refuses it with the same rule', async () => {
    const row = await quotation(people.repA, 'QUOTED');
    assert.equal((await getQuotationFlow(row.id, people.manager)).canChangeSalesOwner, false);
    await assert.rejects(
      changeQuotationSalesOwner(row.id, { userId: people.repB.id }, people.manager),
      (e: Error & { code?: string }) => e.code === 'INVALID_STATE' && /not on the Sales path/.test(e.message)
    );
    const draft = await quotation(people.repA);
    assert.equal((await getQuotationFlow(draft.id, people.manager)).canChangeSalesOwner, true);
  });
});
