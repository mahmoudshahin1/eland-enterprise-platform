/**
 * R13-14.5 on the database: a price typed in the quotation counts there at once, with an alarm; Costing done passes with
 * it and locks the total the preview showed; approving keeps the total, rejecting takes it out; a rejection after Costing
 * done leaves the locked figures and is said to Costing (with the material) and to Sales pricing (without it).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { processPriceWorkflowAction } from '../governanceRepository';
import { getCostingPreview } from '../costingPreviewService';
import { runQuotationFlowAction } from '../quotationFlowService';
import { getV2QuotationReadiness } from '../v2QuotationRepository';
import { ALARM_PRICE_NOT_APPROVED, pricingAlarmsFromCostGates } from '../../domain/pricingAlarms';
import { TYPED_PRICE_EVENT, decideQuotationMaterialPrice, typeQuotationMaterialPrices } from './quotationMissingPriceService';
import { rejectedPriceNotices } from './rejectedPriceNotices';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('R13-14.5: a typed price in the quotation\'s cost', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `TC${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const missing = `RM-NOPRICE-${up}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters;

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.manager = await testPerson(stamp, 'mona', 'COSTING_MANAGER');
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    const prices = await prisma.rawMaterialPrice.findMany({ where: { rawMaterialCode: { in: masters.rawMaterials } }, select: { id: true } });
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: prices.map((r) => r.id) } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ userAccountId: { in: users.map((u) => u.id) } }, { eventCode: TYPED_PRICE_EVENT, message: { contains: up } }] } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  async function fresh(name: string) {
    await getPrisma()!.rawMaterialPrice.updateMany({ where: { rawMaterialCode: missing }, data: { status: 'INACTIVE', isCurrent: false } });
    return quotationWithCosting(stamp, name, [{ materialNumber: masters.unpricedMaterial, drums: [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], people as never);
  }
  const type = async (id: string, price: string, replaces: string | null = null) =>
    (await typeQuotationMaterialPrices(id, { prices: [{ materialCode: missing, price, currency: 'USD', per: 'tonne', replaces }] }, people.costing)).saved[0].priceId;
  const look = async (id: string) => {
    const p = await getCostingPreview(id, people.costing);
    return { total: p.total!, costPerKg: p.lines[0].bom!.find((b) => b.materialCode === missing)!.costPerKg, warnings: p.lines[0].warnings, passes: p.costingDoneWouldPass };
  };
  const alarm = (amount: string) => `${missing}: ${amount} USD per tonne, not approved yet.`;
  const isMissing = (w: string) => w.startsWith(`Missing price: ${missing}`);

  it('counts at once with one alarm; approving keeps the total and clears it; another quotation counts it only then', async () => {
    const { inquiryId: id } = await fresh('A');
    const { inquiryId: other } = await quotationWithCosting(stamp, 'A2', [{ materialNumber: masters.unpricedMaterial, drums: [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], people as never);
    const zero = await look(id);
    assert.equal(zero.costPerKg, 0);
    assert.equal(zero.warnings.filter((w) => w.includes(missing)).length, 1, `the missing price is said once: ${JSON.stringify(zero.warnings)}`);
    const priceId = await type(id, '2150');
    const typed = await look(id);
    assert.ok(typed.total > zero.total, 'the total changed at once');
    assert.ok(typed.costPerKg! > 0);
    assert.deepEqual(typed.warnings.filter((w) => w.includes(missing)), [alarm('2,150')]);
    assert.equal(typed.passes, true);
    assert.equal((await look(other)).total, zero.total, 'the other quotation still counts it as missing');
    await decideQuotationMaterialPrice(id, priceId, { decision: 'approve' }, people.manager);
    const approved = await look(id);
    assert.equal(approved.total, typed.total);
    assert.deepEqual(approved.warnings.filter((w) => w.includes(missing)), []);
    assert.equal((await look(other)).total, typed.total);
  });

  it('rejecting takes it out of the total and brings the missing-price alarm back', async () => {
    const { inquiryId: id } = await fresh('B');
    const zero = await look(id);
    const priceId = await type(id, '3000');
    await decideQuotationMaterialPrice(id, priceId, { decision: 'reject', reason: 'Too high' }, people.manager);
    const after = await look(id);
    assert.equal(after.total, zero.total);
    assert.ok(after.warnings.some(isMissing));
    const again = await type(id, '2500');
    const first = await look(id);
    await type(id, '2600', again);
    assert.ok((await look(id)).total > first.total, 'Change counts at once too');
  });

  it('Costing done passes, locks the previewed total and which price it used; a later rejection changes no figure and is said', async () => {
    const prisma = getPrisma()!;
    const { inquiryId: id, lineIds } = await fresh('C');
    const priceId = await type(id, '2150');
    const preview = await look(id);
    const done = await runQuotationFlowAction(id, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES');
    const locked = async () => (await prisma.costingCalculation.findFirstOrThrow({ where: { inquiryLineId: lineIds[0] }, orderBy: { createdAt: 'desc' } })).outputSnapshot as any;
    const snapshot = await locked();
    assert.equal(Number(snapshot.totals.lineTotal), preview.total);
    assert.deepEqual(pricingAlarmsFromCostGates(snapshot.gates), [ALARM_PRICE_NOT_APPROVED]);
    const material = (code: string) => snapshot.costSheet.input.materials.find((m: any) => m.code === code);
    assert.deepEqual([material(missing).priceId, material(missing).priceApproved], [priceId, false]);
    assert.equal(material(`RM-INS-${up}`).priceApproved, true);

    const sales = async () => (await getV2QuotationReadiness(id, people.sales, 'CREATE_DRAFT')).warnings;
    assert.deepEqual((await rejectedPriceNotices(id, people.costing)).notices, []);
    assert.ok(!(await sales()).some((w) => /rejected/.test(w)));
    await processPriceWorkflowAction(priceId, 'REJECT', { comment: 'No offer' }, people.manager);
    assert.deepEqual(await locked(), snapshot, 'the locked figures do not change');
    assert.deepEqual((await rejectedPriceNotices(id, people.costing)).notices, [`${missing} price was rejected after Costing done. Calculate again.`]);
    const told = (await sales()).filter((w) => /rejected/.test(w));
    assert.deepEqual(told, ['A raw material price was rejected after Costing done. Costing has to calculate again.']);
    await assert.rejects(rejectedPriceNotices(id, people.sales), /Only Costing/);
  });
});
