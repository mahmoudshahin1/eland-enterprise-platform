import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction } from './quotationFlowService';
import { approveV2Quotation, createV2QuotationDraft, persistV2QuotationPricing } from './v2QuotationRepository';
import { salesPricingApprovalFor } from './salesPricingApproval';
import { approveCommercialQuotation } from './commercialCommitmentRepository';
import { priceQuotation } from './commercialPricingRepository';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Owner decision (18 Dec): nobody approves the pricing of a Sales quotation they own or priced themselves; a Sales
 * manager approves. The region's Sales managers hear when a priced offer waits for them.
 */
describe('Sales quotation pricing approval', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SPA${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  const teamIds: string[] = [];

  async function joinTeam(user: RequestActor, region: 'LOCAL' | 'EXPORT_EUROPE') {
    const prisma = getPrisma()!;
    const department = await prisma.orgDepartment.upsert({ where: { code: 'SALES' }, update: {}, create: { code: 'SALES', name: 'Sales' } });
    const team = await prisma.orgTeam.create({ data: { departmentId: department.id, code: `S-${region}-${stamp}`, name: `Sales ${region} ${stamp}`, marketRegion: region } });
    teamIds.push(team.id);
    await prisma.orgTeamMember.create({ data: { teamId: team.id, userId: user.id!, position: 'MANAGER' } });
  }

  before(async () => {
    await ensureIdentitySeed();
    people.rep = await testPerson(stamp, 'rep', 'SALES_REPRESENTATIVE');
    people.managerLocal = await testPerson(stamp, 'mgrlocal', 'SALES_MANAGER');
    people.managerOwner = await testPerson(stamp, 'mgrowner', 'SALES_MANAGER');
    people.managerEurope = await testPerson(stamp, 'mgreurope', 'SALES_MANAGER');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    await joinTeam(people.managerLocal, 'LOCAL');
    await joinTeam(people.managerEurope, 'EXPORT_EUROPE');
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.orgTeam.deleteMany({ where: { id: { in: teamIds } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  /** A Sales quotation owned by `sales`, through Costing done, with a draft priced by `pricer`. */
  async function pricedQuotation(name: string, sales: RequestActor, pricer: RequestActor) {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      name,
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(inquiryId, sales, {});
    await persistV2QuotationPricing(inquiryId, pricer, {});
    return inquiryId;
  }

  async function currentQuotation(inquiryId: string) {
    return getPrisma()!.commercialQuotation.findFirstOrThrow({ where: { inquiryId, isCurrent: true }, orderBy: { versionNo: 'desc' } });
  }

  it('refuses the owner, lets a Sales manager approve, and tells the region manager', async () => {
    const inquiryId = await pricedQuotation('OWNER', people.rep, people.rep);
    await assert.rejects(approveV2Quotation(inquiryId, people.rep), (err: Error & { code?: string; statusCode?: number }) => {
      assert.equal(err.code, 'FORBIDDEN');
      assert.equal(err.statusCode, 403);
      assert.match(err.message, /You own this quotation, so you cannot approve its pricing/);
      return true;
    });
    assert.equal((await currentQuotation(inquiryId)).quotationApprovedAt, null, 'nothing approved');

    const ownerView = await salesPricingApprovalFor(inquiryId, await currentQuotation(inquiryId), people.rep);
    assert.deepEqual([ownerView.applies, ownerView.canApprove], [true, false]);
    const managerView = await salesPricingApprovalFor(inquiryId, await currentQuotation(inquiryId), people.managerLocal);
    assert.deepEqual([managerView.applies, managerView.canApprove, managerView.refusedReason], [true, true, null]);

    // The LOCAL Sales manager heard; the Europe manager did not (the quotation is LOCAL), nor did the pricer.
    const prisma = getPrisma()!;
    const bells = await prisma.userNotification.findMany({ where: { eventCode: 'SALES_PRICING_APPROVAL_WAITING', entityId: inquiryId } });
    assert.deepEqual(bells.map((b) => b.userAccountId), [people.managerLocal.id]);
    assert.match(bells[0].title, /Pricing waits for your approval/);
    assert.equal(bells[0].link, `/internal/quotations?inquiry=${inquiryId}`);

    const approved = await approveV2Quotation(inquiryId, people.managerLocal);
    assert.ok(approved.quotationApprovedAt);
    assert.equal(approved.commercialPricingStatus, 'PRICING_APPROVED');
  });

  it('refuses a Sales manager who owns the quotation; another Sales manager approves', async () => {
    const inquiryId = await pricedQuotation('MGROWNER', people.managerOwner, people.managerOwner);
    await assert.rejects(approveV2Quotation(inquiryId, people.managerOwner), /You own this quotation/);
    const approved = await approveV2Quotation(inquiryId, people.managerLocal);
    assert.ok(approved.quotationApprovedAt);
  });

  it('refuses a Sales manager who priced it; an administrator approves', async () => {
    const inquiryId = await pricedQuotation('PRICER', people.rep, people.managerLocal);
    await assert.rejects(approveV2Quotation(inquiryId, people.managerLocal), /You priced this quotation/);
    await assert.rejects(approveV2Quotation(inquiryId, people.rep), /You own this quotation/);
    const approved = await approveV2Quotation(inquiryId, people.admin);
    assert.ok(approved.quotationApprovedAt);
  });

  it('approve-commercial cannot accept a calculated price the approver owns; another Sales manager can', async () => {
    const inquiryId = await pricedQuotation('COMMERCIAL', people.managerOwner, people.managerOwner);
    const q = await currentQuotation(inquiryId);
    await assert.rejects(approveCommercialQuotation(q.id, { fulfillmentType: 'DIRECT_ORDER' }, people.managerOwner), (err: Error & { code?: string }) => {
      assert.equal(err.code, 'FORBIDDEN');
      assert.match(err.message, /You own this quotation/);
      return true;
    });
    const after = await currentQuotation(inquiryId);
    assert.equal(after.quotationApprovedAt, null, 'pricing not approved');
    assert.notEqual(after.commercialApprovalStatus, 'APPROVED', 'not commercially approved');
    const approved = await approveCommercialQuotation(q.id, { fulfillmentType: 'DIRECT_ORDER' }, people.managerLocal);
    assert.equal(approved.commercialPricingStatus, 'PRICING_APPROVED');
  });

  it('re-pricing through the legacy price route records the new pricer, who then cannot approve', async () => {
    const inquiryId = await pricedQuotation('LEGACY', people.rep, people.rep);
    const q = await currentQuotation(inquiryId);
    await priceQuotation(q.id, { requestedDiscountPercentage: 5 }, people.managerLocal);
    await assert.rejects(approveV2Quotation(inquiryId, people.managerLocal), /You priced this quotation/);
    const approved = await approveV2Quotation(inquiryId, people.admin);
    assert.ok(approved.quotationApprovedAt);
  });

  it('refuses a Sales representative who neither owns nor priced it', async () => {
    const other = await testPerson(stamp, 'rep2', 'SALES_REPRESENTATIVE');
    const inquiryId = await pricedQuotation('OTHERREP', people.rep, people.rep);
    await assert.rejects(approveV2Quotation(inquiryId, other), /Only a Sales manager approves the pricing/);
  });
});
