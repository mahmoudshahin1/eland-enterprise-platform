import assert from 'node:assert/strict';
import { REQUEST_FILE } from '../requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import dotenv from 'dotenv';
import express from 'express';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { signTestToken, type RequestActor } from '../auth';
import { runQuotationFlowAction } from '../quotationFlowService';
import { duplicateInquiryLine } from '../commercialRepository';
import { getTechnicalOfficeQuotation } from '../quotationFlowTechnicalRepository';
import { persistCableBomExcelCommit, persistImportTransaction, rollbackImportBatch, updateCable } from '../masterDataRepository';
import { bulkUpdateBomScrap } from '../costingBomScrapRepository';
import { processBomGovernanceWorkflowAction, upsertGovernedBomFromSource } from '../governanceRepository';
import { cableFamilyForCosting } from './cableFamilyForCosting';
import { readFileSync } from 'node:fs';
import { executeCostingForInquiryLine, executeCostingPreview } from '../costingOrchestrationService';
import { cleanupCostableMasters, seedCostableMasters, type CostableMasters } from '../costingDoneTestFixture';
import { applyImportRowToExistingCable, applyLegacyBomToExistingCable } from '../cableLibrary/cableImportApply';
import { ensureFirstBomVersion } from './bomVersionEnsure';
import { pinnedBomVersionAlarm, resolveEffectiveBomVersion, updateBomVersion } from '../bomVersionRepository';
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
    const row = await prisma.commercialInquiry.create({ data: { attachments: { create: [REQUEST_FILE] }, inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, customerMasterId: customerId, inquiryGroupKey: number, createdBy: people.sales.name, commercialMetadata: {} } });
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
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await person('cost', 'COSTING_USER');
    people.planning = await person('plan', 'PLANNING_USER');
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
    // The guard keeps the BOM link of a cable version for good; this test's own throw-away cables are let go of here (isolated test database only).
    await prisma.$executeRawUnsafe('ALTER TABLE "CableVersion" DISABLE TRIGGER "CableVersion_r13_guard_upd"');
    try {
      await prisma.cableVersion.updateMany({ where: { cableMaterialNumber: { in: materials } }, data: { bomVersionId: null } });
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "CableVersion" ENABLE TRIGGER "CableVersion_r13_guard_upd"');
    }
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

    it('an edit does not undo a change made since the cable was opened (an import approved at the same time)', async () => {
      const prisma = getPrisma()!;
      const m = await cable('MEAN');
      const who = { id: people.mgr1.id, name: people.mgr1.name };
      const opened = (await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: m } })).updatedAt.toISOString();
      await prisma.cableMaster.update({ where: { materialNumber: m }, data: { weight: 9400, sheath: 'LSHF' } });
      const err = await refusal(updateCable(m, { description: 'Edited', updatedAt: opened }, who));
      assert.deepEqual([err.code, /changed after you opened it .*Nothing was saved\. Reload it/.test(err.message)], ['CONFLICT', true]);
      const now = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: m } });
      assert.deepEqual([Number(now.weight), now.sheath, now.description === 'Edited'], [9400, 'LSHF', false]);
      const saved = await updateCable(m, { description: 'Edited', updatedAt: now.updatedAt.toISOString() }, who);
      assert.equal(saved!.description, 'Edited');
      // The approval holds the cable's row while the edit is on its way: the edit waits, then sees the change and is refused.
      let edit!: Promise<Error>;
      await prisma.$transaction(async (tx) => {
        await tx.cableMaster.update({ where: { materialNumber: m }, data: { weight: 9500 } });
        edit = refusal(updateCable(m, { approxWeightKgKm: 9000 }, who));
        await new Promise((r) => setTimeout(r, 300));
      });
      assert.match((await edit).message, /changed after you opened it/);
      assert.equal(Number((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: m } })).weight), 9500);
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
      const copy = await duplicateInquiryLine(inquiry.id, line.id, people.eng1);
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

    it('only the current offer moves with the line; the offers before it and the older versions of the request keep the version they were made with', async () => {
      const prisma = getPrisma()!;
      const m = await cable('ULO');
      const { inquiry, line } = await heldQuotation(m);
      const v1 = (await currentCableVersion(m))!.id;
      const older = await prisma.commercialInquiry.create({ data: { inquiryNumber: `INQ-${stamp}-ULO-old`, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, customerMasterId: customerId, inquiryGroupKey: inquiry.inquiryGroupKey, versionNo: 99, isCurrent: false, createdBy: people.sales.name, commercialMetadata: {}, lines: { create: [{ lineNumber: 1, materialNumber: m, cableDescription: 'bound cable', requestedLengthMeters: 1000 }] } }, include: { lines: true } });
      const offer = (versionNo: number, isCurrent: boolean) => prisma.commercialQuotation.create({
        data: { quotationNumber: `QUO-${stamp}-ULO-${versionNo}`, inquiryId: inquiry.id, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, versionNo, isCurrent, status: 'DRAFT', currency: 'USD', lines: { create: [{ inquiryLineId: line.id, lineNumber: 1, materialNumber: m, itemDescription: 'bound cable', cableVersionId: v1 }] } },
        include: { lines: true },
      });
      const [first, now] = [await offer(1, false), await offer(2, true)];
      await updateCable(m, { approxWeightKgKm: 9300 }, { id: people.mgr1.id, name: people.mgr1.name });
      const v2 = (await currentCableVersion(m))!.id;
      await useLatestCableVersionOnLine(inquiry.id, line.id, { expectedLatestVersionNo: 2 }, people.eng1);
      const versionOf = async (id: string) => (await prisma.commercialQuotationLine.findUniqueOrThrow({ where: { id } })).cableVersionId;
      assert.deepEqual([await versionOf(first.lines[0].id), await versionOf(now.lines[0].id), (await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: older.lines[0].id } })).cableVersionId], [v1, v2, v1]);
      await prisma.commercialQuotation.deleteMany({ where: { inquiryId: inquiry.id } });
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
      const request = { materialNumber: m, costingDate: new Date().toISOString().slice(0, 10), quantity: 1, lengthMeters: 1000, currency: 'USD', previewOnly: true as const };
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
      // A line's material cost holds its scrap, which the preview does not: it is taken out on both lines (it is zero on a database with no scrap rates). Every figure is rounded to a cent.
      const withoutScrap = (r: typeof viaOldLine) => Number(r.totals.materialCost) - Number(r.totals.scrapAdjustmentCost);
      const lineChange = withoutScrap(viaNewLine) - withoutScrap(viaOldLine);
      assert.ok(Math.abs(lineChange - bomChange) < 0.02, `the old line (names no version in the request) costs with version 1, the new line with version 2: ${lineChange} against ${bomChange}`);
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

  describe('the BOM a cable version reads, and the legacy BOM import (review fixes)', () => {
    it('a cable with several approved BOM versions: its open cable version is linked to the BOM in force (the highest), not left open or set to BOM 1', async () => {
      const prisma = getPrisma()!;
      const m = await cable('BOMF');
      const one = await prisma.bomVersion.create({ data: { cableMaterialNumber: m, versionNo: 1, status: 'APPROVED', source: 'LEGACY', approvedAt: new Date() } });
      const two = await prisma.bomVersion.create({ data: { cableMaterialNumber: m, versionNo: 2, status: 'APPROVED', source: 'LEGACY', approvedAt: new Date() } });
      assert.equal((await prisma.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, validTo: null } })).bomVersionId, null, 'the new cable version reads no BOM yet');
      const linked = await prisma.$transaction((tx) => ensureFirstBomVersion(tx, m));
      assert.equal(linked?.id, two.id, 'the BOM in force is the highest approved version');
      assert.equal((await prisma.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, validTo: null } })).bomVersionId, two.id);
      assert.notEqual(one.id, two.id);
    });

    it('a BOM version that a cable version reads cannot be retired, set back to draft or re-dated; a pinned version that is not approved is still read, with an alarm', async () => {
      const prisma = getPrisma()!;
      const m = await cable('BOMP');
      const bom = await prisma.bomVersion.create({ data: { cableMaterialNumber: m, versionNo: 1, status: 'APPROVED', source: 'LEGACY', approvedAt: new Date() } });
      await prisma.$transaction((tx) => ensureFirstBomVersion(tx, m));
      assert.equal((await prisma.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, validTo: null } })).bomVersionId, bom.id);
      for (const change of [{ status: 'RETIRED' }, { status: 'DRAFT' }, { effectiveTo: '2020-01-01' }]) {
        const err = await refusal(updateBomVersion(people.mgr1, { id: bom.id, ...change }));
        assert.match(err.message, /read by cable versions/, JSON.stringify(change));
      }
      assert.equal((await prisma.bomVersion.findUniqueOrThrow({ where: { id: bom.id } })).status, 'APPROVED', 'nothing changed');
      assert.equal((await updateBomVersion(people.mgr1, { id: bom.id, label: 'A label may be written' })).label, 'A label may be written');
      // Whatever has happened to it since (a change made by hand in the database), a pinned version is read by its number, with an alarm.
      await prisma.bomVersion.update({ where: { id: bom.id }, data: { status: 'RETIRED' } });
      assert.equal(await resolveEffectiveBomVersion(m, new Date(), 1), 1, 'read by its number, not refused');
      assert.match((await pinnedBomVersionAlarm(m, 1)) ?? '', /ALARM: BOM version 1 of .* is retired now/);
      assert.equal(await pinnedBomVersionAlarm(m, null), null);
      assert.ok(await refusal(resolveEffectiveBomVersion(m, new Date(), 99)), 'a BOM version that does not exist still stops the costing');
    });

    it('the BOM Excel upload writes version 1: a cable made with a later version is refused in words, and nothing of the file is written', async () => {
      const prisma = getPrisma()!;
      const rm = `RM-V2-${stamp.toUpperCase()}`;
      await prisma.rawMaterial.create({ data: { code: rm, description: `Later raw ${stamp}`, uom: 'kg', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', priceStatus: 'PRICE_NOT_CONFIGURED', currency: 'USD', sourceBatch: stamp } });
      try {
        const [later, plain] = [await cable('BOML'), await cable('BOMX')];
        await prisma.bomVersion.create({ data: { cableMaterialNumber: later, versionNo: 1, status: 'APPROVED', source: 'LEGACY', approvedAt: new Date() } });
        await prisma.bomVersion.create({ data: { cableMaterialNumber: later, versionNo: 2, status: 'APPROVED', source: 'LEGACY', approvedAt: new Date() } });
        await prisma.$transaction((tx) => ensureFirstBomVersion(tx, later));
        const file = (...cables: string[]) => persistCableBomExcelCommit({ lines: cables.map((m) => ({ cableMaterialNumber: m, rawMaterial: rm, weight: 3, unitKm: 'kg' }) as never), replaceCableMaterialNumbers: cables, actor: { id: people.mgr1.id, name: people.mgr1.name } });
        assert.match((await refusal(file(plain, later))).message, /is made with version 2 of its BOM, so this upload does not change it\. Load the changed BOM through the cable import/);
        assert.equal(await prisma.cableBomLine.count({ where: { cableMaterialNumber: { in: [later, plain] } } }), 0);
        await file(plain);
        assert.equal(await prisma.cableBomLine.count({ where: { cableMaterialNumber: plain, bomVersion: 1 } }), 1);
      } finally {
        await prisma.cableBomLine.deleteMany({ where: { rawMaterialCode: rm } });
        await prisma.rawMaterial.deleteMany({ where: { code: rm } });
      }
    });

    it('the link of a cable version to its BOM version is never cleared, and a BOM version a cable version reads is not deleted', async () => {
      const prisma = getPrisma()!;
      const m = await cable('BOMK');
      const bom = await prisma.bomVersion.create({ data: { cableMaterialNumber: m, versionNo: 1, status: 'APPROVED', source: 'LEGACY', approvedAt: new Date() } });
      await prisma.$transaction((tx) => ensureFirstBomVersion(tx, m));
      const version = await prisma.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, validTo: null } });
      assert.equal(version.bomVersionId, bom.id);
      await assert.rejects(() => prisma.cableVersion.update({ where: { id: version.id }, data: { bomVersionId: null } }), /never changed or cleared/);
      await assert.rejects(() => prisma.bomVersion.delete({ where: { id: bom.id } }), /Foreign key|violat|constraint/i);
    });

    it('the legacy BOM import: the same lines change nothing; different lines become the NEXT BOM version; the lines a quotation used are never edited', async () => {
      const prisma = getPrisma()!;
      const rm = `RM-L-${stamp.toUpperCase()}`;
      await prisma.rawMaterial.create({ data: { code: rm, description: `Legacy raw ${stamp}`, uom: 'kg', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', priceStatus: 'PRICE_NOT_CONFIGURED', currency: 'USD', sourceBatch: stamp } });
      try {
        const m = await cable('LEGB');
        await prisma.cableBomLine.create({ data: { cableMaterialNumber: m, rawMaterialCode: rm, consumption: 2, uom: 'kg', bomVersion: 1, processStage: 'INSULATION', sourceBatch: stamp } });
        await heldQuotation(m, false);
        const batch = { id: `batch-${stamp}`, fileName: `legacy-${stamp}.xlsx` };
        const who = { name: people.mgr1.name ?? null, id: people.mgr1.id ?? null };
        const same = await prisma.$transaction((tx) => applyLegacyBomToExistingCable(tx, m, [{ rawMaterialCode: rm, consumption: 2, uom: 'kg' }], batch, who));
        assert.deepEqual([same.outcome, same.bomVersionNo], ['UNCHANGED', null], 'a file loaded again changes nothing');
        assert.equal(await prisma.cableBomLine.count({ where: { cableMaterialNumber: m } }), 1, 'no line was added (an empty-stage twin of the stage line)');
        const changed = await prisma.$transaction((tx) => applyLegacyBomToExistingCable(tx, m, [{ rawMaterialCode: rm, consumption: 3, uom: 'kg' }], batch, who));
        assert.equal(changed.outcome, 'NEW_VERSION');
        assert.ok((changed.bomVersionNo ?? 0) >= 2, 'the next BOM version');
        const first = await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: m, bomVersion: 1 } });
        assert.deepEqual(first.map((l) => [Number(l.consumption), l.processStage]), [[2, 'INSULATION']], 'the first BOM is untouched');
        const next = await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: m, bomVersion: changed.bomVersionNo! } });
        assert.deepEqual(next.map((l) => Number(l.consumption)), [3]);
        const now = await prisma.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, validTo: null }, include: { bomVersion: true } });
        assert.equal(now.bomVersion?.versionNo, changed.bomVersionNo, 'the new cable version reads the new BOM');
      } finally {
        await prisma.cableBomLine.deleteMany({ where: { rawMaterialCode: rm } });
        await prisma.rawMaterial.deleteMany({ where: { code: rm } });
      }
    });
  });

  describe('who may read versions and move a line (access)', () => {
    it('the line routes: Costing, Planning, Sales and a customer see no version; nobody but the holding engineer moves a line', async () => {
      const m = await cable('ACC');
      const { inquiry, line } = await heldQuotation(m);
      await updateCable(m, { approxWeightKgKm: 9402 }, { id: people.mgr1.id, name: people.mgr1.name });
      const customer = { ...people.sales, userType: 'customer' as const };
      const mustRefuse = async (label: string, p: Promise<unknown>) => {
        const err = await p.then(() => null, (e: unknown) => e);
        assert.ok(err instanceof Error, `${label}: a refusal was expected`);
      };
      for (const [name, who] of Object.entries({ eng2: people.eng2, costing: people.costing, planning: people.planning, sales: people.sales, customer })) {
        // Another Technical Office engineer may read what the line was made with; the others may not. Nobody but the holder moves the line.
        if (name !== 'eng2') await mustRefuse(`${name} reads`, describeLineCableVersion(inquiry.id, line.id, who));
        await mustRefuse(`${name} uses latest`, useLatestCableVersionOnLine(inquiry.id, line.id, { expectedLatestVersionNo: 2 }, who));
      }
      const stored = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } });
      assert.equal((await getPrisma()!.cableVersion.findUniqueOrThrow({ where: { id: stored.cableVersionId! } })).versionNo, 1, 'nothing moved');
      assert.ok(await describeLineCableVersion(inquiry.id, line.id, people.eng1), 'the holding engineer sees it');
    });

    it('/api/cable-versions: signed out, a customer and Planning are refused; those who may view the Cable Master (Technical Office, Costing, Sales) read', async () => {
      const prisma = getPrisma()!;
      const app = express();
      app.use('/api/cable-versions', cableVersionRouter);
      const server = await new Promise<Server>((resolve) => {
        const sv = app.listen(0, '127.0.0.1', () => resolve(sv));
      });
      try {
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const m = await cable('ACH');
        const tokenOf = async (actor: RequestActor, userType: 'internal' | 'customer' = 'internal') => {
          const session = await prisma.userSession.create({ data: { userId: actor.id!, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) } });
          return signTestToken({ id: actor.id!, name: actor.name!, email: actor.email ?? undefined, userType, sessionId: session.id });
        };
        const status = async (token: string | null) => (await fetch(`${base}/api/cable-versions/${encodeURIComponent(m)}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })).status;
        assert.ok([401, 403].includes(await status(null)), 'signed out');
        // A real customer account (the role of the signed token is read back from the database).
        const customerRole = await prisma.role.findUniqueOrThrow({ where: { code: 'CUSTOMER_USER' } });
        const customerUser = await prisma.userAccount.create({ data: { username: `cust-${stamp}`.toLowerCase(), email: `cust-${stamp}@test.local`.toLowerCase(), fullName: `Customer ${stamp}`, passwordHash: 'x', userType: 'customer', roles: { create: { roleId: customerRole.id } } } });
        ids.push(customerUser.id);
        const asCustomer = await status(await tokenOf({ id: customerUser.id, name: customerUser.fullName, email: customerUser.email } as RequestActor, 'customer'));
        assert.ok(asCustomer >= 400, `a customer is refused (got ${asCustomer})`);
        const seen: Record<string, number> = {};
        for (const [name, who] of Object.entries({ costing: people.costing, planning: people.planning, sales: people.sales })) seen[name] = await status(await tokenOf(who));
        // The route's own rule: whoever may view the Cable Master (Costing and Sales do) reads versions; Planning may not.
        assert.deepEqual(seen, { costing: 200, planning: 403, sales: 200 }, JSON.stringify(seen));
        assert.equal(await status(await tokenOf(people.eng1)), 200, 'a Technical Office engineer reads');
      } finally {
        await new Promise((resolve) => server.close(resolve));
        await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
      }
    });
  });

  describe('review fixes (23 Dec): rollback keeps the cable, edits of a used BOM write the next BOM version, the pinned family', () => {
    const actorLike = { id: 'u-rev-test', name: 'Review Test' };

    it('O51: the rollback of an import sets the cable it created INACTIVE and keeps its version 1; nothing is deleted', async () => {
      const prisma = getPrisma()!;
      const code = `RB-${stamp}`;
      materials.push(code);
      const batchNumber = `IMP-${stamp}-RB`;
      await persistImportTransaction({
        kind: 'cables',
        batch: { batchNumber, dataType: 'cables', sourceFile: 'rb.xlsx', status: 'COMMITTED', importedBy: actorLike.name, importedDate: new Date().toISOString(), rowCount: 1, successCount: 1, errorCount: 0, warningCount: 0, skippedCount: 0, errors: [], warnings: [] } as never,
        cables: [{
          id: `mc-${code}`, itemCode: `I-${code}`, cableCode: code, customerCode: `C-${code}`, code: `C-${code} ${code}`, description: `Cu/XLPE/PVC 0.6/1 kV 3x50 mm2 ${stamp}`, voltageClass: 'LV', conductor: 'Copper', cores: '3C',
          crossSectionMm2: 0, outerDiameterMm: 20, approxWeightKgKm: 500, standardPriceUsdPerM: 0, priceConfigured: false, status: 'ACTIVE',
          authorityFields: { family: null, voltage: null, conductor: null, conductorSize: null, cores: null, insulation: null, screen: null, armour: null, sheath: null, sheathColour: null, coreColour: null, standard: null, uom: null },
        } as never],
        actor: actorLike,
      });
      assert.equal((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: code } })).status, 'ACTIVE');
      const first = await prisma.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: code, versionNo: 1 } });
      const result = await rollbackImportBatch(batchNumber, actorLike);
      assert.deepEqual(result.conflicts.filter((c) => c.entityType === 'CableMaster'), [], 'the cable is not a conflict');
      const kept = await prisma.cableMaster.findUnique({ where: { materialNumber: code } });
      assert.ok(kept, 'the cable is still there');
      assert.equal(kept!.status, 'INACTIVE');
      assert.equal((await prisma.cableVersion.findUniqueOrThrow({ where: { id: first.id } })).versionNo, 1, 'version 1 is kept');
      assert.ok((await prisma.cableVersion.count({ where: { cableMaterialNumber: code } })) >= 1);
    });

    async function usedBom(key: string, lineCount = 1) {
      const prisma = getPrisma()!;
      const m = await cable(key);
      for (let i = 0; i < lineCount; i += 1) {
        const code = i === 0 ? `RM-${stamp}` : `RM${i}-${stamp}`;
        await prisma.rawMaterial.upsert({ where: { code }, update: {}, create: { code, description: `Raw ${code}`, uom: 'kg', category: 'OTHER' } as never });
        await prisma.cableBomLine.create({ data: { cableMaterialNumber: m, rawMaterialCode: code, consumption: 12, uom: 'kg', bomVersion: 1, processStage: 'CONDUCTOR' } });
        await prisma.governedBomLine.create({ data: { cableMaterialNumber: m, rawMaterialCode: code, consumption: 12, uom: 'kg', bomVersion: 1, processStage: 'CONDUCTOR', status: 'APPROVED', scrapPercentage: 0.02, approvedBy: 'seed' } });
      }
      const first = await prisma.$transaction((tx) => ensureFirstBomVersion(tx, m));
      assert.ok(first, 'BOM version 1 is written down');
      await prisma.cableVersion.updateMany({ where: { cableMaterialNumber: m, bomVersionId: null }, data: { bomVersionId: first!.id } }).catch(() => undefined);
      return { m, first: first! };
    }

    it('O50: a scrap edit of a BOM that a quotation used writes the next BOM version; the used lines keep their scrap; an unused BOM is edited in place', async () => {
      const prisma = getPrisma()!;
      const { m } = await usedBom('SCRAPUSED');
      await heldQuotation(m); // a line pinned to the cable version that reads BOM 1 makes it used
      const governed = await prisma.governedBomLine.findFirstOrThrow({ where: { cableMaterialNumber: m, bomVersion: 1 } });
      const out = await bulkUpdateBomScrap(m, [{ id: governed.id, source: 'GOVERNED', scrapPercent: 7 }], actorLike);
      assert.equal(out.lines[0].bomVersion, 2, 'written as BOM version 2');
      assert.equal(Number((await prisma.governedBomLine.findUniqueOrThrow({ where: { id: governed.id } })).scrapPercentage), 0.02, 'version 1 keeps its scrap');
      assert.equal(Number((await prisma.governedBomLine.findFirstOrThrow({ where: { cableMaterialNumber: m, bomVersion: 2 } })).scrapPercentage), 0.07);
      assert.equal(await prisma.cableBomLine.count({ where: { cableMaterialNumber: m, bomVersion: 2 } }), 1, 'the source lines were copied');
      const v2 = await prisma.bomVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, versionNo: 2 } });
      assert.equal(v2.status, 'APPROVED');
      assert.equal((await prisma.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, validTo: null } })).bomVersionId, v2.id, 'the cable now reads BOM version 2');
      // The old line stays on the version it was made with.
      assert.equal((await prisma.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, versionNo: 1 } })).bomVersionId, (await prisma.bomVersion.findFirstOrThrow({ where: { cableMaterialNumber: m, versionNo: 1 } })).id);

      // A BOM nobody used is edited in place.
      const { m: m2 } = await usedBom('SCRAPFREE');
      const g2 = await prisma.governedBomLine.findFirstOrThrow({ where: { cableMaterialNumber: m2, bomVersion: 1 } });
      const out2 = await bulkUpdateBomScrap(m2, [{ id: g2.id, source: 'GOVERNED', scrapPercent: 5 }], actorLike);
      assert.equal(out2.lines[0].bomVersion, 1, 'not used: edited in place');
      assert.equal(await prisma.bomVersion.count({ where: { cableMaterialNumber: m2 } }), 1);
    });

    it('O50: a BOM governance reopen of a used BOM writes the next BOM version; the used lines stay approved', async () => {
      const prisma = getPrisma()!;
      const { m } = await usedBom('GOVUSED');
      await heldQuotation(m);
      const conflictId = `CONF-${stamp}`;
      await prisma.bomDuplicateObservation.create({ data: { conflictId, cableMaterialNumber: m, rawMaterialCode: `RM-${stamp}`, weightA: 12, weightB: 13, occurrenceCount: 2, sourceRows: [1, 2], classification: 'BUSINESS_DECISION_REQUIRED', investigationStatus: 'APPROVED', selectedWeight: 12 } as never }).catch(() => undefined);
      await prisma.governedBomLine.updateMany({ where: { cableMaterialNumber: m, bomVersion: 1 }, data: { conflictId } });
      try {
        await processBomGovernanceWorkflowAction(conflictId, 'REOPEN', {} as never, { id: actorLike.id, name: actorLike.name });
      } catch (err) {
        assert.fail(`reopen failed: ${(err as Error).message}`);
      }
      assert.equal((await prisma.governedBomLine.findFirstOrThrow({ where: { cableMaterialNumber: m, bomVersion: 1 } })).status, 'APPROVED', 'the used version keeps its approved line');
      assert.equal((await prisma.governedBomLine.findFirstOrThrow({ where: { cableMaterialNumber: m, bomVersion: 2 } })).status, 'UNDER_REVIEW', 'the reopening is on the next version');
      assert.equal(await prisma.bomVersion.count({ where: { cableMaterialNumber: m } }), 2);
    });

    it('O50, two edits in a row: the second starts from the first one\'s result, so both are kept on one new BOM version', async () => {
      const prisma = getPrisma()!;
      const { m } = await usedBom('SCRAPTWICE', 2);
      await heldQuotation(m);
      const [g1, g2] = await prisma.governedBomLine.findMany({ where: { cableMaterialNumber: m, bomVersion: 1 }, orderBy: { rawMaterialCode: 'asc' } });
      await bulkUpdateBomScrap(m, [{ id: g1.id, source: 'GOVERNED', scrapPercent: 7 }], actorLike);
      // The screen still holds the old line (version 1): the second edit lands on the newest BOM, not on a fresh copy of the old one.
      const out = await bulkUpdateBomScrap(m, [{ id: g2.id, source: 'GOVERNED', scrapPercent: 9 }], actorLike);
      assert.equal(out.lines[0].bomVersion, 2);
      assert.equal(await prisma.bomVersion.count({ where: { cableMaterialNumber: m } }), 2, 'one new BOM version, not two');
      const v2 = await prisma.governedBomLine.findMany({ where: { cableMaterialNumber: m, bomVersion: 2 }, orderBy: { rawMaterialCode: 'asc' } });
      assert.deepEqual(v2.map((l) => Number(l.scrapPercentage)), [0.07, 0.09], 'both edits are on the BOM in force');
      assert.deepEqual((await prisma.governedBomLine.findMany({ where: { cableMaterialNumber: m, bomVersion: 1 }, orderBy: { rawMaterialCode: 'asc' } })).map((l) => Number(l.scrapPercentage)), [0.02, 0.02], 'the used version is untouched');
      assert.equal(await prisma.cableVersion.count({ where: { cableMaterialNumber: m } }), 2, 'one new cable version');
    });

    it('O50: a reopened conflict that covers three lines makes one BOM version and one cable version, with every line reopened on it', async () => {
      const prisma = getPrisma()!;
      const { m } = await usedBom('GOVTHREE', 3);
      await heldQuotation(m);
      const conflictId = `CONF3-${stamp}`;
      await prisma.bomDuplicateObservation.create({ data: { conflictId, cableMaterialNumber: m, rawMaterialCode: `RM-${stamp}`, weightA: 12, weightB: 13, occurrenceCount: 2, sourceRows: [1, 2], classification: 'BUSINESS_DECISION_REQUIRED', investigationStatus: 'APPROVED', selectedWeight: 12 } as never });
      await prisma.governedBomLine.updateMany({ where: { cableMaterialNumber: m, bomVersion: 1 }, data: { conflictId } });
      await processBomGovernanceWorkflowAction(conflictId, 'REOPEN', {} as never, { id: actorLike.id, name: actorLike.name });
      assert.equal(await prisma.bomVersion.count({ where: { cableMaterialNumber: m } }), 2, 'one new BOM version');
      assert.equal(await prisma.cableVersion.count({ where: { cableMaterialNumber: m } }), 2, 'one new cable version');
      assert.deepEqual((await prisma.governedBomLine.findMany({ where: { cableMaterialNumber: m, bomVersion: 2 } })).map((l) => l.status), ['UNDER_REVIEW', 'UNDER_REVIEW', 'UNDER_REVIEW']);
      assert.deepEqual((await prisma.governedBomLine.findMany({ where: { cableMaterialNumber: m, bomVersion: 1 } })).map((l) => l.status), ['APPROVED', 'APPROVED', 'APPROVED']);
    });

    it('O50: publishing the source BOM as governed lines twice makes one new version; the second publish changes nothing', async () => {
      const prisma = getPrisma()!;
      const { m } = await usedBom('PUBTWICE');
      await heldQuotation(m);
      await prisma.governedBomLine.updateMany({ where: { cableMaterialNumber: m, bomVersion: 1 }, data: { consumption: 11 } });
      assert.equal(await upsertGovernedBomFromSource(m, 'Review Test', 'REF-1'), 1);
      assert.equal(await prisma.bomVersion.count({ where: { cableMaterialNumber: m } }), 2);
      await upsertGovernedBomFromSource(m, 'Review Test', 'REF-2');
      assert.equal(await prisma.bomVersion.count({ where: { cableMaterialNumber: m } }), 2, 'no third version');
      assert.equal(Number((await prisma.governedBomLine.findFirstOrThrow({ where: { cableMaterialNumber: m, bomVersion: 1 } })).consumption), 11, 'the used version is untouched');
      assert.equal(Number((await prisma.governedBomLine.findFirstOrThrow({ where: { cableMaterialNumber: m, bomVersion: 2 } })).consumption), 12);
    });

    it('a line pinned to an older cable version takes the family of that version for its margin and scrap rules; an unpinned line the current mapping, then the current cable', async () => {
      const pinned = { snapshot: { family: 'FAM-OLD' } };
      assert.equal(cableFamilyForCosting(pinned, { family: 'FAM-MAPPED' }, { family: 'FAM-NEW' }), 'FAM-OLD');
      assert.equal(cableFamilyForCosting({ snapshot: { family: null } }, { family: 'FAM-MAPPED' }, { family: 'FAM-NEW' }), 'FAM-MAPPED', 'a pinned version that states no family falls back to the mapping, never to today\'s cable');
      assert.equal(cableFamilyForCosting({ snapshot: { family: null } }, null, { family: 'FAM-NEW' }), null);
      assert.equal(cableFamilyForCosting(null, { family: 'FAM-MAPPED' }, { family: 'FAM-NEW' }), 'FAM-MAPPED');
      assert.equal(cableFamilyForCosting(null, null, { family: 'FAM-NEW' }), 'FAM-NEW');
      assert.equal(cableFamilyForCosting(null, null, null), null);
    });

    it('a cable with only a DRAFT BOM version is listed by the migration, once', async () => {
      const prisma = getPrisma()!;
      const m = await cable('DRAFTONLY');
      await prisma.bomVersion.create({ data: { cableMaterialNumber: m, versionNo: 1, label: 'draft', status: 'DRAFT', source: 'TEST' } as never });
      const sql = readFileSync(new URL('../../../prisma/migrations/20261225130000_r13_cable_version_draft_bom_issues/migration.sql', import.meta.url), 'utf8');
      await prisma.$executeRawUnsafe(sql);
      await prisma.$executeRawUnsafe(sql);
      const rows = await prisma.bomVersionMigrationIssue.findMany({ where: { cableMaterialNumber: m, kind: 'R13_10A_ONLY_DRAFT_BOM' } });
      assert.equal(rows.length, 1);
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
