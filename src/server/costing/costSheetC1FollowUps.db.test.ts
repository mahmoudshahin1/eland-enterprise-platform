/**
 * C1 follow-ups, against the database:
 *  - a quotation made from the inquiry (createQuotationFromInquiry copies the line total, with freight) is priced on
 *    the manufacturing cost of the CostSheet run of the line's own calculation, like the V2 Price, with the freight that
 *    costing included added on top at cost (OneFlow gp = tp + ship);
 *  - an Eland (VIP) quotation costed with freight: price(manufacturing cost) + shipping, and the financial offer carries
 *    that freight exactly once;
 *  - a line already ticked "Scrap from drums" may change its rule after the standard lengths were cleared;
 *  - Costing done is a conflict when a scrap choice or a drum standard length changed between the costing and the save;
 *  - a standard production length is at most 50,000 m.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { QuotationFlowError, runQuotationFlowAction } from '../quotationFlowService';
import { setCostingBomScrapChoice } from './costSheetBomScrapService';
import { setCostingDrumStandardLength } from './costSheetDrumStandardLengthService';
import { createQuotationFromInquiry } from '../commercialRepository';
import { priceQuotation } from '../commercialPricingRepository';
import { createFinancialOfferSnapshot } from '../financialOfferSnapshotRepository';
import { CostingDoneChangedError, costingDoneMetadataPatch, prepareCostingDone } from '../quotationFlowCostingDone';
import { BOM_SCRAP_META_KEY } from '../../domain/costing/costSheetBomScrap';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

describe('C1 follow-ups: cost base from the inquiry, kept drum tick, Costing done conflict, 50,000 m', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `C1F${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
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
    await prisma.commercialQuotation.deleteMany({ where: { inquiry: { inquiryNumber: { startsWith: `INQ-${stamp}` } } } }).catch(() => undefined);
    await deleteTestInquiries(`INQ-${stamp}`);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('a quotation made from the inquiry is priced on the run manufacturing cost, not on the copied line total', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'FROMINQ',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    const manufacturing = Number(run.manufacturingCost);
    assert.ok(manufacturing > Number(run.materialCost));

    await createQuotationFromInquiry({ inquiryId }, people.sales);
    const quotation = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId, isCurrent: true } });
    const qLine = await prisma.commercialQuotationLine.findFirstOrThrow({ where: { quotationId: quotation.id } });
    assert.equal(qLine.costingCalculationId, line.costingCalculationId, 'the quotation line carries the line calculation');
    assert.equal(Number(qLine.materialCost), Number(line.materialCost), 'the line total is copied');
    // The line total with freight (grandCost) is above the run: the old "same material cost" guard missed this line.
    await prisma.commercialQuotationLine.update({ where: { id: qLine.id }, data: { materialCost: manufacturing + 125 } });

    await priceQuotation(quotation.id, {}, people.sales);
    const priced = await prisma.commercialQuotationLine.findUniqueOrThrow({ where: { id: qLine.id }, include: { pricingSnapshot: true } });
    // The fixture's approved rule: 20 % gross margin for this customer and cable. Freight the costing included (none
    // here unless a container study was pinned) goes on top at cost: price(manufacturing cost) + shipping.
    const calc = await prisma.costingCalculation.findUniqueOrThrow({ where: { id: line.costingCalculationId! } });
    const out = calc.outputSnapshot as { freightIncluded?: boolean; costSheet?: { result?: { shipping?: number } } } | null;
    const shipping = out?.freightIncluded ? Number(out.costSheet?.result?.shipping ?? 0) : 0;
    const expected = Math.round((manufacturing / 0.8) * 100) / 100 + Math.round(shipping * 100) / 100;
    assert.ok(
      Math.abs(Number(priced.pricingSnapshot!.finalSellingPrice) - expected) <= 0.01,
      `${priced.pricingSnapshot!.finalSellingPrice} vs ${expected}`
    );
  });

  it('an Eland (VIP) quotation costed with freight: price(manufacturing cost) + shipping, and the offer carries the freight once', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    // A CostSheet costing of the cable (Costing done on another quotation), then marked as costed with a pinned
    // container study: freightIncluded, shipping 125 in the quote currency (what applyCostSheetEngine records).
    const { inquiryId: costedId, lineIds: costedLines } = await quotationWithCosting(
      stamp,
      'VIPSRC',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(costedId, { action: 'costing_complete' }, people.costing);
    const costedLine = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: costedLines[0] } });
    const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: costedLine.costingRunId! } });
    const calc = await prisma.costingCalculation.findUniqueOrThrow({ where: { id: costedLine.costingCalculationId! } });
    const shipping = 125;
    const out = (calc.outputSnapshot ?? {}) as Record<string, unknown>;
    const costSheet = (out.costSheet ?? {}) as Record<string, unknown>;
    await prisma.costingCalculation.update({
      where: { id: calc.id },
      data: {
        outputSnapshot: {
          ...out,
          freightIncluded: true,
          costSheet: { ...costSheet, freightIncluded: true, result: { ...((costSheet.result ?? {}) as Record<string, unknown>), shipping, quoteCurrency: 'USD' } },
        } as never,
      },
    });
    const manufacturing = Number(run.manufacturingCost);
    assert.equal(run.currency, 'USD');

    // The Eland (VIP) inquiry: its line carries that costing; the line total is grandCost = manufacturing + freight.
    const vip = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-VIP`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: `INQ-${stamp}-VIP`,
        currency: 'USD',
        createdBy: people.sales.name,
        commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' },
        lines: {
          create: [
            {
              lineNumber: 1,
              materialNumber: m.material,
              cableDescription: `VIP cable ${stamp}`,
              requestedLengthMeters: 1000,
              requestedQuantity: 1,
              status: 'COSTING_READY',
              costingRunId: run.id,
              costingCalculationId: calc.id,
              materialCost: manufacturing + shipping,
              materialCostCurrency: 'USD',
            },
          ],
        },
      },
      include: { lines: true },
    });
    const group = await prisma.containerShipmentGroup.create({
      data: { inquiryId: vip.id, groupCode: `G-${up}`, deliveryAllocationMode: 'ENTIRE_INQUIRY', incotermCode: 'CFR' },
    });

    await createQuotationFromInquiry({ inquiryId: vip.id }, people.sales);
    const quotation = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId: vip.id, isCurrent: true } });
    await priceQuotation(quotation.id, {}, people.sales);
    const qLine = await prisma.commercialQuotationLine.findFirstOrThrow({ where: { quotationId: quotation.id }, include: { pricingSnapshot: true } });
    const expected = Math.round((manufacturing / 0.8) * 100) / 100 + shipping;
    const final = Number(qLine.pricingSnapshot!.finalSellingPrice);
    assert.ok(Math.abs(final - expected) <= 0.01, `final ${final} vs price(manufacturing) + shipping ${expected}`);
    assert.ok(Math.abs(Number(qLine.sellingPrice) - expected) <= 0.01, 'the line selling price too');
    assert.ok(Math.abs(final - (manufacturing + shipping) / 0.8) > 1, 'no margin on the freight (the base before 84faeaf)');

    const offer = await createFinancialOfferSnapshot(
      { inquiryId: vip.id, commercialPricingSnapshotIds: [qLine.pricingSnapshot!.id], shipmentCostSnapshotIds: [] },
      people.sales
    );
    // The group's freight is already in the costed line: the offer adds 0 for it, so the freight is in it once.
    assert.ok(Math.abs(Number(offer.snapshot.productsTotal) - expected) <= 0.01, `products ${offer.snapshot.productsTotal}`);
    assert.equal(Number(offer.snapshot.shipmentTotal), 0, 'no second freight from the shipment group');
    assert.ok(Math.abs(Number(offer.snapshot.inquiryTotal) - expected) <= 0.01, `offer total ${offer.snapshot.inquiryTotal}`);

    await prisma.financialOfferSnapshot.deleteMany({ where: { inquiryId: vip.id } });
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId: vip.id } });
    await prisma.containerShipmentGroup.delete({ where: { id: group.id } });
    await prisma.commercialInquiryLine.updateMany({ where: { inquiryId: vip.id }, data: { costingRunId: null, costingCalculationId: null } });
  });

  it('a ticked line keeps its tick and may change its rule after the standard lengths were cleared; a new tick is refused', async () => {
    const m = masters!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'KEEPTICK',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const row = { drumCode: m.drums.large, cuttingLengthM: 1000 };
    await assert.rejects(
      setCostingDrumStandardLength(inquiryId, lineIds[0], { ...row, standardLengthM: 50_001 }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'VALIDATION_FAILED' && /at most 50,000 m/.test(e.message)
    );
    await setCostingDrumStandardLength(inquiryId, lineIds[0], { ...row, standardLengthM: 1010 }, people.costing);
    await setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: `RM-SH-${up}`, rule: null, drum: true }, people.costing);
    await setCostingDrumStandardLength(inquiryId, lineIds[0], { ...row, standardLengthM: null }, people.costing);

    const kept = await setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: `RM-SH-${up}`, rule: '', drum: true }, people.costing);
    assert.deepEqual(kept.choice, { rule: '', drum: true }, 'the rule changes, the tick is kept');
    await assert.rejects(
      setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: `RM-INS-${up}`, rule: null, drum: true }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'VALIDATION_FAILED' && /standard production length/.test(e.message),
      'a new tick needs a standard length'
    );
    // Unticked, then ticked again: from false to true is refused.
    await setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: `RM-SH-${up}`, rule: '', drum: false }, people.costing);
    await assert.rejects(
      setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: `RM-SH-${up}`, rule: '', drum: true }, people.costing),
      (e: unknown) => e instanceof QuotationFlowError && e.code === 'VALIDATION_FAILED'
    );
  });

  it('Costing done is a conflict when a scrap choice or a standard length changed after the costing', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'RACE',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const version = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: { id: true, inquiryNumber: true } });
    const prepared = await prepareCostingDone(version, people.costing);
    assert.ok('prepared' in prepared, JSON.stringify(prepared));
    if (!('prepared' in prepared)) return;
    const fresh = async () => (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } })).commercialMetadata as Record<string, unknown>;
    assert.doesNotThrow(() => costingDoneMetadataPatch(prepared.prepared, { ...(prepared.prepared.lines[0].costing!.request.commercialMetadata as Record<string, unknown>) }));

    await setCostingBomScrapChoice(inquiryId, lineIds[0], { materialCode: `RM-SH-${up}`, rule: '', drum: false }, people.costing);
    const changed = await fresh();
    assert.ok(changed[BOM_SCRAP_META_KEY]);
    assert.throws(() => costingDoneMetadataPatch(prepared.prepared, changed), CostingDoneChangedError);

    // Prepared again on the new choice; then a standard length is set: a conflict too.
    const again = await prepareCostingDone(version, people.costing);
    assert.ok('prepared' in again);
    if (!('prepared' in again)) return;
    assert.doesNotThrow(() => costingDoneMetadataPatch(again.prepared, { ...(again.prepared.lines[0].costing!.request.commercialMetadata as Record<string, unknown>) }));
    await setCostingDrumStandardLength(inquiryId, lineIds[0], { drumCode: m.drums.large, cuttingLengthM: 1000, standardLengthM: 1020 }, people.costing);
    const withLength = await fresh();
    assert.throws(() => costingDoneMetadataPatch(again.prepared, withLength), CostingDoneChangedError);
  });
});

