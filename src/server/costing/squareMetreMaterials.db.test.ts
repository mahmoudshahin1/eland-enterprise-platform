import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import type { RequestActor } from '../auth';
import { getCostingPreview } from '../costingPreviewService';
import { runQuotationFlowAction } from '../quotationFlowService';
import { createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing } from '../v2QuotationRepository';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { setAdminSetting } from '../platform/settingsRegistry';
import { listSquareMetreMaterials, setKgPerSquareMetre } from './squareMetreMaterials';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** Tapes are used by the m2 and priced by the kg: the weight of one m2 brings them into the cost. */
describe('materials used by the square metre', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SM${Date.now().toString(36)}`;
  const tape = `WS-${stamp}`.toUpperCase();
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    masters = await seedCostableMasters(stamp);
    const prisma = getPrisma()!;
    await prisma.rawMaterial.create({ data: { code: tape, description: 'Water blocking tape', uom: 'kg', sourceBatch: stamp, priceStatus: 'CONFIGURED', currency: 'USD' } });
    await prisma.rawMaterialPrice.create({
      data: { rawMaterialCode: tape, price: 10, currency: 'USD', uom: 'kg', priceBasis: 'PER_KG', workflowStatus: 'APPROVED', isCurrent: true, temporalStatus: 'EFFECTIVE', effectiveFrom: new Date('2026-01-01'), priceDate: new Date('2026-01-01'), approvedBy: 'test', approvedAt: new Date(), sourceBatch: stamp },
    });
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.adminSetting.deleteMany({ where: { key: 'costing.approximateTapeWeights' } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.auditEvent.deleteMany({ where: { entity: 'RawMaterial', entityId: tape } });
    await cleanupCostableMasters(stamp, masters);
    await prisma.rawMaterialPrice.deleteMany({ where: { rawMaterialCode: tape } });
    await prisma.rawMaterial.deleteMany({ where: { code: tape } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  const quotation = async (name: string) =>
    (await quotationWithCosting(stamp, name, [{ materialNumber: masters!.material, drums: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], { sales: people.sales, engineer: people.engineer })).inquiryId;

  it('until the weight is entered the tape is costed with an approximate one, said to Costing, and the offer goes on', async () => {
    const prisma = getPrisma()!;
    const base = (await getCostingPreview(await quotation('ABASE'), people.costing)).total!;
    const bom = await prisma.cableBomLine.create({ data: { cableMaterialNumber: masters!.material, rawMaterialCode: tape, consumption: 35, uom: 'm2', processStage: 'SCREEN', bomVersion: 1, sourceBatch: stamp } });
    const id = await quotation('APPROX');
    const preview = await getCostingPreview(id, people.costing);
    assert.ok(preview.total! > base);
    assert.equal(preview.lines[0].bom.find((b) => b.materialCode === tape)?.kgPerKm, 5.6, '35 m2 at 0.16 kg');
    assert.match(JSON.stringify(preview.lines[0].warnings), /approximate weight of 0\.16 kg per m2/);
    await runQuotationFlowAction(id, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(id, people.sales);
    await persistV2QuotationPricing(id, people.sales);
    assert.ok((await issueV2Quotation(id, people.sales)).issuedAt);
    await prisma.cableBomLine.delete({ where: { id: bom.id } });
  });

  it('with approximate weights off, without the weight the tape is named; with it, it costs exactly what the same kg cost, and the offer needs no manager', async () => {
    const prisma = getPrisma()!;
    await setAdminSetting('costing.approximateTapeWeights', false);
    const base = (await getCostingPreview(await quotation('BASE'), people.costing)).total!;
    const bom = await prisma.cableBomLine.create({ data: { cableMaterialNumber: masters!.material, rawMaterialCode: tape, consumption: 35, uom: 'm2', processStage: 'SCREEN', bomVersion: 1, sourceBatch: stamp } });

    const missing = await getCostingPreview(await quotation('MISSING'), people.costing);
    assert.equal(missing.total, base, 'left out');
    assert.match(JSON.stringify(missing.lines[0].warnings), /weight of one m2 is not entered/);
    assert.deepEqual((await listSquareMetreMaterials()).find((m) => m.code === tape), { code: tape, description: 'Water blocking tape', kgPerM2: null, approximateKgPerM2: null, cables: 1 });

    await setKgPerSquareMetre(tape, '0.12', people.admin);
    const id = await quotation('WEIGHT');
    const weighed = await getCostingPreview(id, people.costing);
    assert.ok(weighed.total! > base, `${weighed.total} is more than ${base}`);
    assert.equal(weighed.lines[0].bom.find((b) => b.materialCode === tape)?.kgPerKm, 4.2);
    assert.doesNotMatch(JSON.stringify(weighed.lines[0].warnings), /m2/);
    await runQuotationFlowAction(id, { action: 'costing_complete' }, people.costing);
    assert.deepEqual((await prisma.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: id } })).alarmCodes, []);
    await createV2QuotationDraft(id, people.sales);
    await persistV2QuotationPricing(id, people.sales);
    assert.ok((await issueV2Quotation(id, people.sales)).issuedAt, 'issued without a Sales manager');

    // The same tape written as 4.2 kg costs the same, to the cent.
    await prisma.cableBomLine.update({ where: { id: bom.id }, data: { uom: 'kg', consumption: 4.2 } });
    assert.equal((await getCostingPreview(await quotation('KG'), people.costing)).total, weighed.total);
    await prisma.cableBomLine.delete({ where: { id: bom.id } });
  });

  it('a weight is a clear figure in kg, it can be cleared, and each change is in the audit trail', async () => {
    for (const bad of ['0', '-1', 'abc', '0,12', 0]) await assert.rejects(setKgPerSquareMetre(tape, bad, people.admin), /above zero/, String(bad));
    await assert.rejects(setKgPerSquareMetre(tape, '120', people.admin), /not grams/);
    await assert.rejects(setKgPerSquareMetre('NOPE', '1', people.admin), /not in Raw Materials/);
    assert.equal((await setKgPerSquareMetre(tape, null, people.admin)).kgPerM2, null);
    const audit = await getPrisma()!.auditEvent.findMany({ where: { entity: 'RawMaterial', entityId: tape }, orderBy: { at: 'asc' } });
    assert.deepEqual(audit.map((a) => (a.newValue as { kgPerM2: number | null }).kgPerM2), [0.12, null]);
  });
});
