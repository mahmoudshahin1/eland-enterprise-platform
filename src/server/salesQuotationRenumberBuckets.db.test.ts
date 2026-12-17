import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { findRenumberBuckets, isRenumbered } from './salesQuotationRenumber';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * The renumber's bucket scan reads only the renumber mark and the first old number from each row's metadata
 * (not the whole metadata). It must pick the same buckets as the whole-metadata rule (isRenumbered) on every
 * shape of metadata, including ones the server never writes.
 */
describe('Renumber bucket scan reads two metadata values only', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SQB${Date.now().toString(36)}`;
  const customerId = `C-${stamp}`;
  const at = '2026-12-01T00:00:00.000Z';
  const sales = { inquiryProcessSource: 'CREATED_BY_SALES' };
  let serial = 10000 + Math.floor(Math.random() * 80000);
  const number = () => `INQ93-${serial++}`;

  after(async () => {
    await getPrisma()!.commercialInquiry.deleteMany({ where: { customerId } });
    await disconnectPrisma();
  });

  it('gives the same buckets as the whole-metadata rule', async () => {
    const prisma = getPrisma()!;
    const own = number();
    const cases: Array<{ inquiryNumber: string; metadata: Record<string, unknown> }> = [
      { inquiryNumber: number(), metadata: { ...sales } },
      // Renumbered, kept its old stored number on a clash.
      { inquiryNumber: own, metadata: { ...sales, salesQuotationRenumberedAt: at, legacyInquiryNumbers: [own, 'INQ93-00001'] } },
      // Copied by an older release: mark and list are the source's.
      { inquiryNumber: number(), metadata: { ...sales, salesQuotationRenumberedAt: at, legacyInquiryNumbers: ['INQ93-00001'] } },
      // Odd shapes: a non-string mark, a list that is not an array, blank and non-string first entries.
      { inquiryNumber: number(), metadata: { ...sales, salesQuotationRenumberedAt: 17, legacyInquiryNumbers: [] } },
      { inquiryNumber: number(), metadata: { ...sales, salesQuotationRenumberedAt: at, legacyInquiryNumbers: 'INQ93-1' } },
      { inquiryNumber: number(), metadata: { ...sales, salesQuotationRenumberedAt: '', legacyInquiryNumbers: [] } },
      // Display number starts with INQ, stored number does not.
      { inquiryNumber: `QUO93-${serial++}`, metadata: { ...sales, displayInquiryNumber: 'INQ93-55555' } },
      { inquiryNumber: `QUO93-${serial++}`, metadata: { ...sales, displayInquiryNumber: 12 } },
      // Not a Sales quotation: never a bucket.
      { inquiryNumber: number(), metadata: { inquiryProcessSource: 'CUSTOMER_OVERRIDE' } },
    ];
    const keptOwnOld = number();
    cases.push({ inquiryNumber: keptOwnOld, metadata: { ...sales, salesQuotationRenumberedAt: at, legacyInquiryNumbers: [5, ' ', keptOwnOld.toLowerCase()] } });
    for (const [index, row] of cases.entries()) {
      await prisma.commercialInquiry.create({
        data: {
          inquiryNumber: row.inquiryNumber,
          inquiryGroupKey: `G-${stamp}-${index}`,
          customerId,
          customerName: `Customer ${stamp}`,
          commercialMetadata: row.metadata as object,
        },
      });
    }

    const scanned = (await findRenumberBuckets(prisma, 'INQ')).filter((bucket) => bucket.customerId === customerId);
    // The rule before the change: every Sales INQ row read with its whole metadata.
    const rows = await prisma.commercialInquiry.findMany({ where: { customerId }, select: { inquiryNumber: true, inquiryGroupKey: true, commercialMetadata: true } });
    const expected = rows
      .filter((row) => (row.commercialMetadata as Record<string, unknown>).inquiryProcessSource === 'CREATED_BY_SALES')
      .filter((row) => {
        const display = (row.commercialMetadata as Record<string, unknown>).displayInquiryNumber;
        return row.inquiryNumber.startsWith('INQ') || (typeof display === 'string' && display.startsWith('INQ'));
      })
      .filter((row) => !isRenumbered(row, 'INQ'))
      .map((row) => row.inquiryGroupKey)
      .sort();
    assert.deepEqual(scanned.map((bucket) => bucket.groupKey).sort(), expected);
    // Sanity: the renumbered rows (cases 1 and the last) and the non-Sales and non-INQ rows are left out.
    assert.deepEqual(expected, [0, 2, 3, 4, 5, 6].map((i) => `G-${stamp}-${i}`).sort());
  });
});
