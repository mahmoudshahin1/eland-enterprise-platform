/**
 * Item 9.1: the inquiry list attaches each row's offer value in two queries for the whole page.
 * The batched attach must give exactly what the per-inquiry attach (used by the detail) gives.
 * Runs only when DATABASE_URL points at a scratch database.
 */
import { describe, it, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { disconnectPrisma, getPrisma } from './db';
import {
  applyCommercialPricing,
  attachInquiryCommercialPricing,
  attachInquiryCommercialPricingMany,
} from './commercialLinePricingAttach';
import { inquiryStage } from '../domain/inquiryStage';

const hasDb = Boolean(process.env.DATABASE_URL);
const PREFIX = `ILP-${Date.now().toString(36)}`;

async function cleanup() {
  const prisma = getPrisma();
  if (!prisma) return;
  const rows = await prisma.commercialInquiry.findMany({
    where: { inquiryNumber: { startsWith: PREFIX } },
    select: { id: true },
  });
  const ids = rows.map((r) => r.id);
  await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: ids } } });
  await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
}

describe('item 9.1: pure pricing apply', () => {
  it('reads the offer total and marks lines priced from the offer lines', () => {
    const inquiry = { id: 'i1', lines: [{ id: 'l1', requestedQuantity: 1, requestedLengthMeters: 100, materialNumber: 'M1' }] };
    const priced = applyCommercialPricing(inquiry, null, {
      productsTotal: '1500',
      productLines: [{ inquiryLineId: 'l1', unitPrice: '15', lineTotal: '1500', quantity: '1', lengthMeters: '100', materialNumber: 'M1' }],
    });
    assert.equal(priced.commercialProductsTotal, 1500);
    assert.equal(priced.commercialValueState, 'PRICED');
    const none = applyCommercialPricing(inquiry, null, null);
    assert.equal(none.commercialProductsTotal, null);
  });
});

describe('item 9.1: batched list pricing on PostgreSQL', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  before(cleanup);
  after(async () => {
    await cleanup();
    await disconnectPrisma();
  });

  it('gives the same result as the per-inquiry attach, for new rows and for rows already in the database', async () => {
    const prisma = getPrisma()!;
    for (let i = 1; i <= 2; i += 1) {
      await prisma.commercialInquiry.create({
        data: {
          inquiryNumber: `${PREFIX}-${i}`,
          customerId: 'ILP-CUSTOMER',
          customerName: 'ILP Customer',
          status: 'DRAFT',
          inquiryGroupKey: `${PREFIX}-${i}`,
          incoterms: 'FOB',
          lines:
            i === 1
              ? {
                  create: [
                    {
                      lineNumber: 1,
                      materialNumber: 'ILP-MAT-1',
                      cableDescription: 'Test cable',
                      requestedQuantity: 1,
                      quantityUom: 'M',
                      requestedLengthMeters: 100,
                      status: 'DRAFT',
                    },
                  ],
                }
              : undefined,
        },
      });
    }
    const existing = await prisma.commercialInquiry.findMany({
      where: { isCurrent: true },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
      orderBy: { updatedAt: 'desc' },
      take: 25,
    });
    const ours = await prisma.commercialInquiry.findMany({
      where: { inquiryNumber: { startsWith: PREFIX } },
      include: { lines: true },
    });
    const sample = [...ours, ...existing.filter((row) => !row.inquiryNumber.startsWith(PREFIX))];
    const many = await attachInquiryCommercialPricingMany(sample);
    const single = await Promise.all(sample.map((row) => attachInquiryCommercialPricing(row)));
    assert.equal(many.length, sample.length);
    for (let i = 0; i < sample.length; i += 1) {
      assert.equal(many[i].id, sample[i].id);
      assert.deepEqual(
        JSON.parse(JSON.stringify(many[i])),
        JSON.parse(JSON.stringify(single[i])),
        `row ${sample[i].inquiryNumber} matches the detail attach`
      );
    }
    const empty = many.find((row) => row.inquiryNumber === `${PREFIX}-2`)!;
    assert.equal(empty.commercialProductsTotal, null);
    assert.equal(empty.commercialValueState, 'UNPRICED');
    assert.equal(inquiryStage(empty), 'cables');
    assert.equal(inquiryStage(many.find((row) => row.inquiryNumber === `${PREFIX}-1`)!), 'drums');
  });
});
