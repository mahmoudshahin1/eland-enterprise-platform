import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { readSheetRows, sheetItemCode } from '../../domain/packing/packingSheetTestRules';
import { signTestToken, type RequestActor } from '../auth';
import { testPerson } from '../costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { addContainerSafetyVersion, listContainerSafety, retireContainerSafetyVersion, updateContainerSafetyDraft, verifyContainerSafetyVersion } from './containerSafetyService';
import { addDrumSafetyVersion, listDrumSafety, retireDrumSafetyVersion, updateDrumSafetyDraft, verifyDrumSafetyVersion } from './drumSafetyService';
import { closePackingOption, createPackingOption, getPackingMaster, replacePackingOption, retirePackingItem, savePackingItem, savePalletSetting } from './packingMasterService';
import { packingRouter } from './packingRoutes';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-7A on the isolated test database: the seeded building wire sheet, who may read and change the packing and safety data,
 * the draft / verify / retire flow, and that nothing is ever deleted. The rows this file creates carry the test people as
 * their creator and are removed at the end; the seeded sheet rows are never touched.
 */
/** The container types this file adds versions to (or tries to): its cleanup is limited to these. */
const TOUCHED_CONTAINER_TYPES = ['40OT', '20STD', '40HQ'];

describe('R13-7A packing and safety master data (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `PK${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const tokens: Record<string, string> = {};
  let server: Server;
  let base = '';
  let drumCode = '';
  let palletVersionsBefore: number[] = [];

  async function refusal(promise: Promise<unknown>): Promise<Error & { code?: string }> {
    const err = await promise.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string };
  }

  before(async () => {
    await ensureIdentitySeed();
    people.manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.costingManager = await testPerson(stamp, 'costmgr', 'COSTING_MANAGER');
    people.procurementManager = await testPerson(stamp, 'procmgr', 'PROCUREMENT_MANAGER');
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    const prisma = getPrisma()!;
    for (const key of Object.keys(people)) {
      const session = await prisma.userSession.create({ data: { userId: people[key].id!, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) } });
      tokens[key] = signTestToken({ id: people[key].id!, name: people[key].name!, email: people[key].email ?? undefined, userType: 'internal', sessionId: session.id });
    }
    // A drum of our own for the safety tests (the Drum Master row is removed at the end).
    drumCode = `DRM-${stamp}`.toUpperCase();
    await prisma.drumMaster.create({ data: { drumCode, drumType: 'Wood Reel', description: `Test drum ${stamp}`, flange: 800, barrel: 400, innerWidth: 500, outerWidth: 540, capacity: 1000, maxWeight: 1500, unitPrice: 1 } });
    palletVersionsBefore = (await prisma.packingPalletSetting.findMany({ select: { versionNo: true } })).map((p) => p.versionNo);
    const app = express();
    app.use(express.json());
    app.use('/api/packing', packingRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise((resolve) => server?.close(resolve));
    const prisma = getPrisma()!;
    const ids = Object.values(people).map((p) => p.id!);
    // Our own rows only: the ones the test people created.
    await prisma.packingOption.deleteMany({ where: { createdBy: { in: ids } } });
    await prisma.packingItem.deleteMany({ where: { createdBy: { in: ids } } });
    await prisma.drumSafetyProfileVersion.deleteMany({ where: { profile: { drumCode } } });
    await prisma.drumSafetyProfile.deleteMany({ where: { drumCode } });
    await prisma.containerSafetySpecVersion.deleteMany({ where: { createdBy: { in: ids } } });
    // Only the type rows this file touched (and only when nothing else holds a version of them).
    await prisma.containerSafetySpec.deleteMany({ where: { typeCode: { in: TOUCHED_CONTAINER_TYPES }, versions: { none: {} } } });
    await prisma.packingPalletSetting.deleteMany({ where: { createdBy: { in: ids } } });
    const latest = await prisma.packingPalletSetting.findFirst({ orderBy: { versionNo: 'desc' } });
    if (latest && latest.validTo) await prisma.packingPalletSetting.update({ where: { id: latest.id }, data: { validTo: null } });
    await prisma.drumMaster.deleteMany({ where: { drumCode } });
    await prisma.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: ids } } });
    await disconnectPrisma();
  });

  describe('the seeded sheet', () => {
    it('has the 45 building wire rows in sheet order, matching the CSV, with the 26 spools and air coils they use', async () => {
      const prisma = getPrisma()!;
      const rows = await prisma.packingOption.findMany({ where: { sourceTable: { not: null } }, orderBy: { sequence: 'asc' }, include: { packingItem: true } });
      const csv = readSheetRows();
      assert.equal(rows.length, 45);
      assert.equal(rows.length, csv.length);
      csv.forEach((c, i) => {
        const r = rows[i];
        assert.equal(r.sourceTable, c.sourceTable, `row ${i + 1} table`);
        assert.equal(r.sizeLabel, c.size, `row ${i + 1} size`);
        assert.equal(Number(r.pieceLengthM), c.pieceLengthM, `row ${i + 1} piece length`);
        assert.equal(r.piecesPerPallet, c.piecesPerPallet, `row ${i + 1} per pallet`);
        assert.equal(r.packingKind, 'COIL');
        assert.equal(r.coilType, c.packingType);
        assert.equal(r.packingItem?.code, sheetItemCode(c));
        assert.equal(r.packingItem?.itemType, c.packingType);
        assert.equal(Number(r.packingItem?.outerDiameterMm), c.outerDiameterMm);
        assert.equal(Number(r.packingItem?.heightMm), c.heightMm);
        assert.equal(r.packingItem?.barrelMm === null ? null : Number(r.packingItem?.barrelMm), c.barrelMm);
        assert.equal(r.validTo, null);
      });
      const items = await prisma.packingItem.findMany({ where: { sourceRef: 'Building Wire Packing, 2021' } });
      assert.equal(items.length, 26);
      assert.ok(items.every((i) => i.emptyWeightKg === null), 'no empty weight is invented');
      const csp05 = rows.find((r) => r.sizeLabel === '1x10' && Number(r.pieceLengthM) === 50);
      assert.equal(csp05?.packingItem?.code, 'CSP05');
      assert.match(csp05?.note ?? '', /CSP06/);
      const air = items.find((i) => i.code === 'AIR-230x40');
      assert.equal(air?.label, 'Air coil 230 x 40');
      assert.equal(air?.factoryCode, null, 'an air coil gets our own id, never an invented factory code');
    });
    it('has the pallet setting: 1000 mm with the pallet, footprint 1200 x 800 waiting for approval, no height or weight', async () => {
      const first = await getPrisma()!.packingPalletSetting.findUnique({ where: { versionNo: 1 } });
      assert.equal(Number(first?.maxStackHeightMm), 1000);
      assert.equal(Number(first?.footprintLengthMm), 1200);
      assert.equal(Number(first?.footprintWidthMm), 800);
      assert.equal(first?.footprintStatus, 'PENDING_APPROVAL');
      assert.equal(first?.ownHeightMm, null);
      assert.equal(first?.emptyWeightKg, null);
      assert.equal(first?.maxPayloadKg, null);
    });
    it('ships the drum safety table empty and the four container specs with the values the code holds (R13-8A)', async () => {
      const prisma = getPrisma()!;
      assert.equal(await prisma.drumSafetyProfile.count(), 0, 'no drum has a safety profile until someone enters one');
      const specs = await prisma.containerSafetySpec.findMany({ include: { versions: true }, orderBy: { typeCode: 'asc' } });
      assert.deepEqual(specs.map((s) => s.typeCode), ['20STD', '40HQ', '40OT', '40STD']);
      const want: Record<string, [number, number]> = { '20STD': [5900, 2390], '40STD': [12000, 2390], '40HQ': [12000, 2700], '40OT': [12000, 2390] };
      for (const s of specs) {
        const own = s.versions.filter((v) => v.sourceRef === 'values in code, approved by the business owner 2026-12-21');
        assert.equal(own.length, 1, `${s.typeCode} has its seeded version`);
        const v = own[0];
        assert.equal(v.status, 'VERIFIED');
        assert.deepEqual([Number(v.payloadKg), Number(v.internalWidthMm), Number(v.internalLengthMm), Number(v.internalHeightMm)], [26000, 2350, want[s.typeCode][0], want[s.typeCode][1]], s.typeCode);
        // Not in the code: nothing is invented, so these stay empty and every plan lists them as missing data.
        for (const field of ['doorWidthMm', 'doorHeightMm', 'loadingClearanceMm', 'floorUniformLoadRating', 'floorConcentratedLoadRating'] as const) assert.equal(v[field], null, `${s.typeCode} ${field}`);
      }
    });
  });

  describe('who may read and change', () => {
    it('the engineer reads and cannot change; Sales and an anonymous caller cannot even read', async () => {
      const master = await getPackingMaster(people.engineer);
      assert.deepEqual(master.access, { canRead: true, canEdit: false });
      assert.equal(master.rules.filter((r) => r.sourceTable !== null).length, 45);
      assert.equal(master.drums.length, 0, 'the drum pick-list is for editors');
      assert.equal((await refusal(createPackingOption({ packingKind: 'DRUM', drumCode, sizeLabel: '1x1.5' }, people.engineer))).code, 'FORBIDDEN');
      assert.equal((await refusal(savePalletSetting({ maxStackHeightMm: 1000 }, people.engineer))).code, 'FORBIDDEN');
      assert.equal((await refusal(addDrumSafetyVersion(drumCode, {}, people.engineer))).code, 'FORBIDDEN');
      assert.equal((await refusal(addContainerSafetyVersion('40HQ', {}, people.engineer))).code, 'FORBIDDEN');
      assert.equal((await refusal(getPackingMaster(people.sales))).code, 'FORBIDDEN');
      assert.equal((await refusal(listDrumSafety(people.sales))).code, 'FORBIDDEN');
      assert.equal((await refusal(listContainerSafety(people.sales))).code, 'FORBIDDEN');
    });
    it('through HTTP: no token is 401, Sales is 403, the engineer reads (200) but cannot write (403)', async () => {
      const call = (method: string, path: string, who: string | null, body?: unknown) =>
        fetch(`${base}/api/packing${path}`, { method, headers: { ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}), 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      assert.equal((await call('GET', '/master', null)).status, 401);
      assert.equal((await call('GET', '/master', 'sales')).status, 403);
      assert.equal((await call('GET', '/master', 'engineer')).status, 200);
      assert.equal((await call('PUT', '/pallet', 'engineer', { maxStackHeightMm: 1000 })).status, 403);
      assert.equal((await call('GET', '/drum-safety', 'costing')).status, 200);
      assert.equal((await call('PUT', '/pallet', 'costing', { maxStackHeightMm: 1000 })).status, 403, 'Costing reads and does not write');
    });
    it('there is no way to delete: a DELETE on any packing or safety path is not a route', async () => {
      const call = (path: string) => fetch(`${base}/api/packing${path}`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokens.admin}` } });
      for (const path of ['/options/x', '/items/PWD02', '/pallet', '/drum-safety/A', '/drum-safety/A/versions/1', '/container-safety/40HQ/versions/1']) {
        assert.equal((await call(path)).status, 404, path);
      }
    });
    it('used records cannot be deleted from the database either (restricted)', async () => {
      const prisma = getPrisma()!;
      const used = await prisma.packingItem.findUniqueOrThrow({ where: { code: 'PWD02' } });
      await assert.rejects(() => prisma.packingItem.delete({ where: { id: used.id } }), /Foreign key|violat|constraint/i);
      await addDrumSafetyVersion(drumCode, { manufacturer: 'M' }, people.manager);
      const profile = await prisma.drumSafetyProfile.findUniqueOrThrow({ where: { drumCode } });
      await assert.rejects(() => prisma.drumSafetyProfile.delete({ where: { id: profile.id } }), /Foreign key|violat|constraint/i);
    });
  });

  describe('packing rules, items and the pallet', () => {
    it('a Technical Office manager adds a drum rule and a coil rule; the rule appears after the sheet', async () => {
      const prisma = getPrisma()!;
      const item = await savePackingItem({ code: `X-${stamp}`, itemType: 'PLASTIC_SPOOL', outerDiameterMm: 250, barrelMm: 100, heightMm: 90 }, people.manager);
      assert.equal(item.emptyWeightKg, null);
      const coil = await createPackingOption({ packingKind: 'COIL', coilType: 'PLASTIC_SPOOL', itemCode: `X-${stamp}`, sizeLabel: '1x95', pieceLengthM: 250, piecesPerPallet: 20 }, people.manager);
      assert.equal(coil.item?.code, `X-${stamp}`);
      const drum = await createPackingOption({ packingKind: 'DRUM', drumCode, family: 'TESTFAM' }, people.manager);
      assert.equal(drum.drumCode, drumCode);
      const sheetMax = (await prisma.packingOption.aggregate({ where: { sourceTable: { not: null } }, _max: { sequence: true } }))._max.sequence ?? 0;
      assert.ok(coil.sequence > sheetMax);
    });
    it('negative: a coil without its coil type, an unknown spool, a wrong type for the spool and an unknown drum are refused', async () => {
      assert.match((await refusal(createPackingOption({ packingKind: 'COIL', itemCode: 'PWD02', sizeLabel: '1x2.5', pieceLengthM: 500 }, people.manager))).message, /coil type/);
      assert.match((await refusal(createPackingOption({ packingKind: 'COIL', coilType: 'PLYWOOD_SPOOL', itemCode: 'NOPE-1', sizeLabel: '1x2.5', pieceLengthM: 500 }, people.manager))).message, /not in the list/);
      assert.match((await refusal(createPackingOption({ packingKind: 'COIL', coilType: 'AIR_COIL', itemCode: 'PWD02', sizeLabel: '1x2.5', pieceLengthM: 500 }, people.manager))).message, /plywood spool/);
      assert.match((await refusal(createPackingOption({ packingKind: 'DRUM', drumCode: 'NO-SUCH-DRUM', family: 'X' }, people.manager))).message, /not in the Drum Master/);
    });
    it('changing a rule closes the old row and adds the new one in its place; a closed rule cannot be changed or closed again', async () => {
      const prisma = getPrisma()!;
      const rule = await createPackingOption({ packingKind: 'COIL', coilType: 'PLASTIC_SPOOL', itemCode: `X-${stamp}`, sizeLabel: '1x120', pieceLengthM: 100, piecesPerPallet: 30 }, people.manager);
      const next = await replacePackingOption(rule.id, { packingKind: 'COIL', coilType: 'PLASTIC_SPOOL', itemCode: `X-${stamp}`, sizeLabel: '1x120', pieceLengthM: 100, piecesPerPallet: 40 }, people.manager);
      assert.notEqual(next.id, rule.id);
      assert.equal(next.sequence, rule.sequence);
      assert.equal(next.piecesPerPallet, 40);
      const old = await prisma.packingOption.findUniqueOrThrow({ where: { id: rule.id } });
      assert.ok(old.validTo, 'the old row is closed, not removed');
      assert.equal((await refusal(replacePackingOption(rule.id, { packingKind: 'DRUM', drumCode, family: 'A' }, people.manager))).code, 'CONFLICT');
      await closePackingOption(next.id, people.manager);
      assert.equal((await refusal(closePackingOption(next.id, people.manager))).code, 'CONFLICT');
    });
    it('an item used by an open rule cannot be retired; its type cannot change while rules use it; its weight can be entered', async () => {
      assert.equal((await refusal(retirePackingItem(`X-${stamp}`, people.manager))).code, 'CONFLICT');
      assert.equal((await refusal(savePackingItem({ code: `X-${stamp}`, itemType: 'AIR_COIL', outerDiameterMm: 250, heightMm: 90 }, people.manager))).code, 'CONFLICT');
      const withWeight = await savePackingItem({ code: `X-${stamp}`, itemType: 'PLASTIC_SPOOL', outerDiameterMm: 250, barrelMm: 100, heightMm: 90, emptyWeightKg: 1.5 }, people.manager);
      assert.equal(withWeight.emptyWeightKg === null ? null : Number(withWeight.emptyWeightKg), 1.5);
    });
    it('while rules use a spool its size cannot change (outer diameter, barrel, height); its label and empty weight still can', async () => {
      const base = { code: `X-${stamp}`, itemType: 'PLASTIC_SPOOL', outerDiameterMm: 250, barrelMm: 100, heightMm: 90, emptyWeightKg: 1.5 };
      for (const changed of [{ outerDiameterMm: 260 }, { barrelMm: 110 }, { heightMm: 95 }, { barrelMm: null }]) {
        const err = await refusal(savePackingItem({ ...base, ...changed }, people.manager));
        assert.equal(err.code, 'CONFLICT', JSON.stringify(changed));
        assert.match(err.message, /size .*cannot change/);
      }
      const kept = await getPrisma()!.packingItem.findUniqueOrThrow({ where: { code: `X-${stamp}` } });
      assert.deepEqual([Number(kept.outerDiameterMm), Number(kept.barrelMm), Number(kept.heightMm)], [250, 100, 90], 'nothing was overwritten');
      const relabelled = await savePackingItem({ ...base, label: 'Plastic spool, relabelled', emptyWeightKg: 1.8 }, people.manager);
      assert.equal(relabelled.label, 'Plastic spool, relabelled');
      assert.equal(Number(relabelled.emptyWeightKg), 1.8);
    });
    it('a spool no rule uses yet can still have its size corrected', async () => {
      await savePackingItem({ code: `Y-${stamp}`, itemType: 'PLASTIC_SPOOL', outerDiameterMm: 200, barrelMm: 80, heightMm: 70 }, people.manager);
      const fixed = await savePackingItem({ code: `Y-${stamp}`, itemType: 'PLASTIC_SPOOL', outerDiameterMm: 210, barrelMm: 80, heightMm: 70 }, people.manager);
      assert.equal(Number(fixed.outerDiameterMm), 210);
    });
    it('the pallet: a Technical Office manager enters height and weight and approves the footprint; Costing cannot change it; a changed footprint waits again', async () => {
      const keep = await getPackingMaster(people.admin);
      assert.equal(keep.canApproveFootprint, true);
      assert.equal((await getPackingMaster(people.manager)).canApproveFootprint, true);
      assert.equal((await getPackingMaster(people.costing)).canApproveFootprint, false);
      const body = { maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800 };
      const heights = await savePalletSetting({ ...body, ownHeightMm: 144, emptyWeightKg: 25 }, people.manager);
      assert.equal(heights.ownHeightMm, 144);
      assert.equal(heights.footprintStatus, 'PENDING_APPROVAL');
      assert.equal((await refusal(savePalletSetting({ ...body, footprintStatus: 'APPROVED' }, people.costing))).code, 'FORBIDDEN');
      const approved = await savePalletSetting({ ...body, ownHeightMm: 144, emptyWeightKg: 25, footprintStatus: 'APPROVED' }, people.manager);
      assert.equal(approved.footprintStatus, 'APPROVED');
      const kept = await savePalletSetting({ ...body, ownHeightMm: 150, emptyWeightKg: 25 }, people.manager);
      assert.equal(kept.footprintStatus, 'APPROVED', 'the footprint did not change: it stays approved');
      const moved = await savePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1100, footprintWidthMm: 800, ownHeightMm: 150, emptyWeightKg: 25 }, people.manager);
      assert.equal(moved.footprintStatus, 'PENDING_APPROVAL', 'a changed footprint waits for approval again');
      assert.ok(moved.versionNo > approved.versionNo, 'every save is a new version; the old ones stay');
      assert.equal((await refusal(savePalletSetting({ maxStackHeightMm: 1000, footprintStatus: 'APPROVED' }, people.manager))).code, 'VALIDATION_FAILED');
    });
  });

  describe('drum safety data', () => {
    it('a draft is edited, cannot be verified without its manufacturer and document, is then verified by a person, and is never edited again', async () => {
      const v = await addDrumSafetyVersion(drumCode, { stackingPermitted: true, maxVerticalLoadKg: 800, maxTiers: 2, permittedOrientations: ['ON_SIDE'], canBeStackedOn: ['*'] }, people.manager);
      assert.equal(v.status, 'DRAFT');
      assert.equal(v.maxVerticalLoadKg, 800);
      assert.equal(v.supportArrangement, null, 'what nobody entered stays empty');
      const no = await refusal(verifyDrumSafetyVersion(drumCode, v.versionNo, people.manager));
      assert.equal(no.code, 'VALIDATION_FAILED');
      const edited = await updateDrumSafetyDraft(drumCode, v.versionNo, { manufacturer: 'Test Maker', stackingInstructionRef: 'DOC-1 rev A', stackingPermitted: true, maxVerticalLoadKg: 900 }, people.manager);
      assert.equal(edited.maxVerticalLoadKg, 900);
      assert.deepEqual(edited.permittedOrientations, null, 'a draft edit with the lists left empty clears the lists it had');
      assert.deepEqual(edited.canBeStackedOn, null);
      const verified = await verifyDrumSafetyVersion(drumCode, v.versionNo, people.manager);
      assert.equal(verified.status, 'VERIFIED');
      assert.equal(verified.verifiedBy, people.manager.id, 'the verifier is stored as the user id');
      assert.equal(verified.verifiedByName, people.manager.name, 'the name is looked up from the id');
      assert.ok(verified.verifiedAt);
      assert.equal((await refusal(updateDrumSafetyDraft(drumCode, v.versionNo, { manufacturer: 'Other' }, people.manager))).code, 'CONFLICT');
      assert.equal((await refusal(verifyDrumSafetyVersion(drumCode, v.versionNo, people.manager))).code, 'CONFLICT');
      const second = await addDrumSafetyVersion(drumCode, { manufacturer: 'Test Maker', stackingInstructionRef: 'DOC-1 rev B' }, people.manager);
      assert.equal(second.versionNo, v.versionNo + 1, 'a change is a new version');
      const retired = await retireDrumSafetyVersion(drumCode, second.versionNo, people.manager);
      assert.equal(retired.status, 'RETIRED');
      assert.equal((await refusal(retireDrumSafetyVersion(drumCode, second.versionNo, people.manager))).code, 'CONFLICT');
      const listed = (await listDrumSafety(people.engineer)).drums.find((d) => d.drumCode === drumCode);
      assert.deepEqual(listed?.versions.map((x) => x.status), ['RETIRED', 'VERIFIED', 'DRAFT'], 'newest first; the earlier ones stay');
      const shown = listed?.versions.find((x) => x.versionNo === v.versionNo);
      assert.deepEqual([shown?.verifiedBy, shown?.verifiedByName], [people.manager.id, people.manager.name], 'the list carries the id and the name');
    });
    it('a verifier written as a name before this rule is shown as it is', async () => {
      const prisma = getPrisma()!;
      const v = await addDrumSafetyVersion(drumCode, { manufacturer: 'Test Maker', stackingInstructionRef: 'DOC-legacy' }, people.manager);
      await verifyDrumSafetyVersion(drumCode, v.versionNo, people.manager);
      await prisma.drumSafetyProfileVersion.updateMany({ where: { profile: { drumCode }, versionNo: v.versionNo }, data: { verifiedBy: 'Legacy Name Typed Before' } });
      const shown = (await listDrumSafety(people.engineer)).drums.find((d) => d.drumCode === drumCode)!.versions.find((x) => x.versionNo === v.versionNo)!;
      assert.deepEqual([shown.verifiedBy, shown.verifiedByName], ['Legacy Name Typed Before', 'Legacy Name Typed Before']);
      await retireDrumSafetyVersion(drumCode, v.versionNo, people.manager);
    });
    it('a draft keeps its lists when they are sent again and clears them when they are sent empty', async () => {
      const v = await addDrumSafetyVersion(drumCode, { permittedOrientations: ['ON_SIDE', 'UPRIGHT'], canBeStackedOn: ['*'] }, people.manager);
      assert.deepEqual(v.permittedOrientations, ['ON_SIDE', 'UPRIGHT']);
      const same = await updateDrumSafetyDraft(drumCode, v.versionNo, { permittedOrientations: ['ON_SIDE', 'UPRIGHT'], canBeStackedOn: ['*'] }, people.manager);
      assert.deepEqual([same.permittedOrientations, same.canBeStackedOn], [['ON_SIDE', 'UPRIGHT'], ['*']]);
      const cleared = await updateDrumSafetyDraft(drumCode, v.versionNo, { permittedOrientations: [], canBeStackedOn: [] }, people.manager);
      assert.deepEqual([cleared.permittedOrientations, cleared.canBeStackedOn], [null, null]);
      const read = (await listDrumSafety(people.engineer)).drums.find((d) => d.drumCode === drumCode)!.versions.find((x) => x.versionNo === v.versionNo)!;
      assert.deepEqual([read.permittedOrientations, read.canBeStackedOn], [null, null], 'read back from the database');
      await retireDrumSafetyVersion(drumCode, v.versionNo, people.manager);
    });
    it('negative: an unknown drum, a negative figure, a fractional tier count and a bad orientation are refused', async () => {
      assert.equal((await refusal(addDrumSafetyVersion('NO-SUCH-DRUM', {}, people.manager))).code, 'NOT_FOUND');
      assert.equal((await refusal(addDrumSafetyVersion(drumCode, { maxVerticalLoadKg: -1 }, people.manager))).code, 'VALIDATION_FAILED');
      assert.equal((await refusal(addDrumSafetyVersion(drumCode, { maxTiers: 1.5 }, people.manager))).code, 'VALIDATION_FAILED');
      assert.equal((await refusal(addDrumSafetyVersion(drumCode, { permittedOrientations: ['SIDEWAYS'] }, people.manager))).code, 'VALIDATION_FAILED');
    });
  });

  describe('container safety data', () => {
    it('each type has its own spec: a 40OT version does not touch 40STD, and the list shows all four types', async () => {
      const ot = await addContainerSafetyVersion('40OT', { payloadKg: 25000, sourceRef: 'TEST-SPEC' }, people.manager);
      assert.equal(ot.versionNo, 3, 'after the seeded verified version 1 and the door draft, version 2');
      const std = await listContainerSafety(people.manager);
      assert.deepEqual(std.containers.map((c) => c.typeCode), ['20STD', '40STD', '40HQ', '40OT']);
      assert.equal(std.containers.find((c) => c.typeCode === '40STD')?.versions.length, 2, '40OT never borrows or writes 40STD: it keeps its two seeded versions (the verified one and the door draft)');
      const verified = await verifyContainerSafetyVersion('40OT', ot.versionNo, people.manager);
      assert.equal(verified.status, 'VERIFIED');
      assert.deepEqual([verified.verifiedBy, verified.verifiedByName], [people.manager.id, people.manager.name], 'the verifier is the user id; the name is looked up from it');
      assert.equal((await refusal(updateContainerSafetyDraft('40OT', ot.versionNo, { payloadKg: 1 }, people.manager))).code, 'CONFLICT');
      const retired = await retireContainerSafetyVersion('40OT', ot.versionNo, people.manager);
      assert.equal(retired.status, 'RETIRED');
    });
    it('negative: it needs its source to be verified; an unknown type, a bad unit and a non-positive figure are refused', async () => {
      const draft = await addContainerSafetyVersion('20STD', { payloadKg: 20000 }, people.manager);
      assert.equal((await refusal(verifyContainerSafetyVersion('20STD', draft.versionNo, people.manager))).code, 'VALIDATION_FAILED');
      assert.equal((await refusal(addContainerSafetyVersion('45HC', {}, people.manager))).code, 'NOT_FOUND');
      assert.equal((await refusal(addContainerSafetyVersion('40HQ', { floorUniformLoadUnit: 'PSI' }, people.manager))).code, 'VALIDATION_FAILED');
      assert.equal((await refusal(addContainerSafetyVersion('40HQ', { payloadKg: 0 }, people.manager))).code, 'VALIDATION_FAILED');
      await retireContainerSafetyVersion('20STD', draft.versionNo, people.manager);
    });
  });
  describe('O41: who changes the data (run last: it adds a drum safety version)', () => {
    it('O41: Costing and the Procurement manager read the packing and safety data and change none of it (add, edit, verify, retire, approve all refused); a Technical Office manager may, and may verify the version they added themselves', async () => {
      for (const who of [people.costing, people.costingManager, people.procurementManager]) {
        const master = await getPackingMaster(who);
        assert.deepEqual(master.access, { canRead: true, canEdit: false }, `${who.name} reads`);
        await listDrumSafety(who); // reading is allowed (it would throw FORBIDDEN)
        await listContainerSafety(who);
        for (const attempt of [
          () => savePackingItem({ code: `Z-${stamp}`, itemType: 'PLASTIC_SPOOL', outerDiameterMm: 250, barrelMm: 100, heightMm: 90 }, who),
          () => createPackingOption({ packingKind: 'DRUM', drumCode, family: 'TESTFAM' }, who),
          () => savePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800, ownHeightMm: 150, emptyWeightKg: 25 }, who),
          () => addDrumSafetyVersion(drumCode, { manufacturer: 'M' }, who),
          () => verifyDrumSafetyVersion(drumCode, 1, who),
          () => retireDrumSafetyVersion(drumCode, 1, who),
          () => addContainerSafetyVersion('40HQ', {}, who),
          () => verifyContainerSafetyVersion('40HQ', 1, who),
          () => retireContainerSafetyVersion('40HQ', 1, who),
        ]) {
          assert.equal((await refusal(attempt())).code, 'FORBIDDEN', who.name ?? '');
        }
      }
      // One person may verify: the manager adds a draft and verifies it themselves.
      const draft = await addDrumSafetyVersion(drumCode, { manufacturer: 'O41 Maker', stackingInstructionRef: 'O41-1' }, people.manager);
      const verified = await verifyDrumSafetyVersion(drumCode, draft.versionNo, people.manager);
      assert.equal(verified.status, 'VERIFIED', 'the person who added the draft verified it themselves: no second person is needed');
      await retireDrumSafetyVersion(drumCode, draft.versionNo, people.manager);
    });
  });
});
