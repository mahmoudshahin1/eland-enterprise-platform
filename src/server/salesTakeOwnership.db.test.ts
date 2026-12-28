import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { Prisma, type QuotationMarketRegion } from '@prisma/client';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { QuotationFlowError, getQuotationFlow, listSalesQuotationFlows, runQuotationFlowAction } from './quotationFlowService';
import { changeQuotationSalesOwner } from './quotationSalesOwnerService';
import { takeQuotationSalesOwnership } from './salesTakeOwnershipService';
import { flowErrorStatus } from './quotationFlowRoutes';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/** B1: the Sales list's new filters and Take ownership, against the database. */
describe('Sales list filters and Take ownership (B1)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `TK${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const teams: string[] = [];
  let seq = 0;

  async function team(region: QuotationMarketRegion): Promise<string> {
    const prisma = getPrisma()!;
    const department = await prisma.orgDepartment.upsert({ where: { code: 'SALES' }, create: { code: 'SALES', name: 'Sales' }, update: {} });
    const row = await prisma.orgTeam.create({ data: { code: `${stamp}-${region}`, name: `Sales ${region} ${stamp}`, departmentId: department.id, marketRegion: region } });
    teams.push(row.id);
    return row.id;
  }

  async function person(key: string, role: string, teamId?: string, position = 'ENGINEER'): Promise<RequestActor> {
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
        ...(teamId ? { orgTeamMemberships: { create: { teamId, position } } } : {}),
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role] };
  }

  /** A Sales quotation never sent. createdBy: a Sales user's name makes them its owner; any other name leaves it unowned. */
  async function quotation(
    opts: { createdBy?: string; region?: QuotationMarketRegion | null; createdAt?: Date; transactionType?: string; customer?: string; noMetadata?: boolean } = {}
  ) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    if (opts.noMetadata) {
      // An older quotation with no metadata at all: it is on the Sales list through its path row.
      const row = await getPrisma()!.commercialInquiry.create({
        data: {
          inquiryNumber: number,
          customerId: `C-${stamp}`,
          customerName: opts.customer ?? `Customer ${stamp}`,
          projectName: `P-${stamp}-${seq}`,
          inquiryGroupKey: number,
          createdBy: opts.createdBy ?? `Customer portal ${stamp}`,
          status: 'DRAFT',
          marketRegion: 'LOCAL',
          commercialMetadata: Prisma.DbNull,
          lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
        },
      });
      await getPrisma()!.quotationFlow.create({ data: { inquiryId: row.id, inquiryGroupKey: number } });
      return row;
    }
    return getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: opts.customer ?? `Customer ${stamp}`,
        projectName: `P-${stamp}-${seq}`,
        inquiryGroupKey: number,
        createdBy: opts.createdBy ?? `Customer portal ${stamp}`,
        status: 'DRAFT',
        marketRegion: opts.region === undefined ? 'LOCAL' : opts.region,
        ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
        commercialMetadata: {
          inquiryProcessCode: 'STANDARD_WORKFLOW',
          inquiryProcessSource: 'CREATED_BY_SALES',
          ...(opts.transactionType !== undefined ? { transactionType: opts.transactionType } : {}),
        },
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
    });
  }

  const listed = (who: RequestActor, filter: Record<string, unknown> = {}) => listSalesQuotationFlows({ search: stamp, pageSize: 100, ...filter }, who);
  const ids = async (who: RequestActor, filter: Record<string, unknown> = {}) => (await listed(who, filter)).rows.map((r) => r.inquiryId);
  const refusal = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      assert.ok(e instanceof QuotationFlowError, String(e));
      return { code: e.code, status: flowErrorStatus(e)?.status, message: e.message };
    }
    throw new Error('expected a refusal');
  };

  before(async () => {
    await ensureIdentitySeed();
    const local = await team('LOCAL');
    const europe = await team('EXPORT_EUROPE');
    people.localRep = await person('lrep', 'SALES_REPRESENTATIVE', local);
    people.localRep2 = await person('lrep2', 'SALES_REPRESENTATIVE', local);
    people.europeRep = await person('erep', 'SALES_REPRESENTATIVE', europe);
    people.noTeamRep = await person('nrep', 'SALES_REPRESENTATIVE');
    people.localManager = await person('lmgr', 'SALES_MANAGER', local, 'MANAGER');
    people.europeManager = await person('emgr', 'SALES_MANAGER', europe, 'MANAGER');
    people.eng = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { contains: stamp } } });
    await prisma.auditEvent.deleteMany({ where: { entityId: { contains: stamp } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.orgTeamMember.deleteMany({ where: { teamId: { in: teams } } });
    await prisma.orgTeam.deleteMany({ where: { id: { in: teams } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('a representative takes an unowned quotation of their region: owner, Mine, audit and the manager\'s bell', async () => {
    const prisma = getPrisma()!;
    const row = await quotation();
    const page = await listed(people.localRep);
    assert.equal(page.rows.find((r) => r.inquiryId === row.id)?.canTakeOwnership, true, 'the row offers Take');
    assert.equal((await getQuotationFlow(row.id, people.localRep)).canTakeSalesOwnership, true, 'the page offers Take');
    assert.equal((await ids(people.localRep, { scope: 'mine' })).includes(row.id), false);

    const detail = await takeQuotationSalesOwnership(row.id, people.localRep);
    assert.equal(detail.salesOwner?.userId, people.localRep.id);
    assert.equal(detail.canTakeSalesOwnership, false, 'no Take once owned');
    assert.ok((await ids(people.localRep, { scope: 'mine' })).includes(row.id), 'it is in their Mine list');
    const saved = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(saved.salesAssigneeUserId, people.localRep.id);
    assert.equal(saved.quotationOwner, people.localRep.name);

    const audit = await prisma.auditEvent.findMany({ where: { entityId: row.inquiryNumber, action: 'SALES_OWNER_TAKEN' } });
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actorId, people.localRep.id);
    const bells = await prisma.userNotification.findMany({ where: { entityId: row.id, eventCode: 'SALES_OWNER_TAKEN' } });
    assert.ok(bells.some((b) => b.userAccountId === people.localManager.id), 'the region\'s Sales manager hears');
    assert.equal(bells.some((b) => b.userAccountId === people.europeManager.id), false, 'another region\'s manager does not');
    assert.equal(bells.some((b) => b.userAccountId === people.localRep.id), false, 'never for your own step');

    await prisma.commercialInquiryAttachment.create({ data: { inquiryId: row.id, ...REQUEST_FILE } });
    // Sending it now works for the new owner (they are its owner by the owner rules).
    assert.equal((await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.localRep)).stage, 'TECHNICAL_OFFICE');
    await prisma.commercialInquiryAttachment.deleteMany({ where: { inquiryId: row.id } });
  });

  it('a quotation that already has an owner is refused (409), also to a second taker', async () => {
    const owned = await quotation({ createdBy: people.localRep.name! });
    const r1 = await refusal(takeQuotationSalesOwnership(owned.id, people.localRep2));
    assert.equal(r1.code, 'CONFLICT');
    assert.equal(r1.status, 409);
    assert.equal((await listed(people.localRep2)).rows.find((r) => r.inquiryId === owned.id)?.canTakeOwnership, false);

    const free = await quotation();
    await takeQuotationSalesOwnership(free.id, people.localRep);
    assert.equal((await refusal(takeQuotationSalesOwnership(free.id, people.localRep2))).code, 'CONFLICT');
  });

  it('two representatives taking at the same moment: one takes it, the other is refused (409), one audit entry', async () => {
    const prisma = getPrisma()!;
    const row = await quotation();
    const takers = [people.localRep, people.localRep2];
    const results = await Promise.allSettled(takers.map((who) => takeQuotationSalesOwnership(row.id, who)));
    const won = results.flatMap((r, i) => (r.status === 'fulfilled' ? [takers[i]] : []));
    const lost = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
    assert.equal(won.length, 1, 'exactly one take succeeds');
    assert.equal(lost.length, 1, 'the other is refused');
    assert.ok(lost[0] instanceof QuotationFlowError, String(lost[0]));
    assert.equal(lost[0].code, 'CONFLICT');
    assert.equal(flowErrorStatus(lost[0])?.status, 409);

    const saved = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(saved.salesAssigneeUserId, won[0].id, 'the winner owns it');
    const audit = await prisma.auditEvent.findMany({ where: { entityId: row.inquiryNumber, action: 'SALES_OWNER_TAKEN' } });
    assert.equal(audit.length, 1, 'one audit entry');
    assert.equal(audit[0].actorId, won[0].id);
  });

  it('a representative of another region, or in no Sales team, is refused (403); a quotation without a region too', async () => {
    const row = await quotation();
    const other = await refusal(takeQuotationSalesOwnership(row.id, people.europeRep));
    assert.equal(other.code, 'FORBIDDEN');
    assert.equal(other.status, 403);
    assert.match(other.message, /another region/);
    // A representative reads the own regions' quotations only (the owner's rule, 26 December: salesRecordScope.ts): this one is not in the list at all.
    assert.equal((await listed(people.europeRep)).rows.some((r) => r.inquiryId === row.id), false);
    assert.equal((await getQuotationFlow(row.id, people.europeRep)).canTakeSalesOwnership, false);
    assert.equal((await refusal(takeQuotationSalesOwnership(row.id, people.noTeamRep))).code, 'FORBIDDEN');
    const noRegion = await quotation({ region: null });
    assert.match((await refusal(takeQuotationSalesOwnership(noRegion.id, people.localRep))).message, /no region/);
  });

  it('a manager does not take (Change owner instead), and can still reassign a taken quotation', async () => {
    const row = await quotation();
    assert.equal((await refusal(takeQuotationSalesOwnership(row.id, people.localManager))).code, 'FORBIDDEN');
    assert.equal((await listed(people.localManager)).rows.find((r) => r.inquiryId === row.id)?.canTakeOwnership, false);
    await takeQuotationSalesOwnership(row.id, people.localRep);
    const changed = await changeQuotationSalesOwner(row.id, { userId: people.localRep2.id }, people.localManager);
    assert.equal(changed.salesOwner?.userId, people.localRep2.id);
    assert.ok((await ids(people.localRep2, { scope: 'mine' })).includes(row.id));
    assert.equal((await ids(people.localRep, { scope: 'mine' })).includes(row.id), false);
  });

  it('filters: created from / to, transaction type, has attachments, customer', async () => {
    const prisma = getPrisma()!;
    const nov = await quotation({ createdAt: new Date('2026-11-15T10:00:00Z'), transactionType: 'Tender Inquiry' });
    const dec = await quotation({ createdAt: new Date('2026-12-15T10:00:00Z'), customer: `Delta ${stamp}` });
    const late = await quotation({ createdAt: new Date('2026-12-31T22:30:00Z') }); // 00:30 on 1 January in Cairo
    await prisma.commercialInquiryAttachment.create({ data: { inquiryId: dec.id, fileName: 'boq.xlsx', mimeType: 'application/vnd.ms-excel', byteSize: 10 } });

    const inDec = await ids(people.localRep, { dateFrom: '2026-12-01', dateTo: '2026-12-31' });
    assert.ok(inDec.includes(dec.id));
    assert.equal(inDec.includes(nov.id), false);
    assert.equal(inDec.includes(late.id), false, 'Created to is a Cairo day');
    assert.ok((await ids(people.localRep, { dateTo: '2026-11-30' })).includes(nov.id));

    const tenders = await ids(people.localRep, { transactionType: 'Tender Inquiry' });
    assert.ok(tenders.includes(nov.id));
    assert.equal(tenders.includes(dec.id), false);
    // A quotation with no stored type reads as Customer Request: no type key, an empty type, no metadata at all.
    const emptyType = await quotation({ transactionType: '' });
    const noMetadata = await quotation({ noMetadata: true });
    const salesQuote = await quotation({ transactionType: 'Sales Quotation' });
    const requests = await ids(people.localRep, { transactionType: 'Customer Request' });
    assert.ok(requests.includes(dec.id), 'no type key');
    assert.ok(requests.includes(emptyType.id), 'an empty type');
    assert.ok(requests.includes(noMetadata.id), 'no metadata at all');
    assert.equal(requests.includes(nov.id), false);
    assert.equal(requests.includes(salesQuote.id), false);
    const quotes = await ids(people.localRep, { transactionType: 'Sales Quotation' });
    assert.deepEqual(quotes, [salesQuote.id], 'the other types never list the untyped ones');

    assert.deepEqual(await ids(people.localRep, { hasAttachments: 'true' }), [dec.id]);
    assert.deepEqual(await ids(people.localRep, { customer: `Delta ${stamp}` }), [dec.id]);
  });

  it('owner filter: a Sales manager lists one Sales user\'s quotations; a representative is refused', async () => {
    const mineA = await quotation({ createdBy: people.localRep.name! });
    const mineB = await quotation({ createdBy: people.localRep2.name! });
    const byA = await ids(people.localManager, { owner: people.localRep.id });
    assert.ok(byA.includes(mineA.id));
    assert.equal(byA.includes(mineB.id), false);
    assert.deepEqual(await ids(people.localManager, { owner: 'no-such-user' }), []);
    const r = await refusal(listed(people.localRep, { owner: people.localRep2.id }));
    assert.equal(r.code, 'FORBIDDEN');
    assert.equal(r.status, 403);
  });

  it('the list refuses bad parameters (422) and keeps reps to what they may see', async () => {
    for (const bad of [{ dateFrom: '2026-02-30' }, { dateFrom: '2026-12-10', dateTo: '2026-12-01' }, { transactionType: 'Barter' }, { hasAttachments: 'maybe' }]) {
      const r = await refusal(listed(people.localRep, bad));
      assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(bad));
      assert.equal(r.status, 422, 'every quotation flow route answers a wrong value with 422');
    }
    // Only Sales reads the list.
    assert.equal((await refusal(listed(people.eng))).code, 'FORBIDDEN');
    assert.equal((await listed(people.localRep, { pageSize: 50 })).pageSize, 50);
  });
});
