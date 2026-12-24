import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction } from './quotationFlowService';
import { approveV2Quotation, createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing } from './v2QuotationRepository';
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
 * R13-0 review fix (items 2, 3): D12 pricing-alarm hard blocks and approval, exercised end to end through
 * Approve and Issue on a real database — the alarm set is forced directly onto the quotation line (rather than
 * built from exotic costing-master edge cases), since the alarm vocabulary and classification themselves are
 * already fully covered by the pure-domain suite (pricingAlarms.test.ts). What is new here is the gate's actual
 * wiring through Approve/Issue: the hard block, the approval-required reason requirement, who may approve it, and
 * that a changed alarm set after approval is caught on the row the Issue transaction locks (not the pre-lock read).
 */
describe('D12 pricing alarms: Approve and Issue gates on a real database', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `PAI${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;

  before(async () => {
    await ensureIdentitySeed();
    people.rep = await testPerson(stamp, 'rep', 'SALES_REPRESENTATIVE');
    people.managerLocal = await testPerson(stamp, 'mgrlocal', 'SALES_MANAGER');
    people.managerEurope = await testPerson(stamp, 'mgreurope', 'SALES_MANAGER');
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

  /** A LOCAL-region Sales quotation, through Costing done, drafted and priced by `people.rep`: ready for Approve. */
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

  async function currentQuotation(inquiryId: string) {
    return getPrisma()!.commercialQuotation.findFirstOrThrow({
      where: { inquiryId, isCurrent: true },
      orderBy: { versionNo: 'desc' },
      include: { lines: true },
    });
  }

  /** Forces the given alarm codes directly onto every line of the quotation's current version (simulating a costing/pricing result without needing exotic master-data edge cases). */
  async function setAlarmCodes(inquiryId: string, codes: string[]) {
    const prisma = getPrisma()!;
    const q = await currentQuotation(inquiryId);
    for (const line of q.lines) {
      await prisma.commercialQuotationLine.update({ where: { id: line.id }, data: { alarmCodes: codes } });
    }
  }

  const notReady = (pattern: RegExp) => (err: Error & { code?: string }) => {
    assert.equal(err.code, 'QUOTATION_NOT_READY');
    assert.match(err.message, pattern);
    return true;
  };

  it('a zero-material-cost line is refused at Issue even after an Admin approves it', async () => {
    const inquiryId = await pricedQuotation('ZEROCOST');
    await setAlarmCodes(inquiryId, ['ZERO_MATERIAL_COST']);
    await approveV2Quotation(inquiryId, people.admin);
    await assert.rejects(issueV2Quotation(inquiryId, people.rep), notReady(/Material cost is zero/));
    assert.equal((await currentQuotation(inquiryId)).issuedAt, null);
  });

  it('a zero-selling-price line is refused at Issue, no override', async () => {
    const inquiryId = await pricedQuotation('ZEROPRICE');
    await setAlarmCodes(inquiryId, ['ZERO_SELLING_PRICE']);
    await approveV2Quotation(inquiryId, people.admin);
    await assert.rejects(issueV2Quotation(inquiryId, people.rep), notReady(/Selling price is zero/));
  });

  it('an approval-required alarm cannot be approved without a reason of at least 10 characters', async () => {
    const inquiryId = await pricedQuotation('SHORTREASON');
    await setAlarmCodes(inquiryId, ['FX_NOT_CONFIGURED']);
    await assert.rejects(approveV2Quotation(inquiryId, people.managerLocal, {}), (err: Error & { code?: string }) => {
      assert.equal(err.code, 'BUSINESS_RULE_REQUIRED');
      assert.match(err.message, /reason of at least 10 characters/);
      return true;
    });
    await assert.rejects(
      approveV2Quotation(inquiryId, people.managerLocal, { alarmApprovalReason: 'too short' }),
      /reason of at least 10 characters/
    );
    assert.equal((await currentQuotation(inquiryId)).quotationApprovedAt, null, 'never approved without a real reason');
  });

  it('an approval-required alarm with no approval at all is refused at Issue (never approved)', async () => {
    const inquiryId = await pricedQuotation('NOAPPROVAL');
    await setAlarmCodes(inquiryId, ['FX_NOT_CONFIGURED']);
    await assert.rejects(issueV2Quotation(inquiryId, people.rep), (err: Error & { code?: string }) => {
      assert.equal(err.code, 'BUSINESS_RULE_REQUIRED');
      assert.match(err.message, /must be approved before issue/);
      return true;
    });
  });

  it('the region Sales manager approves an approval-required alarm with a reason, then Issue succeeds', async () => {
    const inquiryId = await pricedQuotation('REGIONMGR');
    await setAlarmCodes(inquiryId, ['FX_NOT_CONFIGURED']);
    const approved = await approveV2Quotation(inquiryId, people.managerLocal, { alarmApprovalReason: 'Exchange rate confirmed manually with Treasury.' });
    assert.ok(approved.quotationApprovedAt);
    assert.equal(approved.pricingAlarmApprovalReason, 'Exchange rate confirmed manually with Treasury.');
    const issued = await issueV2Quotation(inquiryId, people.rep);
    assert.ok(issued.issuedAt);
  });

  it('an Admin approves an approval-required alarm with a reason, then Issue succeeds', async () => {
    const inquiryId = await pricedQuotation('ADMINAPPROVE');
    await setAlarmCodes(inquiryId, ['LME_NOT_PUBLISHED']);
    const approved = await approveV2Quotation(inquiryId, people.admin, { alarmApprovalReason: 'LME publication confirmed by phone.' });
    assert.ok(approved.quotationApprovedAt);
    const issued = await issueV2Quotation(inquiryId, people.rep);
    assert.ok(issued.issuedAt);
  });

  it('the Sales rep who owns and priced it cannot approve, alarm reason or not', async () => {
    const inquiryId = await pricedQuotation('SELFAPPROVE');
    await setAlarmCodes(inquiryId, ['FX_NOT_CONFIGURED']);
    await assert.rejects(
      approveV2Quotation(inquiryId, people.rep, { alarmApprovalReason: 'I confirmed the rate myself.' }),
      /You own this quotation/
    );
    assert.equal((await currentQuotation(inquiryId)).quotationApprovedAt, null);
  });

  it('a Sales manager of a different region cannot approve it', async () => {
    const inquiryId = await pricedQuotation('OTHERREGION');
    await setAlarmCodes(inquiryId, ['FX_NOT_CONFIGURED']);
    await assert.rejects(
      approveV2Quotation(inquiryId, people.managerEurope, { alarmApprovalReason: 'Approved from the wrong region.' }),
      /Sales manager/
    );
    assert.equal((await currentQuotation(inquiryId)).quotationApprovedAt, null);
  });

  it('a changed alarm set after approval is caught at Issue, on the row the transaction locks', async () => {
    const inquiryId = await pricedQuotation('CHANGEDALARM');
    await setAlarmCodes(inquiryId, ['FX_NOT_CONFIGURED']);
    const approved = await approveV2Quotation(inquiryId, people.managerLocal, { alarmApprovalReason: 'Exchange rate confirmed manually.' });
    assert.ok(approved.quotationApprovedAt);
    // A re-cost (simulated here directly) moves the line to a different approval-required alarm: the stored
    // approval, matched line by line, no longer covers it — Issue must refuse again, not silently reuse it.
    await setAlarmCodes(inquiryId, ['LME_NOT_PUBLISHED']);
    await assert.rejects(issueV2Quotation(inquiryId, people.rep), notReady(/alarms that need approval/));
    assert.equal((await currentQuotation(inquiryId)).issuedAt, null);
    // Approving the new alarm set lets Issue through.
    await approveV2Quotation(inquiryId, people.managerLocal, { alarmApprovalReason: 'LME publication re-confirmed.' });
    const issued = await issueV2Quotation(inquiryId, people.rep);
    assert.ok(issued.issuedAt);
  });

  it('an alarm cleared by a re-cost (no alarms at all) issues with no approval needed', async () => {
    const inquiryId = await pricedQuotation('CLEAREDALARM');
    await setAlarmCodes(inquiryId, ['FX_NOT_CONFIGURED']);
    await approveV2Quotation(inquiryId, people.managerLocal, { alarmApprovalReason: 'Exchange rate confirmed manually.' });
    await setAlarmCodes(inquiryId, []);
    const issued = await issueV2Quotation(inquiryId, people.rep);
    assert.ok(issued.issuedAt);
  });
});
