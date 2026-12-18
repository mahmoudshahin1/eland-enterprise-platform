import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction } from './quotationFlowService';
import { approveV2Quotation, createV2QuotationDraft, persistV2QuotationPricing } from './v2QuotationRepository';
import { SalesPricingApprovalError, salesPricingApprovalFor } from './salesPricingApproval';
import { approveCommercialQuotation } from './commercialCommitmentRepository';
import { approveQuotationPricing, priceQuotation } from './commercialPricingRepository';
import { readSalesPricedBy } from '../domain/salesPricingApproval';
import { FLOW_LOCK_META_KEY } from '../domain/quotationFlow';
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
  /** The managers' "waits for your approval" bells for one quotation. */
  function waitingBells(inquiryId: string, userId: string) {
    return getPrisma()!.userNotification.count({ where: { eventCode: 'SALES_PRICING_APPROVAL_WAITING', entityId: inquiryId, userAccountId: userId } });
  }

  it('the legacy approve-pricing applies the rule itself: the owner and the pricer are refused, a Sales manager approves', async () => {
    const inquiryId = await pricedQuotation('LEGACYAPPROVE', people.rep, people.managerOwner);
    const q = await currentQuotation(inquiryId);
    const refused = (pattern: RegExp) => (err: unknown) => {
      assert.ok(err instanceof SalesPricingApprovalError, 'a 403 the route maps');
      assert.match((err as Error).message, pattern);
      return true;
    };
    await assert.rejects(approveQuotationPricing(q.id, {}, people.rep), refused(/You own this quotation/));
    await assert.rejects(approveQuotationPricing(q.id, {}, people.managerOwner), refused(/You priced this quotation/));
    assert.notEqual((await currentQuotation(inquiryId)).commercialPricingStatus, 'PRICING_APPROVED', 'nothing approved');
    const approved = await approveQuotationPricing(q.id, { comment: 'ok' }, people.managerLocal);
    assert.equal(approved.commercialPricingStatus, 'PRICING_APPROVED');
  });

  it('never fails open: an unknown pricer falls back to the audit log, else the draft is priced again before approval', async () => {
    const prisma = getPrisma()!;
    const inquiryId = await pricedQuotation('UNKNOWNPRICER', people.rep, people.managerOwner);
    const q = await currentQuotation(inquiryId);
    // A draft priced before the rule recorded the pricer: no salesPricedBy on it.
    const snapshot = { ...(q.commercialOfferSnapshot as Record<string, unknown>) };
    delete snapshot.salesPricedBy;
    await prisma.commercialQuotation.update({ where: { id: q.id }, data: { commercialOfferSnapshot: snapshot as never } });
    // The audit log's Price entry still names the pricer, who stays refused.
    await assert.rejects(approveV2Quotation(inquiryId, people.managerOwner), /You priced this quotation/);
    // A newer Price entry without an actor counts: the older pricer is not used, the draft is priced again first.
    await prisma.auditEvent.create({
      data: { entity: 'CommercialQuotation', action: 'PRICE', entityId: `${q.quotationNumber}-V${q.versionNo}`, at: new Date(Date.now() + 1000) },
    });
    await assert.rejects(approveV2Quotation(inquiryId, people.managerLocal), /Price it again before approval/);
    // Nothing names the pricer any more: nobody approves until it is priced again.
    await prisma.auditEvent.deleteMany({
      where: { entity: 'CommercialQuotation', action: 'PRICE', entityId: { in: [q.id, `${q.quotationNumber}-V${q.versionNo}`] } },
    });
    await assert.rejects(approveV2Quotation(inquiryId, people.managerLocal), /Price it again before approval/);
    assert.equal((await currentQuotation(inquiryId)).quotationApprovedAt, null);
    // An actor without an id is refused, even a Sales manager.
    const noId = await salesPricingApprovalFor(inquiryId, await currentQuotation(inquiryId), { name: 'No id', roles: ['SALES_MANAGER'] });
    assert.deepEqual([noId.canApprove, /could not tell who you are/.test(String(noId.refusedReason))], [false, true]);
    // Priced again: the pricer is known again, and another Sales manager approves.
    await persistV2QuotationPricing(inquiryId, people.managerOwner, {});
    assert.equal(readSalesPricedBy((await currentQuotation(inquiryId)).commercialOfferSnapshot)?.userId, people.managerOwner.id);
    await assert.rejects(approveV2Quotation(inquiryId, people.managerOwner), /You priced this quotation/);
    assert.ok((await approveV2Quotation(inquiryId, people.managerLocal)).quotationApprovedAt);
  });

  it('a new price clears the earlier approval (V2 and legacy), and the Sales managers hear once per wait', async () => {
    const inquiryId = await pricedQuotation('REPRICE', people.rep, people.rep);
    assert.equal(await waitingBells(inquiryId, people.managerLocal.id), 1);
    await persistV2QuotationPricing(inquiryId, people.rep, {});
    assert.equal(await waitingBells(inquiryId, people.managerLocal.id), 1, 're-pricing a draft that already waits tells nobody again');

    await approveV2Quotation(inquiryId, people.managerLocal);
    await persistV2QuotationPricing(inquiryId, people.rep, {});
    let q = await currentQuotation(inquiryId);
    assert.deepEqual([q.quotationApprovedAt, q.quotationApprovedBy], [null, null], 'V2 Price cleared the approval');
    const snapshots = await getPrisma()!.commercialPricingSnapshot.findMany({ where: { quotationId: q.id } });
    assert.ok(snapshots.length > 0 && snapshots.every((sn) => sn.approvedAt == null && sn.approvedBy == null), 'line snapshots cleared');
    assert.notEqual(q.commercialPricingStatus, 'PRICING_APPROVED');
    assert.equal(await waitingBells(inquiryId, people.managerLocal.id), 2, 'a price after an approval waits again');

    await approveV2Quotation(inquiryId, people.managerLocal);
    await priceQuotation(q.id, {}, people.rep);
    q = await currentQuotation(inquiryId);
    assert.deepEqual([q.quotationApprovedAt, q.quotationApprovedBy], [null, null], 'legacy Price cleared the approval');
    assert.equal(await waitingBells(inquiryId, people.managerLocal.id), 3, 'the legacy Price tells them too, once');
    await priceQuotation(q.id, {}, people.rep);
    assert.equal(await waitingBells(inquiryId, people.managerLocal.id), 3);
    await assert.rejects(approveV2Quotation(inquiryId, people.rep), /You own this quotation/);
  });

  it('an approval racing a re-price never approves a price the approver set', async () => {
    for (const name of ['RACE1', 'RACE2']) {
      const inquiryId = await pricedQuotation(name, people.rep, people.rep);
      await Promise.allSettled([approveV2Quotation(inquiryId, people.managerLocal), persistV2QuotationPricing(inquiryId, people.managerLocal, {})]);
      const q = await currentQuotation(inquiryId);
      const pricedBy = readSalesPricedBy(q.commercialOfferSnapshot)?.userId;
      assert.ok(!(q.quotationApprovedAt && pricedBy === people.managerLocal.id), `${name}: approved by the person who priced it`);
    }
  });

  it('approve-commercial racing a re-price never accepts a price the approver set', async () => {
    for (const name of ['CRACE1', 'CRACE2']) {
      const inquiryId = await pricedQuotation(name, people.rep, people.rep);
      const q0 = await currentQuotation(inquiryId);
      await Promise.allSettled([
        approveCommercialQuotation(q0.id, { fulfillmentType: 'DIRECT_ORDER' }, people.managerLocal),
        persistV2QuotationPricing(inquiryId, people.managerLocal, {}),
      ]);
      const q = await currentQuotation(inquiryId);
      const pricedBy = readSalesPricedBy(q.commercialOfferSnapshot)?.userId;
      const accepted = q.commercialApprovalStatus === 'APPROVED' || q.quotationApprovedAt != null;
      assert.ok(!(accepted && pricedBy === people.managerLocal.id), `${name}: commercially approved by the person who priced it`);
    }
  });

  it('the legacy Price refuses an issued quotation, as the V2 Price does', async () => {
    const prisma = getPrisma()!;
    const inquiryId = await pricedQuotation('LEGACYISSUED', people.rep, people.rep);
    const q = await currentQuotation(inquiryId);
    await prisma.commercialQuotation.update({ where: { id: q.id }, data: { issuedAt: new Date() } });
    await assert.rejects(priceQuotation(q.id, {}, people.rep), (err: Error & { code?: string }) => {
      assert.equal(err.code, 'BUSINESS_RULE_REQUIRED');
      assert.match(err.message, /Issued quotations are immutable/);
      return true;
    });
    assert.equal(String((await currentQuotation(inquiryId)).sellingPrice), String(q.sellingPrice), 'the price is unchanged');
  });

  it('an Eland (VIP) inquiry keeps its approval: the same user prices and approves; no pricer or manager notice', async () => {
    const prisma = getPrisma()!;
    /** The costed fixture, then made a customer's VIP request: no Sales record, not on the Technical Office path. */
    async function vipQuotation(name: string) {
      const m = masters!;
      const { inquiryId } = await quotationWithCosting(
        stamp,
        name,
        [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
        { sales: people.managerOwner, engineer: people.engineer }
      );
      await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
      await createV2QuotationDraft(inquiryId, people.managerOwner, {});
      const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
      const meta = { ...(row.commercialMetadata as Record<string, unknown>) };
      delete meta[FLOW_LOCK_META_KEY];
      await prisma.commercialInquiry.update({
        where: { id: inquiryId },
        data: { commercialMetadata: { ...meta, inquiryProcessCode: 'VIP_FAST_TRACK', submittedToSales: true } as never },
      });
      await persistV2QuotationPricing(inquiryId, people.managerOwner, {});
      return inquiryId;
    }

    const viaApprove = await vipQuotation('VIPAPPROVE');
    const q = await currentQuotation(viaApprove);
    assert.equal(readSalesPricedBy(q.commercialOfferSnapshot), null, 'no pricer is recorded on a VIP quotation');
    assert.equal((await salesPricingApprovalFor(viaApprove, q, people.managerOwner)).applies, false);
    const vipApproved = await approveV2Quotation(viaApprove, people.managerOwner);
    assert.ok(vipApproved.quotationApprovedAt, 'the same user approves');
    // A VIP re-price after the approval keeps the approval, as before (only a Sales quotation clears it).
    await persistV2QuotationPricing(viaApprove, people.managerOwner, {});
    let repriced = await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: q.id }, include: { lines: { include: { pricingSnapshot: true } } } });
    assert.equal(repriced.quotationApprovedAt?.toISOString(), vipApproved.quotationApprovedAt?.toISOString(), 'V2 Price kept the VIP approval');
    assert.equal(repriced.quotationApprovedBy, vipApproved.quotationApprovedBy);
    assert.ok(repriced.lines.every((l) => !l.pricingSnapshot || l.pricingSnapshot.approvedAt), 'line snapshots keep their approval');
    await priceQuotation(q.id, {}, people.managerOwner);
    repriced = await prisma.commercialQuotation.findUniqueOrThrow({ where: { id: q.id }, include: { lines: { include: { pricingSnapshot: true } } } });
    assert.equal(repriced.quotationApprovedAt?.toISOString(), vipApproved.quotationApprovedAt?.toISOString(), 'legacy Price kept the VIP approval');
    assert.ok(repriced.lines.every((l) => !l.pricingSnapshot || l.pricingSnapshot.approvedAt), 'line snapshots keep their approval');

    const viaCommercial = await vipQuotation('VIPCOMMERCIAL');
    const q2 = await currentQuotation(viaCommercial);
    const approved = await approveCommercialQuotation(q2.id, { fulfillmentType: 'DIRECT_ORDER' }, people.managerOwner);
    assert.equal(approved.commercialPricingStatus, 'PRICING_APPROVED');

    const bells = await prisma.userNotification.count({ where: { eventCode: 'SALES_PRICING_APPROVAL_WAITING', entityId: { in: [viaApprove, viaCommercial] } } });
    assert.equal(bells, 0, 'no Sales manager notice for a VIP quotation');
  });
});
