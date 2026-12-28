/**
 * Owner decision 24 Dec, end to end on a real database. A VIP (Eland) Calculate with no approved pricing rule and no
 * rate for the quotation currency keeps its figures, warns the customer and Sales in words, and asks no approval.
 * With the rule and the rate there is no warning. On a quotation Sales made, the missing rate is a pricing alarm:
 * Costing reads it, and Sales approves it with a reason as any other.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { calculateInquiry, projectCalculateResultForActor } from './vipCalculateService';
import { sendInquiryToSales } from './commercialRepository';
import { attachInquiryCommercialPricing } from './commercialLinePricingAttach';
import {
  approveV2Quotation,
  createV2QuotationDraft,
  getV2CurrentQuotation,
  issueV2Quotation,
  persistV2QuotationPricing,
} from './v2QuotationRepository';
import { salesPricingApprovalFor } from './salesPricingApproval';
import { salesOfferOwnerViewFor } from './salesOfferOwnerGuard';
import { v2QuotationReadHandler } from './v2InquiryConfigurationRoutes';
import { approvalWaitingInquiryIds } from './salesApprovalQueue';
import { getCostingPreview } from './costingPreviewService';
import { runQuotationFlowAction } from './quotationFlowService';
import type { RequestActor } from './auth';
import {
  cleanupCostableMasters,
  deleteSalesTeams,
  joinSalesTeam,
  quotationWithCosting,
  seedCostableMasters,
  testPerson,
  type CostableMasters,
} from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

const NO_RULE = 'No approved pricing rule: this price is the cost, with no margin.';
const NO_RATE = 'No exchange rate for EUR: amounts were converted at 1. Check before using this price.';

describe('VIP price worked out with missing data: the warning, on a real database', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `VPW${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  // An official cable number (eight digits or more): the approved catalog cable a VIP customer calculates.
  const material = `77${String(Date.now()).slice(-8)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  let customerMasterId = '';
  let customer: RequestActor;
  /** Approved pricing rules and EUR rates of the database, set aside while the test runs and put back after. */
  let setAsideRules: string[] = [];
  let setAsideRates: string[] = [];
  /** Drums of the database with no price (the official Drum Master): priced while the test runs, or each quotation warns of them. */
  let pricedDrums: string[] = [];
  let server: Server;
  let base = '';
  const actors: Record<string, RequestActor> = {};
  const ids = { missing: '', present: '', atOne: '' };
  let missingSellingPrice = 0;

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    people.rep = await testPerson(stamp, 'rep', 'SALES_REPRESENTATIVE');
    people.manager = await testPerson(stamp, 'mgr', 'SALES_MANAGER');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    await joinSalesTeam(stamp, people.manager, 'LOCAL');
    masters = await seedCostableMasters(stamp);
    pricedDrums = (await prisma.drumMaster.findMany({ where: { unitPrice: null, drumCode: { not: masters.drums.unpriced } }, select: { id: true } })).map((d) => d.id);
    await prisma.drumMaster.updateMany({ where: { id: { in: pricedDrums } }, data: { unitPrice: 100, priceCurrency: 'USD' } });

    setAsideRules = (await prisma.commercialPricingRule.findMany({ where: { isCurrent: true, workflowStatus: 'APPROVED' }, select: { id: true } })).map((r) => r.id);
    await prisma.commercialPricingRule.updateMany({ where: { id: { in: setAsideRules } }, data: { isCurrent: false } });
    setAsideRates = (await prisma.costingExchangeRate.findMany({ where: { isCurrent: true, OR: [{ fromCurrency: 'EUR' }, { toCurrency: 'EUR' }] }, select: { id: true } })).map((r) => r.id);
    await prisma.costingExchangeRate.updateMany({ where: { id: { in: setAsideRates } }, data: { isCurrent: false } });

    await prisma.cableMaster.create({
      data: {
        materialNumber: material, itemCode: material, customerCode: `CC-${material}`, description: `NYY 0.6/1kV 4x70 sqmm Cu/PVC/PVC ${stamp}`,
        family: 'NYY', voltage: '0.6/1 kV', conductor: 'Copper', conductorSize: '70', cores: '4', insulation: 'PVC', sheath: 'PVC', diameter: 36,
        weight: 3400, approvalStatus: 'APPROVED', status: 'ACTIVE', uom: 'M', visibilityScope: 'GLOBAL', sourceBatch: stamp,
      },
    });
    await prisma.cableBomLine.createMany({
      data: [
        { rawMaterialCode: `RM-CU-${up}`, consumption: 2.69, processStage: 'CONDUCTOR' },
        { rawMaterialCode: `RM-INS-${up}`, consumption: 0.42, processStage: 'INSULATION' },
        { rawMaterialCode: `RM-SH-${up}`, consumption: 0.55, processStage: 'SHEATH' },
      ].map((b) => ({ cableMaterialNumber: material, ...b, uom: 'kg', bomVersion: 1, sourceBatch: stamp })),
    });

    const row = await prisma.customer.create({ data: { code: `VIP-${stamp}`, name: `Eland ${stamp}`, status: 'ACTIVE', defaultInquiryProcessCode: 'VIP_FAST_TRACK' } });
    customerMasterId = row.id;
    const user = await prisma.userAccount.create({
      data: { username: `eland-${stamp}`.toLowerCase(), email: `eland-${stamp}@test.local`.toLowerCase(), fullName: `Eland ${stamp}`, passwordHash: 'x', userType: 'customer', customerId: row.code, status: 'ACTIVE' },
    });
    customer = { id: user.id, name: user.fullName, email: user.email, userType: 'customer', vipCustomer: true, customerId: row.code, customerMasterIds: [row.id], customerScopeKeys: [row.code, row.id] };
    actors.customer = customer;
    actors.sales = people.manager;

    const app = express();
    app.get(
      '/api/v2/inquiries/:id/quotation',
      v2QuotationReadHandler({
        authenticate: async (req, res) => {
          const actor = actors[String(req.headers.authorization || '').replace(/^Bearer /, '')];
          if (!actor) res.status(401).json({ error: 'Sign in is required.' });
          return actor ?? null;
        },
        authorizeView: async () => undefined,
        getQuotation: getV2CurrentQuotation,
        pricingApprovalFor: salesPricingApprovalFor,
        offerOwnerFor: salesOfferOwnerViewFor,
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2/inquiries`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({
      where: { OR: [{ customerMasterId }, { inquiryNumber: { startsWith: `INQ-${stamp}` } }] },
      select: { id: true },
    });
    const inquiryIds = inquiries.map((i) => i.id);
    await prisma.commercialInquiryLine.updateMany({ where: { inquiryId: { in: inquiryIds } }, data: { costingCalculationId: null } });
    await prisma.financialOfferSnapshot.deleteMany({ where: { inquiryId: { in: inquiryIds } } }).catch(() => undefined);
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: inquiryIds } } }).catch(() => undefined);
    await prisma.costingCalculation.deleteMany({ where: { inquiryId: { in: inquiryIds } } }).catch(() => undefined);
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } }).catch(() => undefined);
    await prisma.costingRun.deleteMany({ where: { materialNumber: material } }).catch(() => undefined);
    await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: material } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: material } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: material } });
    await prisma.commercialPricingRule.deleteMany({ where: { ruleCode: { endsWith: up } } });
    await prisma.costingExchangeRate.deleteMany({ where: { code: { endsWith: up } } });
    await prisma.commercialPricingRule.updateMany({ where: { id: { in: setAsideRules } }, data: { isCurrent: true } });
    await prisma.costingExchangeRate.updateMany({ where: { id: { in: setAsideRates } }, data: { isCurrent: true } });
    await prisma.drumMaster.updateMany({ where: { id: { in: pricedDrums } }, data: { unitPrice: null, priceCurrency: null } });
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await prisma.customer.deleteMany({ where: { id: customerMasterId } }).catch(() => undefined);
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  /** A VIP customer's inquiry in EUR with one approved catalog cable, ready for Calculate. */
  async function vipInquiry(suffix: string, quantities: object = { requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: 1000 }): Promise<string> {
    const prisma = getPrisma()!;
    const row = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${suffix}`,
        customerId: `VIP-${stamp}`,
        customerMasterId,
        customerName: `Eland ${stamp}`,
        currency: 'EUR',
        incoterms: 'FOB',
        status: 'DRAFT',
        versionNo: 1,
        isCurrent: true,
        inquiryGroupKey: `INQ-${stamp}-${suffix}`,
        commercialMetadata: {
          workflowChannel: 'V2_CONFIGURATION',
          inquiryProcessCode: 'VIP_FAST_TRACK',
          inquiryProcessSource: 'CUSTOMER_OVERRIDE',
          portalLifecycle: 'NOT_SUBMITTED',
          copperPriceRate: 9000,
          aluminiumPriceRate: 2500,
          deliveryDestination: 'Alexandria',
          incoterms: 'FOB',
        },
        lines: { create: [{ lineNumber: 1, materialNumber: material, cableDescription: `NYY 4x70 ${stamp}`, ...quantities }] },
      },
    });
    return row.id;
  }

  async function addEurRate(rate: number) {
    await getPrisma()!.costingExchangeRate.create({
      data: { code: `EUR-LE-${rate}-${up}`, name: `EUR to LE ${stamp}`, fromCurrency: 'EUR', toCurrency: 'LE', rate, status: 'ACTIVE', workflowStatus: 'ACTIVE', isCurrent: true, effectiveFrom: new Date('2026-01-01'), createdBy: 'test' },
    });
  }

  async function quotationOf(inquiryId: string) {
    return getPrisma()!.commercialQuotation.findFirstOrThrow({ where: { inquiryId, isCurrent: true }, include: { lines: true } });
  }

  const read = async (who: 'customer' | 'sales', inquiryId: string) => {
    const res = await fetch(`${base}/${inquiryId}/quotation`, { headers: { Authorization: `Bearer ${who}` } });
    assert.equal(res.status, 200, who);
    return (await res.json()) as { quotation: Record<string, unknown>; pricingAlarm?: { applies: boolean; approvalRequiredLines: unknown[] } };
  };

  it('no pricing rule and no EUR rate: Calculate still completes and warns in words, and the price is the cost', async () => {
    ids.missing = await vipInquiry('MISSING');
    const result = await calculateInquiry(ids.missing, customer);
    assert.equal(result.status, 'COMPLETED', JSON.stringify(result.blockingReasons));
    assert.deepEqual(result.priceWarnings, [NO_RULE, NO_RATE]);
    assert.deepEqual(projectCalculateResultForActor(result, customer).priceWarnings, [NO_RATE], 'the customer is not told about the margin');

    const quotation = await quotationOf(ids.missing);
    const codes = quotation.lines[0].alarmCodes as string[];
    assert.ok(codes.includes('FALLBACK_0PCT_MARGIN') && codes.includes('QUOTE_FX_NOT_CONFIGURED'), codes.join(' '));
    const line = await getPrisma()!.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: ids.missing }, select: { costingRunId: true } });
    const run = await getPrisma()!.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    assert.ok(Number(run.manufacturingCost) > 0);
    missingSellingPrice = Number(quotation.lines[0].sellingPrice);
    assert.equal(missingSellingPrice, Number(run.manufacturingCost), '0% margin: the price is the cost');
  });

  it('Sales reads both warnings, the customer only the rate one on the quotation, with no approval asked', async () => {
    const mine = await read('customer', ids.missing);
    assert.deepEqual(mine.quotation.priceWarnings, [NO_RATE]);
    assert.doesNotMatch(JSON.stringify(mine), /alarmCodes|FALLBACK|NOT_CONFIGURED/);
    const sales = await read('sales', ids.missing);
    assert.deepEqual(sales.quotation.priceWarnings, [NO_RULE, NO_RATE]);
    assert.equal(sales.pricingAlarm?.applies, false);
  });

  it('a VIP quotation waits for no alarm approval: Sales approves and issues it without a reason, the warning stays', async () => {
    await sendInquiryToSales(ids.missing, { fulfillmentType: 'DIRECT_ORDER' }, customer);
    assert.equal((await approvalWaitingInquiryIds(people.manager)).includes(ids.missing), false);
    const approved = await approveV2Quotation(ids.missing, people.manager);
    assert.ok(approved.quotationApprovedAt);
    assert.equal(approved.pricingAlarmApprovalReason, null);
    const issued = await issueV2Quotation(ids.missing, people.manager);
    assert.ok(issued.issuedAt, 'the missing data blocks nothing');
    assert.deepEqual((await read('customer', ids.missing)).quotation.priceWarnings, [NO_RATE]);
  });

  it('with the pricing rule and the rate there is no warning', async () => {
    const prisma = getPrisma()!;
    await addEurRate(58);
    await prisma.commercialPricingRule.create({
      data: {
        ruleCode: `GM20-EUR-${up}`, ruleName: `Gross margin 20% EUR ${stamp}`, scope: 'GLOBAL', ruleType: 'GROSS_MARGIN', scopeKey: `test-${stamp}`,
        percentageValue: 20, currency: 'EUR', priority: 100, workflowStatus: 'APPROVED', status: 'ACTIVE', isCurrent: true,
        effectiveFrom: new Date('2026-01-01'), approvedBy: 'test', approvedAt: new Date(),
      },
    });
    ids.present = await vipInquiry('PRESENT');
    const result = await calculateInquiry(ids.present, customer);
    assert.equal(result.status, 'COMPLETED', JSON.stringify(result.blockingReasons));
    assert.equal('priceWarnings' in result, false);
    const codes = (await quotationOf(ids.present)).lines[0].alarmCodes as string[];
    assert.equal(codes.includes('FALLBACK_0PCT_MARGIN') || codes.includes('QUOTE_FX_NOT_CONFIGURED'), false, codes.join(' '));
    for (const who of ['customer', 'sales'] as const) assert.equal('priceWarnings' in (await read(who, ids.present)).quotation, false, who);
  });

  it('a missing rate is converted at 1: the same price as a rate of 1, with no rate warning', async () => {
    const prisma = getPrisma()!;
    await prisma.commercialPricingRule.updateMany({ where: { ruleCode: `GM20-EUR-${up}` }, data: { isCurrent: false } });
    await prisma.costingExchangeRate.updateMany({ where: { code: `EUR-LE-58-${up}` }, data: { isCurrent: false } });
    await addEurRate(1);
    ids.atOne = await vipInquiry('ATONE');
    const result = await calculateInquiry(ids.atOne, customer);
    assert.equal(result.status, 'COMPLETED', JSON.stringify(result.blockingReasons));
    assert.deepEqual(result.priceWarnings, [NO_RULE]);
    assert.equal(Number((await quotationOf(ids.atOne)).lines[0].sellingPrice), missingSellingPrice);
    await prisma.costingExchangeRate.updateMany({ where: { code: `EUR-LE-1-${up}` }, data: { isCurrent: false } });
  });

  it('on a Sales quotation the missing rate is a pricing alarm: Costing reads it and Sales approves it with a reason', async () => {
    const { inquiryId } = await quotationWithCosting(
      stamp,
      'SALES',
      [{ materialNumber: masters!.material, drums: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.rep, engineer: people.engineer }
    );
    await getPrisma()!.commercialInquiry.update({ where: { id: inquiryId }, data: { currency: 'EUR' } });
    const preview = await getCostingPreview(inquiryId, people.costing);
    assert.ok(preview.lines[0].warnings.includes('ALARM: No exchange rate for EUR: amounts were converted at 1.'), preview.lines[0].warnings.join(' | '));

    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(inquiryId, people.rep, {});
    await persistV2QuotationPricing(inquiryId, people.rep, {});
    const codes = (await quotationOf(inquiryId)).lines[0].alarmCodes as string[];
    assert.ok(codes.includes('QUOTE_FX_NOT_CONFIGURED'), codes.join(' '));
    assert.ok((await approvalWaitingInquiryIds(people.manager)).includes(inquiryId));
    await assert.rejects(approveV2Quotation(inquiryId, people.manager), /reason of at least 10 characters/);
    await assert.rejects(issueV2Quotation(inquiryId, people.rep), /must be approved before issue/);
    await approveV2Quotation(inquiryId, people.manager, { alarmApprovalReason: 'Rate confirmed with Treasury.' });
    assert.ok((await issueV2Quotation(inquiryId, people.rep)).issuedAt);
    assert.equal('priceWarnings' in (await read('sales', inquiryId)).quotation, false, 'a Sales quotation keeps its alarm list, not the VIP warning');
  });

  it('a price worked out once per drum waits for a new Calculate, which costs the line once', async () => {
    const prisma = getPrisma()!;
    const id = await vipInquiry('OLD', { requestedQuantity: 4, requestedLengthMeters: 1000, cuttingLengthMeters: 250 });
    await calculateInquiry(id, customer);
    const runOf = async () => prisma.costingRun.findUniqueOrThrow({ where: { id: (await prisma.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: id } })).costingRunId! } });
    // As stored before the fix.
    await prisma.costingRun.update({ where: { id: (await runOf()).id }, data: { quantity: 4 } });
    await assert.rejects(sendInquiryToSales(id, { fulfillmentType: 'DIRECT_ORDER' }, customer), /Press Calculate again/);
    await calculateInquiry(id, customer);
    assert.equal(Number((await runOf()).quantity), 1);
    await sendInquiryToSales(id, { fulfillmentType: 'DIRECT_ORDER' }, customer);
    // Once sent, the version cannot be calculated: the refusal names the copy.
    await prisma.costingRun.update({ where: { id: (await runOf()).id }, data: { quantity: 4 } });
    await assert.rejects(approveV2Quotation(id, people.manager), /Copy it to a new version, then Calculate/);
  });

  it('a line on several drums is costed and priced over its total metres once, and the offer and order quantity is km', async () => {
    const onDrums = (count: number, metres: number) => ({
      requestedQuantity: count,
      requestedLengthMeters: count * metres,
      cuttingLengthMeters: metres,
      drumSchedule: { rows: [{ drumCode: 'EWD630-T06', noOfDrums: count, cuttingLengthM: metres, drumTolerancePercent: 0, drumToleranceNegativePercent: 0, drumTolerancePositivePercent: 0 }], source: 'MANUAL', lifecycleStatus: 'CONFIRMED', versionNo: 1, confirmedAt: '2026-12-26T00:00:00.000Z', cableTolerancePercent: 0 },
    });
    const figures = async (suffix: string, quantities?: object) => {
      const id = await vipInquiry(suffix, quantities);
      const result = await calculateInquiry(id, customer);
      assert.equal(result.status, 'COMPLETED', JSON.stringify(result.blockingReasons));
      const line = (await quotationOf(id)).lines[0];
      // The inquiry page keeps the price: drums on the request never read against km on the offer.
      const shown = await attachInquiryCommercialPricing(await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id }, include: { lines: true } }) as never) as unknown as { commercialValueState: string };
      assert.equal(shown.commercialValueState, 'PRICED', suffix);
      const snapshot = await getPrisma()!.commercialPricingSnapshot.findUniqueOrThrow({ where: { quotationLineId: line.id } });
      return {
        materialCost: Number(line.materialCost), sellingPrice: Number(line.sellingPrice), perKm: Number(snapshot.unitSellingPrice),
        quantity: Number(line.quantity), uom: line.quantityUom, drums: line.drumQuantity === null ? null : Number(line.drumQuantity),
      };
    };
    const whole = await figures('WHOLE');
    assert.deepEqual(await figures('DRUMS', onDrums(4, 250)), { ...whole, drums: 4 });
    const half = await figures('HALF', { requestedQuantity: 1, requestedLengthMeters: 500, cuttingLengthMeters: 500 });
    assert.equal(half.quantity, 0.5, '500 m is half a km');
    assert.deepEqual(await figures('HALF2', onDrums(2, 250)), { ...half, drums: 2 });
    assert.equal((await figures('FOURKM', { requestedQuantity: 1, requestedLengthMeters: 4000, cuttingLengthMeters: 4000 })).quantity, 4);
  });
});
