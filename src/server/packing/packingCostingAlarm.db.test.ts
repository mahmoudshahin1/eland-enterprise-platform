import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteSalesTeams, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { runQuotationFlowAction } from '../quotationFlowService';
import { getCostingPreview } from '../costingPreviewService';
import { pricingAlarmLabel } from '../../domain/pricingAlarms';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-7A and Costing: Costing always computes a line and records an alarm for what is missing. A cable packed in spools or
 * coils has no packing price yet, so its line is costed and carries "the chosen packing has no price"; a cable on drums and a
 * cable with Packing off do not. The alarm never refuses Costing.
 */
describe('R13-7A Costing records the alarm for a packing without a price (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `PC${Date.now().toString(36)}`;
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
    await deleteTestInquiries(`INQ-${stamp}`);
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    await prisma.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: ids } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('the alarm and the priced drums come from the resolved plan, not from the columns stored on the line; nothing is refused', async () => {
    const m = masters!;
    const drum = [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }];
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'PACKALARM',
      [
        { materialNumber: m.material, drums: drum },
        { materialNumber: m.material, drums: drum },
        { materialNumber: m.material, drums: drum },
        { materialNumber: m.material, drums: drum },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    const prisma = getPrisma()!;
    const setPacking = (id: string, plan: unknown, columns: Record<string, unknown> = {}) =>
      prisma.commercialInquiryLine.update({ where: { id }, data: { packingEnabled: true, packingPlan: plan as never, ...columns } });
    // Cable 1: two plywood spools by hand. Cable 2: a drum by hand. Cable 3: Packing off.
    // Cable 4: a drum then a spool by hand, with the line's stored columns still saying "drum" (stale): the plan decides.
    await setPacking(lineIds[0], { source: 'MANUAL', rows: [{ packingKind: 'COIL', code: 'PWD02', coilType: 'PLYWOOD_SPOOL', pieceLengthM: 500, pieces: 2 }] });
    await setPacking(lineIds[1], { source: 'MANUAL', rows: [{ packingKind: 'DRUM', code: m.drums.large, pieceLengthM: 1000, pieces: 1 }] });
    await setPacking(lineIds[3], { source: 'MANUAL', rows: [{ packingKind: 'DRUM', code: m.drums.large }, { packingKind: 'COIL', code: 'PWD02', coilType: 'PLYWOOD_SPOOL', pieceLengthM: 500, pieces: 1 }] }, { packingType: 'DRUM', reelCode: m.drums.large });

    // What Costing sees before Costing done: the alarm is a warning on the line (it does not stop Costing done).
    const preview = await getCostingPreview(inquiryId, people.costing);
    const words = pricingAlarmLabel('PACKING_NOT_PRICED');
    assert.ok(preview.lines[0].warnings.includes(words), JSON.stringify(preview.lines[0].warnings));
    assert.ok(!preview.lines[1].warnings.includes(words));
    assert.ok(!preview.lines[2].warnings.includes(words));
    assert.ok(preview.lines[3].warnings.includes(words), 'a spool anywhere in the hand choice raises it');
    assert.equal(preview.costingDoneWouldPass, true);

    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES', 'Costing finished: nothing was refused for the packing without a price');
    const lines = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    assert.ok(lines.every((l) => l.v2CurrentDrumPlanId), 'every line is costed and saved');
    assert.deepEqual(lines[0].alarmCodes, ['PACKING_NOT_PRICED']);
    assert.deepEqual(lines[1].alarmCodes, []);
    assert.deepEqual(lines[2].alarmCodes, []);
    assert.deepEqual(lines[3].alarmCodes, ['PACKING_NOT_PRICED'], 'the alarm follows the plan, not the stored packing type');

    // The drums the cost sheet priced.
    const drumsPriced = async (lineId: string) => {
      const calc = await prisma.costingCalculation.findFirstOrThrow({ where: { inquiryLineId: lineId, workflowChannel: 'V2_CONFIGURATION' }, orderBy: { createdAt: 'desc' } });
      const input = (calc.outputSnapshot as unknown as { costSheet: { input: { drums: Array<{ size: string; count: number; len: number }> } } }).costSheet.input;
      return input.drums.map((d) => [d.size, d.count, d.len]);
    };
    assert.deepEqual(await drumsPriced(lineIds[0]), [], 'a line packed in spools only has no drum cost');
    assert.deepEqual(await drumsPriced(lineIds[1]), [[m.drums.large, 1, 1000]], 'a drum row of the plan is priced');
    assert.deepEqual(await drumsPriced(lineIds[2]), [[m.drums.large, 1, 1000]], 'Packing off: the drum schedule is priced as before');
    assert.deepEqual(await drumsPriced(lineIds[3]), [[m.drums.large, 1, 1000]], 'drum then spool: only the drum row is priced, from the schedule');
  });

  it('a drum chosen by hand is priced as that drum whatever the schedule says; a drum the plan names that cannot be priced is not dropped silently (alarm, preview warning)', async () => {
    const m = masters!;
    const drum = [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }];
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'PACKDRUM',
      [
        { materialNumber: m.material, drums: drum },
        { materialNumber: m.material, drums: drum },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    const prisma = getPrisma()!;
    // The schedule says the large drum on both. Line 1: the engineer chose the small drum by hand (1 x 1000 m).
    // Line 2: the engineer chose a drum row with no number and no length, and the schedule has no row of that drum.
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[0] }, data: { packingEnabled: true, packingPlan: { source: 'MANUAL', rows: [{ packingKind: 'DRUM', code: m.drums.small, pieceLengthM: 1000, pieces: 1 }] } } });
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { packingEnabled: true, packingPlan: { source: 'MANUAL', rows: [{ packingKind: 'DRUM', code: m.drums.small }] } } });
    const preview = await getCostingPreview(inquiryId, people.costing);
    assert.ok(!preview.lines[0].warnings.includes(pricingAlarmLabel('PACKING_DRUM_NOT_PRICED')));
    assert.ok(preview.lines[1].warnings.includes(pricingAlarmLabel('PACKING_DRUM_NOT_PRICED')), JSON.stringify(preview.lines[1].warnings));
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES', 'nothing is refused for a drum that could not be priced');
    const lines = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    assert.deepEqual(lines[0].alarmCodes, []);
    assert.deepEqual(lines[1].alarmCodes, ['PACKING_DRUM_NOT_PRICED']);
    const drumsPriced = async (lineId: string) => {
      const calc = await prisma.costingCalculation.findFirstOrThrow({ where: { inquiryLineId: lineId, workflowChannel: 'V2_CONFIGURATION' }, orderBy: { createdAt: 'desc' } });
      const input = (calc.outputSnapshot as unknown as { costSheet: { input: { drums: Array<{ size: string; count: number; len: number }> } } }).costSheet.input;
      return input.drums.map((d) => [d.size, d.count, d.len]);
    };
    assert.deepEqual(await drumsPriced(lineIds[0]), [[m.drums.small, 1, 1000]], 'the drum the engineer chose, not the schedule\'s large drum');
    assert.deepEqual(await drumsPriced(lineIds[1]), [], 'the drum that cannot be priced is left out and the alarm says so');
  });
});

