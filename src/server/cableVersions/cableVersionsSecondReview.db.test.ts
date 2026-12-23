import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from '../db';
import { signTestToken } from '../auth';
import { costingAdminRouter } from '../costingAdminRoutes';
import { bulkUpdateBomScrap, getBomScrapLines, type BomScrapLineDto } from '../costingBomScrapRepository';
import { commitCableScrapImport } from '../../services/cableScrapTemplateService';
import { approveCustomCableForCosting, stampOfficialImportedMasterValidation, upsertGovernedBomFromSource } from '../governanceRepository';
import { persistImportTransaction, rollbackImportBatch } from '../masterDataRepository';
import { applyLegacyBomToExistingCable } from '../cableLibrary/cableImportApply';
import { loadCableBom } from '../costing/quotationCostingRates';
import { getQuotationTechnicalSummary } from '../quotationFlowReleaseSummary';
import { CONTAINER_STUDY_STAMP_KEY, loadFingerprintLines, technicalDrumFingerprint } from '../technicalContainerStamp';
import { ensureFirstBomVersion } from './bomVersionEnsure';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** The second review of R13-10A against a real database: BOM writers stay on the BOM in force and never change a used one, pinned lines keep their weights. */
describe('R13-10A second review: cable versions', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SR${Date.now().toString(36)}`.toUpperCase();
  const actor = { id: `u-${stamp}`, name: 'Second Review' };
  const RM = { a: `RMA-${stamp}`, b: `RMB-${stamp}`, c: `RMC-${stamp}` };
  const materials: string[] = [];
  const inquiryIds: string[] = [];
  let sequence = 0;
  let inquiries = 0;

  const db = () => getPrisma()!;

  /** A numeric material number, as the official Cable Master has them (the stamp only touches those). */
  async function cable(data: Record<string, unknown> = {}) {
    const materialNumber = `9${`${Date.now()}`.slice(-8)}${String((sequence += 1)).padStart(2, '0')}`;
    materials.push(materialNumber);
    await db().cableMaster.create({
      data: { materialNumber, itemCode: `IC-${materialNumber}`, customerCode: `CC-${materialNumber}`, description: 'Cu/XLPE/PVC 0.6/1 kV 4x50 mm2', diameter: 20, weight: 900, approvalStatus: 'APPROVED', family: 'LV', ...data } as never,
    });
    return materialNumber;
  }

  const sourceLines = (m: string, parts: Array<[string, number]>, bomVersion = 1) =>
    db().cableBomLine.createMany({ data: parts.map(([rawMaterialCode, consumption]) => ({ cableMaterialNumber: m, rawMaterialCode, consumption, uom: 'kg', bomVersion })) });
  const governedLines = (m: string, parts: Array<[string, number]>, bomVersion = 1) =>
    db().governedBomLine.createMany({ data: parts.map(([rawMaterialCode, consumption]) => ({ cableMaterialNumber: m, rawMaterialCode, consumption, uom: 'kg', bomVersion, status: 'APPROVED', scrapPercentage: 0.02, approvedBy: 'seed' })) });

  /** A quotation with one line of the cable, pinned (by the database) to the cable version it has now. */
  async function quotationLine(m: string) {
    const number = `SR-${stamp}-${(inquiries += 1)}`;
    const inquiry = await db().commercialInquiry.create({ data: { inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: number, createdBy: actor.name, commercialMetadata: {} } });
    inquiryIds.push(inquiry.id);
    return db().commercialInquiryLine.create({ data: { inquiryId: inquiry.id, lineNumber: 1, materialNumber: m, cableDescription: 'bound cable', requestedLengthMeters: 1000, configurationPayload: {} } });
  }

  /** The next BOM version of a cable, as a BOM load makes it (source lines only). */
  const nextBom = (m: string, parts: Array<[string, number]>) =>
    db().$transaction((tx) => applyLegacyBomToExistingCable(tx, m, parts.map(([rawMaterialCode, consumption]) => ({ rawMaterialCode, consumption, uom: 'kg' })), { id: `batch-${stamp}-${m}`, fileName: 'bom.xlsx' }, { name: actor.name, id: null }));

  const importBoms = (batchNumber: string, sourceFile: string, lines: Array<[string, string, number]>) =>
    persistImportTransaction({
      kind: 'boms',
      actor,
      batch: { batchNumber, dataType: 'boms', sourceFile, status: 'COMMITTED', importedBy: actor.name, importedDate: new Date().toISOString(), rowCount: lines.length, successCount: lines.length, errorCount: 0, warningCount: 0, skippedCount: 0, errors: [], warnings: [] } as never,
      boms: lines.map(([cableMaterialNumber, rawMaterial, weight], i) => ({ id: `${batchNumber}-${i}`, cableMaterialNumber, rawMaterial, weight, unitKm: 'kg', status: 'ACTIVE' })) as never,
    });

  /** What Costing reads for a line: material code to kg per km. */
  const bomOf = async (m: string, lineId: string) => Object.fromEntries((await loadCableBom(m, lineId, new Date())).lines.map((l) => [l.materialCode, l.kgPerKm]));
  /** Governed lines of one BOM version: [material, consumption, scrap]. */
  const governedAt = async (m: string, bomVersion: number) =>
    (await db().governedBomLine.findMany({ where: { cableMaterialNumber: m, bomVersion }, orderBy: { rawMaterialCode: 'asc' } })).map((l) => [l.rawMaterialCode, Number(l.consumption), l.scrapPercentage == null ? null : Number(l.scrapPercentage)]);
  const sourceAt = async (m: string, bomVersion: number) =>
    (await db().cableBomLine.findMany({ where: { cableMaterialNumber: m, bomVersion }, orderBy: { rawMaterialCode: 'asc' } })).map((l) => [l.rawMaterialCode, Number(l.consumption)]);
  const bomVersionNos = async (m: string) => (await db().bomVersion.findMany({ where: { cableMaterialNumber: m }, orderBy: { versionNo: 'asc' } })).map((v) => v.versionNo);
  const readBy = async (m: string) => (await db().cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, validTo: null }, include: { bomVersion: true } })).bomVersion?.versionNo ?? null;
  const listed = (lines: BomScrapLineDto[]) => lines.map((l) => [l.rawMaterialCode, l.bomVersion, l.consumptionPerKm, l.scrapPercent]);
  const save = (m: string, lines: BomScrapLineDto[], scrapPercent: number) => bulkUpdateBomScrap(m, lines.map((l) => ({ id: l.id, source: l.source, scrapPercent })), actor);
  const refusal = async (p: Promise<unknown>) => {
    const err = await p.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string };
  };

  before(async () => {
    for (const code of Object.values(RM)) await db().rawMaterial.create({ data: { code, description: `Raw ${code}`, uom: 'kg', category: 'OTHER' } as never });
  });

  after(async () => {
    const prisma = db();
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.auditEvent.deleteMany({ where: { actorId: actor.id } });
    await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: { in: materials } } });
    await prisma.governedBomLine.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
    await prisma.importBatch.deleteMany({ where: { batchNumber: { startsWith: stamp } } });
    // The guard keeps the BOM link of a cable version for good; this test's own throw-away cables are let go of here (isolated test database only).
    await prisma.$executeRawUnsafe('ALTER TABLE "CableVersion" DISABLE TRIGGER "CableVersion_r13_guard_upd"');
    try {
      await prisma.cableVersion.updateMany({ where: { cableMaterialNumber: { in: materials } }, data: { bomVersionId: null } });
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "CableVersion" ENABLE TRIGGER "CableVersion_r13_guard_upd"');
    }
    await prisma.bomVersion.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: materials } } });
    await prisma.rawMaterial.deleteMany({ where: { code: { in: Object.values(RM) } } });
    await disconnectPrisma();
  });

  describe('1. the official import stamp', () => {
    it('leaves the BOM of a pinned line as it was: new governed lines go onto the next BOM version, once', async () => {
      const m = await cable();
      await sourceLines(m, [[RM.a, 10], [RM.b, 5]]);
      const first = await quotationLine(m);
      await nextBom(m, [[RM.a, 20], [RM.c, 3]]);
      const second = await quotationLine(m);
      const before = [await bomOf(m, first.id), await bomOf(m, second.id)];
      assert.deepEqual(before, [{ [RM.a]: 10, [RM.b]: 5 }, { [RM.a]: 20, [RM.c]: 3 }]);

      const run = () => stampOfficialImportedMasterValidation({ materialNumbers: [m], actor, sourceFile: 'Energya Cable Master Data.xlsx', batchNumber: `${stamp}-S` });
      await run();
      assert.deepEqual([await bomOf(m, first.id), await bomOf(m, second.id)], before, 'both pinned lines read what they read before');
      assert.deepEqual([await governedAt(m, 1), await governedAt(m, 2)], [[], []], 'nothing was written into a used version');
      assert.deepEqual(await governedAt(m, 3), [[RM.a, 20, null], [RM.c, 3, null]], 'the BOM in force, published on the next version');
      assert.equal(await readBy(m), 3);
      await run();
      assert.deepEqual(await bomVersionNos(m), [1, 2, 3], 'a second stamp changes nothing');
    });

    it('a legacy BOM import whose file name triggers the stamp leaves the new version with only its own lines', async () => {
      const m = await cable();
      await sourceLines(m, [[RM.a, 10], [RM.b, 5]]);
      const pinned = await quotationLine(m);
      await importBoms(`${stamp}-L1`, 'Energya Cable Master Data.xlsx', [[m, RM.a, 20], [m, RM.c, 3]]);
      assert.deepEqual(await governedAt(m, 2), [[RM.a, 20, null], [RM.c, 3, null]], 'only the lines of the new version');
      assert.deepEqual([await sourceAt(m, 1), await sourceAt(m, 2)], [[[RM.a, 10], [RM.b, 5]], [[RM.a, 20], [RM.c, 3]]]);
      assert.deepEqual(await governedAt(m, 1), []);
      assert.deepEqual(await bomOf(m, pinned.id), { [RM.a]: 10, [RM.b]: 5 });
      await importBoms(`${stamp}-L2`, 'Energya Cable Master Data.xlsx', [[m, RM.a, 20], [m, RM.c, 3]]);
      assert.deepEqual(await bomVersionNos(m), [1, 2], 'the same file again changes nothing');
      assert.deepEqual(await governedAt(m, 2), [[RM.a, 20, null], [RM.c, 3, null]]);
    });

    it('still stamps a BOM nobody used, in place, from the BOM in force only', async () => {
      const m = await cable();
      await sourceLines(m, [[RM.a, 10], [RM.b, 5]]);
      await nextBom(m, [[RM.a, 20], [RM.c, 3]]);
      assert.equal(await upsertGovernedBomFromSource(m, actor.name, 'REF'), 2);
      assert.deepEqual(await governedAt(m, 2), [[RM.a, 20, null], [RM.c, 3, null]]);
      assert.deepEqual(await bomVersionNos(m), [1, 2], 'no further version');

      const fresh = await cable();
      await sourceLines(fresh, [[RM.a, 10], [RM.b, 5]]);
      assert.equal(await upsertGovernedBomFromSource(fresh, actor.name, 'REF'), 2);
      assert.deepEqual(await governedAt(fresh, 1), [[RM.a, 10, null], [RM.b, 5, null]]);
    });

    it('the custom cable approval publishes the BOM its line was made with, and the line follows it', async () => {
      const m = await cable();
      await sourceLines(m, [[RM.a, 10]]);
      const line = await quotationLine(m);
      assert.equal((await approveCustomCableForCosting(m, actor, `${stamp}-REQ`)).governedBomLines, 1);
      const current = await db().cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, validTo: null }, include: { bomVersion: true } });
      const pinned = await db().commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } });
      assert.equal(pinned.cableVersionId, current.id, 'the approved line is not left behind with a newer version');
      assert.deepEqual(await governedAt(m, current.bomVersion!.versionNo), [[RM.a, 10, null]]);
      assert.deepEqual(await bomOf(m, line.id), { [RM.a]: 10 });
    });
  });

  describe('2. Costing BOM scrap', () => {
    it('after a BOM change lists and saves the version in force only; a line of an earlier version is refused and nothing is written', async () => {
      const m = await cable();
      await sourceLines(m, [[RM.a, 10], [RM.b, 5]]);
      await quotationLine(m);
      const old = (await getBomScrapLines(m)).lines;
      await nextBom(m, [[RM.a, 20], [RM.c, 3]]);
      const now = (await getBomScrapLines(m)).lines;
      assert.deepEqual(listed(now), [[RM.a, 2, 20, null], [RM.c, 2, 3, null]]);

      const oldB = old.find((l) => l.rawMaterialCode === RM.b)!;
      const err = await refusal(bulkUpdateBomScrap(m, [{ id: now[0].id, source: 'SOURCE', scrapPercent: 4 }, { id: oldB.id, source: 'SOURCE', scrapPercent: 4 }], actor));
      assert.equal(err.code, 'BOM_VERSION_CONFLICT');
      assert.match(err.message, /BOM version 1\b.*is now version 2\. Reload/);
      assert.equal(await db().governedBomLine.count({ where: { cableMaterialNumber: m } }), 0, 'nothing written');

      const app = express();
      app.use(express.json());
      app.use('/api/admin/costing', costingAdminRouter);
      const server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const token = signTestToken({ id: actor.id, name: actor.name, userType: 'internal', permissions: { costingPricing: true }, permissionCodes: ['COSTING:FORMULA:VIEW', 'COSTING:SCRAP_RULE:VIEW', 'COSTING:SCRAP_RULE:CREATE', 'COSTING:SCRAP_RULE:UPDATE'] });
        const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin/costing/bom-scrap`, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ cableMaterialNumber: m, updates: [{ id: oldB.id, source: 'SOURCE', scrapPercent: 4 }] }),
        });
        assert.equal(response.status, 409);
        assert.match(((await response.json()) as { error: string }).error, /Reload the BOM/);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }

      await save(m, now, 4);
      assert.deepEqual(await governedAt(m, 2), [[RM.a, 20, 0.04], [RM.c, 3, 0.04]]);
      assert.deepEqual(await governedAt(m, 1), [], 'the earlier version is untouched');
      assert.deepEqual(await sourceAt(m, 1), [[RM.a, 10], [RM.b, 5]]);
    });

    it('a governed cable whose newer BOM dropped a material can still be edited, and the sheet import goes through', async () => {
      const make = async () => {
        const m = await cable();
        await sourceLines(m, [[RM.a, 10], [RM.b, 5]]);
        await governedLines(m, [[RM.a, 10], [RM.b, 5]]);
        await quotationLine(m);
        const old = (await getBomScrapLines(m)).lines;
        await nextBom(m, [[RM.a, 20]]);
        return { m, old };
      };
      const { m, old } = await make();
      const now = (await getBomScrapLines(m)).lines;
      assert.deepEqual(listed(now), [[RM.a, 2, 20, null]]);
      const err = await refusal(bulkUpdateBomScrap(m, [{ id: old.find((l) => l.rawMaterialCode === RM.b)!.id, source: 'GOVERNED', scrapPercent: 4 }], actor));
      assert.equal(err.code, 'BOM_VERSION_CONFLICT', 'the dropped material is refused in words, not by a database error');
      await save(m, now, 4);
      assert.deepEqual(await governedAt(m, 2), [[RM.a, 20, 0.04]]);
      assert.deepEqual(await governedAt(m, 1), [[RM.a, 10, 0.02], [RM.b, 5, 0.02]]);

      const dropped = (await make()).m;
      const plain = await cable();
      await sourceLines(plain, [[RM.a, 1]]);
      const result = await commitCableScrapImport([{ 'Cable Material Number': dropped, 'Scrap %': '3' }, { 'Cable Material Number': plain, 'Scrap %': '3' }], actor);
      assert.deepEqual([result.updatedCables, result.errors], [2, []]);
      assert.deepEqual(await governedAt(dropped, 2), [[RM.a, 20, 0.03]]);
      assert.deepEqual(await governedAt(plain, 1), [[RM.a, 1, 0.03]]);
    });

    it('two edits in a row keep the last value, on one new version; the used one keeps its scrap', async () => {
      const m = await cable();
      await sourceLines(m, [[RM.a, 10]]);
      await governedLines(m, [[RM.a, 10]]);
      await quotationLine(m);
      await save(m, (await getBomScrapLines(m)).lines, 7);
      const after = (await getBomScrapLines(m)).lines;
      assert.deepEqual(listed(after), [[RM.a, 2, 10, 7]], 'one line per material: the version in force');
      await save(m, after, 9);
      assert.deepEqual(listed((await getBomScrapLines(m)).lines), [[RM.a, 2, 10, 9]]);
      assert.deepEqual(await governedAt(m, 1), [[RM.a, 10, 0.02]]);
      assert.deepEqual(await bomVersionNos(m), [1, 2]);
    });

    it('a version approved for a later date is not listed and not edited', async () => {
      const m = await cable();
      await sourceLines(m, [[RM.a, 10]]);
      await governedLines(m, [[RM.a, 10]]);
      await db().$transaction((tx) => ensureFirstBomVersion(tx, m));
      const nextMonth = new Date(Date.now() + 30 * 86_400_000);
      await db().bomVersion.create({ data: { cableMaterialNumber: m, versionNo: 2, status: 'APPROVED', effectiveFrom: nextMonth, source: stamp } });
      await sourceLines(m, [[RM.a, 50]], 2);
      await governedLines(m, [[RM.a, 50]], 2);
      const now = (await getBomScrapLines(m)).lines;
      assert.deepEqual(listed(now), [[RM.a, 1, 10, 2]]);
      await save(m, now, 5);
      assert.deepEqual([await governedAt(m, 1), await governedAt(m, 2)], [[[RM.a, 10, 0.05]], [[RM.a, 50, 0.02]]]);
    });

    it('lines of several versions with none in force, on a used BOM, are refused in words: nothing is written and the sheet import goes on', async () => {
      const m = await cable();
      await sourceLines(m, [[RM.a, 10]]);
      await sourceLines(m, [[RM.b, 5]], 2);
      await quotationLine(m);
      const now = (await getBomScrapLines(m)).lines;
      assert.deepEqual(listed(now).map((l) => l.slice(0, 2)), [[RM.a, 1], [RM.b, 2]], 'what Costing reads');
      const err = await refusal(save(m, now, 4));
      assert.equal(err.code, 'BOM_VERSION_CONFLICT');
      assert.match(err.message, /none is in force/);
      assert.equal(await upsertGovernedBomFromSource(m, actor.name, 'REF'), 0, 'the stamp leaves it too');
      assert.deepEqual([await db().governedBomLine.count({ where: { cableMaterialNumber: m } }), await bomVersionNos(m)], [0, []]);

      const plain = await cable();
      await sourceLines(plain, [[RM.a, 1]]);
      const result = await commitCableScrapImport([{ 'Cable Material Number': m, 'Scrap %': '3' }, { 'Cable Material Number': plain, 'Scrap %': '3' }], actor);
      assert.equal(result.updatedCables, 1);
      assert.equal(result.errors.length, 1);
      assert.match(result.errors[0].message, /none is in force/);
      assert.deepEqual(await governedAt(plain, 1), [[RM.a, 1, 0.03]]);
    });
  });

  describe('3. the container study stamp', () => {
    it('a later change of the cable leaves the fingerprint and the released container count of a pinned line', async () => {
      const m = await cable();
      const pinned = await quotationLine(m);
      const id = pinned.inquiryId;
      const fingerprint = technicalDrumFingerprint(await loadFingerprintLines(db(), id));
      await db().commercialInquiry.update({
        where: { id },
        data: { commercialMetadata: { [CONTAINER_STUDY_STAMP_KEY]: { inquiryId: id, fingerprint, calculatedAt: new Date().toISOString(), calculatedBy: actor.name, plan: { containerTypeCode: '40HQ', containers: 2, selected: false } } } },
      });
      assert.equal((await getQuotationTechnicalSummary(id))?.containers, 2);

      await db().cableMaster.update({ where: { materialNumber: m }, data: { weight: 1500, diameter: 25 } });
      assert.equal((await db().cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, validTo: null } })).versionNo, 2);
      const [kept] = await loadFingerprintLines(db(), id);
      assert.deepEqual([kept.diameterMm, kept.weightKgPerKm], [20, 900], 'the pinned version, not the Cable Master of today');
      assert.equal(technicalDrumFingerprint([kept]), fingerprint);
      assert.equal((await getQuotationTechnicalSummary(id))?.containers, 2, 'the released count stays');

      // A line on the latest version reads today's values, as before.
      const latest = await quotationLine(m);
      const [current] = await loadFingerprintLines(db(), latest.inquiryId);
      assert.deepEqual([current.diameterMm, current.weightKgPerKm], [25, 1500]);
    });
  });

  describe('4. the rollback of a legacy BOM import', () => {
    it('lists the cables that already had a BOM and stay on the imported version; a BOM of a new cable is removed', async () => {
      const existing = await cable();
      await sourceLines(existing, [[RM.a, 10]]);
      const bare = await cable();
      await importBoms(`${stamp}-RB`, 'bom-sheet.xlsx', [[existing, RM.a, 99], [bare, RM.a, 1]]);
      const result = await rollbackImportBatch(`${stamp}-RB`, actor);
      assert.deepEqual(result.keptBomVersions, [{ materialNumber: existing, bomVersionNo: 2 }]);
      assert.deepEqual(result.conflicts, []);
      assert.equal(await db().cableBomLine.count({ where: { cableMaterialNumber: bare } }), 0);
      assert.deepEqual(await sourceAt(existing, 2), [[RM.a, 99]]);
      const batch = await db().importBatch.findUniqueOrThrow({ where: { batchNumber: `${stamp}-RB` } });
      assert.deepEqual((batch.rollbackSummary as { keptBomVersions?: unknown }).keptBomVersions, result.keptBomVersions, 'kept with the batch');

      const other = await cable();
      await importBoms(`${stamp}-RB2`, 'bom-sheet.xlsx', [[other, RM.a, 7]]);
      assert.deepEqual((await rollbackImportBatch(`${stamp}-RB2`, actor)).keptBomVersions, [], 'nothing to list');
    });
  });
});
