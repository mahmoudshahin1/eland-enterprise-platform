/**
 * Owner decision, 28 Dec 2026: cables of a Master Data import (the official files included) wait for the Technical Office manager or a Section
 * Head. Until then nobody uses or prices them, on any path; an engineer and an administrator approve none.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { RequestActor } from '../auth';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { deleteTestCables } from '../../testSupport/deleteTestCables';
import { commitKind, memoryImportStores } from '../../services/importPipelineService';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { executeCostingForInquiryLine } from '../costingOrchestrationService';
import { executeCostingRun } from '../costingRepository';
import { evaluatePersistedCable, persistImportTransaction, searchCables } from '../masterDataRepository';
import { addTechnicalOfficeLine } from '../quotationFlowTechnicalRepository';
import { listCableImports } from './cableImportService';
import { decideImportedCables, importedCableBom } from './importedCablesWaiting';

const hasDb = Boolean(process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED);
const refused = (code: string, words: RegExp) => (e: Error & { code?: string }) => {
  assert.equal(e.code, code, e.message);
  assert.match(e.message, words);
  return true;
};

describe('imported cables wait for the Technical Office manager or Section Head (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `ICW${Date.now().toString(36)}`;
  const up = stamp.toUpperCase();
  const base = `8${String(Date.now()).slice(-9)}`;
  const [first, second, third] = [0, 1, 2].map((n) => `${base}${n}`);
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  let inquiryId = '';
  let teamId = '';

  const runCosting = (materialNumber: string) => executeCostingRun({ materialNumber, costingDate: '2026-12-28', quantity: 1, lengthMeters: 1000, currency: 'USD' } as never, people.costing);
  const mine = async (who: RequestActor) => (await listCableImports(who)).importedCables.find((b) => b.cables.some((c) => c.materialNumber.startsWith(base)));

  /** The official file name on purpose: it is no way round the approval. */
  async function importCables(numbers: string[], diameter = 36) {
    const rows = numbers.map((m) => ({ 'Specification Code': 'NYY', 'Item Code': m, 'Cable Material Number': m, 'Cable Desc': `NYY 0.6/1kV 4x70 sqmm Cu/PVC/PVC ${stamp}`, 'Total Cable Weight': 3400, 'Cable Diameter': diameter }));
    const file = 'Energya Cable Master Data.xlsx (Cable List)';
    const made = commitKind('cables', rows, file, 'import-test', { persist: false, stores: memoryImportStores() });
    assert.equal(made.batch.errorCount, 0, JSON.stringify(made.batch.errors));
    await persistImportTransaction({ kind: 'cables', batch: { ...made.batch, status: 'COMMITTED', successCount: made.cables!.length }, cables: made.cables, actor: { id: people.admin.id, name: people.admin.name } });
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.head = { ...(await testPerson(stamp, 'head', 'TECHNICAL_OFFICE_ENGINEER')), technicalOfficeSectionHead: true };
    people.manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    const prisma = getPrisma()!;
    await prisma.userAccount.update({ where: { id: people.head.id! }, data: { isTechnicalOfficeSectionHead: true } });
    const department = await prisma.orgDepartment.upsert({ where: { code: 'TECHNICAL_OFFICE' }, update: {}, create: { code: 'TECHNICAL_OFFICE', name: 'Technical Office' } });
    teamId = (await prisma.orgTeam.create({ data: { departmentId: department.id, code: `TO-${stamp}`, name: `TO ${stamp}`, marketRegion: 'LOCAL' } })).id;
    await prisma.orgTeamMember.create({ data: { teamId, userId: people.head.id!, position: 'MEMBER' } });
    masters = await seedCostableMasters(stamp);
    ({ inquiryId } = await quotationWithCosting(stamp, 'WAIT', [{ materialNumber: masters.material, drums: [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }], { sales: people.sales, engineer: people.engineer }, { engineerSavesDrums: true, stopBeforeRelease: true }));
    await importCables([first, second, third]);
    await prisma.cableBomLine.createMany({ data: [first, second].map((m) => ({ cableMaterialNumber: m, rawMaterialCode: `RM-CU-${up}`, consumption: 2.69, uom: 'kg', processStage: 'CONDUCTOR', bomVersion: 1, sourceBatch: stamp })) });
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    const runs = await prisma.costingRun.findMany({ where: { materialNumber: { startsWith: base } }, select: { id: true } });
    await prisma.costingLine.deleteMany({ where: { costingRunId: { in: runs.map((r) => r.id) } } });
    await prisma.costingRun.deleteMany({ where: { materialNumber: { startsWith: base } } });
    await deleteTestCables(prisma, { startsWith: base });
    await prisma.importBatch.deleteMany({ where: { recordLinks: { some: { entityId: { startsWith: base } } } } });
    await prisma.orgTeam.deleteMany({ where: { id: teamId } });
    const users = Object.values(people).map((p) => p.id!);
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('the official file waits too: listed with who imported it, and the manager and the Section Head are told', async () => {
    const batch = (await mine(people.manager))!;
    assert.deepEqual(batch.cables.map((c) => [c.materialNumber, c.bomLines]), [[first, 1], [second, 1], [third, 0]]);
    assert.match(batch.fileName, /Energya Cable Master Data/);
    assert.equal(batch.canDecide, true);
    const told = await getPrisma()!.userNotification.findMany({ where: { eventCode: 'CABLE_IMPORT_PENDING', entityId: batch.batchId }, select: { userAccountId: true } });
    const ids = told.map((t) => t.userAccountId);
    assert.ok(ids.includes(people.manager.id!) && ids.includes(people.head.id!), 'manager and Section Head');
    assert.ok(!ids.includes(people.engineer.id!), 'not an engineer');
    assert.equal(await getPrisma()!.cableEngineeringMapping.count({ where: { materialNumber: first, status: 'APPROVED' } }), 0, 'no engineering approval by the import');
  });

  it('nobody prices or uses it before the approval: costing run, line costing, preview, quotation line, customer catalog', async () => {
    await assert.rejects(runCosting(first), refused('CABLE_NOT_APPROVED', /was imported and waits for the approval/));
    for (const persist of [true, false]) {
      const out = await executeCostingForInquiryLine({ materialNumber: first, costingDate: '2026-12-28', quantity: 1, lengthMeters: 1000, currency: 'USD', previewOnly: !persist } as never, people.costing, { persist });
      assert.deepEqual([out.status, out.persisted], ['NOT_READY', false]);
      assert.match(out.blockingReasons.join(' '), /waits for the approval of the Technical Office manager or Section Head/);
    }
    assert.equal(await getPrisma()!.costingRun.count({ where: { materialNumber: first } }), 0);
    await assert.rejects(addTechnicalOfficeLine(inquiryId, { materialNumber: first, requestedLengthMeters: 500 }, people.engineer), /waits for the approval of the Technical Office manager or Section Head/);
    assert.notEqual((await evaluatePersistedCable({ materialNumber: first })).code, 'EXISTING_CABLE');
    assert.equal((await searchCables({ materialNumber: first, customerMasterIds: ['any-company'] })).total, 0, 'not in a customer catalog');
  });

  it('an engineer, an administrator and Sales approve none; an approval of an old list is refused', async () => {
    const batch = (await mine(people.manager))!;
    const approve = { decision: 'APPROVE', fingerprint: batch.fingerprint };
    for (const who of [people.engineer, people.admin, people.sales]) await assert.rejects(decideImportedCables(batch.batchId, approve, who), (e: Error & { code?: string }) => e.code === 'UNAUTHORIZED');
    const seen = (await mine(people.engineer))!;
    assert.deepEqual([seen.canDecide, Boolean(seen.cannotDecide)], [false, true], 'the engineer sees them waiting, with the reason');
    assert.equal((await importedCableBom(first, people.engineer)).lines.length, 1);
    await assert.rejects(decideImportedCables(batch.batchId, { decision: 'APPROVE', fingerprint: 'old' }, people.manager), refused('CONFLICT', /Nothing was approved/));
    await assert.rejects(decideImportedCables(batch.batchId, { decision: 'REJECT' }, people.manager), refused('VALIDATION_FAILED', /why/i));
    assert.equal(await getPrisma()!.cableMaster.count({ where: { materialNumber: { startsWith: base }, approvalStatus: 'APPROVED' } }), 0);
  });

  it('a Section Head approves a picked cable: that one is priced and used, the others still wait', async () => {
    const batch = (await mine(people.head))!;
    assert.equal(batch.canDecide, true, batch.cannotDecide ?? '');
    await decideImportedCables(batch.batchId, { decision: 'APPROVE', materialNumbers: [first], fingerprint: batch.fingerprint }, people.head);
    const mapping = await getPrisma()!.cableEngineeringMapping.findFirstOrThrow({ where: { materialNumber: first, isCurrent: true } });
    assert.deepEqual([mapping.status, mapping.approvedBy], ['APPROVED', people.head.name], 'under the name of who approved');
    assert.ok(Number((await runCosting(first)).materialCost) > 0);
    await addTechnicalOfficeLine(inquiryId, { materialNumber: first, requestedLengthMeters: 500 }, people.engineer);
    await assert.rejects(runCosting(second), refused('CABLE_NOT_APPROVED', /waits for the approval/));
  });

  it('importing it again leaves an approved cable approved and a waiting one waiting', async () => {
    await importCables([first, second], 37);
    const rows = await getPrisma()!.cableMaster.findMany({ where: { materialNumber: { in: [first, second] } }, orderBy: { materialNumber: 'asc' }, select: { approvalStatus: true } });
    assert.deepEqual(rows.map((r) => r.approvalStatus), ['APPROVED', 'PENDING_IMPORT_APPROVAL']);
  });

  it('a manager rejects one with a reason, then approves the rest of the file at once; each decision is audited', async () => {
    const batch = (await mine(people.manager))!;
    await decideImportedCables(batch.batchId, { decision: 'REJECT', reason: 'No BOM', materialNumbers: [third], fingerprint: batch.fingerprint }, people.manager);
    await assert.rejects(runCosting(third), refused('CABLE_NOT_APPROVED', /was rejected by the Technical Office/));
    const rest = (await mine(people.manager))!;
    const done = await decideImportedCables(rest.batchId, { decision: 'APPROVE', fingerprint: rest.fingerprint }, people.manager);
    assert.deepEqual(done.cables, [second]);
    assert.ok(Number((await runCosting(second)).materialCost) > 0);
    assert.equal(await mine(people.manager), undefined, 'nothing waits any more');
    const audit = await getPrisma()!.auditEvent.findMany({ where: { entity: 'ImportBatch', entityId: batch.batchId, action: { startsWith: 'IMPORTED_CABLES_' } }, orderBy: { at: 'asc' }, select: { action: true, actorId: true } });
    assert.deepEqual(audit.map((a) => [a.action, a.actorId]), [['IMPORTED_CABLES_APPROVED', people.head.id], ['IMPORTED_CABLES_REJECTED', people.manager.id], ['IMPORTED_CABLES_APPROVED', people.manager.id]]);
  });
});
