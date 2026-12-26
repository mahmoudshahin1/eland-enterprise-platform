/**
 * The longest piece production makes of a cable, at the Technical Office: the drums chosen automatically never pass it,
 * the page shows it, and Release refuses a longer piece and names the line, before Costing done would.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { autoOptimizeInquiryLineDrumSchedule } from './commercialRepository';
import { runQuotationFlowAction } from './quotationFlowService';
import { getTechnicalOfficeQuotation, recalculateTechnicalOfficeQuotation, suggestTechnicalOfficeDrums, updateTechnicalOfficeLine } from './quotationFlowTechnicalRepository';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('The production length limit at the Technical Office', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `PLL${Date.now().toString(36)}`;
  const big = `DR26-${stamp.toUpperCase()}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    masters = await seedCostableMasters(stamp);
    // A drum that holds far more than the 2,500 m production makes of the test cable (36 mm, 3,400 kg/km).
    await getPrisma()!.drumMaster.create({
      data: { drumCode: big, drumType: 'Wooden', description: 'Wooden 2600', flange: 2600, barrel: 1200, innerWidth: 1700, outerWidth: 1900, capacity: 9000, maxWeight: 20000, emptyDrumNetWeightKg: 700, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', unitPrice: 400, priceCurrency: 'USD', sourceBatch: stamp },
    });
  });
  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.drumMaster.deleteMany({ where: { drumCode: big } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  const pieces = (rows: Array<{ noOfDrums: unknown; cuttingLengthM: unknown }>) => rows.map((r) => [Number(r.noOfDrums), Number(r.cuttingLengthM)]);

  it('is on the page, holds the automatic choice, and stops Release by line', async () => {
    const drum = { drumCode: big, noOfDrums: 1, cuttingLengthM: 1000 };
    const { inquiryId, lineIds } = await quotationWithCosting(stamp, 'LONG', [{ materialNumber: masters!.material, drums: [drum] }, { materialNumber: masters!.material, drums: [drum] }], { sales: people.sales, engineer: people.engineer }, { stopBeforeRelease: true });
    const view = await getTechnicalOfficeQuotation(inquiryId, people.engineer);
    assert.deepEqual(view.lines.map((l) => l.productionLimitM), [2500, 2500]);

    const suggestion = await suggestTechnicalOfficeDrums(inquiryId, lineIds[0], { totalLengthM: 5600 }, people.engineer);
    assert.deepEqual(pieces(suggestion.rows), [[2, 2500], [1, 600]]);

    // Typed by hand it may be saved, and Release says which line and how long it may be.
    await updateTechnicalOfficeLine(inquiryId, lineIds[1], { drumSchedule: { rows: [{ drumCode: big, noOfDrums: 1, cuttingLengthM: 3030 }], source: 'MANUAL' } }, people.engineer);
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'release' }, people.engineer), /Before you release: split the 3,030 m piece of line 2 \(this cable is made up to 2,500 m in one piece\)\./);

    // Drums that are still the automatic ones: Recalculate gives pieces production makes, and Release and Costing done take them.
    await updateTechnicalOfficeLine(inquiryId, lineIds[1], { requestedLengthMeters: 3030, drumSchedule: { rows: [{ drumCode: big, noOfDrums: 1, cuttingLengthM: 3030 }], source: 'AUTO' } }, people.engineer);
    await recalculateTechnicalOfficeQuotation(inquiryId, people.engineer);
    const after = await getTechnicalOfficeQuotation(inquiryId, people.engineer);
    assert.deepEqual(pieces((after.lines[1].drumSchedule as { rows: Array<{ noOfDrums: number; cuttingLengthM: number }> }).rows), [[1, 2500], [1, 530]]);
    await runQuotationFlowAction(inquiryId, { action: 'release' }, people.engineer);
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
  });

  it('a VIP inquiry chooses its drums as before', async () => {
    const make = (suffix: string, metadata: object) =>
      getPrisma()!.commercialInquiry.create({
        data: {
          inquiryNumber: `INQ-${stamp}-${suffix}`, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: `INQ-${stamp}-${suffix}`, currency: 'USD', createdBy: people.sales.name, commercialMetadata: metadata as object,
          lines: { create: [{ lineNumber: 1, materialNumber: masters!.material, cableDescription: 'NYY 4x70', requestedLengthMeters: 3000, requestedQuantity: 1 }] },
        },
        include: { lines: true },
      });
    const vip = await make('VIP', { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' });
    const ordinary = await make('ORD', { workflowChannel: 'V2_CONFIGURATION', inquiryProcessSource: 'CREATED_BY_SALES' });
    const admin: RequestActor = { ...people.sales, roles: ['ADMIN'], role: 'ADMIN' };
    const chosen = async (q: typeof vip) => pieces(((await autoOptimizeInquiryLineDrumSchedule(q.id, q.lines[0].id, { totalLengthM: 3000 }, admin)).schedule as { rows: Array<{ noOfDrums: number; cuttingLengthM: number }> }).rows);
    assert.deepEqual(await chosen(vip), [[1, 3000]]);
    assert.deepEqual(await chosen(ordinary), [[1, 2500], [1, 500]]);
  });
});
