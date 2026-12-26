/**
 * C1 follow-ups, against the database:
 *  - a quotation made from the inquiry (createQuotationFromInquiry copies the line total, with freight) is priced on
 *    the manufacturing cost of the CostSheet run of the line's own calculation, like the V2 Price, with the freight that
 *    costing included added on top at cost (OneFlow gp = tp + ship);
 *  - an Eland (VIP) quotation costed with freight: price(manufacturing cost) + shipping, and the financial offer carries
 *    that freight exactly once, with the group's container study pinned at a real cost (decided from the costing the
 *    price used); the V2 Price the same, with the insurance part on the final price;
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
import { createV2QuotationDraft, getV2CurrentQuotation, persistV2QuotationPricing } from '../v2QuotationRepository';
import { recordedFreightAtCost, withLinesFreightAtCost } from '../v2QuotationFreightAtCost';
import { attachInquiryCommercialPricing } from '../commercialLinePricingAttach';
import { Prisma } from '@prisma/client';
import { DomainError } from '../../platform/errors/domainError';
import { V2_COSTING_WORKFLOW_CHANNEL } from '../../domain/v2CostingRequestService';
import { resolveInquiryCommercialTotals } from '../../domain/inquiryGrandTotal';
import { dateOnlyToUtc } from '../../domain/shippingCostCanonical';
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
  const shipping = { port: `P${up}`.slice(0, 20), incoterm: `I${up}`.slice(0, 20), type: `T${up}`.slice(0, 20) };

  /**
   * A confirmed container study of the group with its pinned shipment cost (one container, `amount` USD), as the
   * Container Study's Calculate shipment leaves it: the financial offer then has a real non-zero group total.
   */
  async function pinShipmentCost(inquiryId: string, groupId: string, amount: number) {
    const prisma = getPrisma()!;
    const cfg = (await prisma.algorithmConfiguration.findFirst({ where: { id: 'CFG-LEGACY-FIRST-FIT-V1' } })) ?? (await prisma.algorithmConfiguration.findFirst());
    assert.ok(cfg, 'AlgorithmConfiguration seed is required');
    await prisma.costingCurrency.upsert({ where: { code: 'USD' }, create: { code: 'USD', name: 'US Dollar', status: 'ACTIVE' }, update: {} });
    await prisma.containerType.upsert({ where: { code: shipping.type }, create: { code: shipping.type, description: 'C1 HQ', active: true }, update: { active: true } });
    await prisma.destinationPort.upsert({ where: { code: shipping.port }, create: { code: shipping.port, name: 'C1 Port', countryCode: 'GB', active: true }, update: {} });
    await prisma.incoterm.upsert({ where: { code: shipping.incoterm }, create: { code: shipping.incoterm, name: 'C1 Incoterm', active: true }, update: {} });
    const rate = await prisma.shippingCostRate.create({
      data: {
        destinationPortCode: shipping.port,
        incotermCode: shipping.incoterm,
        containerTypeCode: shipping.type,
        rateAmount: amount,
        currencyCode: 'USD',
        effectiveFrom: dateOnlyToUtc('2026-01-01'),
        active: true,
      },
    });
    const study = await prisma.containerStudy.create({
      data: {
        studyNumber: `CST-${up}-${Math.random().toString(36).slice(2, 8)}`,
        versionNo: 1,
        inquiryId,
        shipmentGroupId: groupId,
        customerId: `C-${stamp}`,
        status: 'CONFIRMED',
        stuffingMethod: 'Rolling',
        region: 'Europe',
        deliveryAllocationMode: 'ENTIRE_INQUIRY',
      },
    });
    const input = await prisma.containerStudyInputSnapshot.create({
      data: {
        snapshotId: `SNAP-${study.id}`,
        studyId: study.id,
        stuffingMethod: 'Rolling',
        region: 'Europe',
        deliveryAllocationMode: 'ENTIRE_INQUIRY',
        algorithmVersionCode: 'LEGACY',
        configurationId: cfg.id,
        configurationVersion: 'CFG-LEGACY-FIRST-FIT-V1',
        containerMasterPinJson: {},
        packingProfilePinJson: {},
        algorithmParameterPinJson: {},
      },
    });
    const result = await prisma.containerStudyResult.create({
      data: {
        resultId: `RES-${study.id}`,
        studyId: study.id,
        studyVersionNo: 1,
        inputSnapshotId: input.id,
        algorithmVersionCode: 'LEGACY',
        configurationVersion: 'CFG-LEGACY-FIRST-FIT-V1',
        containerMasterPinJson: {},
        packingProfilePinJson: {},
      },
    });
    await prisma.containerStudyResultContainer.create({ data: { resultId: result.id, containerIndex: 0, typeCode: shipping.type, drumCountQ3: 1 } });
    await prisma.containerStudy.update({ where: { id: study.id }, data: { currentSnapshotId: input.id, currentResultId: result.id } });
    const snapshot = await prisma.shipmentCostSnapshot.create({
      data: {
        inquiryId,
        shipmentGroupId: groupId,
        containerStudyId: study.id,
        containerStudyResultId: result.id,
        destinationPortCode: shipping.port,
        incotermCode: shipping.incoterm,
        rateAsOfDate: dateOnlyToUtc('2026-06-15'),
        totalAmount: amount,
        currencyCode: 'USD',
        lines: {
          create: {
            containerTypeCode: shipping.type,
            containerQuantity: 1,
            shippingCostRateId: rate.id,
            rateAmount: amount,
            currencyCode: 'USD',
            effectiveFrom: dateOnlyToUtc('2026-01-01'),
            lineTotal: amount,
          },
        },
      },
    });
    return { snapshot, study, rate };
  }

  /** Removes what pinShipmentCost and the offer left, so the inquiry can be deleted. */
  async function dropShipment(inquiryId: string) {
    const prisma = getPrisma()!;
    await prisma.financialOfferSnapshot.deleteMany({ where: { inquiryId } });
    await prisma.shipmentCostSnapshot.deleteMany({ where: { inquiryId } });
    const studies = await prisma.containerStudy.findMany({ where: { inquiryId }, select: { id: true } });
    await prisma.containerStudy.updateMany({ where: { inquiryId }, data: { currentSnapshotId: null, currentResultId: null } });
    await prisma.containerStudyResult.deleteMany({ where: { studyId: { in: studies.map((s) => s.id) } } });
    await prisma.containerStudyInputSnapshot.deleteMany({ where: { studyId: { in: studies.map((s) => s.id) } } });
    await prisma.containerStudy.deleteMany({ where: { inquiryId } });
    await prisma.containerShipmentGroup.deleteMany({ where: { inquiryId } });
  }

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
    await prisma.shippingCostRate.deleteMany({ where: { destinationPortCode: shipping.port } }).catch(() => undefined);
    await prisma.destinationPort.deleteMany({ where: { code: shipping.port } }).catch(() => undefined);
    await prisma.incoterm.deleteMany({ where: { code: shipping.incoterm } }).catch(() => undefined);
    await prisma.containerType.deleteMany({ where: { code: shipping.type } }).catch(() => undefined);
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
    // What the price carries is what is recorded: the shipping when the costing included freight, else nothing.
    const recorded = recordedFreightAtCost(priced);
    if (shipping > 0) assert.ok(recorded != null && Math.abs(recorded - shipping) <= 0.01, `recorded ${recorded} vs ${shipping}`);
    else assert.equal(recorded, null);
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

    assert.equal(qLine.pricingSnapshot!.v2CostingCalculationId, calc.id, 'the price records the costing it used');
    // The freight the price carries is recorded at Price time, and the staff read shows that amount.
    const recorded = recordedFreightAtCost(qLine);
    assert.ok(recorded != null && Math.abs(recorded - shipping) <= 0.01, `freightAtCost ${recorded} = the freight added ${shipping}`);

    // The group's container study is pinned with a real, non-zero shipment cost (2,800 USD for one container).
    const pinned = await pinShipmentCost(vip.id, group.id, 2800);
    const offer = await createFinancialOfferSnapshot(
      { inquiryId: vip.id, commercialPricingSnapshotIds: [qLine.pricingSnapshot!.id], shipmentCostSnapshotIds: [pinned.snapshot.id] },
      people.sales
    );
    // The group's freight is already in the costed line: the offer adds 0 for it, so the freight is in it once.
    assert.ok(Math.abs(Number(offer.snapshot.productsTotal) - expected) <= 0.01, `products ${offer.snapshot.productsTotal}`);
    const groupLine = offer.snapshot.shipmentLines.find((l) => l.shipmentGroupId === group.id)!;
    assert.equal(Number(groupLine.groupTotal), 2800, 'the group keeps its real shipment cost on the offer');
    assert.equal(groupLine.freightInProductPrices, true, 'and is marked as inside the cable prices');
    assert.equal(Number(offer.snapshot.shipmentTotal), 0, 'no second freight from the shipment group');
    assert.ok(Math.abs(Number(offer.snapshot.inquiryTotal) - expected) <= 0.01, `offer total = price + shipping once: ${offer.snapshot.inquiryTotal}`);

    // The Eland (VIP) screen: no sea-freight estimate on top of that offer.
    const screen = await attachInquiryCommercialPricing(await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: vip.id }, include: { lines: true } }));
    assert.deepEqual(screen.commercialFreightCoverage, { allGroupsCosted: true, costedContainers: 1, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 0 });
    assert.equal(resolveInquiryCommercialTotals({ productsTotal: 1, freightCoverage: screen.commercialFreightCoverage }).freightIncludedInPrices, true);
    const totals = resolveInquiryCommercialTotals({ productsTotal: screen.commercialProductsTotal, containerType: '40HQ', destination: 'Doncaster', containerCount: 1, freightCoverage: screen.commercialFreightCoverage });
    assert.equal(totals.freightTotal, 0);
    assert.ok(Math.abs(Number(totals.grandTotal) - expected) <= 0.01, `screen grand total ${totals.grandTotal}`);

    // The offer reads the costing the price used, not the inquiry line's current one: the line loses its costing
    // link, the price still carries the freight, so the group still adds 0.
    await prisma.financialOfferSnapshot.deleteMany({ where: { inquiryId: vip.id } });
    await prisma.commercialInquiryLine.updateMany({ where: { inquiryId: vip.id }, data: { costingCalculationId: null } });
    const again = await createFinancialOfferSnapshot(
      { inquiryId: vip.id, commercialPricingSnapshotIds: [qLine.pricingSnapshot!.id], shipmentCostSnapshotIds: [pinned.snapshot.id] },
      people.sales
    );
    assert.equal(Number(again.snapshot.shipmentTotal), 0, 'decided from the pricing snapshot');

    await dropShipment(vip.id);
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId: vip.id } });
    await prisma.commercialInquiryLine.updateMany({ where: { inquiryId: vip.id }, data: { costingRunId: null, costingCalculationId: null } });
  });

  it('the V2 Price (also Eland Calculate): freight on top with its insurance on the final price, and the pinned group adds 0 to the offer', async () => {
    const m = masters!;
    const prisma = getPrisma()!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'V2FREIGHT',
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    const calc = await prisma.costingCalculation.findUniqueOrThrow({ where: { id: line.costingCalculationId! } });
    // The costing included the container-study freight: 100 USD of containers plus 1 % insurance on its own price
    // (5,000 USD at costing time), so 150 recorded.
    const out = (calc.outputSnapshot ?? {}) as Record<string, unknown>;
    const costSheet = (out.costSheet ?? {}) as Record<string, unknown>;
    const csInput = (costSheet.input ?? {}) as Record<string, unknown>;
    await prisma.costingCalculation.update({
      where: { id: calc.id },
      data: {
        outputSnapshot: {
          ...out,
          freightIncluded: true,
          costSheet: {
            ...costSheet,
            freightIncluded: true,
            input: { ...csInput, shipping: { ...((csInput.shipping ?? {}) as Record<string, unknown>), ins: 0.01 } },
            result: { ...((costSheet.result ?? {}) as Record<string, unknown>), shipping: 150, insuranceCharged: true, totalPrice: 5000, quoteCurrency: 'USD' },
          },
        } as never,
      },
    });
    const group = await prisma.containerShipmentGroup.create({
      data: { inquiryId, groupCode: `GV2-${up}`, deliveryAllocationMode: 'ENTIRE_INQUIRY', incotermCode: 'CIF' },
    });

    await createV2QuotationDraft(inquiryId, people.sales, {});
    await persistV2QuotationPricing(inquiryId, people.sales, {});
    const qLine = await prisma.commercialQuotationLine.findFirstOrThrow({ where: { inquiryLineId: lineIds[0], quotation: { isCurrent: true } }, include: { pricingSnapshot: true } });
    const price = Math.round((Number(run.manufacturingCost) / 0.8) * 100) / 100;
    const freight = Math.round((100 + price * 0.01) * 100) / 100;
    const expected = price + freight;
    assert.ok(Math.abs(Number(qLine.pricingSnapshot!.finalSellingPrice) - expected) <= 0.01, `${qLine.pricingSnapshot!.finalSellingPrice} vs price + containers + insurance on the price ${expected}`);
    assert.equal(qLine.pricingSnapshot!.v2CostingCalculationId, calc.id, 'the price records the costing it used');
    // The freight the price carries (containers + insurance on the price) is recorded at Price time, and the staff
    // quotation read shows exactly that amount.
    const recorded = recordedFreightAtCost(qLine);
    assert.ok(recorded != null && Math.abs(recorded - freight) <= 0.01, `recorded ${recorded} vs ${freight}`);
    const current = await getV2CurrentQuotation(inquiryId, people.sales);
    const staffView = withLinesFreightAtCost(current!);
    assert.equal(staffView.lines.find((l) => l.id === qLine.id)?.freightAtCost, recorded, 'the staff read shows the recorded amount');

    const pinned = await pinShipmentCost(inquiryId, group.id, 2800);
    const offer = await createFinancialOfferSnapshot(
      { inquiryId, commercialPricingSnapshotIds: [qLine.pricingSnapshot!.id], shipmentCostSnapshotIds: [pinned.snapshot.id] },
      people.sales
    );
    assert.equal(Number(offer.snapshot.shipmentLines[0].groupTotal), 2800);
    assert.equal(Number(offer.snapshot.shipmentTotal), 0, 'the costed group adds 0');
    assert.ok(Math.abs(Number(offer.snapshot.inquiryTotal) - expected) <= 0.01, `offer total ${offer.snapshot.inquiryTotal} = price + shipping once`);

    await dropShipment(inquiryId);
  });

  /**
   * An Eland (VIP) inquiry priced from a CostSheet costing (with the container-study freight when `withFreight`), one
   * ENTIRE_INQUIRY shipment group pinned at 2,800 USD, ready for createFinancialOfferSnapshot.
   */
  async function vipPricedWithPinnedGroup(tag: string, withFreight: boolean) {
    const m = masters!;
    const prisma = getPrisma()!;
    const { lineIds } = await quotationWithCosting(
      stamp,
      `${tag}SRC`,
      [{ materialNumber: m.material, drums: [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    const source = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    await runQuotationFlowAction(source.inquiryId, { action: 'costing_complete' }, people.costing);
    const costed = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const calc = await prisma.costingCalculation.findUniqueOrThrow({ where: { id: costed.costingCalculationId! } });
    const out = (calc.outputSnapshot ?? {}) as Record<string, unknown>;
    const costSheet = (out.costSheet ?? {}) as Record<string, unknown>;
    await prisma.costingCalculation.update({
      where: { id: calc.id },
      data: {
        outputSnapshot: {
          ...out,
          freightIncluded: withFreight,
          costSheet: { ...costSheet, freightIncluded: withFreight, result: { ...((costSheet.result ?? {}) as Record<string, unknown>), shipping: withFreight ? 125 : 0, quoteCurrency: 'USD' } },
        } as never,
      },
    });
    const vip = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${tag}`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: `INQ-${stamp}-${tag}`,
        currency: 'USD',
        createdBy: people.sales.name,
        commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' },
        lines: {
          create: [
            {
              lineNumber: 1,
              materialNumber: m.material,
              cableDescription: `VIP cable ${stamp} ${tag}`,
              requestedLengthMeters: 1000,
              requestedQuantity: 1,
              status: 'COSTING_READY',
              costingRunId: costed.costingRunId,
              costingCalculationId: calc.id,
              materialCost: costed.materialCost,
              materialCostCurrency: 'USD',
            },
          ],
        },
      },
    });
    const group = await prisma.containerShipmentGroup.create({
      data: { inquiryId: vip.id, groupCode: `G-${tag}-${up}`.slice(0, 40), deliveryAllocationMode: 'ENTIRE_INQUIRY', incotermCode: 'CFR' },
    });
    await createQuotationFromInquiry({ inquiryId: vip.id }, people.sales);
    const quotation = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId: vip.id, isCurrent: true } });
    await priceQuotation(quotation.id, {}, people.sales);
    const qLine = await prisma.commercialQuotationLine.findFirstOrThrow({ where: { quotationId: quotation.id }, include: { pricingSnapshot: true } });
    const pinned = await pinShipmentCost(vip.id, group.id, 2800);
    const pins = { inquiryId: vip.id, commercialPricingSnapshotIds: [qLine.pricingSnapshot!.id], shipmentCostSnapshotIds: [pinned.snapshot.id] };
    const cleanup = async () => {
      await dropShipment(vip.id);
      await prisma.commercialQuotation.deleteMany({ where: { inquiryId: vip.id } });
      await prisma.commercialInquiryLine.updateMany({ where: { inquiryId: vip.id }, data: { costingRunId: null, costingCalculationId: null } });
    };
    return { inquiryId: vip.id, quotationId: quotation.id, pins, cleanup };
  }

  it('an offer made before the freight notes, with the same pins, is made again once and then reused', async () => {
    const prisma = getPrisma()!;
    const vip = await vipPricedWithPinnedGroup('RECR', true);
    const first = await createFinancialOfferSnapshot(vip.pins, people.sales);
    assert.equal(first.created, true);
    assert.equal(Number(first.snapshot.shipmentTotal), 0, 'the costed group adds 0');
    // The offer as it was stored before the notes: no FREIGHT_IN_PRODUCT_PRICES note, the group's freight in the total.
    await prisma.financialOfferSnapshot.update({
      where: { id: first.snapshot.id },
      data: { warningsJson: Prisma.JsonNull, shipmentTotal: 2800, inquiryTotal: Number(first.snapshot.productsTotal) + 2800 },
    });
    const remade = await createFinancialOfferSnapshot(vip.pins, people.sales);
    assert.equal(remade.created, true, 'same pins, but the stored freight differs: made again');
    assert.equal(remade.snapshot.versionNo, first.snapshot.versionNo + 1);
    assert.equal(Number(remade.snapshot.shipmentTotal), 0);
    assert.equal(remade.snapshot.shipmentLines[0].freightInProductPrices, true, 'with the note this time');
    const old = await prisma.financialOfferSnapshot.findUniqueOrThrow({ where: { id: first.snapshot.id } });
    assert.equal(old.isCurrent, false, 'the older offer is superseded');

    const reused = await createFinancialOfferSnapshot(vip.pins, people.sales);
    assert.equal(reused.created, false, 'nothing changed since: reused');
    assert.equal(reused.snapshot.id, remade.snapshot.id);
    assert.equal(await prisma.financialOfferSnapshot.count({ where: { inquiryId: vip.inquiryId } }), 2, 'made again once only');
    await vip.cleanup();
  });

  it('an offer whose freight did not change gives no new version (freight not in the prices)', async () => {
    const prisma = getPrisma()!;
    const vip = await vipPricedWithPinnedGroup('SAME', false);
    const first = await createFinancialOfferSnapshot(vip.pins, people.sales);
    assert.equal(first.created, true);
    assert.equal(Number(first.snapshot.shipmentTotal), 2800, 'the pinned group adds its real cost');
    assert.equal(first.snapshot.shipmentLines[0].freightInProductPrices, false);
    const again = await createFinancialOfferSnapshot(vip.pins, people.sales);
    assert.equal(again.created, false);
    assert.equal(again.snapshot.id, first.snapshot.id);
    assert.equal(again.snapshot.versionNo, first.snapshot.versionNo);
    assert.equal(await prisma.financialOfferSnapshot.count({ where: { inquiryId: vip.inquiryId } }), 1);
    await vip.cleanup();
  });

  it('a price worked out again on a changed cost, with the same pins, makes the offer again with the new money', async () => {
    const prisma = getPrisma()!;
    const vip = await vipPricedWithPinnedGroup('COST', false);
    const first = await createFinancialOfferSnapshot(vip.pins, people.sales);
    const line = await prisma.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: vip.inquiryId } });
    const run = await prisma.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    await prisma.costingRun.update({ where: { id: run.id }, data: { manufacturingCost: Number(run.manufacturingCost) * 2 } });
    await priceQuotation(vip.quotationId, {}, people.sales);
    const priced = await prisma.commercialPricingSnapshot.findUniqueOrThrow({ where: { id: vip.pins.commercialPricingSnapshotIds[0] } });
    assert.notEqual(priced.finalSellingPrice.toString(), first.snapshot.productLines[0].lineTotal, 'the price changed under the same id');

    const again = await createFinancialOfferSnapshot(vip.pins, people.sales);
    assert.equal(again.created, true);
    assert.equal(again.snapshot.productLines[0].lineTotal, priced.finalSellingPrice.toString());
    assert.equal(again.snapshot.productLines[0].unitPrice, priced.unitSellingPrice.toString());
    await prisma.costingRun.update({ where: { id: run.id }, data: { manufacturingCost: run.manufacturingCost } });
    await vip.cleanup();
  });

  it('a SUBMITTED quotation is refused: its offer is not made again, even without the freight notes', async () => {
    const prisma = getPrisma()!;
    const vip = await vipPricedWithPinnedGroup('SUBM', true);
    const first = await createFinancialOfferSnapshot(vip.pins, people.sales);
    await prisma.financialOfferSnapshot.update({ where: { id: first.snapshot.id }, data: { warningsJson: Prisma.JsonNull, shipmentTotal: 2800 } });
    await prisma.commercialQuotation.update({ where: { id: vip.quotationId }, data: { status: 'SUBMITTED' } });
    await assert.rejects(
      () => createFinancialOfferSnapshot(vip.pins, people.sales),
      (err: unknown) => err instanceof DomainError && err.details?.issueCode === 'PRICING_SNAPSHOT_REQUIRED'
    );
    const offers = await prisma.financialOfferSnapshot.findMany({ where: { inquiryId: vip.inquiryId } });
    assert.equal(offers.length, 1, 'no new version');
    assert.equal(offers[0].isCurrent, true);
    assert.equal(Number(offers[0].shipmentTotal), 2800, 'the submitted offer is left as it was');
    await vip.cleanup();
  });

  it('the V2 Price records the inquiry line costing its cost came from, and none when unknown (no run attached)', async () => {
    const prisma = getPrisma()!;
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'V2NORUN',
      [{ materialNumber: masters!.material, drums: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer }
    );
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    await createV2QuotationDraft(inquiryId, people.sales, {});
    // No costing run attached: the price is built on the line's stored material cost.
    await prisma.commercialInquiryLine.update({ where: { id: line.id }, data: { costingRunId: null } });
    await prisma.commercialQuotationLine.updateMany({ where: { inquiryLineId: line.id }, data: { costingRunId: null, materialCost: line.materialCost } });
    // A newer V2-channel calculation of the line that the cost did not come from.
    const own = await prisma.costingCalculation.findUniqueOrThrow({ where: { id: line.costingCalculationId! } });
    const newer = await prisma.costingCalculation.create({
      data: {
        calculationNumber: `${own.calculationNumber}-N`,
        inquiryId: own.inquiryId,
        inquiryLineId: line.id,
        materialNumber: own.materialNumber,
        costingDate: new Date(),
        // LOCKED and newest on the V2 channel: the Price readiness takes it as the line's V2 costing.
        status: 'LOCKED',
        workflowChannel: V2_COSTING_WORKFLOW_CHANNEL,
        outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: true },
      },
    });
    await persistV2QuotationPricing(inquiryId, people.sales, {});
    const priced = await prisma.commercialQuotationLine.findFirstOrThrow({ where: { inquiryLineId: line.id, quotation: { isCurrent: true } }, include: { pricingSnapshot: true } });
    assert.equal(priced.pricingSnapshot!.v2CostingCalculationId, own.id, `the line's own costing, not the newer ${newer.id}`);

    await prisma.commercialInquiryLine.update({ where: { id: line.id }, data: { costingCalculationId: null } });
    await persistV2QuotationPricing(inquiryId, people.sales, {});
    const unknown = await prisma.commercialQuotationLine.findFirstOrThrow({ where: { inquiryLineId: line.id, quotation: { isCurrent: true } }, include: { pricingSnapshot: true } });
    assert.equal(unknown.pricingSnapshot!.v2CostingCalculationId, null, 'unknown: none recorded, so no freight coverage is claimed');
    await prisma.commercialPricingSnapshot.updateMany({ where: { v2CostingCalculationId: newer.id }, data: { v2CostingCalculationId: null } });
    await prisma.commercialQuotationLine.updateMany({ where: { costingCalculationId: newer.id }, data: { costingCalculationId: null } });
    await prisma.costingCalculation.delete({ where: { id: newer.id } }).catch(() => undefined);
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

