import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import type { RequestActor } from '../auth';
import { runQuotationFlowAction } from '../quotationFlowService';
import { duplicateInquiryLine } from '../commercialRepository';
import { getTechnicalOfficeQuotation } from '../quotationFlowTechnicalRepository';
import { persistCableBomExcelCommit, updateCable } from '../masterDataRepository';
import { executeCostingForInquiryLine, executeCostingPreview } from '../costingOrchestrationService';
import { cleanupCostableMasters, seedCostableMasters, type CostableMasters } from '../costingDoneTestFixture';
import { applyImportRowToExistingCable } from '../cableLibrary/cableImportApply';
import { applyHeldCableImportRows, decideCableImport, uploadCableImport } from '../cableLibrary/cableImportService';
import { IMPORT_BOM_COLUMNS, IMPORT_CABLE_COLUMNS } from '../../domain/cableLibrary/cableImport';
import { compareCableVersions, currentCableVersion, lineCableVersionInfo, listCableVersions } from './cableVersionService';
import { describeLineCableVersion, useLatestCableVersionOnLine } from './cableVersionLineService';
import { cableVersionRouter } from './cableVersionRoutes';
import { masterDataRouter } from '../masterDataRoutes';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** R13-10A against a real database: versions opened by the database, history kept, lines and costing staying with the version they used. */
describe('R13-10A cable versions', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `V10${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const ids: string[] = [];
  const customers: string[] = [];
  const materials: string[] = [];
  let masters: CostableMasters | null = null;
  let customerId = '';
  let seq = 0;

  async function person(key: string, role: string): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: { username: `${key}-${stamp}`.toLowerCase(), email: `${key}-${stamp}@test.local`.toLowerCase(), fullName: `${key} ${stamp}`, passwordHash: 'x', userType: 'internal', roles: { create: { roleId: roleRow.id } } },
    });
    ids.push(user.id);
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', role, roles: [role] };
  }

  async function cable(key: string, data: Record<string, unknown> = {}) {
    const materialNumber = `${key}-${stamp}`;
    materials.push(materialNumber);
    await getPrisma()!.cableMaster.create({
      data: { materialNumber, itemCode: `IC-${materialNumber}`, customerCode: `CC-${materialNumber}`, description: `Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2 ${key} ${stamp}`, conductor: 'Copper', cores: '4', conductorSize: '240', voltage: '0.6/1 kV', insulation: 'XLPE', armour: 'SWA', sheath: 'PVC', diameter: 50, weight: 9000, approvalStatus: 'APPROVED', ...data } as never,
    });
    return materialNumber;
  }

  /** A quotation with the Technical Office engineer holding it and one line bound to the cable (or still with Sales: `handOver: false`). */
  async function heldQuotation(materialNumber: string, handOver = true) {
    seq += 1;
    const prisma = getPrisma()!;
    const number = `INQ-${stamp}-${seq}`;
    const row = await prisma.commercialInquiry.create({ data: { inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, customerMasterId: customerId, inquiryGroupKey: number, createdBy: people.sales.name, commercialMetadata: {} } });
    await prisma.commercialInquiryLine.create({ data: { inquiryId: row.id, lineNumber: 1, cableDescription: 'Cu XLPE SWA PVC 0.6/1 kV 4x240 mm2', requestedLengthMeters: 1000, configurationPayload: {} } });
    const line = await prisma.commercialInquiryLine.create({ data: { inquiryId: row.id, lineNumber: 2, materialNumber, cableDescription: 'bound cable', requestedLengthMeters: 1000, configurationPayload: {} } });
    if (handOver) {
      await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'NORMAL' }, people.sales);
      await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    }
    return { inquiry: row, line };
  }

  const refusal = async (p: Promise<unknown>) => {
    const err = await p.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string };
  };

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    customerId = (await prisma.customer.create({ data: { code: `VC-${stamp}`, name: `Owner ${stamp}` } })).id;
    customers.push(customerId);
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.mgr1 = await person('mgr1', 'TECHNICAL_OFFICE_MANAGER');
    people.mgr2 = await person('mgr2', 'TECHNICAL_OFFICE_MANAGER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true, inquiryNumber: true } });
    const inquiryIds = inquiries.map((i) => i.id);
    const batches = await prisma.cableImportBatch.findMany({ where: { uploadedByUserId: { in: ids } }, select: { id: true } });
    await prisma.auditEvent.deleteMany({ where: { OR: [{ entityId: { in: inquiries.map((i) => i.inquiryNumber) } }, { actorId: { in: ids } }, { entity: 'CableImportBatch', entityId: { in: batches.map((b) => b.id) } }] } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ entityType: 'CableImportBatch', entityId: { in: batches.map((b) => b.id) } }, { userAccountId: { in: ids } }] } });
    await prisma.cableImportBatch.deleteMany({ where: { id: { in: batches.map((b) => b.id) } } });
    await prisma.technicalOfficeRequestEvent?.deleteMany?.({ where: { request: { inquiryId: { in: inquiryIds } } } }).catch(() => undefined);
    await prisma.commercialQuotationLine.deleteMany({ where: { quotation: { inquiryId: { in: inquiryIds } } } }).catch(() => undefined);
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: { in: materials } } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
    await prisma.bomVersion.deleteMany({ where: { cableMaterialNumber: { in: materials } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: materials } } });
    await cleanupCostableMasters(stamp, masters);
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: ids } } });
    await prisma.customer.deleteMany({ where: { id: { in: customers } } });
    await disconnectPrisma();
  });

  describe('versions are opened by the database', () => {
    it('backfill: every cable that exists has exactly one current version', async () => {
      const rows = await getPrisma()!.$queryRaw<Array<{ bad: bigint }>>`
        SELECT count(*) AS bad FROM "CableMaster" c WHERE (SELECT count(*) FROM "CableVersion" v WHERE v."cableMaterialNumber" = c."materialNumber" AND v."validTo" IS NULL) <> 1`;
      assert.equal(Number(rows[0].bad), 0);
    });

    it('a new cable gets version 1, current, valid from its creation', async () => {
      const m = await cable('NEW');
      const versions = await listCableVersions(m);
      assert.equal(versions.length, 1);
      assert.equal(versions[0].versionNo, 1);
      assert.equal(versions[0].status, 'CURRENT');
      assert.equal(versions[0].validTo, null);
      assert.equal(versions[0].snapshot.weight, 9000);
    });

    it('a weight change in the Cable Master closes version 1 and opens version 2, with who and why', async () => {
      const m = await cable('WT');
      await updateCable(m, { approxWeightKgKm: 9500 }, { id: people.mgr1.id, name: people.mgr1.name });
      const versions = await listCableVersions(m);
      assert.deepEqual(versions.map((v) => [v.versionNo, v.status]), [[2, 'CURRENT'], [1, 'SUPERSEDED']]);
      assert.ok(versions[1].validTo, 'version 1 is closed');
      assert.equal(versions[1].snapshot.weight, 9000, 'version 1 still shows the weight it had');
      assert.equal(versions[0].snapshot.weight, 9500);
      assert.equal(versions[0].createdBy, people.mgr1.name);
      assert.equal(versions[0].reason, 'Edited in the Cable Master');
      const cache = await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: m } });
      assert.equal(Number(cache.weight), 9500, 'the cable keeps the current value as a cache');
    });

    it('a change of status or approval opens no version; the same weight written again opens none', async () => {
      const m = await cable('ST');
      await updateCable(m, { status: 'INACTIVE' }, { id: people.mgr1.id, name: people.mgr1.name });
      await getPrisma()!.cableMaster.update({ where: { materialNumber: m }, data: { approvalStatus: 'IMPORTED' } });
      await updateCable(m, { approxWeightKgKm: 9000 }, { id: people.mgr1.id, name: people.mgr1.name });
      assert.equal((await listCableVersions(m)).length, 1);
    });

    it('never two current versions of a cable', async () => {
      const m = await cable('TWO');
      const err = await refusal(getPrisma()!.cableVersion.create({ data: { cableMaterialNumber: m, versionNo: 2, validFrom: new Date(), snapshot: {}, reason: 'x' } }));
      assert.match(err.message, /Unique constraint|one_current/i);
    });

    it('a version is never changed, reopened or deleted while its cable exists', async () => {
      const m = await cable('HIST');
      await updateCable(m, { approxWeightKgKm: 9100 }, { id: people.mgr1.id, name: people.mgr1.name });
      const [, v1] = await listCableVersions(m);
      const prisma = getPrisma()!;
      assert.match((await refusal(prisma.cableVersion.update({ where: { id: v1.id }, data: { reason: 'rewritten' } }))).message, /never changed/);
      assert.match((await refusal(prisma.cableVersion.update({ where: { id: v1.id }, data: { snapshot: { weight: 1 } } }))).message, /never changed/);
      assert.match((await refusal(prisma.cableVersion.update({ where: { id: v1.id }, data: { validTo: null, status: 'CURRENT' } }))).message, /never reopened|never changed/);
      assert.match((await refusal(prisma.cableVersion.delete({ where: { id: v1.id } }))).message, /never deleted/);
      assert.match((await refusal(prisma.cableVersion.deleteMany({ where: { cableMaterialNumber: m } }))).message, /never deleted/);
      assert.equal((await listCableVersions(m)).length, 2);
    });

    it('a cable that no line uses can still go with its versions (the import rollback case); a cable a line uses cannot', async () => {
      const unused = await cable('GONE');
      await getPrisma()!.cableMaster.delete({ where: { materialNumber: unused } });
      assert.equal(await getPrisma()!.cableVersion.count({ where: { cableMaterialNumber: unused } }), 0);
      const used = await cable('USED');
      const { inquiry } = await heldQuotation(used);
      assert.ok(inquiry.id);
      const err = await refusal(getPrisma()!.cableMaster.delete({ where: { materialNumber: used } }));
      assert.match(err.message, /foreign key|constraint|CommercialInquiryLine/i);
    });
  });

  describe('a quotation keeps the version it was made with', () => {
    it('a line bound to a cable stores the current version; after the cable changes it keeps version 1 and a new line gets version 2', async () => {
      const m = await cable('LINE');
      const { inquiry, line } = await heldQuotation(m);
      const v1 = await currentCableVersion(m);
      assert.equal(v1?.versionNo, 1);
      const stored = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } });
      assert.equal(stored.cableVersionId, v1!.id);
      await updateCable(m, { approxWeightKgKm: 9900 }, { id: people.mgr1.id, name: people.mgr1.name });
      const afterChange = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } });
      assert.equal(afterChange.cableVersionId, v1!.id, 'the old line did not move');
      const info = (await lineCableVersionInfo([afterChange])).get(line.id)!;
      assert.deepEqual([info.versionNo, info.latestVersionNo, info.isLatest], [1, 2, false]);
      assert.equal(info.snapshot.weight, 9000);
      const second = await getPrisma()!.commercialInquiryLine.create({ data: { inquiryId: inquiry.id, lineNumber: 3, materialNumber: m, cableDescription: 'later line', requestedLengthMeters: 500, configurationPayload: {} } });
      const latest = await currentCableVersion(m);
      assert.equal(second.cableVersionId, latest!.id, 'a line bound later uses the current version');
      assert.equal(latest!.versionNo, 2);
    });

    it('a copied line keeps the version of the line it was copied from', async () => {
      const m = await cable('COPY');
      const { inquiry, line } = await heldQuotation(m, false);
      const v1 = await currentCableVersion(m);
      await updateCable(m, { approxWeightKgKm: 9800 }, { id: people.mgr1.id, name: people.mgr1.name });
      const copy = await duplicateInquiryLine(inquiry.id, line.id, people.sales);
      const copied = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: (copy as { id: string }).id } });
      assert.equal(copied.cableVersionId, v1!.id);
    });

    it('a line whose cable is changed to another cable takes that cable\'s current version, not the old pin', async () => {
      const a = await cable('SWA');
      const b = await cable('SWB');
      const { line } = await heldQuotation(a);
      await getPrisma()!.commercialInquiryLine.update({ where: { id: line.id }, data: { materialNumber: b } });
      const moved = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } });
      const bv = await currentCableVersion(b);
      assert.equal(moved.cableVersionId, bv!.id);
      const err = await refusal(getPrisma()!.commercialInquiryLine.update({ where: { id: line.id }, data: { cableVersionId: (await currentCableVersion(a))!.id } }));
      assert.match(err.message, /another cable/);
    });

    it('the Technical Office quotation shows the version of each line and the design it was made with', async () => {
      const m = await cable('VIEW');
      const { inquiry, line } = await heldQuotation(m);
      await updateCable(m, { approxWeightKgKm: 9700 }, { id: people.mgr1.id, name: people.mgr1.name });
      const view = await getTechnicalOfficeQuotation(inquiry.id, people.eng1);
      const shown = view.lines.find((l) => l.id === line.id)!;
      assert.deepEqual(shown.cableVersion && [shown.cableVersion.versionNo, shown.cableVersion.latestVersionNo, shown.cableVersion.isLatest], [1, 2, false]);
      assert.equal(shown.weightKgPerKm, 9000, 'the line shows the weight of version 1, not the latest');
    });
  });

  describe('Use latest', () => {
    it('the engineer moves the line to the latest version after seeing the difference; costing is marked out of date', async () => {
      const m = await cable('UL');
      const { inquiry, line } = await heldQuotation(m);
      await updateCable(m, { approxWeightKgKm: 9300 }, { id: people.mgr1.id, name: people.mgr1.name });
      const seen = await describeLineCableVersion(inquiry.id, line.id, people.eng1);
      assert.equal(seen.isLatest, false);
      assert.deepEqual(seen.differences.map((d) => d.key), ['weight']);
      await getPrisma()!.commercialInquiryLine.update({ where: { id: line.id }, data: { costingReadinessStatus: 'READY', materialCost: new Prisma.Decimal(10) } });
      const next = await useLatestCableVersionOnLine(inquiry.id, line.id, { expectedLatestVersionNo: seen.latest!.versionNo }, people.eng1);
      assert.equal(next.lines.find((l) => l.id === line.id)!.cableVersion!.versionNo, 2);
      const stored = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } });
      assert.equal(stored.costingReadinessStatus, 'STALE');
      assert.equal(stored.materialCost, null);
      assert.match((await refusal(useLatestCableVersionOnLine(inquiry.id, line.id, { expectedLatestVersionNo: 2 }, people.eng1))).message, /already uses the latest/);
    });

    it('refused: no sight of the difference, a newer version than the one seen, Sales, another engineer', async () => {
      const m = await cable('ULX');
      const { inquiry, line } = await heldQuotation(m);
      await updateCable(m, { approxWeightKgKm: 9301 }, { id: people.mgr1.id, name: people.mgr1.name });
      assert.match((await refusal(useLatestCableVersionOnLine(inquiry.id, line.id, {}, people.eng1))).message, /Look at the difference/);
      assert.match((await refusal(useLatestCableVersionOnLine(inquiry.id, line.id, { expectedLatestVersionNo: 1 }, people.eng1))).message, /newer version/);
      await refusal(useLatestCableVersionOnLine(inquiry.id, line.id, { expectedLatestVersionNo: 2 }, people.sales));
      await refusal(describeLineCableVersion(inquiry.id, line.id, people.sales));
      const stored = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } });
      assert.equal((await getPrisma()!.cableVersion.findUniqueOrThrow({ where: { id: stored.cableVersionId! } })).versionNo, 1, 'nothing moved');
    });
  });

  describe('costing reads the BOM by version', () => {
    it('last week\'s quotation costs with version 1 after a weight and BOM change; the latest costs with version 2', async () => {
      masters = await seedCostableMasters(stamp);
      materials.push(masters.material);
      const prisma = getPrisma()!;
      const oldInquiryId = (await heldQuotation(masters.material, false)).inquiry.id;
      const m = masters.material;
      const v1 = await currentCableVersion(m);
      assert.ok(v1, 'the costable cable has a version 1');
      const request = { materialNumber: m, costingDate: '2026-12-23', quantity: 1, lengthMeters: 1000, currency: 'USD', previewOnly: true as const };
      // The engineering mapping is what Costing's own approval step would leave true (nothing is written by a preview).
      const mapped = { engineeringMapping: { status: 'APPROVED', revision: 1 } };
      const before = await executeCostingPreview({ ...request, cableVersionId: v1!.id }, mapped);
      assert.ok(before.materialBreakdown.length > 0, `costed: ${before.blockingReasons.join('; ')}`);
      // A new BOM (more conductor) and a heavier cable arrive as the next version through the import's own apply step.
      const up = stamp.toUpperCase();
      await prisma.$transaction(async (tx) => {
        const applied = await applyImportRowToExistingCable(
          tx,
          {
            materialNumber: m, batchId: `batch-${stamp}`,
            params: { Designation: `Changed ${stamp}`, 'Weight kg/km': '3600' },
            bom: [
              { sheetRow: 2, materialNumber: m, rawMaterialCode: `RM-CU-${up}`, consumption: 5.4, uom: 'kg', processStage: 'CONDUCTOR' },
              { sheetRow: 3, materialNumber: m, rawMaterialCode: `RM-INS-${up}`, consumption: 0.42, uom: 'kg', processStage: 'INSULATION' },
              { sheetRow: 4, materialNumber: m, rawMaterialCode: `RM-SH-${up}`, consumption: 0.55, uom: 'kg', processStage: 'SHEATH' },
            ] as never,
          },
          { id: people.mgr2.id ?? null, name: people.mgr2.name ?? null },
          { fileName: 'versions.xlsx' }
        );
        assert.equal(applied.versionNo, 2);
        assert.equal(applied.bomVersionNo, 2);
      });
      const versions = await listCableVersions(m);
      assert.deepEqual(versions.map((v) => [v.versionNo, v.bomVersionNo]), [[2, 2], [1, 1]], 'version 1 keeps BOM 1, version 2 uses BOM 2');
      assert.equal(versions[0].createdBy, people.mgr2.name, 'the approver is on the version');
      assert.equal(versions[0].sourceBatch, `CABLE_IMPORT:batch-${stamp}`);
      const pinned = await executeCostingPreview({ ...request, cableVersionId: v1!.id }, mapped);
      const latest = await executeCostingPreview({ ...request, cableVersionId: (await currentCableVersion(m))!.id }, mapped);
      const unpinned = await executeCostingPreview(request, mapped);
      const conductor = (r: typeof pinned) => r.materialBreakdown.find((l) => l.rawMaterialCode === `RM-CU-${up}`)!.baseConsumptionPerKm;
      assert.equal(conductor(pinned), 2.69, 'the old quotation reads BOM 1 (conductor 2.69 kg/km)');
      assert.equal(pinned.totals.materialCost, before.totals.materialCost, 'and costs exactly what it cost before the change');
      assert.equal(conductor(latest), 5.4, 'the latest reads BOM 2');
      assert.notEqual(latest.totals.materialCost, pinned.totals.materialCost);
      assert.equal(unpinned.totals.materialCost, latest.totals.materialCost, 'a request without a pin reads the latest');
      // The Costing-done style call names only the line: the line's own cable version decides. The older line costs as before, a line bound now costs with BOM 2.
      await prisma.cableEngineeringMapping.create({ data: { materialNumber: m, revision: 1, isCurrent: true, status: 'APPROVED', mappingStatus: 'COMPLETE', attributes: {}, sourceReference: stamp } });
      const lineRequest = { ...request, previewOnly: true as const };
      const oldLine = await prisma.commercialInquiryLine.create({ data: { inquiryId: oldInquiryId, lineNumber: 1, materialNumber: m, cableVersionId: v1!.id, cableDescription: 'old line', requestedLengthMeters: 1000, configurationPayload: {} } });
      const newLine = await prisma.commercialInquiryLine.create({ data: { inquiryId: oldInquiryId, lineNumber: 2, materialNumber: m, cableDescription: 'new line', requestedLengthMeters: 1000, configurationPayload: {} } });
      const viaOldLine = await executeCostingForInquiryLine(lineRequest, { id: people.mgr1.id, name: people.mgr1.name }, { persist: false, inquiryLineId: oldLine.id });
      const viaNewLine = await executeCostingForInquiryLine(lineRequest, { id: people.mgr1.id, name: people.mgr1.name }, { persist: false, inquiryLineId: newLine.id });
      // The line path adds the drum to the material cost, so the two lines are compared with each other: they differ by exactly the BOM change.
      const bomChange = Number(latest.totals.materialCost) - Number(before.totals.materialCost);
      assert.ok(bomChange > 20, `the BOM change is worth ${bomChange}`);
      assert.equal(Number((Number(viaNewLine.totals.materialCost) - Number(viaOldLine.totals.materialCost)).toFixed(2)), Number(bomChange.toFixed(2)), 'the old line (names no version in the request) costs with version 1, the new line with version 2');
      const compared = await compareCableVersions(m, 1, 2);
      assert.deepEqual(compared.differences.map((d) => d.key).sort(), ['description', 'weight']);
      assert.equal(compared.bomChanged, true);
    });
  });

  describe('imports become versions, never overwrites', () => {
    const workbook = (cableRows: string[][], bomRows: string[][] = []) => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_COLUMNS], ...cableRows]), 'Cables');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_BOM_COLUMNS], ...bomRows]), 'BOM');
      return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
    };
    const row = (material: string, overrides: Record<string, string> = {}) =>
      IMPORT_CABLE_COLUMNS.map((c) => ({ 'Material No.': material, Designation: `Imported ${material}`, 'Outer Diameter mm': '50', 'Weight kg/km': '9000', ...overrides }[c] ?? ''));

    it('approving a change to an existing cable writes the next version with the approver and the batch; the first version is untouched', async () => {
      const m = await cable('IMP');
      const up = await uploadCableImport({ fileName: `imp-${stamp}.xlsx`, contentBase64: workbook([row(m, { 'Weight kg/km': '9250' })]) }, people.eng1);
      const done = await decideCableImport(up.batchId, { decision: 'APPROVE' }, people.mgr1);
      assert.deepEqual(done.versioned.map((v) => [v.materialNumber, v.versionNo]), [[m, 2]]);
      const versions = await listCableVersions(m);
      assert.deepEqual(versions.map((v) => [v.versionNo, v.snapshot.weight]), [[2, 9250], [1, 9000]]);
      assert.equal(versions[0].createdBy, people.mgr1.name);
      assert.equal(versions[0].sourceBatch, `CABLE_IMPORT:${up.batchId}`);
    });

    it('rows approved before versions existed are applied in approval order, once, keeping the approver and the batch', async () => {
      const m = await cable('HELD');
      const prisma = getPrisma()!;
      const mk = async (weight: string, by: string, at: string) => {
        const up = await uploadCableImport({ fileName: `held-${stamp}-${weight}.xlsx`, contentBase64: workbook([row(m, { 'Weight kg/km': weight })]) }, people.eng1);
        const stagedRow = await prisma.cableImportRow.findFirstOrThrow({ where: { batchId: up.batchId } });
        await prisma.cableImportRow.update({ where: { id: stagedRow.id }, data: { status: 'APPROVED_NOT_APPLIED', decidedByUserId: ids[0], decidedByName: by, decidedAt: new Date(at) } });
        return up.batchId;
      };
      const second = await mk('9400', 'Second Approver', '2026-12-02T10:00:00Z');
      const first = await mk('9300', 'First Approver', '2026-12-01T10:00:00Z');
      const done = (await applyHeldCableImportRows()).filter((d) => d.materialNumber === m);
      assert.deepEqual(done.map((d) => [d.versionNo, d.approvedBy]), [[2, 'First Approver'], [3, 'Second Approver']]);
      const versions = await listCableVersions(m);
      assert.deepEqual(versions.map((v) => [v.versionNo, v.snapshot.weight, v.createdBy, v.sourceBatch]), [
        [3, 9400, 'Second Approver', `CABLE_IMPORT:${second}`],
        [2, 9300, 'First Approver', `CABLE_IMPORT:${first}`],
        [1, 9000, null, null],
      ]);
      assert.equal((await applyHeldCableImportRows()).filter((d) => d.materialNumber === m).length, 0, 'a second run applies nothing');
    });
  });

  describe('a used BOM is never changed or deleted (rule 4)', () => {
    it('a file that replaces the BOM of a cable a quotation uses is refused; the same file for an unused cable, and the same lines again, are not', async () => {
      const prisma = getPrisma()!;
      const rm = `RM-G-${stamp.toUpperCase()}`;
      await prisma.rawMaterial.create({ data: { code: rm, description: `Guard raw ${stamp}`, uom: 'kg', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', priceStatus: 'PRICE_NOT_CONFIGURED', currency: 'USD', sourceBatch: stamp } });
      try {
        const used = await cable('BOMU');
        const unused = await cable('BOMN');
        for (const m of [used, unused]) await prisma.cableBomLine.create({ data: { cableMaterialNumber: m, rawMaterialCode: rm, consumption: 2, uom: 'kg', bomVersion: 1, processStage: '', sourceBatch: stamp } });
        await heldQuotation(used, false);
        const file = (m: string, weight: number) => ({ lines: [{ cableMaterialNumber: m, rawMaterial: rm, weight, unitKm: 'kg' } as never], replaceCableMaterialNumbers: [m], actor: { id: people.mgr1.id, name: people.mgr1.name } });
        const refused = await refusal(persistCableBomExcelCommit(file(used, 3)));
        assert.match(refused.message, /used by a quotation or an earlier cable version/);
        assert.equal(Number((await prisma.cableBomLine.findFirstOrThrow({ where: { cableMaterialNumber: used } })).consumption), 2, 'the used BOM was not touched');
        await persistCableBomExcelCommit(file(used, 2));
        await persistCableBomExcelCommit(file(unused, 3));
        assert.equal(Number((await prisma.cableBomLine.findFirstOrThrow({ where: { cableMaterialNumber: unused } })).consumption), 3, 'an unused BOM can still be corrected');
      } finally {
        await prisma.cableBomLine.deleteMany({ where: { rawMaterialCode: rm } });
        await prisma.bomDuplicateObservation.deleteMany({ where: { rawMaterialCode: rm } });
        await prisma.rawMaterial.deleteMany({ where: { code: rm } });
      }
    });
  });

  describe('no way to delete or edit versions through the API', () => {
    const methodsOf = (router: unknown) =>
      ((router as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack ?? []).filter((l) => l.route).flatMap((l) => Object.keys(l.route!.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`));

    it('the version router has read routes only', () => {
      const all = methodsOf(cableVersionRouter);
      assert.ok(all.length >= 2);
      assert.ok(all.every((r) => r.startsWith('GET ')), all.join(', '));
    });

    it('the Cable Master router has no route that deletes a cable', () => {
      const deletes = methodsOf(masterDataRouter).filter((r) => r.startsWith('DELETE ') && /\/cables\/:materialNumber$/.test(r));
      assert.deepEqual(deletes, []);
    });
  });
});
