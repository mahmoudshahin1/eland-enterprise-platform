/**
 * PostgreSQL proof for item 12: the Technical Office dashboard lists every inquiry sent to the office with
 * who sent it, when, its version and its line facts, and an inquiry with three requests comes back as three
 * requests sharing one inquiry (one row with three nested rows on screen).
 * Runs only when DATABASE_URL points at a scratch database.
 */
import { describe, it, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { disconnectPrisma, getPrisma } from './db';
import { getEngineerMyWork, getSectionHeadDashboard } from './technicalOfficeMetricsRepository';
import type { RequestActor } from './auth';
import { groupWorkByInquiry } from '../components/technical-office/technicalOfficeWorkPresentation';

const hasDb = Boolean(process.env.DATABASE_URL);
const PREFIX = `TOD-${Date.now().toString(36)}`;
const admin: RequestActor = { id: `${PREFIX}-admin`, name: 'TOD Admin', email: 'tod@example.test', userType: 'internal', roles: ['SYSTEM_ADMINISTRATOR'] };

async function cleanup() {
  const prisma = getPrisma();
  if (!prisma) return;
  await prisma.technicalOfficeRequest.deleteMany({ where: { requestNumber: { startsWith: PREFIX } } });
  const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: PREFIX } }, select: { id: true } });
  const ids = inquiries.map((i) => i.id);
  await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: ids } } });
  await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
  await prisma.userAccount.deleteMany({ where: { id: admin.id } });
}

describe('item 12: Technical Office dashboard data (PostgreSQL)', { skip: !hasDb && 'DATABASE_URL is not set' }, () => {
  before(cleanup);
  after(async () => {
    await cleanup();
    await disconnectPrisma();
  });

  it('returns sender, sent time, version and line facts; three requests of one inquiry group into one row', async () => {
    const prisma = getPrisma()!;
    await prisma.userAccount.create({
      data: { id: admin.id, username: admin.id, email: `${admin.id}@example.test`, fullName: 'TOD Engineer', passwordHash: 'x' },
    });
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `${PREFIX}-INQ`,
        customerId: 'TOD-CUSTOMER',
        customerName: 'TOD Customer',
        status: 'SUBMITTED',
        versionNo: 2,
        isCurrent: true,
        inquiryGroupKey: `${PREFIX}-INQ`,
        incoterms: 'FOB',
        commercialMetadata: {} as Prisma.InputJsonValue,
        lines: {
          create: [1, 2, 3].map((n) => ({
            lineNumber: n,
            materialNumber: `TOD-MAT-${n}`,
            cableDescription: `Cable ${n}`,
            requestedQuantity: n,
            quantityUom: 'M',
            requestedLengthMeters: 100 * n,
            status: 'DRAFT',
          })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    const states = ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED'];
    for (const [i, line] of inquiry.lines.entries()) {
      await prisma.technicalOfficeRequest.create({
        data: {
          requestNumber: `${PREFIX}-TCR-${i + 1}`,
          canonicalStatus: 'SUBMITTED',
          displayStatus: 'Submitted',
          configuration: {} as Prisma.InputJsonValue,
          reason: 'test',
          requesterName: 'Sara Sales',
          inquiryId: inquiry.id,
          inquiryLineId: line.id,
          customCableState: states[i],
          assignedToUserId: i === 0 ? null : admin.id,
        },
      });
    }
    await prisma.technicalOfficeRequest.create({
      data: {
        requestNumber: `${PREFIX}-TCR-DONE`,
        canonicalStatus: 'APPROVED',
        displayStatus: 'With costing',
        configuration: {} as Prisma.InputJsonValue,
        reason: 'test',
        requesterName: 'Sara Sales',
        inquiryId: inquiry.id,
        customCableState: 'COSTING_IN_PROGRESS',
      },
    });

    const open = await getSectionHeadDashboard(admin);
    const mine = open.requests.filter((r) => r.requestNumber.startsWith(PREFIX));
    assert.equal(open.scope, 'open');
    assert.equal(mine.length, 3, 'the open scope lists only the requests with the office now');
    const first = mine.find((r) => r.requestNumber === `${PREFIX}-TCR-1`)!;
    assert.equal(first.sentByName, 'Sara Sales');
    assert.ok(first.sentAt, 'the sent time is returned');
    assert.equal(first.inquiryId, inquiry.id);
    assert.equal(first.inquiryNumber, `${PREFIX}-INQ`);
    assert.deepEqual(first.inquiryVersion, { versionNo: 2, isCurrent: true, status: 'SUBMITTED', commercialMetadata: {} });
    assert.equal(first.description, 'Cable 1');
    assert.equal(first.requestedLengthMeters, 100);
    assert.equal(first.requestedQuantity, 1);

    const groups = groupWorkByInquiry(mine);
    assert.equal(groups.length, 1, 'one row for the inquiry');
    assert.equal(groups[0].requestCount, 3, 'three nested requests');
    assert.equal(groups[0].unassignedCount, 1);

    const all = await getSectionHeadDashboard(admin, { scope: 'all' });
    assert.equal(all.scope, 'all');
    const allMine = all.requests.filter((r) => r.requestNumber.startsWith(PREFIX));
    assert.equal(allMine.length, 4, 'the all scope also lists the request that left the office');
    assert.equal(all.kpis.activeToRequests, open.kpis.activeToRequests, 'the KPI cards still count open requests only');

    const myWork = await getEngineerMyWork(admin);
    const myRows = [...myWork.activeEditing, ...myWork.awaitingApprovalReadOnly].filter((r) => r.requestNumber.startsWith(PREFIX));
    assert.equal(myRows.length, 2, 'My work lists the two requests assigned to the viewer');
    assert.ok(myRows.every((r) => r.sentByName === 'Sara Sales' && r.inquiryVersion?.versionNo === 2));
  });
});
