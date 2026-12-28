/**
 * C1 (align the costing with OneFlow), against the database:
 *  - Costing's scrap choice per BOM line is checked, saved in the quotation metadata (the path lock kept), shown in
 *    the cost preview and used by Costing done;
 *  - a BOM line not in kg is left out of the cost and stops Costing done, naming the material and the unit;
 *  - an exchange rate keeps its CBE buy side next to the sell rate (migration 20261219120000).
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
import { DRUM_SCRAP_NEEDS_STANDARD_LENGTH } from '../../domain/costing/costSheetDrumStandardLength';
import { createCostingExchangeRate, updateCostingExchangeRateDraft } from '../costingExchangeRateRepository';
import { createV2QuotationDraft, persistV2QuotationPricing } from '../v2QuotationRepository';
import { BOM_SCRAP_META_KEY } from '../../domain/costing/costSheetBomScrap';
import { storedBuyRate } from '../../domain/currencyConversion';
import type { CostSheetEstimateInput } from '../../domain/costing/costSheetTypes';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

describe('C1: BOM scrap choice, non-kg BOM lines, exchange-rate buy side', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `C1${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  const tapeCode = `RM-TAPE-${up}`;
  const tapeCable = `CD-TAPE-${up}`;
  const rateIds: string[] = [];

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    masters = await seedCostableMasters(stamp);
    const prisma = getPrisma()!;
    // A cable whose BOM has a tape in square metres next to kg lines.
    const base = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: masters.material } });
    const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = base as typeof base & { createdAt: Date; updatedAt: Date };
    await prisma.cableMaster.create({ data: { ...(copy as object), materialNumber: tapeCable, itemCode: tapeCable, customerCode: `CC-${tapeCable}` } as never });
    await prisma.rawMaterial.create({ data: { code: tapeCode, description: `Copper tape ${stamp}`, uom: 'm2', currency: 'USD', sourceBatch: stamp } });
    await prisma.cableBomLine.createMany({
      data: [
        { cableMaterialNumber: tapeCable, rawMaterialCode: `RM-INS-${up}`, consumption: 0.42, uom: 'kg', processStage: 'INSULATION', bomVersion: 1, sourceBatch: stamp },
        { cableMaterialNumber: tapeCable, rawMaterialCode: tapeCode, consumption: 12, uom: 'm2', processStage: 'SCREEN', bomVersion: 1, sourceBatch: stamp },
      ],
    });
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.costingExchangeRate.deleteMany({ where: { id: { in: rateIds } } });
    await prisma.costingRun.deleteMany({ where: { materialNumber: tapeCable } });
    await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: tapeCable } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: tapeCable } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: tapeCable } });
    await prisma.rawMaterial.deleteMany({ where: { code: tapeCode } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('Costing sets the scrap of one BOM line; the preview shows it, the lock is kept, Costing done uses it', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'SCRAP',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const sheath = `RM-SH-${up}`;
    const lockBefore = ((await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).commercialMetadata as Record<string, unknown>).quotationFlowLock;

    await assert.rejects(
      setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: sheath, rule: '', drum: true }, people.sales),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'FORBIDDEN'
    );
    await assert.rejects(
      setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: 'NOT-IN-BOM', rule: '', drum: false }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'VALIDATION_FAILED' && /not in the BOM/.test(e.message)
    );
    await assert.rejects(
      setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: sheath, rule: `NO-SUCH-RULE-${up}` }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'VALIDATION_FAILED' && /not an active scrap rule/.test(e.message)
    );

    // Scrap from drums is refused until a drum of the line has a standard production length (else it would add 0 %).
    await assert.rejects(
      setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: sheath, rule: '', drum: true }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'VALIDATION_FAILED' && e.message === DRUM_SCRAP_NEEDS_STANDARD_LENGTH
    );
    await setCostingDrumStandardLength(inquiryId, lineIds[0], { drumCode: m.drums.large, cuttingLengthM: 1000, standardLengthM: 1020 }, people.costing);

    const saved = await setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: sheath.toLowerCase(), rule: '', drum: true }, people.costing);
    assert.deepEqual(saved, { lineId: lineIds[0], materialCode: sheath, choice: { rule: '', drum: true } });
    const meta = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).commercialMetadata as Record<string, unknown>;
    assert.deepEqual(meta[BOM_SCRAP_META_KEY], { [lineIds[0]]: { [sheath]: { rule: '', drum: true } } });
    assert.deepEqual(meta.quotationFlowLock, lockBefore, 'the path lock is untouched');

    const preview = await getCostingPreview(inquiryId, people.costing);
    const bomLine = preview.lines[0].bom?.find((b) => b.materialCode === sheath);
    assert.ok(bomLine, JSON.stringify(preview.lines[0].bom));
    assert.deepEqual([bomLine.rule, bomLine.drum, bomLine.chosen], ['', true, true]);
    assert.equal(preview.lines[0].lineId, lineIds[0]);

    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const calc = await prisma.costingCalculation.findFirstOrThrow({ where: { inquiryLineId: lineIds[0], workflowChannel: 'V2_CONFIGURATION' }, orderBy: { createdAt: 'desc' } });
    const input = (calc.outputSnapshot as unknown as { costSheet: { input: CostSheetEstimateInput } }).costSheet.input;
    assert.deepEqual(input.bom.find((b) => b.materialCode === sheath), { materialCode: sheath, kg: 0.55, rule: '', drum: true });
    assert.deepEqual(input.drums.map((d) => [d.len, d.cut]), [[1000, 1020]], 'the drum is cut at its standard production length');

    // After Costing done the choice cannot change any more.
    await assert.rejects(
      setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: sheath, rule: null, drum: false }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'INVALID_STATE'
    );
  });

  it('Sales prices on materials + drums with the overheads (the run manufacturingCost), not the material cost', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'PRICE',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    const setting = (await prisma.costingCalculation.findUniqueOrThrow({ where: { id: line.costingCalculationId! } })).outputSnapshot as unknown as {
      costingEngine: string;
      costSheet: { input: CostSheetEstimateInput };
    };
    assert.equal(setting.costingEngine, 'COSTSHEET');
    const oh = setting.costSheet.input.mohPct + setting.costSheet.input.finPct + setting.costSheet.input.gaPct;
    assert.ok(Math.abs(Number(run.manufacturingCost) - Number(run.materialCost) * (1 + oh)) <= 0.02, 'manufacturingCost = (materials + drums) x (1 + overheads)');

    await createV2QuotationDraft(inquiryId, people.sales, {});
    await persistV2QuotationPricing(inquiryId, people.sales, {});
    const qLine = await prisma.commercialQuotationLine.findFirstOrThrow({ where: { inquiryLineId: lineIds[0], quotation: { isCurrent: true } }, include: { pricingSnapshot: true } });
    assert.equal(Number(qLine.materialCost), Number(run.materialCost), 'the line still shows its material cost');
    assert.equal(Number(qLine.pricingSnapshot!.materialCost), Number(run.materialCost), 'the snapshot keeps recording the material cost');
    // The fixture's approved rule: 20 % gross margin for this customer and cable.
    assert.ok(Math.abs(Number(qLine.sellingPrice) - Number(run.manufacturingCost) / 0.8) <= 0.01, `${qLine.sellingPrice} vs ${Number(run.manufacturingCost) / 0.8}`);
  });

  it('a tape in m2 is costed with an approximate weight, named to Costing, and does not stop Costing done', async () => {
    const m = masters!;
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'NOTKG',
      [{ materialNumber: tapeCable, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const preview = await getCostingPreview(inquiryId, people.costing);
    // Owner decision, 26 Dec: tapes are costed by the kg with an approximate weight until the real one is entered, and that is always said.
    // The figures, and what happens with approximate weights off, are in squareMetreMaterials.db.test.ts.
    assert.equal(preview.costingDoneWouldPass, true);
    assert.equal(preview.lines[0].blocker, null);
    assert.ok(preview.lines[0].lineTotal! > 0);
    assert.ok((preview.lines[0].warnings ?? []).some((w) => w.includes(`${tapeCode} is costed with an approximate weight of`)), JSON.stringify(preview.lines[0].warnings));
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
  });

  it('an exchange rate keeps the CBE buy side next to the sell rate; a bad buy rate is refused', async () => {
    const actor = { id: people.costing.id, name: people.costing.name };
    const created = await createCostingExchangeRate(
      { code: `FX-BUY-${up}`, fromCurrency: 'GBP', toCurrency: 'LE', rate: 66.2, buyRate: 66.0, effectiveFrom: '2026-12-18', sourceReference: `c1-test-${stamp}` },
      actor
    );
    rateIds.push(created.id);
    assert.equal(Number(created.rate), 66.2);
    assert.equal(storedBuyRate(created), 66);
    assert.equal(created.workflowStatus, 'DRAFT', 'the approval flow is unchanged: it starts as a draft');
    const cleared = await updateCostingExchangeRateDraft(created.id, { buyRate: null }, actor);
    assert.equal(storedBuyRate(cleared), null);
    await assert.rejects(
      createCostingExchangeRate({ code: `FX-BAD-${up}`, fromCurrency: 'GBP', toCurrency: 'LE', rate: 66.2, buyRate: -1 }, actor),
      /buyRate must be a positive number/
    );
  });
});
