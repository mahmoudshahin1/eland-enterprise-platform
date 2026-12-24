import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { Prisma } from '@prisma/client';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction } from './quotationFlowService';
import { approveV2Quotation as approveWithReason, createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing } from './v2QuotationRepository';
import { lockQuotationForSalesIssue, lockQuotationForSalesPrice } from './salesPricingApproval';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters, deleteSalesTeams, joinSalesTeam } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);
const approveV2Quotation = (inquiryId: string, actor: RequestActor) => approveWithReason(inquiryId, actor, { alarmApprovalReason: 'The rate was checked by hand.' });

/**
 * r1 review follow-ups (D2): the write phases of a Sales quotation's Price and Issue run on the locked row and write
 * nothing when the quotation changed since they read it (409 CONFLICT).
 */
describe('Sales quotation write locks (Price and Issue)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SWL${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;

  before(async () => {
    await ensureIdentitySeed();
    people.rep = await testPerson(stamp, 'rep', 'SALES_REPRESENTATIVE');
    people.manager = await testPerson(stamp, 'mgr', 'SALES_MANAGER');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    // B4: the approving Sales manager is a Sales manager of the quotation's region (Local).
    await joinSalesTeam(stamp, people.manager, 'LOCAL');
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  /** A Sales quotation owned by the rep, through Costing done, with a draft the rep priced. */
  async function pricedQuotation(name: string) {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      name,
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.rep, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    // Within the limits Sales issues alone (24 Dec); an alarm on the cost keeps the Sales manager's approval under test.
    await getPrisma()!.commercialInquiryLine.updateMany({ where: { inquiryId }, data: { alarmCodes: ['FX_NOT_CONFIGURED'] } });
    await createV2QuotationDraft(inquiryId, people.rep, {});
    await persistV2QuotationPricing(inquiryId, people.rep, {});
    return inquiryId;
  }

  const currentQuotation = (inquiryId: string) =>
    getPrisma()!.commercialQuotation.findFirstOrThrow({ where: { inquiryId, isCurrent: true }, orderBy: { versionNo: 'desc' } });

  /** The fields the write phases compare, as text, to show that nothing was written. */
  const state = (q: Awaited<ReturnType<typeof currentQuotation>>) =>
    [String(q.sellingPrice), q.commercialPricingStatus, q.quotationApprovedAt?.toISOString() ?? '', q.quotationApprovedBy ?? '', q.issuedAt?.toISOString() ?? '', q.updatedAt.toISOString()].join('|');

  it('a Price write phase on a stale read refuses with CONFLICT once an approval committed, and writes nothing', async () => {
    const inquiryId = await pricedQuotation('STALEPRICE');
    const staleRead = await currentQuotation(inquiryId);
    assert.equal(staleRead.quotationApprovedAt, null);
    await approveV2Quotation(inquiryId, people.manager);
    const approved = await currentQuotation(inquiryId);
    assert.ok(approved.quotationApprovedAt);

    await assert.rejects(
      getPrisma()!.$transaction((tx) => lockQuotationForSalesPrice(tx, staleRead, null)),
      (err: Error & { code?: string }) => {
        assert.equal(err.code, 'CONFLICT');
        assert.match(err.message, /The quotation changed while you were pricing\. Reload and price again\./);
        return true;
      }
    );
    assert.equal(state(await currentQuotation(inquiryId)), state(approved), 'nothing written');
  });

  it('an Issue write phase on a stale read refuses with CONFLICT once a re-price committed, and writes nothing', async () => {
    const inquiryId = await pricedQuotation('STALEISSUE');
    await approveV2Quotation(inquiryId, people.manager);
    const staleRead = await currentQuotation(inquiryId);
    // A re-price of a Sales quotation clears its approval (and may change the price).
    await persistV2QuotationPricing(inquiryId, people.rep, {});
    const repriced = await currentQuotation(inquiryId);
    assert.equal(repriced.quotationApprovedAt, null);

    await assert.rejects(
      getPrisma()!.$transaction((tx) => lockQuotationForSalesIssue(tx, staleRead, null)),
      (err: Error & { code?: string }) => {
        assert.equal(err.code, 'CONFLICT');
        return true;
      }
    );
    assert.equal(state(await currentQuotation(inquiryId)), state(repriced), 'nothing written');
  });

  it('an Issue racing a re-price: never an issued quotation whose approval was cleared or whose price moved', async () => {
    for (const name of ['IRACE1', 'IRACE2']) {
      const inquiryId = await pricedQuotation(name);
      await approveV2Quotation(inquiryId, people.manager);
      const approved = await currentQuotation(inquiryId);
      // A sentinel on the lines: a refused Issue writes none of its line data (it runs after the row lock).
      await getPrisma()!.commercialQuotationLine.updateMany({ where: { quotationId: approved.id }, data: { technicalOfferAttachmentIds: Prisma.DbNull } });
      const [issue, price] = await Promise.allSettled([issueV2Quotation(inquiryId, people.rep), persistV2QuotationPricing(inquiryId, people.rep, {})]);
      const q = await currentQuotation(inquiryId);
      if (issue.status === 'fulfilled') {
        assert.ok(q.issuedAt, `${name}: issued`);
        assert.equal(price.status, 'rejected', `${name}: the Price after the Issue is refused`);
        assert.ok(q.quotationApprovedAt, `${name}: the issued quotation keeps its approval`);
        assert.equal(String(q.sellingPrice), String(approved.sellingPrice), `${name}: at the approved price`);
      } else {
        assert.equal(q.issuedAt, null, `${name}: not issued`);
        const lines = await getPrisma()!.commercialQuotationLine.findMany({ where: { quotationId: approved.id }, select: { technicalOfferAttachmentIds: true } });
        assert.ok(lines.every((l) => l.technicalOfferAttachmentIds === null), `${name}: no line written by the refused Issue`);
        assert.match(String((issue.reason as Error).message), /changed while you were issuing|must be approved before issue|Pricing is not approved|PRICING_APPROVED/i);
      }
    }
  });

  it('the Issue still goes through when nothing changed, and writes its line data in the same transaction', async () => {
    const inquiryId = await pricedQuotation('ISSUEOK');
    await approveV2Quotation(inquiryId, people.manager);
    const issued = await issueV2Quotation(inquiryId, people.rep);
    assert.ok(issued.issuedAt);
    const q = await currentQuotation(inquiryId);
    const lines = await getPrisma()!.commercialQuotationLine.findMany({ where: { quotationId: q.id }, select: { technicalOfferAttachmentIds: true } });
    assert.ok(lines.length > 0 && lines.every((l) => Array.isArray(l.technicalOfferAttachmentIds)), 'technical offer files recorded on every line');
  });
});
