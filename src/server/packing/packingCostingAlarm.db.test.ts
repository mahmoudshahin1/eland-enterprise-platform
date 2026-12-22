import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteSalesTeams, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { runQuotationFlowAction } from '../quotationFlowService';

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

  it('a spool line is costed and records the alarm; a drum-packed line and a line with Packing off do not; nothing is refused', async () => {
    const m = masters!;
    const drum = [{ drumCode: m.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }];
    const { inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'PACKALARM',
      [
        { materialNumber: m.material, drums: drum },
        { materialNumber: m.material, drums: drum },
        { materialNumber: m.material, drums: drum },
      ],
      { sales: people.sales, engineer: people.engineer }
    );
    const prisma = getPrisma()!;
    // What the Packing button stored: cable 1 in plywood spools, cable 2 on a drum, cable 3 with Packing off.
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[0] }, data: { packingEnabled: true, packingType: 'COIL', coilType: 'PLYWOOD_SPOOL', reelCode: 'PWD02' } });
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { packingEnabled: true, packingType: 'DRUM', reelCode: m.drums.large } });
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES', 'Costing finished: nothing was refused for the packing without a price');
    const lines = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    assert.ok(lines.every((l) => l.v2CurrentDrumPlanId), 'every line is costed and saved');
    assert.deepEqual(lines[0].alarmCodes, ['PACKING_NOT_PRICED']);
    assert.deepEqual(lines[1].alarmCodes, []);
    assert.deepEqual(lines[2].alarmCodes, []);
  });
});
