import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import {
  getTechnicalOfficeEngineerDashboard,
  getTechnicalOfficeManagerDashboard,
  listTechnicalOfficeFilterOptions,
  listTechnicalOfficeQuotations,
  resetTechnicalOfficeDashboardCache,
  runQuotationFlowAction,
} from './quotationFlowService';
import { uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);
const DAY = 24 * 60 * 60 * 1000;

/**
 * The Technical Office box and the manager dashboard: tabs (box, mine, all, done, returned), every
 * filter, "late only" worked out on the server with paging, the new columns, the four counters and
 * the manager's cards and teams. Other suites share the database, so every check is scoped to this
 * suite's quotations (search by stamp) or its own engineers.
 */
describe('Technical Office box and manager dashboard', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `QB${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const q: Record<string, string> = {};
  const pdf = { fileName: 'tds.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };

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

  async function sent(key: string, opts: { region?: string; priority?: string; customer?: string; file?: boolean } = {}) {
    const prisma = getPrisma()!;
    const number = `INQ-${stamp}-${key}`;
    const row = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: opts.customer ?? `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
        attachments: { create: { fileName: 'boq.xlsx', mimeType: 'application/octet-stream', byteSize: 3, content: Buffer.from('abc') } },
      },
    });
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: opts.region ?? 'LOCAL', priority: opts.priority ?? 'NORMAL' }, people.sales);
    // Sent before a file was asked for (24 December and earlier): the files filter still tells them apart.
    if (!opts.file) await prisma.commercialInquiryAttachment.deleteMany({ where: { inquiryId: row.id } });
    q[key] = row.id;
    return row.id;
  }

  /** Moves a quotation's whole history back in time, as if it had been sent `days` days ago. */
  async function backdate(inquiryId: string, days: number) {
    const prisma = getPrisma()!;
    const shift = days * DAY;
    const events = await prisma.quotationFlowEvent.findMany({ where: { inquiryId } });
    for (const e of events) await prisma.quotationFlowEvent.update({ where: { id: e.id }, data: { createdAt: new Date(e.createdAt.getTime() - shift) } });
    const flow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId } });
    const back = (d: Date | null) => (d ? new Date(d.getTime() - shift) : d);
    await prisma.quotationFlow.update({
      where: { inquiryId },
      data: {
        sentToTechnicalOfficeAt: back(flow.sentToTechnicalOfficeAt),
        stageEnteredAt: back(flow.stageEnteredAt) as Date,
        takenAt: back(flow.takenAt),
        lastActionAt: back(flow.lastActionAt),
      },
    });
    const inquiry = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { createdAt: new Date(inquiry.createdAt.getTime() - shift) } });
  }

  const list = (filter: Record<string, unknown>, who = people.eng1) => listTechnicalOfficeQuotations({ search: stamp, pageSize: 50, ...filter }, who);
  const numbers = (page: { rows: Array<{ inquiryNumber: string }> }) => page.rows.map((r) => r.inquiryNumber.replace(`INQ-${stamp}-`, '')).sort();

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');

    // A: in the box, with a file, made on a known day.
    await sent('A', { file: true, customer: `Delta Grid ${stamp}` });
    await getPrisma()!.commercialInquiry.update({ where: { id: q.A }, data: { createdAt: new Date('2026-01-15T10:00:00.000Z') } });
    // B: eng1 took it 10 days ago: late.
    await sent('B', { region: 'EXPORT_EUROPE' });
    await runQuotationFlowAction(q.B, { action: 'take' }, people.eng1);
    await backdate(q.B, 10);
    // G: urgent, in the box for 10 days: late, and first in box order.
    await sent('G', { priority: 'URGENT' });
    await backdate(q.G, 10);
    // C: eng2 holds it on hold (fresh).
    await sent('C');
    await runQuotationFlowAction(q.C, { action: 'take' }, people.eng2);
    await runQuotationFlowAction(q.C, { action: 'hold', comment: 'Waiting for drawing' }, people.eng2);
    // D: eng1 returned it to Sales.
    await sent('D');
    await runQuotationFlowAction(q.D, { action: 'take' }, people.eng1);
    await runQuotationFlowAction(q.D, { action: 'return_to_sales', comment: 'Missing voltage' }, people.eng1);
    // E: eng1 rejected it.
    await sent('E');
    await runQuotationFlowAction(q.E, { action: 'take' }, people.eng1);
    await runQuotationFlowAction(q.E, { action: 'reject', comment: 'Not our product', rejectReasonCode: 'MISSING_TECHNICAL_DATA' }, people.manager);
    // F: eng2 released it.
    await sent('F', { region: 'EXPORT_AFRICA' });
    await runQuotationFlowAction(q.F, { action: 'take' }, people.eng2);
    const prisma = getPrisma()!;
    const line = await prisma.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: q.F } });
    await uploadTechnicalOffer(q.F, line.id, pdf, people.eng2);
    await runQuotationFlowAction(q.F, { action: 'release', comment: 'Standard' }, people.eng2);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('tabs: box, mine, all, done and returned hold the right quotations', async () => {
    assert.deepEqual(numbers(await list({ scope: 'box' })), ['A', 'G']);
    assert.deepEqual(numbers(await list({ scope: 'mine' })), ['B']);
    assert.deepEqual(numbers(await list({ scope: 'mine' }, people.eng2)), ['C']);
    // "All" shows everyone's open work, so an engineer sees who holds what.
    assert.deepEqual(numbers(await list({ scope: 'all' })), ['A', 'B', 'C', 'G']);
    assert.deepEqual(numbers(await list({ scope: 'done' })), ['D', 'E', 'F']);
    assert.deepEqual(numbers(await list({ scope: 'returned' })), ['D']);
    assert.deepEqual(numbers(await list({ scope: 'done_today', status: 'REJECTED' }, people.manager)), ['E']);
    assert.deepEqual(numbers(await list({ scope: 'done_today', status: 'RELEASED' }, people.manager)), ['F']);
  });

  it('box order: urgent first', async () => {
    const box = await list({ scope: 'box' });
    assert.equal(box.rows[0].inquiryNumber, `INQ-${stamp}-G`);
  });

  it('filters: customer, ref no, dates, status, sales agent, engineer, files', async () => {
    assert.deepEqual(numbers(await list({ scope: 'all', customer: 'delta grid' })), ['A']);
    assert.deepEqual(numbers(await list({ scope: 'all', refNo: `${stamp}-B` })), ['B']);
    assert.deepEqual(numbers(await list({ scope: 'all', dateFrom: '2026-01-15', dateTo: '2026-01-15' })), ['A']);
    assert.deepEqual(numbers(await list({ scope: 'all', dateTo: '2026-01-14' })), []);
    assert.deepEqual(numbers(await list({ scope: 'all', dateFrom: 'not a date' })), ['A', 'B', 'C', 'G'], 'a bad date is ignored');
    assert.deepEqual(numbers(await list({ scope: 'all', status: 'ON_HOLD' })), ['C']);
    assert.deepEqual(numbers(await list({ scope: 'all', status: 'DROP TABLE' })), ['A', 'B', 'C', 'G'], 'an unknown status is ignored');
    assert.deepEqual(numbers(await list({ scope: 'all', salesUserId: people.sales.id })), ['A', 'B', 'C', 'G']);
    assert.deepEqual(numbers(await list({ scope: 'all', salesUserId: people.eng1.id })), []);
    assert.deepEqual(numbers(await list({ scope: 'all', engineerId: people.eng1.id })), ['B']);
    assert.deepEqual(numbers(await list({ scope: 'all', engineerId: 'none' })), ['A', 'G']);
    // On the done list the engineer is who finished it.
    assert.deepEqual(numbers(await list({ scope: 'done', engineerId: people.eng1.id })), ['D', 'E']);
    assert.deepEqual(numbers(await list({ scope: 'all', hasAttachments: 'true' })), ['A']);
    assert.deepEqual(numbers(await list({ scope: 'all', region: 'EXPORT_EUROPE' })), ['B']);
  });

  it('late only is worked out on the server and paged', async () => {
    const late = await list({ scope: 'all', lateOnly: 'true' });
    assert.deepEqual(numbers(late), ['B', 'G']);
    assert.equal(late.total, 2);
    for (const row of late.rows) assert.equal(row.counters.technicalOfficeTone, 'LATE');
    const page2 = await list({ scope: 'all', lateOnly: 'true', pageSize: 1, page: 2 });
    assert.equal(page2.total, 2);
    assert.equal(page2.rows.length, 1);
    // Box order: G (urgent) is first, B second.
    assert.equal(page2.rows[0].inquiryNumber, `INQ-${stamp}-B`);
    assert.deepEqual(numbers(await list({ scope: 'mine', lateOnly: 'true' })), ['B']);
    assert.deepEqual(numbers(await list({ scope: 'all', lateOnly: 'true', engineerId: 'none' })), ['G']);
    assert.deepEqual(numbers(await list({ scope: 'done', lateOnly: 'true' })), [], 'fresh finished rounds are not late');
  });

  it('rows carry the new columns: trx date, engineer, files, status update date', async () => {
    const all = await list({ scope: 'all' });
    const a = all.rows.find((r) => r.inquiryNumber.endsWith('-A'))!;
    assert.equal(a.attachmentCount, 1);
    assert.equal(new Date(a.trxDate).toISOString(), '2026-01-15T10:00:00.000Z');
    assert.equal(a.engineerName, null, 'in the box');
    const b = all.rows.find((r) => r.inquiryNumber.endsWith('-B'))!;
    assert.equal(b.engineerName, people.eng1.name);
    assert.ok(b.lastActionAt);
    const done = await list({ scope: 'done' });
    const d = done.rows.find((r) => r.inquiryNumber.endsWith('-D'))!;
    assert.equal(d.engineerName, people.eng1.name, 'a returned quotation shows who worked on it');
    assert.equal(d.toStatus, 'RETURNED_TO_SALES');
  });

  it('the four counters: in the box, my work, on hold, late', async () => {
    const eng1 = await getTechnicalOfficeEngineerDashboard(people.eng1);
    assert.equal(eng1.myWork, 1);
    assert.equal(eng1.mineLate, 1);
    assert.ok(eng1.late >= 2, 'late counts everyone');
    assert.ok(eng1.inBox >= 2);
    assert.ok(eng1.onHold >= 1);
    assert.equal(eng1.returnedToday, 1);
    // R13-3 (D1): only a manager rejects, so the engineer's own "rejected today" no longer counts it; the manager's cards do.
    assert.equal(eng1.rejectedToday, 0);
    const eng2 = await getTechnicalOfficeEngineerDashboard(people.eng2);
    assert.equal(eng2.mineOnHold, 1);
    assert.equal(eng2.mineLate, 0);
    assert.equal(eng2.releasedToday, 1);
  });

  it('filter options list the Sales agents and the engineers', async () => {
    const options = await listTechnicalOfficeFilterOptions(people.eng1);
    assert.ok(options.salesAgents.some((p) => p.id === people.sales.id));
    assert.ok(options.engineers.some((p) => p.id === people.eng2.id));
    await assert.rejects(listTechnicalOfficeFilterOptions(people.sales), /Technical Office/);
  });

  it('manager dashboard: cards, teams with engineers, and a short cache that a step clears', async () => {
    resetTechnicalOfficeDashboardCache();
    const first = await getTechnicalOfficeManagerDashboard(people.manager);
    for (const key of ['inBox', 'inProgress', 'onHold', 'atProcurement', 'returnedToSales', 'rejectedToday', 'releasedToday', 'late', 'urgentOpen'] as const) {
      assert.equal(typeof first.status[key], 'number', key);
    }
    assert.ok(first.status.returnedToSales >= 1);
    assert.ok(first.status.rejectedToday >= 1);
    assert.ok(first.status.releasedToday >= 1);
    assert.ok(first.status.late >= 2);
    assert.deepEqual(first.teams.slice(0, 3).map((t) => t.marketRegion), ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA']);
    const all = first.teams.flatMap((t) => t.engineers);
    const eng1 = all.find((e) => e.userId === people.eng1.id)!;
    assert.equal(eng1.open, 1);
    assert.equal(eng1.late, 1);
    assert.ok((eng1.oldestDays ?? 0) > 3, `oldest ${eng1.oldestDays}`);
    assert.equal(eng1.finishedToday, 1);
    const eng2 = all.find((e) => e.userId === people.eng2.id)!;
    assert.equal(eng2.open, 1);
    assert.equal(eng2.onHold, 1);
    assert.equal(eng2.finishedToday, 1);
    // No step since: the same answer comes from the cache.
    const second = await getTechnicalOfficeManagerDashboard(people.manager);
    assert.equal(second, first);
    // A step changes the path, so the next call builds a fresh answer.
    await runQuotationFlowAction(q.A, { action: 'take' }, people.eng2);
    const third = await getTechnicalOfficeManagerDashboard(people.manager);
    assert.notEqual(third, first);
    assert.equal(third.teams.flatMap((t) => t.engineers).find((e) => e.userId === people.eng2.id)!.open, 2);
    await assert.rejects(getTechnicalOfficeManagerDashboard(people.eng1), /manager/);
  });
});
