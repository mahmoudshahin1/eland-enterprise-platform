/**
 * Owner decision 8 (16 Dec 2026): the one-time migration records VIP Fast Track on older Eland inquiries
 * that have no recorded process, and leaves every other inquiry as it was. The offer PDF then reads only
 * the recorded process (no customer-name rule). Runs only when DATABASE_URL points at a scratch database.
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { disconnectPrisma, getPrisma } from './db';
import { isVipFastTrackOffer } from '../domain/inquiryProcessCommands';

const hasDb = Boolean(process.env.DATABASE_URL);
const PREFIX = `EPB-${Date.now().toString(36)}`;
const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  join(here, '..', '..', 'prisma', 'migrations', '20261216090000_record_older_eland_inquiry_process', 'migration.sql'),
  'utf8'
);

let seq = 0;
async function seed(customerName: string, commercialMetadata: unknown, quotationCustomerName?: string) {
  seq += 1;
  const inquiryNumber = `${PREFIX}-${seq}`;
  const prisma = getPrisma()!;
  const inquiry = await prisma.commercialInquiry.create({
    data: {
      inquiryNumber,
      customerId: `${PREFIX}-CUST`,
      customerName,
      status: 'SUBMITTED',
      versionNo: 1,
      isCurrent: true,
      inquiryGroupKey: inquiryNumber,
      commercialMetadata: commercialMetadata as never,
    },
  });
  if (quotationCustomerName) {
    await prisma.commercialQuotation.create({
      data: {
        quotationNumber: `QUO-${inquiryNumber}`,
        inquiryId: inquiry.id,
        customerId: `${PREFIX}-CUST`,
        customerName: quotationCustomerName,
        versionNo: 1,
        isCurrent: true,
        status: 'DRAFT',
        currency: 'USD',
      },
    });
  }
  return inquiry;
}

describe('Older Eland inquiries get their process recorded once', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      await prisma.commercialQuotation.deleteMany({ where: { quotationNumber: { startsWith: `QUO-${PREFIX}` } } });
      await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: PREFIX } } });
    }
    await disconnectPrisma();
  });

  it('records VIP on Eland inquiries with no process, and changes nothing else', async () => {
    const start = migration.indexOf('UPDATE "CommercialInquiry" i');
    const end = migration.lastIndexOf(';');
    assert.ok(start > 0 && end > start, 'the update statement is in the migration');
    // Limit the statement to this test's rows so it cannot touch other data in the scratch database.
    const statement = `${migration.slice(start, end)} AND i."inquiryNumber" LIKE '${PREFIX}-%'`;

    const noMeta = await seed('ELAND Cables', null);
    const emptyMeta = await seed('Test VIP Customer (ELAND Cables)', { displayInquiryNumber: 'X-1', portalLifecycle: 'SUBMITTED' });
    const badCode = await seed('eland cables', { inquiryProcessCode: 'SOMETHING_ELSE' });
    const byQuotation = await seed('Imported buyer', {}, 'ELAND Cables');
    const salesCreated = await seed('ELAND Cables', { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' });
    const otherCustomer = await seed('Acme Cables', {});
    const zeeland = await seed('Zeeland Wire', {});
    const cleland = await seed('Cleland Power', null);

    const before = new Map(
      (await getPrisma()!.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: PREFIX } } })).map((r) => [r.id, r])
    );
    // The offer PDF reads only the recorded process: before the update none of these is VIP.
    for (const row of before.values()) {
      assert.equal(isVipFastTrackOffer({ commercialMetadata: row.commercialMetadata }), false, row.customerName);
    }

    await getPrisma()!.$executeRawUnsafe(statement);
    const rows = await getPrisma()!.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: PREFIX } } });
    const meta = (id: string) => (rows.find((r) => r.id === id)!.commercialMetadata || {}) as Record<string, unknown>;

    for (const row of [noMeta, emptyMeta, badCode, byQuotation]) {
      assert.equal(meta(row.id).inquiryProcessCode, 'VIP_FAST_TRACK', row.customerName);
      assert.equal(meta(row.id).inquiryProcessRecordedBy, 'older-eland-inquiry-backfill');
      assert.match(String(meta(row.id).inquiryProcessAssignedAt), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      assert.equal(isVipFastTrackOffer({ commercialMetadata: meta(row.id) }), true);
    }
    // Other keys stay.
    assert.equal(meta(emptyMeta.id).displayInquiryNumber, 'X-1');
    assert.equal(meta(emptyMeta.id).portalLifecycle, 'SUBMITTED');
    // A recorded process (a sales-created Eland inquiry) and other customers are untouched.
    assert.deepEqual(meta(salesCreated.id), before.get(salesCreated.id)!.commercialMetadata);
    assert.deepEqual(meta(otherCustomer.id), before.get(otherCustomer.id)!.commercialMetadata);
    // "Eland" inside another word is not Eland.
    assert.deepEqual(meta(zeeland.id), before.get(zeeland.id)!.commercialMetadata);
    assert.equal(rows.find((r) => r.id === cleland.id)!.commercialMetadata, null);

    // Running it again changes nothing.
    const stamped = meta(noMeta.id).inquiryProcessAssignedAt;
    const changed = await getPrisma()!.$executeRawUnsafe(statement);
    assert.equal(changed, 0);
    const again = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: noMeta.id } });
    assert.equal((again.commercialMetadata as Record<string, unknown>).inquiryProcessAssignedAt, stamped);
  });

  it('the offer route no longer decides VIP from the customer name', () => {
    const route = readFileSync(join(here, 'v2InquiryConfigurationRoutes.ts'), 'utf8');
    assert.match(route, /isVipFastTrackOffer\(\{ commercialMetadata: quotation\.inquiry\?\.commercialMetadata \}\)/);
    assert.doesNotMatch(readFileSync(join(here, '..', 'domain', 'inquiryProcessCommands.ts'), 'utf8'), /includes\('eland'\)/);
  });
});
