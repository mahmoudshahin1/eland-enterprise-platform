/**
 * What the customer reads of the lines of an offer: always in the order Sales asked, whatever order the database holds
 * them in, and every drum length with its own count, the same words on the issued document and on the page's live one.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { buildCurrentCommercialOfferDocument, createV2QuotationDraft, getV2CurrentQuotation, getV2QuotationById, persistV2QuotationPricing } from './v2QuotationRepository';
import { getInquiryById } from './commercialRepository';
import { resolveCommercialOfferDisplayDocument, type CommercialOfferDisplayInput } from '../domain/commercialOfferDocument';
import { runQuotationFlowAction } from './quotationFlowService';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('The lines of an offer', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `OLO${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    masters = await seedCostableMasters(stamp);
  });
  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('stay in line order after a line is written again, and state each drum length with its count', async () => {
    const prisma = getPrisma()!;
    const drum = masters!.drums.large;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'ORDER',
      [
        { materialNumber: masters!.material, drums: [{ drumCode: drum, noOfDrums: 3, cuttingLengthM: 400 }, { drumCode: drum, noOfDrums: 1, cuttingLengthM: 280 }] },
        { materialNumber: masters!.material, drums: [{ drumCode: drum, noOfDrums: 1, cuttingLengthM: 500 }] },
        { materialNumber: masters!.material, drums: [{ drumCode: drum, noOfDrums: 2, cuttingLengthM: 300 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(inquiryId, people.sales, {});
    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { marginPercent: 20 } });
    // A row written again is read last when no order is asked: the first two lines move behind the third.
    for (const lineNumber of [1, 2]) {
      await prisma.$executeRaw`UPDATE "CommercialQuotationLine" SET "lineNumber" = "lineNumber" WHERE "lineNumber" = ${lineNumber}`;
      await prisma.$executeRaw`UPDATE "CommercialInquiryLine" SET "lineNumber" = "lineNumber" WHERE "inquiryId" = ${inquiryId} AND "lineNumber" = ${lineNumber}`;
    }
    const current = (await getV2CurrentQuotation(inquiryId, people.sales))!;
    const order = (lines: Array<{ lineNumber: number }>) => lines.map((l) => l.lineNumber);
    assert.deepEqual(order(current.lines), [1, 2, 3]);
    assert.deepEqual(order((await getV2QuotationById(current.id, people.sales)).lines), [1, 2, 3]);

    const issued = await buildCurrentCommercialOfferDocument(current.id, people.sales);
    assert.deepEqual(order(issued.lines), [1, 2, 3]);
    const drums = (lines: Array<{ itemDescription: string }>) => lines.map((l) => /Code: \S+ · (.+)$/.exec(l.itemDescription)?.[1]);
    const expected = ['3 Drums x 400 m + 1 Drum x 280 m', '1 Drum x 500 m', '2 Drums x 300 m'];
    assert.deepEqual(drums(issued.lines), expected);

    const inquiry = await getInquiryById(inquiryId);
    const live = resolveCommercialOfferDisplayDocument({ inquiry, quotation: current } as unknown as CommercialOfferDisplayInput).document;
    assert.deepEqual([order(live.lines), drums(live.lines)], [[1, 2, 3], expected]);
  });
});
