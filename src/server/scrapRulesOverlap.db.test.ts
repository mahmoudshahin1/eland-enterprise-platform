/** The cost sheet's scrap rules, one per kind of material, give no overlap alarm; two rules of one name do. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getCostingPreview } from './costingPreviewService';
import { saveScrapRule } from './costing/costSheetParametersRepository';
import type { RequestActor } from './auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe('Scrap rules of different materials', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SRO${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  let inquiryId = '';
  const made: string[] = [];

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    masters = await seedCostableMasters(stamp);
    const have = new Set((await getPrisma()!.costingScrapRule.findMany({ select: { ruleName: true } })).map((r) => r.ruleName));
    for (const ruleName of ['CONDUCTOR', 'XLPE', 'SHEATH', 'OTHER']) {
      if (!have.has(ruleName)) made.push(await saveScrapRule({ ruleName, name: ruleName, active: true, parts: [{ kind: 'PERCENT', value: 0.02, materialGroup: [] }] }, 'test'));
    }
    ({ inquiryId } = await quotationWithCosting(stamp, 'SCRAP', [{ materialNumber: masters.material, drums: [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], { sales: people.sales, engineer: people.engineer }));
  });
  after(async () => {
    const prisma = getPrisma()!;
    await prisma.costingScrapRule.deleteMany({ where: { id: { in: made } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  const overlaps = async () => (await getCostingPreview(inquiryId, people.costing)).lines[0].warnings.filter((w) => /Overlapping/.test(w));

  it('are read without an overlap alarm, and a second rule of the same name brings it back', async () => {
    const before = await getCostingPreview(inquiryId, people.costing);
    assert.deepEqual(before.lines[0].warnings.filter((w) => /Overlapping|BUSINESS_RULE/.test(w)), []);
    const names = (before as unknown as { scrapRules: string[] }).scrapRules;
    const twins = [];
    for (const ruleName of names) {
      const twin = await getPrisma()!.costingScrapRule.create({ data: { code: `CS-${ruleName}-${stamp}`, name: 'twin', ruleName, workflowStatus: 'ACTIVE', status: 'ACTIVE', parts: { create: [{ kind: 'PERCENT', value: 0.09, materialGroup: [], sortOrder: 0 }] } } });
      twins.push(twin.id);
    }
    made.push(...twins);
    const found = await overlaps();
    assert.ok(found.length >= 1, 'a real overlap still alarms');
    assert.match(found.join(' '), /Overlapping ACTIVE scrap rules \(CS-[A-Z_]+, CS-[A-Z_]+-SRO/);
  });
});
