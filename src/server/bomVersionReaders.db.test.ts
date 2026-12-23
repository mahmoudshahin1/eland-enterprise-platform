import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import dotenv from 'dotenv';
import express from 'express';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { signTestToken, type RequestActor } from './auth';
import { masterDataRouter } from './masterDataRoutes';
import { listBoms, listBomsInForce } from './masterDataRepository';
import { resolveEffectiveBomVersion } from './bomVersionRepository';
import { exportMasterDataExcel } from './masterDataExportService';
import { getCustomCableDetail } from './customCableDetailRepository';
import { findCablesWithIdenticalBom, listIdenticalBomPairs } from './bomIdenticalRepository';
import { getNearestCable } from './nearestCableRepository';
import { executeCostingForInquiryLine } from './costingOrchestrationService';
import { getV2CostingRunLineage } from './v2CostingRunRepository';
import { cleanupCostableMasters, seedCostableMasters, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** R13-17: every reader of a cable's BOM uses one version of it: the line's own, or the one in force. */
describe('R13-17 readers of the BOM versions', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `R17${Date.now().toString(36)}`.toUpperCase();
  const people: Record<string, RequestActor> = {};
  const userIds: string[] = [];
  const materials: string[] = [];
  const inquiryIds: string[] = [];
  const RM = { a: `RM-A-${stamp}`, b: `RM-B-${stamp}`, c: `RM-C-${stamp}` };
  /** Two approved BOM versions with different lines (and a third still in draft). */
  const two = `TWO-${stamp}`;
  /** No BomVersion row at all: no version in force, so Costing reads all its lines. */
  const legacy = `OLD-${stamp}`;

  async function person(key: string, role: string): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: { username: `${key}-${stamp}`.toLowerCase(), email: `${key}-${stamp}@test.local`.toLowerCase(), fullName: `${key} ${stamp}`, passwordHash: 'x', userType: 'internal', roles: { create: { roleId: roleRow.id } } },
    });
    userIds.push(user.id);
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', role, roles: [role] };
  }

  async function cable(materialNumber: string) {
    materials.push(materialNumber);
    await getPrisma()!.cableMaster.create({
      data: { materialNumber, itemCode: `IC-${materialNumber}`, customerCode: `CC-${materialNumber}`, description: `Cu/XLPE 1x16 ${materialNumber}`, conductor: 'Copper', cores: '1', conductorSize: '16', voltage: '0.6/1 kV', insulation: 'XLPE', diameter: 10, weight: 200, approvalStatus: 'APPROVED' } as never,
    });
  }

  const lines = (materialNumber: string, bomVersion: number, parts: Array<[string, number]>) =>
    getPrisma()!.cableBomLine.createMany({ data: parts.map(([rawMaterialCode, consumption]) => ({ cableMaterialNumber: materialNumber, rawMaterialCode, consumption, uom: 'kg', bomVersion, processStage: 'CONDUCTOR' })) });

  const bomVersion = (materialNumber: string, versionNo: number, status = 'APPROVED') => getPrisma()!.bomVersion.create({ data: { cableMaterialNumber: materialNumber, versionNo, status, source: stamp } });

  /** A quotation line bound to the cable's current version. */
  async function quotationLine(materialNumber: string) {
    const number = `INQ-${stamp}-${inquiryIds.length + 1}`;
    const inquiry = await getPrisma()!.commercialInquiry.create({ data: { inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: number, createdBy: 'test', commercialMetadata: {} } });
    inquiryIds.push(inquiry.id);
    return getPrisma()!.commercialInquiryLine.create({ data: { inquiryId: inquiry.id, lineNumber: 1, materialNumber, cableDescription: 'line', requestedLengthMeters: 1000, configurationPayload: {} } });
  }

  async function request(key: string, line: { id: string; inquiryId: string } | null) {
    return getPrisma()!.technicalOfficeRequest.create({
      data: { requestNumber: `CCR-${key}-${stamp}`, canonicalStatus: 'OPEN', displayStatus: 'Open', configuration: {}, reason: stamp, customCableState: 'SALES_READY', createdMaterialNumber: two, inquiryId: line?.inquiryId ?? null, inquiryLineId: line?.id ?? null },
    });
  }

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    people.admin = await person('admin', 'SYSTEM_ADMINISTRATOR');
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    for (const code of Object.values(RM)) await prisma.rawMaterial.create({ data: { code, description: `Material ${code}`, uom: 'kg' } as never });
    await cable(two);
    await cable(legacy);
    await lines(two, 1, [[RM.a, 10], [RM.b, 5]]);
    await lines(legacy, 1, [[RM.a, 7]]);
    // The cable version the old line is made with reads BOM 1; BOM 2 came into force after it; BOM 3 is still a draft.
    const first = await bomVersion(two, 1);
    await prisma.cableVersion.updateMany({ where: { cableMaterialNumber: two, validTo: null }, data: { bomVersionId: first.id } });
    people.oldLine = { id: (await quotationLine(two)).id };
    await bomVersion(two, 2);
    await lines(two, 2, [[RM.a, 12], [RM.c, 7]]);
    await bomVersion(two, 3, 'DRAFT');
    await lines(two, 3, [[RM.b, 99]]);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.technicalOfficeRequest.deleteMany({ where: { reason: stamp } });
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
    // The guard keeps the BOM link of a cable version for good; this test's own throw-away cables are let go of (isolated test database only).
    await prisma.$executeRawUnsafe('ALTER TABLE "CableVersion" DISABLE TRIGGER "CableVersion_r13_guard_upd"');
    try {
      await prisma.cableVersion.updateMany({ where: { cableMaterialNumber: { in: materials } }, data: { bomVersionId: null } });
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "CableVersion" ENABLE TRIGGER "CableVersion_r13_guard_upd"');
    }
    await prisma.bomVersion.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: materials } } });
    await prisma.rawMaterial.deleteMany({ where: { code: { in: Object.values(RM) } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await disconnectPrisma();
  });

  const shown = (rows: Array<{ code: string; qty: number; version?: number }>) => rows.map((r) => `${r.version ?? ''}:${r.code}=${r.qty}`).sort();

  describe('1. displays show one BOM version of each cable and say which', () => {
    it('the Master Data BOM grid lists the version in force only; the older and the draft lines stay stored', async () => {
      const app = express();
      app.use(express.json());
      app.use('/api/master', masterDataRouter);
      const server: Server = app.listen(0);
      try {
        const session = await getPrisma()!.userSession.create({ data: { userId: people.admin.id!, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) } });
        const token = signTestToken({ ...people.admin, sessionId: session.id });
        const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/master/boms`, { headers: { authorization: `Bearer ${token}` } });
        assert.equal(res.status, 200);
        const rows = ((await res.json()) as { boms: Array<{ cableMaterialNumber: string; rawMaterial: string; weight: number; bomVersion: number }> }).boms;
        const of = (m: string) => shown(rows.filter((r) => r.cableMaterialNumber === m).map((r) => ({ code: r.rawMaterial, qty: r.weight, version: r.bomVersion })));
        assert.deepEqual(of(two), [`2:${RM.a}=12`, `2:${RM.c}=7`], 'not version 1, not the draft version 3');
        assert.deepEqual(of(legacy), [`1:${RM.a}=7`]);
      } finally {
        server.close();
      }
      assert.equal((await listBoms()).filter((r) => r.cableMaterialNumber === two).length, 5, 'nothing was removed: every version is still stored');
    });

    it('the Cable BOM export holds the same one version and names it', async () => {
      const { buffer } = await exportMasterDataExcel(people.admin, 'cable-boms', { q: stamp });
      const book = XLSX.read(buffer, { type: 'buffer' });
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets.Cable_BOM);
      const of = (m: string) => shown(rows.filter((r) => r['Cable Material Number'] === m).map((r) => ({ code: String(r['Raw Material Code']), qty: Number(r.Consumption), version: Number(r['BOM Version']) })));
      assert.deepEqual(of(two), [`2:${RM.a}=12`, `2:${RM.c}=7`]);
      assert.deepEqual(of(legacy), [`1:${RM.a}=7`]);
    });

    const detailBom = async (requestId: string) => {
      const detail = await getCustomCableDetail(requestId, people.sales);
      return { version: detail.bomVersion, lines: shown(detail.bom.map((b) => ({ code: b.rawMaterialCode, qty: b.quantity }))) };
    };

    it('the request drawer of the Sales workbench shows the line\'s own BOM version, not the newer one', async () => {
      const line = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: people.oldLine.id! } });
      const row = await request('OWN', line);
      assert.deepEqual(await detailBom(row.id), { version: { versionNo: 1, basis: 'LINE' }, lines: [`:${RM.a}=10`, `:${RM.b}=5`] });
    });

    it('a request without a line of its own shows the version in force, never two versions together', async () => {
      const row = await request('FORCE', null);
      assert.deepEqual(await detailBom(row.id), { version: { versionNo: 2, basis: 'IN_FORCE' }, lines: [`:${RM.a}=12`, `:${RM.c}=7`] });
    });
  });

  describe('2 and 4. a costing run records the BOM rows and the cable version it used', () => {
    let masters: CostableMasters | null = null;
    let line = { id: '', inquiryId: '', cableVersionId: '' as string | null };
    const governed: Record<number, string[]> = { 1: [], 2: [] };

    before(async () => {
      const prisma = getPrisma()!;
      masters = await seedCostableMasters(stamp);
      const m = masters.material;
      materials.push(m);
      const first = await bomVersion(m, 1);
      await prisma.cableVersion.updateMany({ where: { cableMaterialNumber: m, validTo: null }, data: { bomVersionId: first.id } });
      const made = await quotationLine(m);
      line = { id: made.id, inquiryId: made.inquiryId, cableVersionId: made.cableVersionId };
      await bomVersion(m, 2);
      const code = masters.rawMaterials[0];
      await prisma.cableBomLine.create({ data: { cableMaterialNumber: m, rawMaterialCode: code, consumption: 5, uom: 'kg', bomVersion: 2, processStage: 'CONDUCTOR' } });
      for (const version of [1, 2]) {
        const row = await prisma.governedBomLine.create({ data: { cableMaterialNumber: m, rawMaterialCode: code, consumption: version === 1 ? 2.69 : 5, uom: 'kg', bomVersion: version, processStage: 'CONDUCTOR', status: 'APPROVED' } as never });
        governed[version].push(row.id);
      }
    });

    after(async () => {
      const prisma = getPrisma()!;
      const m = masters!.material;
      await prisma.costingCalculationSnapshot.deleteMany({ where: { calculation: { materialNumber: m } } }).catch(() => undefined);
      await prisma.governedBomLine.deleteMany({ where: { cableMaterialNumber: m } });
      await prisma.costingCalculation.deleteMany({ where: { materialNumber: m } }).catch(() => undefined);
      await cleanupCostableMasters(stamp, masters).catch(() => undefined);
    });

    const run = async (inquiryLineId?: string) => {
      const result = await executeCostingForInquiryLine(
        { materialNumber: masters!.material, costingDate: '2026-12-23', quantity: 1, lengthMeters: 1000, currency: 'USD', previewOnly: false },
        { id: people.admin.id, name: people.admin.name },
        { persist: true, ...(inquiryLineId ? { inquiryLineId, inquiryId: line.inquiryId } : {}) }
      );
      assert.ok(result.calculationId, `saved: ${result.blockingReasons.join('; ')}`);
      const saved = await getPrisma()!.costingCalculation.findUniqueOrThrow({ where: { id: result.calculationId } });
      return { id: saved.id, input: saved.inputSnapshot as Record<string, unknown>, reference: saved.referenceSnapshot as { bomVersion?: number; governedBomLineIds: string[] } };
    };

    it('a line of an older cable version: only the governed rows of its BOM, and its cable version id', async () => {
      const saved = await run(line.id);
      assert.equal(saved.reference.bomVersion, 1);
      assert.deepEqual(saved.reference.governedBomLineIds, governed[1], 'not the rows of BOM 2');
      assert.equal(saved.input.cableVersionId, line.cableVersionId);
    });

    it('a run that names no line: the rows of the BOM in force, and no cable version', async () => {
      const saved = await run();
      assert.deepEqual(saved.reference.governedBomLineIds, governed[2]);
      assert.equal(saved.input.cableVersionId, null);
    });

    it('a run saved before the cable version was recorded is still read', async () => {
      const prisma = getPrisma()!;
      const saved = await run(line.id);
      const { cableVersionId: _gone, ...older } = saved.input;
      await prisma.costingCalculation.update({ where: { id: saved.id }, data: { inputSnapshot: older as never, workflowChannel: 'V2_CONFIGURATION' } });
      await prisma.commercialInquiry.update({ where: { id: line.inquiryId }, data: { commercialMetadata: { workflowChannel: 'V2_CONFIGURATION' } } });
      const read = await getV2CostingRunLineage(line.inquiryId, line.id, saved.id, people.admin);
      assert.deepEqual(read.lineage.governedBomLineIds, governed[1]);
    });
  });

  describe('review: a cable with no BOM version in force is shown as Costing reads it, and a bounded version keeps its last day', () => {
    const mixed = `MIX-${stamp}`;
    const onlySecond = `ONL-${stamp}`;
    const draft = `DRF-${stamp}`;
    const lastDay = `DAY-${stamp}`;
    const ended = `END-${stamp}`;
    const today = () => new Date(new Date().toISOString().slice(0, 10));

    before(async () => {
      for (const m of [mixed, onlySecond, draft, lastDay, ended]) await cable(m);
      await lines(mixed, 1, [[RM.a, 1]]);
      await lines(mixed, 2, [[RM.b, 2]]);
      await lines(onlySecond, 2, [[RM.b, 3]]);
      await bomVersion(draft, 2, 'DRAFT');
      await lines(draft, 2, [[RM.c, 4]]);
      for (const [m, effectiveTo] of [[lastDay, today()], [ended, new Date(today().getTime() - 86_400_000)]] as const) {
        await bomVersion(m, 1);
        await getPrisma()!.bomVersion.create({ data: { cableMaterialNumber: m, versionNo: 2, status: 'APPROVED', effectiveTo, source: stamp } });
        await lines(m, 1, [[RM.a, 5]]);
        await lines(m, 2, [[RM.b, 6]]);
      }
    });

    const none: Array<[string, string[]]> = [
      [mixed, [`1:${RM.a}=1`, `2:${RM.b}=2`]],
      [draft, [`2:${RM.c}=4`]],
    ];

    it('grid, export and request drawer: all its lines with their numbers, marked, never "version 1" and never empty', async () => {
      const grid = await listBomsInForce();
      const book = XLSX.read((await exportMasterDataExcel(people.admin, 'cable-boms', { q: stamp })).buffer, { type: 'buffer' });
      const exported = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets.Cable_BOM);
      for (const [m, expected] of none) {
        assert.equal(await resolveEffectiveBomVersion(m, today()), null, m);
        const rows = grid.filter((r) => r.cableMaterialNumber === m);
        assert.deepEqual(shown(rows.map((r) => ({ code: r.rawMaterial, qty: r.weight, version: r.bomVersion }))), expected, m);
        assert.ok(rows.every((r) => r.noBomVersionInForce), m);
        const sheet = exported.filter((r) => r['Cable Material Number'] === m);
        assert.deepEqual(shown(sheet.map((r) => ({ code: String(r['Raw Material Code']), qty: Number(r.Consumption), version: Number(r['BOM Version']) }))), expected, m);
        assert.ok(sheet.every((r) => r.Note === 'No BOM version in force'), m);
        const request = await getPrisma()!.technicalOfficeRequest.create({ data: { requestNumber: `CCR-${m}`, canonicalStatus: 'OPEN', displayStatus: 'Open', configuration: {}, reason: stamp, customCableState: 'SALES_READY', createdMaterialNumber: m } });
        const detail = await getCustomCableDetail(request.id, people.sales);
        assert.deepEqual(detail.bomVersion, { versionNo: null, basis: 'NONE_IN_FORCE' }, m);
        assert.deepEqual(shown(detail.bom.map((b) => ({ code: b.rawMaterialCode, qty: b.quantity, version: b.bomVersion }))), expected, m);
      }
      assert.ok(grid.filter((r) => r.cableMaterialNumber === two).every((r) => !r.noBomVersionInForce), 'a cable with a version in force is not marked');
    });

    it('lines of version 2 only and no row: that is its version, shown without a warning', async () => {
      const rows = (await listBomsInForce()).filter((r) => r.cableMaterialNumber === onlySecond);
      assert.deepEqual(rows.map((r) => [r.bomVersion, r.weight, r.noBomVersionInForce]), [[2, 3, false]]);
    });

    it('suggestions compare what Costing reads: all lines when none is in force', async () => {
      const twin = `TWN-${stamp}`;
      await cable(twin);
      await lines(twin, 1, [[RM.a, 1], [RM.b, 2]]);
      assert.deepEqual(await findCablesWithIdenticalBom(mixed), [twin]);
    });

    it('a version bounded to today is still the one shown; one that ended yesterday is not', async () => {
      const grid = await listBomsInForce();
      const versions = (m: string) => grid.filter((r) => r.cableMaterialNumber === m).map((r) => r.bomVersion);
      assert.equal(await resolveEffectiveBomVersion(lastDay, today()), 2);
      assert.deepEqual(versions(lastDay), [2]);
      assert.equal(await resolveEffectiveBomVersion(ended, today()), 1);
      assert.deepEqual(versions(ended), [1]);
    });
  });

  describe('review: the ordinary new cable (one version number, no BomVersion row) is shown plainly', () => {
    it('grid, export and request drawer: version 1, no warning and no note', async () => {
      const plain = `PLN-${stamp}`;
      await cable(plain);
      await lines(plain, 1, [[RM.a, 7]]);
      const rows = (await listBomsInForce()).filter((r) => r.cableMaterialNumber === plain);
      assert.deepEqual(rows.map((r) => [r.bomVersion, r.noBomVersionInForce]), [[1, false]]);
      const book = XLSX.read((await exportMasterDataExcel(people.admin, 'cable-boms', { q: plain })).buffer, { type: 'buffer' });
      const sheet = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets.Cable_BOM, { defval: '' });
      assert.deepEqual(sheet.map((r) => [Number(r['BOM Version']), r.Note]), [[1, '']]);
      const request = await getPrisma()!.technicalOfficeRequest.create({ data: { requestNumber: `CCR-${plain}`, canonicalStatus: 'OPEN', displayStatus: 'Open', configuration: {}, reason: stamp, customCableState: 'SALES_READY', createdMaterialNumber: plain } });
      const detail = await getCustomCableDetail(request.id, people.sales);
      assert.deepEqual(detail.bomVersion, { versionNo: 1, basis: 'ONLY' });
      assert.deepEqual(detail.bom.map((b) => [b.rawMaterialCode, b.quantity, b.bomVersion]), [[RM.a, 7, 1]]);
    });
  });

  describe('3. suggestions compare the BOM version in force only', () => {
    /** Same BOM as `two` has in force (version 2); and the same as its old version 1. */
    const sameAsNew = `NEW-${stamp}`;
    const sameAsOld = `WAS-${stamp}`;

    before(async () => {
      await cable(sameAsNew);
      await cable(sameAsOld);
      await lines(sameAsNew, 1, [[RM.a, 12], [RM.c, 7]]);
      await lines(sameAsOld, 1, [[RM.a, 10], [RM.b, 5]]);
    });

    it('identical BOM: the cable equal to the version in force is found, the one equal to an old version is not', async () => {
      assert.deepEqual(await findCablesWithIdenticalBom(two), [sameAsNew]);
      const pairs = (await listIdenticalBomPairs()).filter((p) => p.a === two || p.b === two).map((p) => [p.a, p.b].sort());
      assert.deepEqual(pairs, [[two, sameAsNew].sort()]);
    });

    it('nearest cable: the BOM overlap is measured with the version in force', async () => {
      const row = await request('NEAR', null);
      const view = await getNearestCable(row.id, people.admin);
      assert.equal(view.nearest?.materialNumber, sameAsNew, 'not the cable that has the old version\'s materials');
      assert.equal(view.nearest?.bomOverlapPercent, 100);
    });
  });
});
