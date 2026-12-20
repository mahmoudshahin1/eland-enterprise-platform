import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction } from './quotationFlowService';
import { approveV2Quotation, createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing } from './v2QuotationRepository';
import { approveQuotationPricing, priceQuotation } from './commercialPricingRepository';
import { approveCommercialQuotation, createSalesOrderFromApprovedQuotation } from './commercialCommitmentRepository';
import { createSalesOrderForInquiry } from './salesOrderCreationService';
import { prismaSalesOrderCreationDeps } from './salesOrderCreationDeps';
import { salesOfferOwnerViewFor } from './salesOfferOwnerGuard';
import { SalesPricingApprovalError, salesPricingApprovalFor } from './salesPricingApproval';
import { DomainError } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import {
  cleanupCostableMasters,
  deleteSalesTeams,
  deleteTestInquiries,
  joinSalesTeam,
  quotationWithCosting,
  seedCostableMasters,
  testPerson,
  type CostableMasters,
} from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * B3 and B4 (Ehab, 19 Dec) against a real database. B3: on a Sales quotation, Create draft, Price (V2 and legacy),
 * Issue and Create Sales Order belong to its Sales owner; a Sales manager (or an administrator) keeps the existing
 * exception; another Sales representative is refused with 403 and nothing is written. B4: Approve pricing is limited
 * to the Sales managers of the quotation's region (the ones the bell tells); unknown region: an administrator approves.
 */
describe('B3 Sales owner steps and B4 approval region', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `B34${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;

  before(async () => {
    await ensureIdentitySeed();
    people.owner = await testPerson(stamp, 'owner', 'SALES_REPRESENTATIVE');
    people.otherRep = await testPerson(stamp, 'other', 'SALES_REPRESENTATIVE');
    people.managerLocal = await testPerson(stamp, 'mgrlocal', 'SALES_MANAGER');
    people.managerEurope = await testPerson(stamp, 'mgreurope', 'SALES_MANAGER');
    people.managerNoTeam = await testPerson(stamp, 'mgrnoteam', 'SALES_MANAGER');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    await joinSalesTeam(stamp, people.managerLocal, 'LOCAL');
    await joinSalesTeam(stamp, people.managerEurope, 'EXPORT_EUROPE');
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

  /** A Local Sales quotation owned by `people.owner`, through Costing done. */
  async function costedQuotation(name: string) {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      name,
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.owner, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    return inquiryId;
  }

  async function currentQuotation(inquiryId: string) {
    return getPrisma()!.commercialQuotation.findFirst({ where: { inquiryId, isCurrent: true }, orderBy: { versionNo: 'desc' } });
  }

  const forbidden = (pattern: RegExp) => (err: Error & { code?: string; statusCode?: number }) => {
    assert.equal(err.code, 'FORBIDDEN');
    assert.equal(err.statusCode, 403);
    assert.match(err.message, pattern);
    return true;
  };

  it('B3 Create draft: another representative is refused and no draft is made; the owner makes it', async () => {
    const inquiryId = await costedQuotation('B3DRAFT');
    await assert.rejects(createV2QuotationDraft(inquiryId, people.otherRep, {}), forbidden(/can create the offer draft/));
    assert.equal(await currentQuotation(inquiryId), null, 'no draft');
    const view = await salesOfferOwnerViewFor(inquiryId, people.otherRep);
    assert.deepEqual([view.applies, view.canAct], [true, false]);
    assert.deepEqual(await salesOfferOwnerViewFor(inquiryId, people.owner), { applies: true, canAct: true, refusedReason: null });
    await createV2QuotationDraft(inquiryId, people.owner, {});
    assert.ok(await currentQuotation(inquiryId));
  });

  it('B3 Create draft: a Sales manager who does not own it makes it (the existing exception)', async () => {
    const inquiryId = await costedQuotation('B3DRAFTMGR');
    await createV2QuotationDraft(inquiryId, people.managerEurope, {});
    assert.ok(await currentQuotation(inquiryId));
  });

  it('B3 Price (V2 and legacy): another representative is refused and the price is unchanged; owner and manager price', async () => {
    const inquiryId = await costedQuotation('B3PRICE');
    await createV2QuotationDraft(inquiryId, people.owner, {});
    const before = await currentQuotation(inquiryId);
    await assert.rejects(persistV2QuotationPricing(inquiryId, people.otherRep, {}), forbidden(/can price the offer/));
    await assert.rejects(priceQuotation(before!.id, {}, people.otherRep), forbidden(/can price the offer/));
    assert.equal(String((await currentQuotation(inquiryId))?.sellingPrice), String(before?.sellingPrice), 'nothing priced');
    await persistV2QuotationPricing(inquiryId, people.owner, {});
    await priceQuotation(before!.id, {}, people.managerLocal);
  });

  it('B3 Issue: another representative is refused before anything else is checked; a Sales manager passes the rule', async () => {
    const inquiryId = await costedQuotation('B3ISSUE');
    await createV2QuotationDraft(inquiryId, people.owner, {});
    await persistV2QuotationPricing(inquiryId, people.owner, {});
    await approveV2Quotation(inquiryId, people.managerLocal);
    await assert.rejects(issueV2Quotation(inquiryId, people.otherRep), forbidden(/can issue the offer/));
    assert.equal((await currentQuotation(inquiryId))?.issuedAt, null, 'not issued');
    // The owner rule lets the owner through: whatever else Issue then asks, it is not the owner refusal.
    await issueV2Quotation(inquiryId, people.owner).catch((err: Error & { code?: string }) => assert.notEqual(err.code, 'FORBIDDEN'));
  });

  it('B3 Create Sales Order: another representative is refused (403 UNAUTHORIZED), on the new and the legacy route', async () => {
    const inquiryId = await costedQuotation('B3ORDER');
    await createV2QuotationDraft(inquiryId, people.owner, {});
    const notOwner = (err: unknown) => {
      assert.ok(err instanceof DomainError);
      assert.equal(err.code, 'UNAUTHORIZED');
      assert.match(err.message, /can create the Sales Order/);
      return true;
    };
    await assert.rejects(createSalesOrderForInquiry(people.otherRep, inquiryId, prismaSalesOrderCreationDeps), notOwner);
    const q = await currentQuotation(inquiryId);
    await assert.rejects(createSalesOrderFromApprovedQuotation(q!.id, {}, people.otherRep), notOwner);
    assert.equal(await getPrisma()!.commercialCommitment.count({ where: { quotationId: q!.id } }), 0, 'no commitment left behind');
    // The owner and a Sales manager pass the owner rule (the order is then refused only because it is not accepted).
    for (const actor of [people.owner, people.managerEurope]) {
      await assert.rejects(createSalesOrderForInquiry(actor, inquiryId, prismaSalesOrderCreationDeps), (err: unknown) => {
        assert.ok(err instanceof DomainError);
        assert.notEqual(err.code, 'UNAUTHORIZED');
        return true;
      });
    }
  });

  async function pricedQuotation(name: string) {
    const inquiryId = await costedQuotation(name);
    await createV2QuotationDraft(inquiryId, people.owner, {});
    await persistV2QuotationPricing(inquiryId, people.owner, {});
    return inquiryId;
  }

  it('B4: a Sales manager of another region (or of no region) is refused; the region manager approves', async () => {
    const inquiryId = await pricedQuotation('B4REGION');
    const q = (await currentQuotation(inquiryId))!;
    const otherRegion = (err: unknown) => {
      assert.ok(err instanceof SalesPricingApprovalError);
      assert.equal(err.statusCode, 403);
      assert.match((err as Error).message, /Only a Sales manager of the Local region approves its pricing/);
      return true;
    };
    await assert.rejects(approveV2Quotation(inquiryId, people.managerEurope), otherRegion);
    await assert.rejects(approveV2Quotation(inquiryId, people.managerNoTeam), otherRegion);
    await assert.rejects(approveQuotationPricing(q.id, {}, people.managerEurope), otherRegion);
    await assert.rejects(approveCommercialQuotation(q.id, { fulfillmentType: 'DIRECT_ORDER' }, people.managerEurope), /Local region/);
    const view = await salesPricingApprovalFor(inquiryId, await currentQuotation(inquiryId), people.managerEurope);
    assert.deepEqual([view.canApprove, view.refusedCode], [false, 'OTHER_REGION']);
    assert.equal((await currentQuotation(inquiryId))?.quotationApprovedAt, null, 'nothing approved');
    assert.ok((await approveV2Quotation(inquiryId, people.managerLocal)).quotationApprovedAt);
  });

  it('B4: a quotation whose region is not known is refused for every Sales manager; an administrator approves', async () => {
    const inquiryId = await pricedQuotation('B4NOREGION');
    await getPrisma()!.commercialInquiry.update({ where: { id: inquiryId }, data: { marketRegion: null } });
    for (const actor of [people.managerLocal, people.managerEurope]) {
      await assert.rejects(approveV2Quotation(inquiryId, actor), /has no market region/);
    }
    assert.ok((await approveV2Quotation(inquiryId, people.admin)).quotationApprovedAt);
  });
});
