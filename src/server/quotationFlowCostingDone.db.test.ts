import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction, QuotationFlowError } from './quotationFlowService';
import { getV2DrumPlanHandoff } from './v2DrumPlanRepository';
import { approveV2Quotation, createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing } from './v2QuotationRepository';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Costing done on the Technical Office path builds, for every cable, the V2 cutting-length plan and a CONFIRMED
 * drum plan from the engineer's Cutting & Drums. It refuses (409, naming the line and why) when a cable cannot be
 * costed, writes nothing then, and a second press supersedes the first cleanly.
 */
describe('Costing done builds the V2 plans from the Technical Office work', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CD${Date.now().toString(36)}`;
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

  async function refusal(inquiryId: string): Promise<QuotationFlowError> {
    const err = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing).then(
      () => null,
      (e: unknown) => e
    );
    assert.ok(err instanceof QuotationFlowError, `expected a refusal, got ${String(err)}`);
    assert.equal(err.code, 'INVALID_STATE');
    return err;
  }

  async function nothingWritten(inquiryId: string) {
    const prisma = getPrisma()!;
    const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId }, select: { id: true, v2CurrentSnapshotId: true, v2CurrentCuttingPlanId: true, v2CurrentDrumPlanId: true } });
    for (const line of lines) {
      assert.equal(line.v2CurrentSnapshotId, null);
      assert.equal(line.v2CurrentCuttingPlanId, null);
      assert.equal(line.v2CurrentDrumPlanId, null);
    }
    const ids = lines.map((l) => l.id);
    assert.equal(await prisma.v2ConfigurationSnapshot.count({ where: { inquiryLineId: { in: ids } } }), 0);
    assert.equal(await prisma.v2CuttingLengthPlan.count({ where: { inquiryLineId: { in: ids } } }), 0);
    assert.equal(await prisma.v2DrumPlan.count({ where: { inquiryLineId: { in: ids } } }), 0);
    assert.equal(await prisma.costingCalculation.count({ where: { inquiryLineId: { in: ids } } }), 0);
    assert.equal(await prisma.costingRun.count({ where: { inquiryLineId: { in: ids } } }), 0);
    const flow = await prisma.quotationFlow.findUnique({ where: { inquiryId } });
    assert.equal(flow?.stage, 'COSTING', 'the quotation stays with Costing');
  }

  async function currentCalculation(inquiryLineId: string) {
    return getPrisma()!.costingCalculation.findFirstOrThrow({
      where: { inquiryLineId, workflowChannel: 'V2_CONFIGURATION' },
      orderBy: { createdAt: 'desc' },
    });
  }

  it('builds a cutting plan per cutting length and one CONFIRMED drum plan per cable', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'OK',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        {
          materialNumber: m.material,
          drums: [
            { drumCode: m.drums.small, noOfDrums: 2, cuttingLengthM: 400 },
            { drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 900 },
          ],
          tolerancePercent: 2,
        },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');

    const prisma = getPrisma()!;
    const [one, two] = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    for (const line of [one, two]) {
      assert.ok(line.v2CurrentSnapshotId && line.v2CurrentCuttingPlanId && line.v2CurrentDrumPlanId, `line ${line.lineNumber} points at its plans`);
      const drum = await prisma.v2DrumPlan.findUniqueOrThrow({ where: { id: line.v2CurrentDrumPlanId! }, include: { lines: true } });
      assert.equal(drum.lifecycleStatus, 'CONFIRMED');
      assert.notEqual(drum.validationStatus, 'ERROR');
      assert.equal(drum.cuttingLengthPlanId, line.v2CurrentCuttingPlanId);
      // The handoff V2 costing and Issue read is available.
      const handoff = await getV2DrumPlanHandoff(line.inquiryId, line.id, drum.id, people.sales);
      assert.equal(handoff.lifecycleStatus, 'CONFIRMED');
      assert.equal(handoff.cableMaterialNumber, m.material);
    }
    const drumOne = await prisma.v2DrumPlan.findUniqueOrThrow({ where: { id: one.v2CurrentDrumPlanId! }, include: { lines: true } });
    assert.equal(Number(drumOne.totalPlannedLengthM), 1000);
    assert.equal(drumOne.drumCount, 1);

    // Two cutting lengths on line 2: two requirements and cutting plans (longest first), one drum plan with both.
    const requirements = await prisma.v2CuttingLengthRequirement.findMany({ where: { inquiryLineId: two.id }, orderBy: { sequenceNo: 'asc' } });
    assert.deepEqual(requirements.map((r) => [Number(r.nominalLengthM), r.requestedDrumCount, r.status]), [[900, 1, 'ACTIVE'], [400, 2, 'ACTIVE']]);
    assert.deepEqual(requirements.map((r) => [Number(r.positiveTolerancePercent), Number(r.minLengthM), Number(r.maxLengthM)]), [[2, 882, 918], [2, 392, 408]]);
    const cutting = await prisma.v2CuttingLengthPlan.findMany({ where: { inquiryLineId: two.id }, orderBy: { versionNo: 'asc' } });
    assert.equal(cutting.length, 2);
    assert.equal(two.v2CurrentCuttingPlanId, cutting[0].id);
    const drumTwo = await prisma.v2DrumPlan.findUniqueOrThrow({ where: { id: two.v2CurrentDrumPlanId! }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
    assert.equal(Number(drumTwo.totalPlannedLengthM), 1700);
    assert.equal(drumTwo.drumCount, 3);
    assert.deepEqual(
      drumTwo.lines.map((l) => [l.drumCode, l.numberOfDrums, Number(l.cuttingLengthM), l.cuttingLengthRequirementId]),
      [
        [m.drums.large, 1, 900, requirements[0].id],
        [m.drums.small, 2, 400, requirements[1].id],
      ]
    );
    for (const r of requirements) {
      assert.equal(r.currentDrumPlanId, drumTwo.id);
      assert.ok(cutting.some((c) => c.id === r.currentCuttingPlanId));
    }

    // Each cable has a LOCKED V2 costing calculation pinned to its plans and a current costing run with a real cost.
    for (const line of [one, two]) {
      const calc = await currentCalculation(line.id);
      assert.equal(calc.status, 'LOCKED');
      assert.equal(calc.drumPlanId, line.v2CurrentDrumPlanId);
      assert.equal(calc.cuttingLengthPlanId, line.v2CurrentCuttingPlanId);
      assert.equal(calc.configurationSnapshotId, line.v2CurrentSnapshotId);
      assert.equal(line.costingCalculationId, calc.id);
      const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
      assert.equal(run.isCurrent, true);
      assert.equal(run.drumPlanId, line.v2CurrentDrumPlanId);
      assert.ok(Number(run.materialCost) > 0, `line ${line.lineNumber} material cost ${run.materialCost}`);
    }
    // Twice the metres, about twice the material: the cost follows the drum plan the engineer chose.
    const costOne = Number((await prisma.costingRun.findUniqueOrThrow({ where: { id: one.costingRunId! } })).materialCost);
    const costTwo = Number((await prisma.costingRun.findUniqueOrThrow({ where: { id: two.costingRunId! } })).materialCost);
    assert.ok(costTwo > costOne * 1.5 && costTwo < costOne * 1.9, `1000 m ${costOne}, 1700 m ${costTwo}`);

    // Sales: Create draft, Price, Approve pricing and Issue all go through.
    await createV2QuotationDraft(inquiryId, people.sales, {});
    const priced = await persistV2QuotationPricing(inquiryId, people.sales, {});
    assert.ok(Number(priced.sellingPrice) > 0);
    const approved = await approveV2Quotation(inquiryId, people.sales);
    assert.ok(approved.quotationApprovedAt);
    const issued = await issueV2Quotation(inquiryId, people.sales);
    assert.ok(issued.issuedAt);
    assert.equal((await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).status, 'QUOTED');
  });

  it('a second press supersedes the first: one current CONFIRMED drum plan, new versions', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'TWICE',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const prisma = getPrisma()!;
    const first = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    // Sales sends it back through the Technical Office and Costing presses Costing done again.
    await prisma.quotationFlow.update({ where: { inquiryId }, data: { stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null } });
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const second = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });

    assert.equal(second.v2CurrentSnapshotId, first.v2CurrentSnapshotId, 'an unchanged cable keeps its configuration snapshot');
    assert.notEqual(second.v2CurrentCuttingPlanId, first.v2CurrentCuttingPlanId);
    assert.notEqual(second.v2CurrentDrumPlanId, first.v2CurrentDrumPlanId);
    const drums = await prisma.v2DrumPlan.findMany({ where: { inquiryLineId: lineIds[0] }, orderBy: { versionNo: 'asc' } });
    assert.deepEqual(drums.map((d) => [d.versionNo, d.lifecycleStatus]), [[1, 'SUPERSEDED'], [2, 'CONFIRMED']]);
    assert.equal(drums[1].id, second.v2CurrentDrumPlanId);
    const cutting = await prisma.v2CuttingLengthPlan.findMany({ where: { inquiryLineId: lineIds[0] }, orderBy: { versionNo: 'asc' } });
    assert.deepEqual(cutting.map((c) => c.versionNo), [1, 2]);
    const requirements = await prisma.v2CuttingLengthRequirement.findMany({ where: { inquiryLineId: lineIds[0] } });
    assert.equal(requirements.length, 1);
    assert.equal(requirements[0].versionNo, 2);
    assert.equal(requirements[0].currentCuttingPlanId, second.v2CurrentCuttingPlanId);
    assert.equal(requirements[0].currentDrumPlanId, second.v2CurrentDrumPlanId);

    // A new LOCKED calculation on the new plans; the first stays as it was; one current costing run.
    const calcs = await prisma.costingCalculation.findMany({ where: { inquiryLineId: lineIds[0] }, orderBy: { createdAt: 'asc' } });
    assert.equal(calcs.length, 2);
    assert.deepEqual(calcs.map((c) => [c.status, c.drumPlanId]), [['LOCKED', first.v2CurrentDrumPlanId], ['LOCKED', second.v2CurrentDrumPlanId]]);
    assert.equal(second.costingCalculationId, calcs[1].id);
    const runs = await prisma.costingRun.findMany({ where: { inquiryLineId: lineIds[0] } });
    assert.equal(runs.length, 2);
    assert.deepEqual(runs.filter((r) => r.isCurrent).map((r) => r.id), [second.costingRunId]);
  });

  it('refuses a cable whose BOM has a raw material without an approved price, and writes nothing', async () => {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'NOPRICE',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.unpricedMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    const err = await refusal(inquiryId);
    assert.deepEqual((err.details as { lines: Array<{ lineNumber: number }> }).lines.map((l) => l.lineNumber), [2]);
    assert.match(err.message, new RegExp(`Line 2: .*RM-NOPRICE-${stamp.toUpperCase()}`));
    await nothingWritten(inquiryId);
  });

  it('refuses, naming each line and why, and writes nothing', async () => {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'REFUSE',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.noBomMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.unapprovedMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.material, drums: null },
        { materialNumber: m.material, drums: [{ drumCode: 'NO-SUCH-DRUM', noOfDrums: 1, cuttingLengthM: 1000 }] },
        // 1 km of this cable does not fit on the 1400 drum.
        { materialNumber: m.material, drums: [{ drumCode: m.drums.small, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: `${m.material}-MISSING`, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        // Longer than the cable can be made in one run.
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 3000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    // Release took the cable as approved; the Cable Master changed before Costing done.
    await getPrisma()!.cableMaster.update({ where: { materialNumber: m.unapprovedMaterial }, data: { approvalStatus: 'DRAFT' } });
    const err = await refusal(inquiryId);
    const lines = (err.details as { lines: Array<{ lineNumber: number; reason: string }> }).lines;
    assert.deepEqual(lines.map((l) => l.lineNumber), [2, 3, 4, 5, 6, 7, 8]);
    assert.match(err.message, /^Costing done was not saved/);
    assert.match(err.message, /Line 2: cable .* has no BOM/);
    assert.match(err.message, /Line 3: cable .* is not approved \(DRAFT\)/);
    assert.match(err.message, /Line 4: the Technical Office saved no drums/);
    assert.match(err.message, /Line 5: the drums do not hold the cable: Drum code NO-SUCH-DRUM is not in Drum Master/);
    assert.match(err.message, /Line 6: the drums do not hold the cable: Maximum usable length is \d+ m/);
    assert.match(err.message, /Line 7: cable .* is not in the Cable Master/);
    assert.match(err.message, /Line 8: cutting length 3000 m is not valid: Nominal length 3000 m exceeds maximum continuous run/);
    assert.doesNotMatch(err.message, /Line 1:/);
    await nothingWritten(inquiryId);
  });

  it('refuses a half-filled drum line and a line without a cable', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'HALF',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: null, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    await getPrisma()!.commercialInquiryLine.update({
      where: { id: lineIds[0] },
      data: { drumSchedule: { rows: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: null }], source: 'MANUAL' } },
    });
    const err = await refusal(inquiryId);
    assert.match(err.message, /Line 1: Cutting & Drums: drum line 1 \(.*\) has no cutting length/);
    assert.match(err.message, /Line 2: the Technical Office has not chosen a cable/);
    await nothingWritten(inquiryId);
  });

  it('only Costing presses it', async () => {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'ROLE',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.sales), /Only Costing/);
    await nothingWritten(inquiryId);
  });

  it('a Version A quotation (not the V2 configuration channel) finishes Costing as before, nothing built', async () => {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'VA',
      [{ materialNumber: m.material, drums: null }],
      { sales: people.sales, engineer: people.engineer },
      { versionA: true }
    );
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    const prisma = getPrisma()!;
    assert.equal(await prisma.v2DrumPlan.count({ where: { inquiryLine: { inquiryId } } }), 0);
  });

  it('VIP quotations stay off the path', async () => {
    const prisma = getPrisma()!;
    const vip = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-VIP`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: `INQ-${stamp}-VIP`,
        createdBy: people.sales.name,
        commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'SYSTEM_DEFAULT' },
        lines: { create: [{ lineNumber: 1, materialNumber: masters!.material, cableDescription: 'VIP', requestedLengthMeters: 1000 }] },
      },
    });
    await assert.rejects(runQuotationFlowAction(vip.id, { action: 'costing_complete' }, people.costing), (e: unknown) => e instanceof QuotationFlowError && e.code === 'INVALID_STATE');
    assert.equal(await prisma.v2DrumPlan.count({ where: { inquiryLine: { inquiryId: vip.id } } }), 0);
  });
});
