/**
 * Owner decision (26 Dec): LE and EGP are one currency. On an ordinary quotation in EGP the approved rule stored in LE
 * gives its margin and its own discount limit. A VIP quotation keeps today's price: a rule counts only in its very code.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { createV2QuotationDraft, persistV2QuotationPricing } from './v2QuotationRepository';
import { priceQuotation } from './commercialPricingRepository';
import { calculateInquiry } from './vipCalculateService';
import { asAlarmCodeArray } from '../domain/pricingAlarms';
import { runQuotationFlowAction } from './quotationFlowService';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteSalesTeams, deleteTestInquiries, joinSalesTeam, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('LE and EGP are one currency when a pricing rule is matched', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CUR${Date.now().toString(36)}`;
  const material = `78${String(Date.now()).slice(-8)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  let vipId = '';
  let setAsideRules: string[] = [];
  let customer: RequestActor;

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.manager = await testPerson(stamp, 'mgr', 'SALES_MANAGER');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    await joinSalesTeam(stamp, people.manager, 'LOCAL');
    masters = await seedCostableMasters(stamp);
    setAsideRules = (await prisma.commercialPricingRule.findMany({ where: { workflowStatus: 'APPROVED' }, select: { id: true } })).map((r) => r.id);
    await prisma.commercialPricingRule.updateMany({ where: { id: { in: setAsideRules } }, data: { workflowStatus: 'DRAFT' } });
    await prisma.commercialPricingRule.create({
      data: {
        ruleCode: `GM20-LE-${stamp}`, ruleName: 'Gross margin 20% LE', scope: 'GLOBAL', ruleType: 'GROSS_MARGIN', scopeKey: `test-${stamp}`, percentageValue: 20, currency: 'LE', priority: 100,
        workflowStatus: 'APPROVED', status: 'ACTIVE', isCurrent: true, effectiveFrom: new Date('2026-01-01'), maxDiscountAllowed: 4, approvedBy: 'test', approvedAt: new Date(),
      },
    });
    const up = stamp.toUpperCase();
    await prisma.cableMaster.create({
      data: {
        materialNumber: material, itemCode: material, customerCode: `CC-${material}`, description: `NYY 0.6/1kV 4x70 sqmm Cu/PVC/PVC ${stamp}`, family: 'NYY', voltage: '0.6/1 kV', conductor: 'Copper', conductorSize: '70',
        cores: '4', insulation: 'PVC', sheath: 'PVC', diameter: 36, weight: 3400, approvalStatus: 'APPROVED', status: 'ACTIVE', uom: 'M', visibilityScope: 'GLOBAL', sourceBatch: stamp,
      },
    });
    await prisma.cableBomLine.createMany({
      data: [['CU', 2.69, 'CONDUCTOR'], ['INS', 0.42, 'INSULATION'], ['SH', 0.55, 'SHEATH']].map(([code, consumption, processStage]) => ({
        cableMaterialNumber: material, rawMaterialCode: `RM-${code}-${up}`, consumption: Number(consumption), processStage: String(processStage), uom: 'kg', bomVersion: 1, sourceBatch: stamp,
      })),
    });
    const company = await prisma.customer.create({ data: { code: `VIP-${stamp}`, name: `VIP ${stamp}`, status: 'ACTIVE', defaultInquiryProcessCode: 'VIP_FAST_TRACK' } });
    vipId = company.id;
    const user = await prisma.userAccount.create({
      data: { username: `vip-${stamp}`.toLowerCase(), email: `vip-${stamp}@test.local`.toLowerCase(), fullName: `VIP ${stamp}`, passwordHash: 'x', userType: 'customer', customerId: company.code, status: 'ACTIVE' },
    });
    customer = { id: user.id, name: user.fullName, email: user.email, userType: 'customer', vipCustomer: true, customerId: company.code, customerMasterIds: [company.id], customerScopeKeys: [company.code, company.id] };
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.financialOfferSnapshot.deleteMany({ where: { inquiry: { inquiryNumber: { startsWith: `INQ-${stamp}` } } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.commercialPricingRule.deleteMany({ where: { ruleCode: { endsWith: stamp } } });
    await prisma.commercialPricingRule.updateMany({ where: { id: { in: setAsideRules } }, data: { workflowStatus: 'APPROVED' } });
    await prisma.costingRun.deleteMany({ where: { materialNumber: material } });
    await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: material } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: material } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: material } });
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await prisma.customer.deleteMany({ where: { id: vipId } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  const quotationOf = (inquiryId: string) => getPrisma()!.commercialQuotation.findFirstOrThrow({ where: { inquiryId, isCurrent: true }, include: { lines: { include: { pricingSnapshot: true } } } });

  it('an EGP quotation takes the 20% of the LE rule, in EGP, and the rule\'s own discount limit', async () => {
    const { inquiryId } = await quotationWithCosting(stamp, 'EGP', [{ materialNumber: masters!.material, drums: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], { sales: people.sales, engineer: people.engineer });
    await getPrisma()!.commercialInquiry.update({ where: { id: inquiryId }, data: { currency: 'EGP' } });
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(inquiryId, people.sales, {});

    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { discountPercent: 3 } });
    let line = (await quotationOf(inquiryId)).lines[0];
    const snapshot = line.pricingSnapshot!;
    assert.equal(snapshot.currency, 'EGP', 'the price stays in the quotation\'s own code');
    assert.equal(Number(snapshot.percentageValue), 20);
    const run = await getPrisma()!.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    const base = Math.round((Number(run.manufacturingCost) / 0.8) * 100) / 100;
    assert.ok(Math.abs(Number(line.sellingPrice) - base * 0.97) < 0.02, `${line.sellingPrice} against ${base} less 3%`);
    assert.deepEqual(asAlarmCodeArray(line.alarmCodes).filter((c) => /FALLBACK|DISCOUNT/.test(c)), []);

    await persistV2QuotationPricing(inquiryId, people.sales, { terms: { discountPercent: 5 } });
    line = (await quotationOf(inquiryId)).lines[0];
    assert.ok(asAlarmCodeArray(line.alarmCodes).includes('DISCOUNT_ABOVE_LIMIT'), 'the rule allows 4%, not the 15% of the application');

    // The older Price route takes the same rule.
    await priceQuotation((await quotationOf(inquiryId)).id, { requestedDiscountPercentage: 0 }, people.sales);
    assert.ok(Math.abs(Number((await quotationOf(inquiryId)).lines[0].sellingPrice) - base) < 0.02);
  });

  it('a VIP quotation in EGP is priced as before: the LE rule does not reach it', async () => {
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-VIP`, customerId: `VIP-${stamp}`, customerMasterId: vipId, customerName: `VIP ${stamp}`, currency: 'EGP', incoterms: 'FOB', status: 'DRAFT', versionNo: 1, isCurrent: true, inquiryGroupKey: `INQ-${stamp}-VIP`,
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE', portalLifecycle: 'NOT_SUBMITTED', copperPriceRate: 9000, aluminiumPriceRate: 2500, deliveryDestination: 'Alexandria', incoterms: 'FOB' },
        lines: { create: [{ lineNumber: 1, materialNumber: material, cableDescription: `NYY 4x70 ${stamp}`, requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: 1000 }] },
      },
    });
    const result = await calculateInquiry(row.id, customer);
    assert.equal(result.status, 'COMPLETED', JSON.stringify(result.blockingReasons));
    const line = (await quotationOf(row.id)).lines[0];
    const run = await getPrisma()!.costingRun.findUniqueOrThrow({ where: { id: line.costingRunId! } });
    assert.equal(Number(line.sellingPrice), Number(run.manufacturingCost), 'no margin, as today');
    assert.ok(asAlarmCodeArray(line.alarmCodes).includes('FALLBACK_0PCT_MARGIN'));
  });
});
