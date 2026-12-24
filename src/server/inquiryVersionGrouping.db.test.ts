/**
 * Final review fixes (items 1 and 7):
 * - inquiries that share an old customer-reference key are not versions of one another;
 * - the versions list and the activity list never show another customer's inquiry;
 * - the migration's re-key step gives every version chain its first version's inquiry number.
 * Runs only when DATABASE_URL points at a scratch database.
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { disconnectPrisma, getPrisma } from './db';
import { listInquiryActivity, listInquiryVersions } from './commercialRepository';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import type { RequestActor } from './auth';

const hasDb = Boolean(process.env.DATABASE_URL);
const PREFIX = `IVG-${Date.now().toString(36)}`;
const SHARED_KEY = `${PREFIX}-PO-1234`;
const here = dirname(fileURLToPath(import.meta.url));
const staff: RequestActor = { id: 'ivg-staff', name: 'IVG Staff', email: 'ivg@example.test', userType: 'internal', roles: ['ADMIN'] };
const customerA = { id: `${PREFIX}-user-a`, name: 'A', userType: 'customer', customerId: `${PREFIX}-CUST-A` } as unknown as RequestActor;

let seq = 0;
async function seed(input: { customerId: string; groupKey: string; status?: 'DRAFT' | 'SUBMITTED'; versionNo?: number; isCurrent?: boolean; supersedesInquiryId?: string | null; snapshotOf?: string }) {
  seq += 1;
  const inquiryNumber = `${PREFIX}-${seq}`;
  return getPrisma()!.commercialInquiry.create({
    data: {
      inquiryNumber,
      customerId: input.customerId,
      customerName: input.customerId,
      customerReference: SHARED_KEY,
      status: input.status ?? 'SUBMITTED',
      versionNo: input.versionNo ?? 1,
      isCurrent: input.isCurrent ?? true,
      inquiryGroupKey: input.groupKey,
      supersedesInquiryId: input.supersedesInquiryId ?? null,
      incoterms: 'FOB',
      commercialMetadata: input.snapshotOf
        ? { displayInquiryNumber: input.snapshotOf, portalLifecycle: 'SUBMITTED', portalSnapshot: true }
        : { displayInquiryNumber: inquiryNumber, portalLifecycle: 'SUBMITTED' },
      lines: {
        create: [{ lineNumber: 1, materialNumber: 'IVG-MAT', cableDescription: 'Test cable', requestedQuantity: 1, quantityUom: 'M', requestedLengthMeters: 100, status: 'DRAFT' }],
      },
    },
  });
}

describe('Inquiry version grouping on PostgreSQL', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      const rows = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: PREFIX } }, select: { id: true } });
      const ids = rows.map((r) => r.id);
      await prisma.auditEvent.deleteMany({ where: { entity: 'CommercialInquiry', entityId: { in: ids } } });
      await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: ids } } });
      await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    }
    await disconnectPrisma();
  });

  it("the versions list shows only the requested inquiry's customer, even with a shared old key", async () => {
    const a = await seed({ customerId: `${PREFIX}-CUST-A`, groupKey: SHARED_KEY });
    const b = await seed({ customerId: `${PREFIX}-CUST-B`, groupKey: SHARED_KEY });
    const asCustomer = await listInquiryVersions(a.id, customerA);
    assert.deepEqual(asCustomer.map((r) => r.id), [a.id], 'customer A never sees customer B');
    const asStaff = await listInquiryVersions(a.id, staff);
    assert.ok(!asStaff.some((r) => r.id === b.id), 'staff do not see B as a version of A either');
  });

  it("the activity list shows only the requested inquiry's customer, even with a shared old key", async () => {
    const a = await seed({ customerId: `${PREFIX}-CUST-A`, groupKey: `${SHARED_KEY}-4` });
    const b = await seed({ customerId: `${PREFIX}-CUST-B`, groupKey: `${SHARED_KEY}-4` });
    await getPrisma()!.auditEvent.create({
      data: { entity: 'CommercialInquiry', entityId: b.id, action: 'UPDATE', message: `${PREFIX} other customer edit` },
    });
    await getPrisma()!.auditEvent.create({
      data: { entity: 'CommercialInquiry', entityId: a.id, action: 'UPDATE', message: `${PREFIX} own edit` },
    });
    const activity = (await listInquiryActivity(a.id, customerA)) as Array<{ message?: string | null }>;
    const messages = activity.map((e) => String(e.message || ''));
    assert.ok(messages.includes(`${PREFIX} own edit`), 'the own edit is listed');
    assert.ok(!messages.includes(`${PREFIX} other customer edit`), "another customer's edit is never listed");
  });

  it("copying one customer's inquiry leaves another customer's inquiry with the same old key untouched", async () => {
    const a = await seed({ customerId: `${PREFIX}-CUST-C`, groupKey: `${SHARED_KEY}-2` });
    // (After the migration's re-key two inquiries never share a key; this guards old data anyway.
    // A shared key with two current Drafts cannot exist: the database index refuses it.)
    const b = await seed({ customerId: `${PREFIX}-CUST-D`, groupKey: `${SHARED_KEY}-2` });
    const created = await copyInquiryToNewVersion(a.id, staff, { mode: 'STAFF', numbering: 'ALLOCATE' });
    assert.ok(created?.id);
    const bAfter = await getPrisma()!.commercialInquiry.findUnique({ where: { id: b.id } });
    assert.equal(bAfter?.isCurrent, true, 'the other inquiry stays current');
    const aAfter = await getPrisma()!.commercialInquiry.findUnique({ where: { id: a.id } });
    assert.equal(aAfter?.isCurrent, false, 'the copied inquiry hands "current" to its new version');
  });

  it("the migration's re-key step gives each version chain its first version's number", async () => {
    const sql = readFileSync(
      join(here, '..', '..', 'prisma', 'migrations', '20261215220000_inquiry_one_working_version', 'migration.sql'),
      'utf8'
    );
    const start = sql.indexOf('WITH RECURSIVE chain AS');
    const end = sql.indexOf(';', start);
    assert.ok(start > 0 && end > start, 'the re-key statement is in the migration');
    // Limit the statement to this test's rows so it cannot touch other data in the scratch database.
    const statement = `${sql.slice(start, end)} AND t."inquiryNumber" LIKE '${PREFIX}-%'`;
    const snapStart = sql.indexOf('UPDATE "CommercialInquiry" snap');
    const snapEnd = sql.indexOf(';', snapStart);
    assert.ok(snapStart > 0 && snapEnd > snapStart, 'the snapshot re-key statement is in the migration');
    const snapStatement = `${sql.slice(snapStart, snapEnd)} AND snap."inquiryNumber" LIKE '${PREFIX}-%'`;

    const key = `${SHARED_KEY}-3`;
    const v1 = await seed({ customerId: `${PREFIX}-CUST-E`, groupKey: key, isCurrent: false });
    const v2 = await seed({ customerId: `${PREFIX}-CUST-E`, groupKey: key, versionNo: 2, supersedesInquiryId: v1.id });
    const other = await seed({ customerId: `${PREFIX}-CUST-F`, groupKey: key });
    // A history snapshot of V2 (no supersedes link) joins V2's inquiry.
    const snap = await seed({ customerId: `${PREFIX}-CUST-E`, groupKey: key, isCurrent: false, snapshotOf: v2.inquiryNumber });
    await getPrisma()!.$executeRawUnsafe(statement);
    await getPrisma()!.$executeRawUnsafe(snapStatement);
    const rows = await getPrisma()!.commercialInquiry.findMany({ where: { id: { in: [v1.id, v2.id, other.id, snap.id] } } });
    const byId = new Map(rows.map((r) => [r.id, r.inquiryGroupKey]));
    assert.equal(byId.get(v1.id), v1.inquiryNumber);
    assert.equal(byId.get(v2.id), v1.inquiryNumber, 'V2 joins its first version');
    assert.equal(byId.get(other.id), other.inquiryNumber, 'the unrelated inquiry gets its own key');
    assert.equal(byId.get(snap.id), v1.inquiryNumber, 'the snapshot stays with its inquiry');
  });
});
