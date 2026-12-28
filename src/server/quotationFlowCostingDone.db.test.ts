import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { Prisma } from '@prisma/client';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction, QuotationFlowError } from './quotationFlowService';
import { getV2DrumPlanHandoff } from './v2DrumPlanRepository';
import { calculateV2CostingRun, previewV2CostingRun } from './v2CostingRunRepository';
import { loadActiveDrums } from './v2DrumPlanRepository';
import { optimizeDrumPlan, toDrumGeometry } from '../domain/drumOptimizationService';
import { calculateDrumCapacity } from '../domain/drumCapacityCalculator';
import {
  approveV2Quotation,
  buildCurrentCommercialOfferDocument,
  createV2QuotationDraft,
  issueV2Quotation,
  persistV2QuotationPricing,
} from './v2QuotationRepository';
import { CostingDoneChangedError, costingDoneMetadataPatch, prepareCostingDone, type PreparedCostingDone } from './quotationFlowCostingDone';
import { costingDoneRefusalMessage } from '../domain/costingDonePlan';
import { selectEligibleConfirmedDrumPlans } from '../domain/containerStudyEntireInquiryAggregation';
import { FLOW_LOCK_META_KEY } from '../domain/quotationFlow';
import { portalLifecycleFromInquiry, portalLifecycleLabel } from '../domain/inquiryPortalLifecycle';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteTestInquiries, drumSchedule, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters, deleteSalesTeams, joinSalesTeam } from './costingDoneTestFixture';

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
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    // A Sales manager approves the pricing; the owner may not (owner decision 18 Dec).
    people.salesManager = await testPerson(stamp, 'salesmgr', 'SALES_MANAGER');
    // B4: the approving Sales manager is a Sales manager of the quotation's region (Local).
    await joinSalesTeam(stamp, people.salesManager, 'LOCAL');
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
    // 1.7 times the metres, about 1.7 times the raw material: the cost follows the drum plan the engineer chose.
    const rawMaterialOf = async (runId: string) =>
      (await prisma.costingLine.findMany({ where: { costingRunId: runId } })).reduce((n, l) => n + Number(l.lineCost), 0);
    const costOne = await rawMaterialOf(one.costingRunId!);
    const costTwo = await rawMaterialOf(two.costingRunId!);
    assert.ok(costTwo > costOne * 1.6 && costTwo < costOne * 1.8, `1000 m ${costOne}, 1700 m ${costTwo}`);

    // Sales: Create draft, Price, Approve pricing and Issue all go through.
    await createV2QuotationDraft(inquiryId, people.sales, {});
    const priced = await persistV2QuotationPricing(inquiryId, people.sales, {});
    assert.ok(Number(priced.sellingPrice) > 0);
    const approved = await approveV2Quotation(inquiryId, people.salesManager);
    assert.ok(approved.quotationApprovedAt);
    // Sales opens the quotation, so the customer's side of it starts as "Draft".
    const opened = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: { ...(opened.commercialMetadata as Prisma.JsonObject), portalLifecycle: 'OPEN' } } });
    const issued = await issueV2Quotation(inquiryId, people.sales);
    assert.ok(issued.issuedAt);
    const sent = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    assert.equal(sent.status, 'QUOTED');
    assert.equal(portalLifecycleLabel(portalLifecycleFromInquiry(sent)), 'Submitted', 'an issued offer never reads "Draft" to the customer');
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

  it('costs the metres, not the drums: 2 x 400 m saved by the engineer costs as 1 x 800 m; Price and the offer follow', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'METRES',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 2, cuttingLengthM: 400 }] },
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 800 }] },
      ],
      { sales: people.sales, engineer: people.engineer },
      { engineerSavesDrums: true }
    );
    const prisma = getPrisma()!;
    // Cutting & Drums saved through the Technical Office page: the line's quantity is its drum count.
    const saved = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    assert.deepEqual(saved.map((l) => Number(l.requestedQuantity)), [2, 1]);
    assert.deepEqual(saved.map((l) => Number(l.requestedLengthMeters)), [800, 800]);

    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const [two, one] = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    const runOf = (line: typeof two) => prisma.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! }, include: { costingLines: true } });
    const [runTwo, runOne] = [await runOf(two), await runOf(one)];
    for (const run of [runTwo, runOne]) {
      assert.equal(Number(run.quantity), 1, 'the drum plan total is costed once');
      assert.equal(Number(run.lengthMeters), 800);
    }
    // The same 800 m of cable: the same raw material cost, whatever the number of drums.
    const rawMaterial = (run: typeof runTwo) => run.costingLines.reduce((n, l) => n + Number(l.lineCost), 0);
    assert.ok(rawMaterial(runOne) > 0);
    assert.ok(Math.abs(rawMaterial(runTwo) - rawMaterial(runOne)) < 0.01, `2 x 400 m ${rawMaterial(runTwo)}, 1 x 800 m ${rawMaterial(runOne)}`);
    // The material cost differs only by the packing of the second drum (USD 260 each).
    const diff = Number(runTwo.materialCost) - Number(runOne.materialCost);
    assert.ok(Math.abs(diff - 260) < 0.05, `material cost 2 drums ${runTwo.materialCost}, 1 drum ${runOne.materialCost}`);

    // Sales: Price on the locked costing; the price per km is over the 0.8 km, not 0.8 km per drum.
    await createV2QuotationDraft(inquiryId, people.sales, {});
    const priced = await persistV2QuotationPricing(inquiryId, people.sales, {});
    const lines = [...priced.lines].sort((a, b) => a.lineNumber - b.lineNumber);
    let total = 0;
    for (const [i, run] of [runTwo, runOne].entries()) {
      const snap = lines[i].pricingSnapshot!;
      assert.equal(Number(snap.materialCost), Number(run.materialCost));
      const final = Number(snap.finalSellingPrice);
      assert.ok(final > Number(run.materialCost));
      assert.ok(Math.abs(Number(snap.unitSellingPrice) - final / 0.8) < 0.02, `line ${i + 1}: unit ${snap.unitSellingPrice}, total ${final}`);
      assert.equal(Number(lines[i].drumQuantity), [2, 1][i], 'the quotation line keeps the drum count the inquiry line has');
      assert.equal(Number(lines[i].quantity), 0.8, 'its quantity is the km');
      total += final;
    }
    // Same margin on both lines.
    const ratio = (i: number) => Number(lines[i].pricingSnapshot!.finalSellingPrice) / Number(lines[i].pricingSnapshot!.materialCost);
    assert.ok(Math.abs(ratio(0) - ratio(1)) < 1e-4);
    assert.ok(Math.abs(Number(priced.sellingPrice) - total) < 0.01);

    await approveV2Quotation(inquiryId, people.salesManager);
    const issued = await issueV2Quotation(inquiryId, people.sales);
    assert.ok(issued.issuedAt);
    const offer = await buildCurrentCommercialOfferDocument(issued.id, people.sales);
    const offerLines = [...offer.lines].sort((a, b) => a.lineNumber - b.lineNumber);
    for (const [i, line] of offerLines.entries()) {
      assert.equal(line.moqKm, 0.8, `offer line ${i + 1} quantity in km`);
      assert.ok(Math.abs(Number(line.lineTotal) - Number(lines[i].pricingSnapshot!.finalSellingPrice)) < 0.01);
      assert.ok(Math.abs(Number(line.unitSellingPrice) - Number(line.lineTotal) / 0.8) < 0.02);
    }
    assert.match(offerLines[0].itemDescription, /2 Drums x 400 m/);
    assert.ok(Math.abs(Number(offer.productsTotal) - total) < 0.01);
  });

  it('V2 costing preview and calculate on the path cost the drum plan once, as Costing done, on and off the path', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'PREVIEW',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 2, cuttingLengthM: 400 }] }],
      { sales: people.sales, engineer: people.engineer },
      { engineerSavesDrums: true }
    );
    const prisma = getPrisma()!;
    const [lineId] = lineIds;
    assert.equal(Number((await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId } })).requestedQuantity), 2, 'the line quantity is the drum count');
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId } });
    const locked = await prisma.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    const lockedCost = Number(locked.materialCost);
    assert.ok(lockedCost > 0);

    // Costing's preview on the path: the drum plan total once, the locked Costing done cost.
    const preview = await previewV2CostingRun(inquiryId, lineId, people.costing);
    assert.equal(preview.status, 'READY', preview.blockingReasons.join('; '));
    assert.ok(Math.abs(preview.materialCost - lockedCost) < 0.01, `preview ${preview.materialCost}, Costing done ${lockedCost}`);

    // An admin Calculate after Costing done makes a run current at the same cost, not once per drum.
    const calculated = await calculateV2CostingRun(inquiryId, lineId, people.admin);
    assert.equal(calculated.status, 'READY', calculated.blockingReasons.join('; '));
    assert.ok(Math.abs(calculated.materialCost - lockedCost) < 0.01, `calculate ${calculated.materialCost}, Costing done ${lockedCost}`);
    const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: calculated.costingRunId! } });
    assert.equal(Number(run.quantity), 1);
    assert.equal(Number(run.lengthMeters), 800);

    // A standard V2 version (never on the Technical Office path) costs the plan's metres once too.
    const inquiry = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    const meta = { ...(inquiry.commercialMetadata as Record<string, unknown>) };
    delete meta[FLOW_LOCK_META_KEY];
    await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: meta as object } });
    const standard = await previewV2CostingRun(inquiryId, lineId, people.costing);
    assert.equal(standard.status, 'READY', standard.blockingReasons.join('; '));
    assert.ok(Math.abs(standard.materialCost - lockedCost) < 0.01, `standard V2 ${standard.materialCost}, Costing done ${lockedCost}`);

    // A lock left by a Costing question on a version never sent to the Technical Office keeps the same.
    const sentLock = (inquiry.commercialMetadata as Record<string, Record<string, unknown>>)[FLOW_LOCK_META_KEY];
    await prisma.commercialInquiry.update({
      where: { id: inquiryId },
      data: { commercialMetadata: { ...meta, [FLOW_LOCK_META_KEY]: { ...sentLock, stage: 'COSTING_QUESTION', toStatus: 'NOT_SENT', sentOnce: false } } as object },
    });
    const questionOnly = await previewV2CostingRun(inquiryId, lineId, people.costing);
    assert.equal(questionOnly.status, 'READY', questionOnly.blockingReasons.join('; '));
    assert.ok(Math.abs(questionOnly.materialCost - standard.materialCost) < 0.01, `Costing question only ${questionOnly.materialCost}, standard V2 ${standard.materialCost}`);
  });

  it('Sales cannot make, price, approve or issue the offer before Costing done', async () => {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'EARLY',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    // Released, with Costing: no offer yet.
    await assert.rejects(createV2QuotationDraft(inquiryId, people.sales, {}), /Costing has not finished/);

    // A later round: an offer made, priced and approved after the first Costing done, then the quotation is back
    // with Costing (released again). Price, Approve and Issue wait for the new Costing done.
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(inquiryId, people.sales, {});
    await persistV2QuotationPricing(inquiryId, people.sales, {});
    await approveV2Quotation(inquiryId, people.salesManager);
    const prisma = getPrisma()!;
    await prisma.quotationFlow.update({ where: { inquiryId }, data: { stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null } });
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    const meta = row.commercialMetadata as Record<string, Record<string, unknown>>;
    await prisma.commercialInquiry.update({
      where: { id: inquiryId },
      data: { commercialMetadata: { ...meta, [FLOW_LOCK_META_KEY]: { ...meta[FLOW_LOCK_META_KEY], stage: 'COSTING' } } },
    });
    await assert.rejects(issueV2Quotation(inquiryId, people.sales), /Costing has not finished/);
    await assert.rejects(persistV2QuotationPricing(inquiryId, people.sales, {}), /Costing has not finished/);
    await assert.rejects(approveV2Quotation(inquiryId, people.salesManager), /Costing has not finished/);
    assert.equal((await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).status, row.status, 'nothing moved');
    assert.equal(await prisma.commercialQuotation.count({ where: { inquiryId, issuedAt: { not: null } } }), 0);

    // Costing done again: Sales prices and issues.
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await persistV2QuotationPricing(inquiryId, people.sales, {});
    await approveV2Quotation(inquiryId, people.salesManager);
    assert.ok((await issueV2Quotation(inquiryId, people.sales)).issuedAt);
  });

  /** The Container Study's eligibility on the line's real rows, read the way its capture reads them. */
  async function containerStudyEligibility(inquiryId: string) {
    const prisma = getPrisma()!;
    const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId }, orderBy: { lineNumber: 'asc' } });
    const requirements = await prisma.v2CuttingLengthRequirement.findMany({ where: { inquiryLineId: { in: lines.map((l) => l.id) } }, orderBy: { sequenceNo: 'asc' } });
    const planIds = [...new Set(requirements.map((r) => r.currentDrumPlanId).filter((id): id is string => Boolean(id)))];
    const plans = await prisma.v2DrumPlan.findMany({ where: { id: { in: planIds } }, select: { id: true, lifecycleStatus: true } });
    const status = new Map(plans.map((p) => [p.id, p.lifecycleStatus]));
    const line = new Map(lines.map((l) => [l.id, l]));
    return selectEligibleConfirmedDrumPlans({
      deliveryAllocationMode: 'ENTIRE_INQUIRY',
      inquiryId,
      lines: lines.map((l) => ({ lineId: l.id, lineNumber: l.lineNumber, inquiryId, currentDrumPlanId: l.v2CurrentDrumPlanId, currentDrumPlanStatus: l.v2CurrentDrumPlanId ? status.get(l.v2CurrentDrumPlanId) ?? null : null })),
      requirements: requirements.map((r) => ({
        lineId: r.inquiryLineId,
        lineNumber: line.get(r.inquiryLineId)!.lineNumber,
        inquiryId,
        requirementId: r.id,
        sequenceNo: r.sequenceNo,
        currentDrumPlanId: r.currentDrumPlanId,
        currentDrumPlanStatus: r.currentDrumPlanId ? status.get(r.currentDrumPlanId) ?? null : null,
      })),
    });
  }

  it('the tolerance band is + only around the length: +1/-5 % on a drum that holds 444 m but not 462 m', async () => {
    const m = masters!;
    // The small drum holds about 450 m of this cable: 440 m + 1 % (444.4 m) fits; 440 m + 5 % (462 m) would not.
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'TOL',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.small, noOfDrums: 1, cuttingLengthM: 440 }], tolerancePercent: 1, negativeTolerancePercent: 5 }],
      { sales: people.sales, engineer: people.engineer },
      { engineerSavesDrums: true }
    );
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    const prisma = getPrisma()!;
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const cutting = await prisma.v2CuttingLengthPlan.findUniqueOrThrow({ where: { id: line.v2CurrentCuttingPlanId! } });
    assert.equal(Number(cutting.tolerancePercent), 1, 'the plan tolerance is the + side');
    assert.deepEqual([Number(cutting.positiveTolerancePercent), Number(cutting.negativeTolerancePercent)], [1, 5]);
    const [requirement] = await prisma.v2CuttingLengthRequirement.findMany({ where: { inquiryLineId: lineIds[0] } });
    assert.deepEqual(
      [Number(requirement.positiveTolerancePercent), Number(requirement.negativeTolerancePercent), Number(requirement.minLengthM)],
      [1, 5, 418]
    );
    assert.ok(Math.abs(Number(requirement.maxLengthM) - 444.4) < 0.001, `max ${requirement.maxLengthM}`);
    const drum = await prisma.v2DrumPlan.findUniqueOrThrow({ where: { id: line.v2CurrentDrumPlanId! } });
    assert.equal(drum.lifecycleStatus, 'CONFIRMED');
    assert.notEqual(drum.validationStatus, 'ERROR');
  });

  it('the automatic drum choice with the line + tolerance passes Costing done where tolerance 0 fills the largest drum to capacity', async () => {
    const m = masters!;
    // The drums the Technical Office chooses from: the largest one holds L m of this cable (the fixture's cable,
    // 36 mm and 3400 kg/km, as Costing done reads it from the Cable Master). L m with +1 % needs more than that.
    const drums = (await loadActiveDrums()).filter((d) => d.drumCode === m.drums.small || d.drumCode === m.drums.large);
    assert.equal(drums.length, 2);
    const cable = { cableDiameterMm: 36, approxWeightKgKm: 3400 };
    const large = drums.find((d) => d.drumCode === m.drums.large)!;
    const usable = calculateDrumCapacity(toDrumGeometry(large), cable).maximumUsableLengthMeters!;
    const lengthM = Math.floor(usable);
    assert.ok(lengthM > 0 && drums.every((d) => (calculateDrumCapacity(toDrumGeometry(d), cable).maximumUsableLengthMeters ?? 0) < lengthM * 1.01));
    const rowsOf = (plan: ReturnType<typeof optimizeDrumPlan>) =>
      plan.lines.map((l) => ({ drumCode: l.drumCode, noOfDrums: l.numberOfDrums, cuttingLengthM: l.cuttingLengthM }));

    // Tolerance 0 (the old automatic choice): one large drum filled to its capacity; Costing done refuses it.
    const atZero = optimizeDrumPlan({ drums, cable, totalOrderLengthM: lengthM, cableTolerancePercent: 0 });
    assert.ok(atZero.isValid);
    assert.deepEqual(rowsOf(atZero), [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: lengthM }]);
    const refused = await quotationWithCosting(stamp, 'AUTO0', [{ materialNumber: m.material, drums: rowsOf(atZero), tolerancePercent: 1 }], { sales: people.sales, engineer: people.engineer }, { engineerSavesDrums: true });
    assert.match((await refusal(refused.inquiryId)).message, /Line 1: the drums do not hold the cable/);

    // The line's + tolerance (what the Technical Office popup now sends): the server optimizer splits the length
    // so no drum holds more than its capacity allows with +1 %, and Costing done passes.
    const atLine = optimizeDrumPlan({ drums, cable, totalOrderLengthM: lengthM, cableTolerancePercent: 1 });
    assert.ok(atLine.isValid, atLine.blockingReasons.join('; '));
    const rows = rowsOf(atLine);
    assert.ok(rows.length > 1 || rows[0].noOfDrums > 1, `split: ${JSON.stringify(rows)}`);
    assert.equal(rows.reduce((n, r) => n + r.noOfDrums * r.cuttingLengthM, 0), lengthM);
    const passed = await quotationWithCosting(stamp, 'AUTO1', [{ materialNumber: m.material, drums: rows, tolerancePercent: 1 }], { sales: people.sales, engineer: people.engineer }, { engineerSavesDrums: true });
    const done = await runQuotationFlowAction(passed.inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
  });

  it('a later round with fewer cutting lengths deletes the retired requirement and keeps every link whole', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'FEWER',
      [
        {
          materialNumber: m.material,
          drums: [
            { drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 900 },
            { drumCode: m.drums.small, noOfDrums: 2, cuttingLengthM: 400 },
          ],
        },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const prisma = getPrisma()!;
    const first = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const firstRequirements = await prisma.v2CuttingLengthRequirement.findMany({ where: { inquiryLineId: lineIds[0] }, orderBy: { sequenceNo: 'asc' } });
    assert.equal(firstRequirements.length, 2);
    // The Container Study takes the one drum plan both cutting lengths share, once.
    assert.deepEqual((await containerStudyEligibility(inquiryId)).currentDrumPlanIds, [first.v2CurrentDrumPlanId]);

    // The next round: the engineer puts everything on one 1000 m drum.
    await prisma.quotationFlow.update({ where: { inquiryId }, data: { stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null } });
    await prisma.commercialInquiryLine.update({
      where: { id: lineIds[0] },
      data: { drumSchedule: drumSchedule([{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }]), requestedLengthMeters: 1000 },
    });
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const second = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });

    const requirements = await prisma.v2CuttingLengthRequirement.findMany({ where: { inquiryLineId: lineIds[0] } });
    assert.deepEqual(requirements.map((r) => [r.id, r.sequenceNo, Number(r.nominalLengthM), r.status]), [[firstRequirements[0].id, 1, 1000, 'ACTIVE']]);
    assert.equal(requirements[0].currentDrumPlanId, second.v2CurrentDrumPlanId);
    assert.equal(requirements[0].currentCuttingPlanId, second.v2CurrentCuttingPlanId);
    // The retired cutting length's earlier plans stay as history, no longer linked to a requirement.
    const retiredCutting = await prisma.v2CuttingLengthPlan.findUniqueOrThrow({ where: { id: firstRequirements[1].currentCuttingPlanId! } });
    assert.equal(retiredCutting.cuttingLengthRequirementId, null);
    const firstDrum = await prisma.v2DrumPlan.findUniqueOrThrow({ where: { id: first.v2CurrentDrumPlanId! }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
    assert.equal(firstDrum.lifecycleStatus, 'SUPERSEDED');
    assert.deepEqual(firstDrum.lines.map((l) => l.cuttingLengthRequirementId), [firstRequirements[0].id, null]);
    const drum = await prisma.v2DrumPlan.findUniqueOrThrow({ where: { id: second.v2CurrentDrumPlanId! }, include: { lines: true } });
    assert.equal(drum.lifecycleStatus, 'CONFIRMED');
    assert.deepEqual(drum.lines.map((l) => [l.drumCode, l.numberOfDrums, Number(l.cuttingLengthM), l.cuttingLengthRequirementId]), [[m.drums.large, 1, 1000, firstRequirements[0].id]]);
    assert.deepEqual((await containerStudyEligibility(inquiryId)).currentDrumPlanIds, [second.v2CurrentDrumPlanId]);
    const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: second.costingRunId! } });
    assert.equal(run.isCurrent, true);
    assert.equal(run.drumPlanId, second.v2CurrentDrumPlanId);
  });

  it('a line saved between the check and the write is a conflict (409), and nothing is written', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'RACE',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const prisma = getPrisma()!;
    // Hold the quotation row, as a Technical Office save does, so Costing done checks the cables and then waits.
    let pressed: Promise<unknown> | null = null;
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiryId} FOR UPDATE`;
        pressed = runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing).then(
          () => null,
          (e: unknown) => e
        );
        const deadline = Date.now() + 30_000;
        for (;;) {
          const [{ waiting }] = await prisma.$queryRaw<Array<{ waiting: number }>>`SELECT count(*)::int AS waiting FROM pg_locks WHERE NOT granted`;
          if (waiting > 0) break;
          assert.ok(Date.now() < deadline, 'Costing done never reached the quotation lock');
          await new Promise((r) => setTimeout(r, 50));
        }
        await tx.commercialInquiryLine.update({ where: { id: lineIds[0] }, data: { cableDescription: `Cable 1 changed ${stamp}` } });
      },
      { timeout: 40_000 }
    );
    const err = await pressed!;
    assert.ok(err instanceof QuotationFlowError, `expected a conflict, got ${String(err)}`);
    assert.equal(err.code, 'CONFLICT');
    assert.match(err.message, /changed while Costing done was being saved/);
    await nothingWritten(inquiryId);
    assert.equal(await prisma.v2CuttingLengthRequirement.count({ where: { inquiryLineId: lineIds[0] } }), 0);
  });

  it('a quotation with no cables says so, without a line number', async () => {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-EMPTY`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: `INQ-${stamp}-EMPTY`,
        currency: 'USD',
        createdBy: people.sales.name,
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION' },
      },
    });
    const outcome = await prepareCostingDone({ id: inquiry.id, inquiryNumber: inquiry.inquiryNumber }, people.costing);
    assert.ok('refusals' in outcome);
    assert.equal(costingDoneRefusalMessage(outcome.refusals), 'This quotation has no cables to cost.');
  });

  it('a second Costing done after the Technical Office changed the cable leaves one current costing run', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'RECABLE',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const prisma = getPrisma()!;
    const first = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    await prisma.quotationFlow.update({ where: { inquiryId }, data: { stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null } });
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[0] }, data: { materialNumber: m.altMaterial } });
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const second = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });

    const runs = await prisma.costingRun.findMany({ where: { inquiryLineId: lineIds[0] }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(runs.map((r) => [r.materialNumber, r.isCurrent]), [[m.material, false], [m.altMaterial, true]]);
    assert.equal(runs[1].id, second.costingRunId);
    assert.notEqual(second.costingRunId, first.costingRunId);
    assert.notEqual(second.v2CurrentSnapshotId, first.v2CurrentSnapshotId, 'a new cable gets a new configuration snapshot');
  });

  it('costs a drum without a price, recording the alarm instead of refusing', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'DRUMPRICE',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.material, drums: [{ drumCode: m.drums.unpriced, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    const prisma = getPrisma()!;
    const [one, two] = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    assert.ok(one.v2CurrentDrumPlanId && two.v2CurrentDrumPlanId, 'both lines are costed and saved, not refused');
    assert.deepEqual(one.alarmCodes, []);
    assert.deepEqual(two.alarmCodes, ['DRUM_PRICE_MISSING']);
  });

  it('costs a cable with nothing to cost (material cost 0) instead of refusing', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'ZERO',
      [{ materialNumber: m.zeroMaterial, drums: [{ drumCode: m.drums.free, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    const prisma = getPrisma()!;
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    assert.ok(line.v2CurrentDrumPlanId, 'the line is costed and saved, not refused');
    const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    assert.equal(Number(run.materialCost), 0);
    assert.deepEqual(line.alarmCodes, ['ZERO_MATERIAL_COST']);
  });

  it('a cable with no BOM is marked BOM_MISSING at cost 0 (never its drum price) and the others are costed; the offer cannot be approved with it', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'NOBOM',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.noBomMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    const prisma = getPrisma()!;
    const [one, two] = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    assert.deepEqual(one.alarmCodes, []);
    assert.ok(Number(one.materialCost) > 0);
    assert.deepEqual(two.alarmCodes, ['BOM_MISSING', 'ZERO_MATERIAL_COST']);
    assert.equal(Number(two.materialCost), 0, 'the priced drum is not taken for the cable cost');
    assert.ok(two.v2CurrentDrumPlanId && two.costingCalculationId, 'its plans and a locked costing are saved like the others');
    const notice = await prisma.userNotification.findFirstOrThrow({ where: { userAccountId: people.sales.id!, title: { startsWith: 'Costing finished' }, link: { contains: inquiryId } } });
    assert.match(notice.message, /Still missing: Line 2: The cable has no BOM\./, 'Sales is told which cable');

    await createV2QuotationDraft(inquiryId, people.sales);
    const priced = await persistV2QuotationPricing(inquiryId, people.sales);
    const pricedTwo = priced.lines.find((l) => l.lineNumber === 2)!;
    assert.equal(Number(pricedTwo.sellingPrice ?? 0), 0);
    assert.ok((pricedTwo.alarmCodes as string[]).includes('BOM_MISSING'));
    await assert.rejects(approveV2Quotation(inquiryId, people.salesManager, { alarmApprovalReason: 'Approved for the test only' }), /Line 2: material cost must be greater than zero/);
  });

  it('a BOM with a conflict nobody decided is costed on the current BOM and marked BOM_CONFLICT, which a Sales manager approves with a reason', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'BOMCONF',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const prisma = getPrisma()!;
    const conflict = await prisma.bomDuplicateObservation.create({
      data: { cableMaterialNumber: m.material, rawMaterialCode: m.rawMaterials[1], weightA: 0.42, weightB: 0.9, occurrenceCount: 2, investigationStatus: 'BUSINESS_DECISION_REQUIRED', classification: 'BUSINESS_DECISION_REQUIRED', sourceBatch: stamp },
    });
    try {
      await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
      const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
      assert.deepEqual(line.alarmCodes, ['BOM_CONFLICT']);
      assert.ok(Number(line.materialCost) > 0, 'costed on the current BOM');
      await createV2QuotationDraft(inquiryId, people.sales);
      await persistV2QuotationPricing(inquiryId, people.sales);
      await assert.rejects(approveV2Quotation(inquiryId, people.salesManager), /reason of at least 10 characters/);
      const approved = await approveV2Quotation(inquiryId, people.salesManager, { alarmApprovalReason: 'BOM weight checked with Costing' });
      assert.ok(approved.quotationApprovedAt);
    } finally {
      await prisma.bomDuplicateObservation.delete({ where: { id: conflict.id } });
    }
  });

  it('costs a copper cable when no copper rate is on the header or published for its metal price date, instead of refusing', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'NOMETAL',
      [{ materialNumber: m.copperMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const prisma = getPrisma()!;
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    // Nothing was published on or before this day.
    await prisma.commercialInquiry.update({
      where: { id: inquiryId },
      data: { commercialMetadata: { ...(row.commercialMetadata as Record<string, unknown>), metalPriceDate: '1990-01-01' } },
    });
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    assert.ok(line.v2CurrentDrumPlanId, 'the line is costed and saved, not refused');
    assert.deepEqual(line.alarmCodes, ['LME_NOT_PUBLISHED']);
  });

  it('costs a copper cable whose header fixes a metal base for aluminium but not copper, instead of refusing', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'FIXEDBASE',
      [{ materialNumber: m.copperMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const prisma = getPrisma()!;
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    // The header fixes a metal base for aluminium only; the line's own metal (copper) has none.
    await prisma.commercialInquiry.update({
      where: { id: inquiryId },
      data: {
        commercialMetadata: {
          ...(row.commercialMetadata as Record<string, unknown>),
          metalBase: { mode: 'fixed', AL: { v: 2.5, ccy: 'USD' } },
        },
      },
    });
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    assert.ok(line.v2CurrentDrumPlanId, 'the line is costed and saved, not refused');
    assert.deepEqual(line.alarmCodes, ['LME_NOT_PUBLISHED']);
  });

  it('a change of the header metal rates between the costing and the save is a conflict', () => {
    const prepared = {
      inquiryId: 'i',
      inquiryNumber: 'n',
      metal: {
        quotes: { copper: null, aluminium: null },
        required: { copper: true, aluminium: false },
        patch: {},
      },
      lines: [{ costing: { request: { commercialMetadata: { copperPriceRate: 9000, copperPriceUom: 'MT' } } } }],
    } as unknown as PreparedCostingDone;
    // The header still has the rate the costing used: nothing to add.
    assert.deepEqual(costingDoneMetadataPatch(prepared, { copperPriceRate: 9000, copperPriceUom: 'MT', notes: 'x' }), {});
    // Someone changed the header's copper rate since: Costing done does not save a costing on the old rate.
    assert.throws(() => costingDoneMetadataPatch(prepared, { copperPriceRate: 9100, copperPriceUom: 'MT' }), CostingDoneChangedError);
  });

  it('costs a cable whose BOM has a raw material without an approved price, instead of refusing', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'NOPRICE',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.unpricedMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    const prisma = getPrisma()!;
    const [one, two] = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    assert.ok(one.v2CurrentDrumPlanId && two.v2CurrentDrumPlanId, 'both lines are costed and saved, not refused');
    assert.deepEqual(one.alarmCodes, []);
    assert.deepEqual(two.alarmCodes, ['UNPRICED_RAW_MATERIAL']);
  });

  it('refuses, naming each line and why, and writes nothing', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'REFUSE',
      [
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.noBomMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.unapprovedMaterial, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.material, drums: [{ drumCode: 'NO-SUCH-DRUM', noOfDrums: 1, cuttingLengthM: 1000 }] },
        // 1 km of this cable does not fit on the 1400 drum.
        { materialNumber: m.material, drums: [{ drumCode: m.drums.small, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: `${m.material}-MISSING`, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    // Release waits for the drums, so line 4 loses them after it (a quotation released before that rule).
    await getPrisma()!.commercialInquiryLine.update({ where: { id: lineIds[3] }, data: { drumSchedule: Prisma.DbNull } });
    // Release refuses a piece longer than the cable can be made in one run, so line 8 gets one after it.
    await getPrisma()!.commercialInquiryLine.update({
      where: { id: lineIds[7] },
      data: { drumSchedule: { rows: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 3000 }], source: 'MANUAL' } },
    });
    // Release took the cable as approved; the Cable Master changed before Costing done.
    await getPrisma()!.cableMaster.update({ where: { materialNumber: m.unapprovedMaterial }, data: { approvalStatus: 'DRAFT' } });
    const err = await refusal(inquiryId);
    const lines = (err.details as { lines: Array<{ lineNumber: number; reason: string }> }).lines;
    assert.deepEqual(lines.map((l) => l.lineNumber), [3, 4, 5, 6, 7, 8]);
    assert.match(err.message, /^Costing done was not saved/);
    assert.doesNotMatch(err.message, /Line 2:/, 'a cable with no BOM is marked, not refused');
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
        { materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    // Release refuses both, so they are made after it (a quotation released before that rule).
    await getPrisma()!.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { materialNumber: null } });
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
    // VIP is costed by its own calculate, never by the V2 costing run (whose quantity the path changes).
    const vipLine = await prisma.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: vip.id } });
    await assert.rejects(previewV2CostingRun(vip.id, vipLine.id, people.costing), (e: unknown) => (e as { code?: string }).code === 'NOT_FOUND');
  });
});
