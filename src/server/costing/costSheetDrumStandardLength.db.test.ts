/**
 * C1 review round, against the database:
 *  - Costing's standard production length per drum row (OneFlow `cut`): who may set it, what is checked, where it is
 *    kept, the preview, the costing and the drum plan Costing done writes (migration 20261219130000);
 *  - an end cap with no raw material record is left out of the cost, not blocked; a BOM unit "KG / KM" is kg;
 *  - the legacy quotation price builds on the same cost base as the V2 Price; the V2 pricing preview shows and
 *    audits it;
 *  - a buy rate only on a rate to LE.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { QuotationFlowError, runQuotationFlowAction } from '../quotationFlowService';
import { getCostingPreview } from '../costingPreviewService';
import { setCostingBomScrapChoice } from './costSheetBomScrapService';
import { setCostingDrumStandardLength } from './costSheetDrumStandardLengthService';
import { createCostingExchangeRate, updateCostingExchangeRateDraft } from '../costingExchangeRateRepository';
import { createV2QuotationDraft } from '../v2QuotationRepository';
import { priceQuotation } from '../commercialPricingRepository';
import { previewV2CommercialPricing } from '../v2CommercialPricingService';
import { DRUM_STANDARD_LENGTH_META_KEY } from '../../domain/costing/costSheetDrumStandardLength';
import type { CostSheetEstimateInput } from '../../domain/costing/costSheetTypes';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

describe('C1 review: drum standard length, end caps, cost base on every price path, buy rate to LE', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `C1R${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  const capCable = `CD-ECAP-${up}`;
  const endCap = `A-EC-${up}`;
  const rateIds: string[] = [];

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    masters = await seedCostableMasters(stamp);
    const prisma = getPrisma()!;
    // A cable whose BOM has a sheath written "KG / KM" and an end cap in pieces, with no price (the database wants a record for every BOM code).
    await prisma.rawMaterial.create({ data: { code: endCap, description: `End cap ${stamp}`, uom: 'pcs', sourceBatch: stamp } });
    const base = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: masters.material } });
    const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = base as typeof base & { createdAt: Date; updatedAt: Date };
    await prisma.cableMaster.create({ data: { ...(copy as object), materialNumber: capCable, itemCode: capCable, customerCode: `CC-${capCable}` } as never });
    await prisma.cableBomLine.createMany({
      data: [
        { cableMaterialNumber: capCable, rawMaterialCode: `RM-INS-${up}`, consumption: 0.42, uom: 'kg', processStage: 'INSULATION', bomVersion: 1, sourceBatch: stamp },
        { cableMaterialNumber: capCable, rawMaterialCode: `RM-SH-${up}`, consumption: 0.55, uom: 'KG / KM', processStage: 'SHEATH', bomVersion: 1, sourceBatch: stamp },
        { cableMaterialNumber: capCable, rawMaterialCode: endCap, consumption: 2, uom: 'pcs', processStage: 'PACKING', bomVersion: 1, sourceBatch: stamp },
      ],
    });
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.costingExchangeRate.deleteMany({ where: { id: { in: rateIds } } });
    await prisma.costingRun.deleteMany({ where: { materialNumber: capCable } });
    await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: capCable } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: capCable } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: capCable } });
    await prisma.rawMaterial.deleteMany({ where: { code: endCap } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('Costing enters a drum row standard length; it is checked, kept, previewed, costed and written on the drum plan', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'DRUMLEN',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 2, cuttingLengthM: 500 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const row = { drumCode: m.drums.large, cuttingLengthM: 500 };
    const lockBefore = ((await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).commercialMetadata as Record<string, unknown>).quotationFlowLock;

    // Same authorization as the BOM scrap choice: Costing only, on the version with Costing.
    await assert.rejects(
      setCostingDrumStandardLength(inquiryId, lineIds[0], { ...row, standardLengthM: 520 }, people.sales),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'FORBIDDEN'
    );
    await assert.rejects(
      setCostingDrumStandardLength(inquiryId, 'no-such-line', { ...row, standardLengthM: 520 }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'NOT_FOUND'
    );
    for (const [body, pattern] of [
      [{ ...row, standardLengthM: 499 }, /at least the drum length \(500 m\)/],
      [{ ...row, standardLengthM: -1 }, /positive number of metres/],
      [{ drumCode: 'NOT-A-DRUM', cuttingLengthM: 500, standardLengthM: 520 }, /is not in the drums of this cable/],
      [{ drumCode: m.drums.large, cuttingLengthM: 600, standardLengthM: 620 }, /is not in the drums of this cable/],
    ] as const) {
      await assert.rejects(
        setCostingDrumStandardLength(inquiryId, lineIds[0], body, people.costing),
        (e: unknown) => e instanceof QuotationFlowError && e.code === 'VALIDATION_FAILED' && pattern.test(e.message)
      );
    }

    // Before a standard length: the drum tick is refused and the preview says drum scrap is not available.
    const before = await getCostingPreview(inquiryId, people.costing);
    assert.equal(before.lines[0].drumScrapAvailable, false);
    assert.deepEqual(before.lines[0].drumRows, [{ drumCode: m.drums.large, numberOfDrums: 2, cuttingLengthM: 500, standardLengthM: null }]);
    await assert.rejects(
      setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: `RM-SH-${up}`, rule: null, drum: true }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'VALIDATION_FAILED' && /standard production length/.test(e.message)
    );

    const saved = await setCostingDrumStandardLength(inquiryId, lineIds[0], { drumCode: m.drums.large.toLowerCase(), cuttingLengthM: 500, standardLengthM: '520' }, people.costing);
    assert.deepEqual(saved, { lineId: lineIds[0], drumCode: m.drums.large, cuttingLengthM: 500, standardLengthM: 520 });
    const meta = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).commercialMetadata as Record<string, unknown>;
    assert.deepEqual(meta[DRUM_STANDARD_LENGTH_META_KEY], { [lineIds[0]]: { [`${m.drums.large.toUpperCase()}|500`]: 520 } });
    assert.deepEqual(meta.quotationFlowLock, lockBefore, 'the path lock is untouched');

    await setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: `RM-SH-${up}`, rule: null, drum: true }, people.costing);
    const after = await getCostingPreview(inquiryId, people.costing);
    assert.equal(after.lines[0].drumScrapAvailable, true);
    assert.equal(after.lines[0].drumRows?.[0].standardLengthM, 520);
    // Drum scrap: (520 − 500) × 2 drums over 1000 m = 4 %.
    assert.equal(after.lines[0].bom?.find((b) => b.materialCode === `RM-SH-${up}`)?.scrapPercent, 4);
    assert.ok(!(after.lines[0].warnings ?? []).some((w) => /costed with 0 % scrap/.test(w)), 'no zero-scrap warning');

    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const planLines = (await prisma.v2DrumPlanLine.findMany({ where: { drumPlanId: line.v2CurrentDrumPlanId! } })) as Array<Record<string, unknown>>;
    assert.deepEqual(planLines.map((l) => Number(l.standardProductionLengthM)), [520], 'the drum plan line keeps the standard length');
    const calc = await prisma.costingCalculation.findUniqueOrThrow({ where: { id: line.costingCalculationId! } });
    const input = (calc.outputSnapshot as unknown as { costSheet: { input: CostSheetEstimateInput } }).costSheet.input;
    assert.deepEqual(input.drums.map((d) => [d.len, d.cut, d.count]), [[500, 520, 2]]);

    await assert.rejects(
      setCostingDrumStandardLength(inquiryId, lineIds[0], { ...row, standardLengthM: 530 }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'INVALID_STATE',
      'not after Costing done'
    );
  });

  it('a drum tick left on after the standard length is cleared costs 0 % and is warned about', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'DRUMZERO',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const row = { drumCode: m.drums.large, cuttingLengthM: 1000 };
    await setCostingDrumStandardLength(inquiryId, lineIds[0], { ...row, standardLengthM: 1010 }, people.costing);
    await setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: `RM-SH-${up}`, rule: null, drum: true }, people.costing);
    await setCostingDrumStandardLength(inquiryId, lineIds[0], { ...row, standardLengthM: null }, people.costing);
    const preview = await getCostingPreview(inquiryId, people.costing);
    assert.equal(preview.lines[0].drumScrapAvailable, false);
    assert.ok(
      (preview.lines[0].warnings ?? []).some((w) => w.includes(`Scrap from drums is ticked for RM-SH-${up}`) && /0 % scrap instead of its scrap rule/.test(w)),
      JSON.stringify(preview.lines[0].warnings)
    );
  });

  it('an end cap is left out without an alarm, although it has no price and no kg; a BOM unit "KG / KM" is costed as kg', async () => {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'ECAP',
      [{ materialNumber: capCable, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const preview = await getCostingPreview(inquiryId, people.costing);
    assert.equal(preview.lines[0].blocker, null, preview.lines[0].blocker ?? '');
    const codes = (preview.lines[0].bom ?? []).map((b) => b.materialCode).sort();
    assert.deepEqual(codes, [`RM-INS-${up}`, `RM-SH-${up}`]);
    assert.ok(!(preview.lines[0].warnings ?? []).some((w) => w.includes(endCap)), JSON.stringify(preview.lines[0].warnings));
    assert.equal(preview.costingDoneWouldPass, true);
  });

  it('the legacy quotation price and the V2 pricing preview build on the manufacturing cost, shown and audited', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'LEGACY',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    assert.ok(Number(run.manufacturingCost) > Number(run.materialCost));

    const preview = await previewV2CommercialPricing(inquiryId, lineIds[0], people.costing);
    assert.equal(preview.costBase, Number(run.manufacturingCost));
    assert.equal(preview.costBaseBasis, 'COSTSHEET_COST');
    assert.equal(preview.costBaseLabel, 'Cost base (manufacturing cost)');
    assert.equal(preview.costingCalculationId, line.costingCalculationId);
    assert.match(preview.boundaryNote, /manufacturing cost/);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entity: 'V2CommercialPricing' }, orderBy: { at: 'desc' } });
    assert.equal((audit.newValue as Record<string, unknown>).costBase, Number(run.manufacturingCost));
    assert.equal((audit.newValue as Record<string, unknown>).costBaseBasis, 'COSTSHEET_COST');

    await createV2QuotationDraft(inquiryId, people.sales, {});
    const quotation = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId, isCurrent: true } });
    await priceQuotation(quotation.id, {}, people.sales);
    const qLine = await prisma.commercialQuotationLine.findFirstOrThrow({ where: { quotationId: quotation.id }, include: { pricingSnapshot: true } });
    // The fixture's approved rule: 20 % gross margin for this customer and cable.
    assert.ok(
      Math.abs(Number(qLine.pricingSnapshot!.finalSellingPrice) - Number(run.manufacturingCost) / 0.8) <= 0.01,
      `${qLine.pricingSnapshot!.finalSellingPrice} vs ${Number(run.manufacturingCost) / 0.8}`
    );
    assert.equal(Number(qLine.pricingSnapshot!.materialCost), Number(run.materialCost), 'the snapshot keeps recording the material cost');
  });

  it('a buy rate is kept only on a rate to LE, on create and on edit', async () => {
    const actor = { id: people.costing.id, name: people.costing.name };
    await assert.rejects(
      createCostingExchangeRate({ code: `FX-EURUSD-${up}`, fromCurrency: 'EUR', toCurrency: 'USD', rate: 1.08, buyRate: 1.07 }, actor),
      /only be stored on a rate to LE/
    );
    const toLe = await createCostingExchangeRate({ code: `FX-EURLE-${up}`, fromCurrency: 'EUR', toCurrency: 'LE', rate: 58.2, buyRate: 58 }, actor);
    rateIds.push(toLe.id);
    await assert.rejects(updateCostingExchangeRateDraft(toLe.id, { toCurrency: 'USD' }, actor), /only be stored on a rate to LE/);
    const moved = await updateCostingExchangeRateDraft(toLe.id, { toCurrency: 'USD', buyRate: null }, actor);
    assert.equal(moved.toCurrency, 'USD');
  });
});
