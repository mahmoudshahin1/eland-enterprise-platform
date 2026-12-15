/**
 * PostgreSQL proof for inquiry versioning (items 1 and 8):
 * - a second concurrent "new version" request fails with 409 (INVALID_STATE) and leaves exactly one Draft;
 * - an edit never creates a version;
 * - an approved version cannot be edited and Copy to new version leaves it unchanged;
 * - the partial unique index backs the rule up in the database.
 * Runs only when DATABASE_URL points at a scratch database.
 */
import { describe, it, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { disconnectPrisma, getPrisma } from './db';
import { createInquiryRevision, updateInquiry, updateInquiryLine } from './commercialRepository';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { INQUIRY_LOCKED_LINE } from '../domain/inquiryVersioning';
import { mapErrorToHttp } from './httpErrorMapper';
import type { RequestActor } from './auth';

const hasDb = Boolean(process.env.DATABASE_URL);
const PREFIX = `IVT-${Date.now().toString(36)}`;
const staff: RequestActor = { id: 'ivt-staff', name: 'IVT Staff', email: 'ivt@example.test', userType: 'internal', roles: ['ADMIN'] };

let seq = 0;
async function seedInquiry(input: {
  status?: 'DRAFT' | 'SUBMITTED' | 'CLOSED';
  portalLifecycle?: string;
  versionNo?: number;
  isCurrent?: boolean;
  groupKey?: string;
  supersedesInquiryId?: string;
}) {
  const prisma = getPrisma()!;
  seq += 1;
  const inquiryNumber = `${PREFIX}-${seq}`;
  return prisma.commercialInquiry.create({
    data: {
      inquiryNumber,
      customerId: 'IVT-CUSTOMER',
      customerName: 'IVT Customer',
      status: input.status ?? 'SUBMITTED',
      versionNo: input.versionNo ?? 1,
      isCurrent: input.isCurrent ?? true,
      inquiryGroupKey: input.groupKey ?? inquiryNumber,
      supersedesInquiryId: input.supersedesInquiryId ?? null,
      incoterms: 'FOB',
      commercialMetadata: (input.portalLifecycle
        ? { portalLifecycle: input.portalLifecycle, displayInquiryNumber: inquiryNumber }
        : { displayInquiryNumber: inquiryNumber }) as Prisma.InputJsonValue,
      lines: {
        create: [
          {
            lineNumber: 1,
            materialNumber: 'IVT-MAT-1',
            cableDescription: 'Test cable',
            requestedQuantity: 1,
            quantityUom: 'M',
            requestedLengthMeters: 100,
            status: 'DRAFT',
          },
        ],
      },
    },
    include: { lines: true },
  });
}

async function family(groupKey: string) {
  return getPrisma()!.commercialInquiry.findMany({
    where: { inquiryGroupKey: groupKey },
    orderBy: { versionNo: 'asc' },
  });
}

async function cleanup() {
  const prisma = getPrisma();
  if (!prisma) return;
  const rows = await prisma.commercialInquiry.findMany({
    where: { OR: [{ inquiryNumber: { startsWith: PREFIX } }, { inquiryGroupKey: { startsWith: PREFIX } }] },
    select: { id: true, inquiryNumber: true },
  });
  const ids = rows.map((r) => r.id);
  await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: ids } } });
  await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: rows.map((r) => r.inquiryNumber) } } });
}

describe('Inquiry versioning on PostgreSQL', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  before(cleanup);
  after(async () => {
    await cleanup();
    await disconnectPrisma();
  });

  it('a second concurrent new-version request fails with 409 and leaves exactly one Draft', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED' });
    const results = await Promise.allSettled([
      createInquiryRevision(v1.id, staff),
      createInquiryRevision(v1.id, staff),
      copyInquiryToNewVersion(v1.id, staff, { mode: 'STAFF' }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert.equal(ok.length, 1, 'exactly one copy succeeds');
    assert.equal(failed.length, 2);
    for (const f of failed) {
      const mapped = mapErrorToHttp(f.reason);
      assert.equal(mapped.status, 409, `expected 409, got ${mapped.status}: ${f.reason?.message}`);
      assert.match(String(f.reason?.message), /draft/i);
    }
    const rows = await family(v1.inquiryGroupKey!);
    const drafts = rows.filter((r) => r.status === 'DRAFT' && r.isCurrent);
    assert.equal(drafts.length, 1, 'exactly one Draft');
    assert.equal(rows.filter((r) => r.isCurrent).length, 1, 'exactly one current version');
    assert.equal(drafts[0].versionNo, 2);
  });

  it('Copy to new version is refused with 409 while a Draft exists, also from an older version', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED' });
    const v2 = await createInquiryRevision(v1.id, staff);
    await assert.rejects(createInquiryRevision(v1.id, staff), (err: any) => mapErrorToHttp(err).status === 409);
    await assert.rejects(createInquiryRevision(v2.id, staff), (err: any) => mapErrorToHttp(err).status === 409);
  });

  it('an edit never creates a version: edits on a submitted version are refused', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED' });
    const before = await family(v1.inquiryGroupKey!);
    await assert.rejects(updateInquiry(v1.id, { incoterms: 'CIF' } as any, staff), (err: any) => err.code === 'INVALID_STATE');
    await assert.rejects(
      updateInquiryLine(v1.id, v1.lines[0].id, { requestedLengthMeters: 250 } as any, staff),
      (err: any) => err.code === 'INVALID_STATE'
    );
    const after = await family(v1.inquiryGroupKey!);
    assert.equal(after.length, before.length, 'no version was created');
    const row = after.find((r) => r.id === v1.id)!;
    assert.equal(row.incoterms, 'FOB');
    assert.equal(row.isCurrent, true);
  });

  it('a Draft version is edited in place without creating a version', async () => {
    const v1 = await seedInquiry({ status: 'DRAFT' });
    await updateInquiry(v1.id, { incoterms: 'CIF' } as any, staff);
    const rows = await family(v1.inquiryGroupKey!);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].incoterms, 'CIF');
  });

  it('an approved version is locked; Copy to new version gives V(n+1) and leaves the original unchanged', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED', portalLifecycle: 'ACCEPTED' });
    const beforeRow = await getPrisma()!.commercialInquiry.findUnique({ where: { id: v1.id }, include: { lines: true } });
    await assert.rejects(updateInquiry(v1.id, { notes: 'x' } as any, staff), (err: any) => err.message === INQUIRY_LOCKED_LINE);
    await assert.rejects(
      updateInquiryLine(v1.id, v1.lines[0].id, { requestedLengthMeters: 5 } as any, staff),
      (err: any) => err.message === INQUIRY_LOCKED_LINE
    );
    const v2 = await createInquiryRevision(v1.id, staff);
    assert.equal(v2.versionNo, 2);
    assert.equal(v2.status, 'DRAFT');
    assert.equal(v2.supersedesInquiryId, v1.id);
    const afterRow = await getPrisma()!.commercialInquiry.findUnique({ where: { id: v1.id }, include: { lines: true } });
    // Only the "current" pointer moves; every other field of the approved version is unchanged.
    assert.equal(afterRow!.isCurrent, false);
    const strip = (row: any) => ({ ...row, isCurrent: undefined, updatedAt: undefined, lines: row.lines.map((l: any) => ({ ...l, updatedAt: undefined })) });
    assert.deepEqual(strip(afterRow), strip(beforeRow));
    const log = await getPrisma()!.auditEvent.findMany({ where: { entityId: v1.inquiryNumber } });
    assert.ok(log.some((e) => e.action === 'COPIED_TO_NEW_VERSION'), 'the original keeps its own change log entry');
  });

  it('copying an older version makes the copy the newest, current version', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED', portalLifecycle: 'ACCEPTED' });
    const v2 = await createInquiryRevision(v1.id, staff);
    await getPrisma()!.commercialInquiry.update({
      where: { id: v2.id },
      data: { status: 'SUBMITTED', commercialMetadata: { portalLifecycle: 'ACCEPTED' } as Prisma.InputJsonValue },
    });
    const v3 = await createInquiryRevision(v1.id, staff);
    assert.equal(v3.versionNo, 3);
    assert.equal(v3.supersedesInquiryId, v1.id);
    const rows = await family(v1.inquiryGroupKey!);
    assert.deepEqual(rows.filter((r) => r.isCurrent).map((r) => r.id), [v3.id]);
  });

  it('the database refuses a second current Draft for one inquiry', async () => {
    const v1 = await seedInquiry({ status: 'DRAFT' });
    await assert.rejects(
      seedInquiry({ status: 'DRAFT', groupKey: v1.inquiryGroupKey!, versionNo: 2 }),
      (err: any) => err.code === 'P2002'
    );
  });
});
