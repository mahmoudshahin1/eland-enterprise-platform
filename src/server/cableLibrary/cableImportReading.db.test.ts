import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import express from 'express';
import dotenv from 'dotenv';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { signTestToken, type RequestActor } from '../auth';
import { cableImportRouter } from './cableImportRoutes';
import { decideCableImport, listCableImports, reviewCableImport, uploadCableImport } from './cableImportService';
import { IMPORT_BOM_COLUMNS, IMPORT_CABLE_COLUMNS, IMPORT_MAX_SHEET_ROWS } from '../../domain/cableLibrary/cableImport';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-14.1 against a real database, with real .xlsx bytes: the workbook's real values are staged and approved, a file that cannot be read
 * one way is refused with nothing staged, and the approver's review holds every column and every BOM line.
 */
describe('R13-14.1 reading the cable workbook and reviewing it', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `R141${Date.now().toString(36)}`.toUpperCase();
  const people: Record<string, RequestActor> = {};
  const userIds: string[] = [];
  const raw = (n: number) => `${stamp}-RM${n}`;
  const material = (key: string) => `${key}-${stamp}`;
  let seq = 0;

  async function person(key: string, role: string): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: { username: `${key}-${stamp}`.toLowerCase(), email: `${key}-${stamp}@test.local`.toLowerCase(), fullName: `${key} ${stamp}`, passwordHash: 'x', userType: 'internal', roles: { create: { roleId: roleRow.id } } },
    });
    userIds.push(user.id);
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', role, roles: [role] };
  }

  type Value = string | number | XLSX.CellObject | null;
  const cableRow = (mat: string, over: Record<string, Value> = {}): Value[] => {
    const v: Record<string, Value> = { 'Material No.': mat, Designation: `Cable ${mat}`, Conductor: 'Cu', Cores: '4', 'Size mm2': '16', 'Weight kg/km': 1200, 'Outer Diameter mm': 24, ...over };
    return IMPORT_CABLE_COLUMNS.map((c) => v[c] ?? null);
  };
  /** A number cell with the display format Excel would use. */
  const shown = (v: number, z: string): XLSX.CellObject => ({ t: 'n', v, z });

  type SheetExtras = (cables: XLSX.WorkSheet, bom: XLSX.WorkSheet) => void;
  function workbook(cables: Value[][], bom: Value[][] = [], opts: { extraColumns?: string[]; origin?: string; layout?: SheetExtras; more?: string } = {}): Buffer {
    const wb = XLSX.utils.book_new();
    const sheet = (rows: Value[][]) => {
      const ws: XLSX.WorkSheet = {};
      XLSX.utils.sheet_add_aoa(ws, rows.map((r) => r.map((v) => (v && typeof v === 'object' ? 0 : v))), { origin: opts.origin ?? 'A1' });
      const start = XLSX.utils.decode_cell(opts.origin ?? 'A1');
      rows.forEach((r, i) => r.forEach((v, j) => { if (v && typeof v === 'object') ws[XLSX.utils.encode_cell({ r: start.r + i, c: start.c + j })] = v; }));
      return ws;
    };
    const cableSheet = sheet([[...IMPORT_CABLE_COLUMNS, ...(opts.extraColumns ?? [])], ...cables]);
    const bomSheet = sheet([[...IMPORT_BOM_COLUMNS], ...bom]);
    opts.layout?.(cableSheet, bomSheet);
    XLSX.utils.book_append_sheet(wb, cableSheet, 'Cables');
    XLSX.utils.book_append_sheet(wb, bomSheet, 'BOM');
    if (opts.more) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a value']]), opts.more);
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', cellStyles: true }) as Buffer;
  }

  const fileName = () => `reading-${stamp}-${(seq += 1)}.xlsx`;
  const upload = (bytes: Buffer, actor = people.engineer) => uploadCableImport({ fileName: fileName(), contentBase64: bytes.toString('base64') }, actor);
  const batches = () => getPrisma()!.cableImportBatch.count({ where: { uploadedByUserId: { in: userIds } } });
  const rowsOf = (batchId: string) => getPrisma()!.cableImportRow.findMany({ where: { batchId }, orderBy: { sheetRow: 'asc' } });
  const refusedWithNothingStaged = async (bytes: Buffer, message: RegExp) => {
    const before = await batches();
    await assert.rejects(upload(bytes), message);
    assert.equal(await batches(), before, 'nothing was staged');
  };

  async function cable(key: string, data: Record<string, unknown> = {}) {
    const materialNumber = material(key);
    await getPrisma()!.cableMaster.create({
      data: { materialNumber, itemCode: `IC-${materialNumber}`, customerCode: 'GLOBAL', description: `Cable ${materialNumber}`, conductor: 'Cu', cores: '4', conductorSize: '16', sheath: 'PVC', armour: 'SWA', diameter: 24, weight: 1200, approvalStatus: 'APPROVED', ...data } as never,
    });
    return materialNumber;
  }

  before(async () => {
    await ensureIdentitySeed();
    people.engineer = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.costing = await person('cost', 'COSTING_MANAGER');
    people.admin = await person('admin', 'SYSTEM_ADMINISTRATOR');
    for (let n = 1; n <= 4; n += 1) await getPrisma()!.rawMaterial.create({ data: { code: raw(n), description: `Raw ${n} ${stamp}`, uom: 'kg' } });
  });

  after(async () => {
    const prisma = getPrisma()!;
    const mine = { endsWith: `-${stamp}` };
    const made = await prisma.cableImportBatch.findMany({ where: { uploadedByUserId: { in: userIds } }, select: { id: true } });
    await prisma.cableImportBatch.deleteMany({ where: { id: { in: made.map((b) => b.id) } } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ userAccountId: { in: userIds } }, { entityId: { in: made.map((b) => b.id) } }] } });
    await prisma.auditEvent.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: made.map((b) => b.id) } }] } });
    // A BOM version that a cable version reads is history the database never lets go of (nor its cable and lines): those stay.
    const kept = (await prisma.cableVersion.findMany({ where: { cableMaterialNumber: mine, bomVersionId: { not: null } }, select: { cableMaterialNumber: true } })).map((v) => v.cableMaterialNumber);
    const gone = { endsWith: `-${stamp}`, notIn: kept };
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: gone } });
    await prisma.bomVersion.deleteMany({ where: { cableMaterialNumber: gone } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: gone } });
    await prisma.rawMaterial.deleteMany({ where: { code: { startsWith: `${stamp}-RM` }, bomLines: { none: {} } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await disconnectPrisma();
  });

  it('the real values are staged, not the displayed ones, and row numbers are Excel\'s after a blank row and a range not starting at A1', async () => {
    const mat = material('NUM');
    const bytes = workbook(
      [cableRow(mat, { 'Weight kg/km': shown(1234.5, '#,##0'), 'Outer Diameter mm': shown(24.36, '0.0') }), [], cableRow(material('NUM2'), { 'Material No.': material('NUM2') })],
      [[mat, raw(1), shown(1234.5, '#,##0'), 'kg', 'CONDUCTOR'], [mat, raw(2), shown(0.0123, '0.00'), 'kg', 'SHEATH'], [], [mat, raw(3), shown(0.004, '0.00'), 'kg', 'INSULATION']],
      { origin: 'B3' },
    );
    const done = await upload(bytes);
    const [first, second] = await rowsOf(done.batchId);
    assert.deepEqual([first.sheetRow, second.sheetRow], [4, 6], 'header on row 3, a blank row between the cables');
    const params = first.params as Record<string, string>;
    assert.deepEqual([params['Weight kg/km'], params['Outer Diameter mm']], ['1234.5', '24.36']);
    assert.deepEqual((first.bom as Array<{ consumption: number; sheetRow: number }>).map((l) => [l.consumption, l.sheetRow]), [[1234.5, 4], [0.0123, 5], [0.004, 7]]);

    await decideCableImport(done.batchId, { decision: 'APPROVE' }, people.manager, { rematchInquiryIds: [] });
    const made = await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat } });
    assert.deepEqual([Number(made.weight), Number(made.diameter)], [1234.5, 24.36]);
    const lines = await getPrisma()!.cableBomLine.findMany({ where: { cableMaterialNumber: mat } });
    assert.deepEqual(lines.map((l) => Number(l.consumption)).sort((a, b) => a - b), [0.004, 0.0123, 1234.5]);
  });

  it('a sheet longer than the limit is refused with nothing staged; one inside it is read to its last line', async () => {
    const mat = material('LONG');
    const line = [mat, raw(1), 1, 'kg', 'SHEATH'];
    const far = (rows: number): Buffer => {
      const bom: Value[][] = Array.from({ length: rows - 1 }, () => []);
      bom[rows - 2] = line;
      return workbook([cableRow(mat)], bom);
    };
    await refusedWithNothingStaged(far(IMPORT_MAX_SHEET_ROWS + 1), new RegExp(`"BOM" sheet goes down to row ${IMPORT_MAX_SHEET_ROWS + 1}`));
    const done = await upload(far(6001));
    assert.equal(((await rowsOf(done.batchId))[0].bom as unknown[]).length, 1, 'row 6001 is read');
  });

  it('a number that can be read two ways, an Excel error and a formula with no result are refused, named by row and column', async () => {
    const mat = material('BAD');
    await refusedWithNothingStaged(workbook([cableRow(mat)], [[mat, raw(1), '1,234', 'kg', '']]), /BOM row 2, column Consumption: "1,234" can be read two ways/);
    await refusedWithNothingStaged(workbook([cableRow(mat, { 'Weight kg/km': 'heavy' })]), /Row 2, column Weight kg\/km: "heavy" is not a number/);
    await refusedWithNothingStaged(workbook([cableRow(mat, { Sheath: { t: 'e', v: 0x2a } })]), /Sheet "Cables", row 2, column Sheath: the cell holds the Excel error #N\/A/);
    await refusedWithNothingStaged(workbook([cableRow(mat)], [[mat, raw(1), { t: 'n', f: '1+1' }, 'kg', '']]), /Sheet "BOM", row 2, column Consumption: the formula has no saved result/);
    assert.ok((await upload(workbook([cableRow(mat)], [[mat, raw(1), '1,5', 'kg', '']]))).batchId, 'a number that reads one way is taken');
  });

  it('the same raw material with an empty stage and with OTHER is refused; two different stages are not', async () => {
    const mat = material('STAGE');
    await refusedWithNothingStaged(workbook([cableRow(mat)], [[mat, raw(1), 1, 'kg', ''], [mat, raw(1), 2, 'kg', 'OTHER']]), /is repeated for .* in the other stage/);
    assert.ok((await upload(workbook([cableRow(mat)], [[mat, raw(1), 1, 'kg', ''], [mat, raw(1), 2, 'kg', 'SHEATH']]))).batchId);
  });

  it('an unknown column with a value is noted, stored and listed; a repeated template column is refused', async () => {
    const mat = material('NOTE');
    const done = await upload(workbook([[...cableRow(mat), 'blue']], [], { extraColumns: ['Colour'] }));
    const note = 'Column Colour is not in the template and was not read.';
    assert.deepEqual(done.readNotes, [note]);
    assert.deepEqual((await listCableImports(people.manager)).batches.find((b) => b.id === done.batchId)!.readNotes, [note]);
    const plain = await upload(workbook([cableRow(material('NOTE2'))]));
    assert.deepEqual((await listCableImports(people.manager)).batches.find((b) => b.id === plain.batchId)!.readNotes, []);
    await refusedWithNothingStaged(workbook([[...cableRow(mat), 'x']], [], { extraColumns: ['Sheath'] }), /has the column Sheath more than once/);
  });

  it('the review shows every column and every BOM line, removed ones included, follows the cable as it is now, and keeps a BOM the file does not give', async () => {
    const prisma = getPrisma()!;
    const changed = await cable('REV');
    const noBom = await cable('KEEP');
    for (const [code, consumption, stage] of [[raw(1), 1, 'OTHER'], [raw(2), 2, 'SHEATH'], [raw(3), 3, 'ARMOUR']] as const) {
      await prisma.cableBomLine.create({ data: { cableMaterialNumber: changed, rawMaterialCode: code, consumption, uom: 'kg', processStage: stage, bomVersion: 1 } });
    }
    const done = await upload(workbook(
      [cableRow(changed, { Sheath: 'LSHF' }), cableRow(noBom)],
      [[changed, raw(1), 1, 'kg', ''], [changed, raw(2), 2.5, 'kg', 'SHEATH'], [changed, raw(4), 0.004, 'kg', 'INSULATION']],
    ));
    const read = async () => (await reviewCableImport(done.batchId, people.manager)).rows;
    const [rev, keep] = await read();
    assert.deepEqual(rev.fields.map((f) => f.label), [...IMPORT_CABLE_COLUMNS]);
    assert.equal(rev.fields.length, 15);
    const sheath = () => rev.fields.find((f) => f.label === 'Sheath')!;
    assert.deepEqual([sheath().file, sheath().current, sheath().state], ['LSHF', 'PVC', 'CHANGED']);
    assert.deepEqual(rev.bom.map((l) => [l.rawMaterialCode, l.description, l.state, l.consumption, l.currentConsumption]), [
      [raw(1), `Raw 1 ${stamp}`, 'SAME', 1, 1], [raw(2), `Raw 2 ${stamp}`, 'CHANGED', 2.5, 2], [raw(4), `Raw 4 ${stamp}`, 'ADDED', 0.004, null], [raw(3), `Raw 3 ${stamp}`, 'REMOVED', null, 3],
    ]);
    assert.deepEqual([keep.bomKept, keep.bom.length], [true, 0]);
    assert.doesNotMatch(JSON.stringify([rev, keep]), /price|cost/i);

    await prisma.cableMaster.update({ where: { materialNumber: changed }, data: { sheath: 'LSHF' } });
    const [later] = await read();
    assert.deepEqual([later.fields.find((f) => f.label === 'Sheath')!.current, later.fields.find((f) => f.label === 'Sheath')!.state], ['LSHF', 'SAME'], 'the cable changed after the upload');

    await decideCableImport(done.batchId, { decision: 'REJECT', reason: 'Wrong file.' }, people.manager, { rematchInquiryIds: [] });
    const [decided] = await read();
    assert.equal(decided.live, false);
    assert.deepEqual([decided.fields.find((f) => f.label === 'Sheath')!.current, decided.fields.find((f) => f.label === 'Sheath')!.state], ['PVC', 'CHANGED'], 'what was stored at upload, not the cable now');
  });

  it('the review is for the Technical Office by role: not Sales, Costing, a customer or Admin', async () => {
    const done = await upload(workbook([cableRow(material('ROLE'))]));
    for (const who of ['engineer', 'manager']) assert.equal((await reviewCableImport(done.batchId, people[who])).rows.length, 1, who);
    for (const who of ['sales', 'costing', 'admin']) await assert.rejects(reviewCableImport(done.batchId, people[who]), /Only the Technical Office/, who);
    await assert.rejects(reviewCableImport(done.batchId, { ...people.manager, userType: 'customer' }), /Technical Office/);
    await assert.rejects(reviewCableImport('no-such-batch', people.manager), /not found/);
  });

  const rowView = async (batchId: string) => (await listCableImports(people.manager)).batches.find((b) => b.id === batchId)!;
  const approve = (batchId: string, rowIds?: string[]) => decideCableImport(batchId, { decision: 'APPROVE', ...(rowIds ? { rowIds } : {}) }, people.manager, { rematchInquiryIds: [] });
  const weightOf = async (materialNumber: string) => Number((await getPrisma()!.cableMaster.findUnique({ where: { materialNumber } }))?.weight ?? -1);

  it('a row staged before the change with an unclear figure is marked, cannot be approved, and nothing is written; its batch says it is old', async () => {
    const prisma = getPrisma()!;
    const existing = await cable('OLD', { weight: 1000 });
    const fresh = material('OLDNEW');
    const done = await upload(workbook([cableRow(existing, { 'Weight kg/km': 1000 }), cableRow(fresh), cableRow(material('OLDOK'))]));
    assert.deepEqual((await rowView(done.batchId)).readNotes, []);
    const rows = await rowsOf(done.batchId);
    for (const r of rows.slice(0, 2)) await prisma.cableImportRow.update({ where: { id: r.id }, data: { params: { ...(r.params as object), 'Weight kg/km': '1,235' } } });
    await prisma.cableImportBatch.update({ where: { id: done.batchId }, data: { readNotes: Prisma.DbNull } });
    const review = (await reviewCableImport(done.batchId, people.manager)).rows;
    for (const r of review.slice(0, 2)) assert.match(r.blockers![0], /^Cannot be approved: column Weight kg\/km: "1,235" can be read two ways.*Reject it and upload the file again\.$/);
    assert.deepEqual(review[2].blockers, []);
    const view = await rowView(done.batchId);
    assert.deepEqual(view.readNotes, ['Uploaded before the reading was corrected: compare the figures with the file, or reject and upload it again.']);
    assert.deepEqual(view.rows.map((r) => Boolean(r.cannotApprove?.length)), [true, true, false]);
    await assert.rejects(approve(done.batchId), /Nothing was approved\. Row 2 \(.*\) cannot be approved: column Weight kg\/km: "1,235"/);
    assert.deepEqual([await weightOf(existing), await weightOf(fresh), await weightOf(material('OLDOK'))], [1000, -1, -1]);
    assert.deepEqual((await rowsOf(done.batchId)).map((r) => r.status), ['PENDING_APPROVAL', 'PENDING_APPROVAL', 'PENDING_APPROVAL']);
    await approve(done.batchId, [rows[2].id]);
    assert.equal(await weightOf(material('OLDOK')), 1200);
    await decideCableImport(done.batchId, { decision: 'REJECT', reason: 'Upload again.' }, people.manager, { rematchInquiryIds: [] });
  });

  it('"What changes" of a waiting row is what approval would do now, not what was stored at upload; a decided row keeps the stored change', async () => {
    const prisma = getPrisma()!;
    const mat = await cable('LIVE', { sheath: 'PVC', description: `Cable ${material('LIVE')}` });
    const done = await upload(workbook([cableRow(mat, { Sheath: 'PVC', 'Size mm2': '16', 'Weight kg/km': 1200, 'Outer Diameter mm': 24 })]));
    assert.deepEqual((await rowView(done.batchId)).rows[0].proposedChange, {});
    await prisma.cableMaster.update({ where: { materialNumber: mat }, data: { sheath: 'PE' } });
    assert.deepEqual((await rowView(done.batchId)).rows[0].proposedChange, { sheath: { from: 'PE', to: 'PVC' } });
    const applied = await approve(done.batchId);
    assert.deepEqual(applied.versioned[0].changedFields, ['sheath']);
    await prisma.cableMaster.update({ where: { materialNumber: mat }, data: { sheath: 'LSHF' } });
    assert.deepEqual((await rowView(done.batchId)).rows[0].proposedChange, {}, 'the stored change of a decided row');
  });

  it('a number that entered the master after upload, or a cable that is gone, is said in the review with the server\'s words; a letter-case difference uses the master\'s number', async () => {
    const prisma = getPrisma()!;
    const later = material('LATER');
    const gone = await cable('GONE');
    const cased = await cable('CASE');
    const done = await upload(workbook([cableRow(later), cableRow(gone, { Sheath: 'LSHF' }), cableRow(cased.toLowerCase(), { Sheath: 'LSHF' })]));
    await cable('LATER');
    await prisma.cableMaster.delete({ where: { materialNumber: gone } });
    const review = (await reviewCableImport(done.batchId, people.manager)).rows;
    assert.match(review[0].blockers![0], new RegExp(`Material number ${later} entered the Cable Master after the file was uploaded`));
    assert.match(review[1].blockers![0], new RegExp(`Cable ${gone} is no longer in the Cable Master`));
    assert.deepEqual(review[2].blockers, []);
    assert.equal(review[2].fields.find((f) => f.label === 'Sheath')!.current, 'PVC');
    const rows = await rowsOf(done.batchId);
    await assert.rejects(approve(done.batchId, [rows[0].id]), new RegExp(`Material number ${later} entered the Cable Master`));
    await assert.rejects(approve(done.batchId, [rows[1].id]), new RegExp(`Cable ${gone} is no longer in the Cable Master`));
    const applied = await approve(done.batchId, [rows[2].id]);
    assert.equal(applied.versioned[0].materialNumber, cased);
    assert.equal((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: cased } })).sheath, 'LSHF');
    assert.equal((await rowsOf(done.batchId))[2].appliedMaterialNumber, cased);
    await decideCableImport(done.batchId, { decision: 'REJECT', reason: 'Cannot be approved.' }, people.manager, { rematchInquiryIds: [] });
  });

  it('the review compares only the BOM version in force', async () => {
    const prisma = getPrisma()!;
    const mat = await cable('TWO');
    for (const [versionNo, consumption] of [[1, 5], [2, 7]]) {
      await prisma.bomVersion.create({ data: { cableMaterialNumber: mat, versionNo, label: `v${versionNo}`, status: 'APPROVED', source: 'TEST' } });
      await prisma.cableBomLine.create({ data: { cableMaterialNumber: mat, rawMaterialCode: raw(1), consumption, uom: 'kg', processStage: 'SHEATH', bomVersion: versionNo } });
    }
    const done = await upload(workbook([cableRow(mat)], [[mat, raw(1), 7, 'kg', 'SHEATH']]));
    const [row] = (await reviewCableImport(done.batchId, people.manager)).rows;
    assert.deepEqual(row.bom.map((l) => [l.state, l.currentConsumption]), [['SAME', 7]]);
    assert.equal((await rowView(done.batchId)).rows[0].proposedChange![`BOM ${raw(1)} (sheath)`], undefined);
    await decideCableImport(done.batchId, { decision: 'REJECT', reason: 'Not needed.' }, people.manager, { rematchInquiryIds: [] });
  });

  it('new cables approved together each get version 1 linked to their BOM, with the approver and the batch', async () => {
    const prisma = getPrisma()!;
    const [a, b] = [material('BULKA'), material('BULKB')];
    const done = await upload(workbook([cableRow(a), cableRow(b)], [[a, raw(1), 1, 'KG', ''], [a, raw(2), 2, 'kg', 'SHEATH']]));
    assert.deepEqual((await approve(done.batchId)).createdCables, [a, b]);
    const versions = await prisma.cableVersion.findMany({ where: { cableMaterialNumber: { in: [a, b] } }, orderBy: { cableMaterialNumber: 'asc' } });
    const boms = await prisma.bomVersion.findMany({ where: { cableMaterialNumber: { in: [a, b] } } });
    assert.deepEqual(boms.map((v) => [v.cableMaterialNumber, v.versionNo, v.status]), [[a, 1, 'APPROVED']]);
    assert.deepEqual(versions.map((v) => [v.versionNo, v.bomVersionId, v.createdBy, v.sourceBatch]), [[1, boms[0].id, people.manager.name, `CABLE_IMPORT:${done.batchId}`], [1, null, people.manager.name, `CABLE_IMPORT:${done.batchId}`]]);
    assert.deepEqual((await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: a }, orderBy: { consumption: 'asc' } })).map((l) => [l.uom, l.processStage, l.bomVersion]), [['kg', 'OTHER', 1], ['kg', 'SHEATH', 1]]);
    assert.deepEqual((await rowsOf(done.batchId)).map((r) => [r.status, r.appliedMaterialNumber]), [['APPROVED_APPLIED', a], ['APPROVED_APPLIED', b]]);
  });

  const seen = async (batchId: string) => (await reviewCableImport(batchId, people.manager)).fingerprint;
  const approveSeen = (batchId: string, fingerprint: string, rowIds?: string[]) => decideCableImport(batchId, { decision: 'APPROVE', ...(rowIds ? { rowIds } : {}) }, people.manager, { rematchInquiryIds: [], fingerprint });
  const CHANGED = /The cable changed since you opened this\. Look at it again\./;
  const versionsOf = (materialNumber: string) => getPrisma()!.cableVersion.count({ where: { cableMaterialNumber: materialNumber } });

  it('approval applies only what was seen: a changed weight, a new BOM version or a row decided meanwhile refuses it and writes nothing', async () => {
    const prisma = getPrisma()!;
    const a = await cable('SEENA', { weight: 1000 });
    const b = await cable('SEENB');
    await prisma.cableBomLine.create({ data: { cableMaterialNumber: b, rawMaterialCode: raw(1), consumption: 1, uom: 'kg', processStage: 'SHEATH', bomVersion: 1 } });
    const fresh = material('SEENNEW');
    const done = await upload(workbook([cableRow(a, { 'Weight kg/km': 1500 }), cableRow(b, { Sheath: 'LSHF' }), cableRow(fresh)], [[b, raw(1), 2, 'kg', 'SHEATH']]));
    const before = [await versionsOf(a), await versionsOf(b)];
    const nothingWritten = async (waitingRows: number) => {
      assert.deepEqual([await versionsOf(b), await weightOf(fresh), (await rowsOf(done.batchId)).filter((r) => r.status === 'PENDING_APPROVAL').length], [before[1], -1, waitingRows]);
    };

    const first = await seen(done.batchId);
    assert.equal(await seen(done.batchId), first, 'the same state reads the same');
    await prisma.cableMaster.update({ where: { materialNumber: a }, data: { weight: 1100 } });
    await assert.rejects(approveSeen(done.batchId, first), CHANGED);
    await nothingWritten(3);
    assert.equal(await weightOf(a), 1100);

    const second = await seen(done.batchId);
    await prisma.bomVersion.create({ data: { cableMaterialNumber: b, versionNo: 2, label: 'v2', status: 'APPROVED', source: 'TEST' } });
    await prisma.cableBomLine.create({ data: { cableMaterialNumber: b, rawMaterialCode: raw(1), consumption: 9, uom: 'kg', processStage: 'SHEATH', bomVersion: 2 } });
    await assert.rejects(approveSeen(done.batchId, second), CHANGED);
    await nothingWritten(3);

    const third = await seen(done.batchId);
    const rows = await rowsOf(done.batchId);
    await decideCableImport(done.batchId, { decision: 'REJECT', reason: 'Not this one.', rowIds: [rows[0].id] }, people.manager, { rematchInquiryIds: [] });
    await assert.rejects(approveSeen(done.batchId, third), CHANGED);
    await nothingWritten(2);

    const applied = await approveSeen(done.batchId, await seen(done.batchId));
    assert.equal(applied.approved, 2);
    assert.equal(await weightOf(fresh), 1200);
  });

  it('a raw material that left the master after the upload is said in the review, and approval refuses with the same words', async () => {
    const prisma = getPrisma()!;
    const code = `${stamp}-RM9`;
    await prisma.rawMaterial.create({ data: { code, description: 'Leaves later', uom: 'kg' } });
    const mat = material('NORAW');
    const done = await upload(workbook([cableRow(mat)], [[mat, code, 1, 'kg', 'SHEATH']]));
    await prisma.rawMaterial.delete({ where: { code } });
    const words = `BOM row 2: raw material ${code} is not in the raw material master.`;
    assert.deepEqual((await reviewCableImport(done.batchId, people.manager)).rows[0].blockers, [`Cannot be approved: ${words}`]);
    assert.equal((await rowView(done.batchId)).rows[0].cannotApprove![0], words);
    await assert.rejects(approve(done.batchId), new RegExp(words.replace(/\./g, '\\.')));
    assert.equal(await weightOf(mat), -1);
  });

  /** Holds the current version row of a cable, so an approval that reaches that cable waits there until `during` is done. */
  const whileApprovalWaitsOn = async <T>(materialNumber: string, approval: () => Promise<T>, during: () => Promise<void>): Promise<T> => {
    const prisma = getPrisma()!;
    let running: Promise<T> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CableVersion" WHERE "cableMaterialNumber" = ${materialNumber} AND "validTo" IS NULL FOR UPDATE`;
      running = approval();
      running.catch(() => undefined);
      for (let n = 0; ; n += 1) {
        const [{ waiting }] = await prisma.$queryRaw<Array<{ waiting: number }>>`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (waiting > 0) break;
        assert.ok(n < 200, 'the approval never waited on the held cable');
        await new Promise((r) => setTimeout(r, 50));
      }
      await during();
    }, { timeout: 60_000 });
    return running!;
  };

  it('a BOM written without the cable lock while the approval runs refuses the whole approval; left alone it goes through', async () => {
    const prisma = getPrisma()!;
    const a = await cable('RACEA');
    const b = await cable('RACEB');
    await prisma.cableBomLine.create({ data: { cableMaterialNumber: b, rawMaterialCode: raw(1), consumption: 1, uom: 'kg', processStage: 'SHEATH', bomVersion: 1 } });
    const done = await upload(workbook([cableRow(a, { Sheath: 'LSHF' }), cableRow(b, { Sheath: 'LSHF' })], [[b, raw(1), 2, 'kg', 'SHEATH']]));
    const before = [await versionsOf(a), await versionsOf(b)];

    const first = await seen(done.batchId);
    await assert.rejects(
      whileApprovalWaitsOn(a, () => approveSeen(done.batchId, first), async () => {
        await prisma.bomVersion.create({ data: { cableMaterialNumber: b, versionNo: 2, label: 'v2', status: 'APPROVED', source: 'TEST' } });
        await prisma.cableBomLine.create({ data: { cableMaterialNumber: b, rawMaterialCode: raw(1), consumption: 9, uom: 'kg', processStage: 'SHEATH', bomVersion: 2 } });
      }),
      CHANGED,
    );
    assert.deepEqual([await versionsOf(a), await versionsOf(b)], before, 'nothing written');
    assert.equal((await rowsOf(done.batchId)).filter((r) => r.status === 'PENDING_APPROVAL').length, 2);

    const second = await seen(done.batchId);
    assert.equal((await whileApprovalWaitsOn(a, () => approveSeen(done.batchId, second), async () => undefined)).approved, 2);
  });

  it('through the upload itself: merged cells are refused; another sheet and hidden rows are stored in the notes', async () => {
    const mat = material('WIRE');
    await refusedWithNothingStaged(workbook([cableRow(mat, { Family: 'LV' }), cableRow(material('WIRE2'))], [], { layout: (c) => { c['!merges'] = [XLSX.utils.decode_range('D2:D3')]; } }), /Sheet "Cables": the cells D2:D3 are merged/);
    const done = await upload(workbook([cableRow(mat), cableRow(material('WIRE2'))], [[mat, raw(1), 1, 'kg', 'SHEATH'], [mat, raw(2), 1, 'kg', 'SHEATH']], { more: 'Notes', layout: (c, b) => { c['!rows'] = [{}, {}, { hidden: true }]; b['!rows'] = [{}, { hidden: true }, { hidden: true }]; } }));
    assert.deepEqual((await rowView(done.batchId)).readNotes, ['Sheet "Notes" holds values and was not read.', '1 hidden row on the "Cables" sheet was read and will be imported.', '2 hidden rows on the "BOM" sheet were read and will be imported.']);
  });

  it('the decision route: approving without saying what was seen is refused, rejecting needs no header, the seen approval goes through', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/cable-library', cableImportRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      const sessionId = `s-${stamp}`;
      await getPrisma()!.userSession.create({ data: { id: sessionId, userId: people.manager.id!, refreshTokenHash: `${sessionId}-refresh`, expiresAt: new Date(Date.now() + 3600_000) } });
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/cable-library/imports`;
      const headers = { Authorization: `Bearer ${signTestToken({ ...people.manager, sessionId })}`, 'Content-Type': 'application/json' };
      const post = async (batchId: string, body: unknown, more: Record<string, string> = {}) => {
        const res = await fetch(`${base}/${batchId}/decision`, { method: 'POST', headers: { ...headers, ...more }, body: JSON.stringify(body) });
        return { status: res.status, body: (await res.json()) as { error?: string; status?: string } };
      };
      const one = await upload(workbook([cableRow(material('ROUTE'))]));
      const missing = await post(one.batchId, { decision: 'APPROVE' });
      assert.deepEqual([missing.status, /before approving/.test(missing.body.error ?? '')], [422, true], JSON.stringify(missing));
      const stale = await post(one.batchId, { decision: 'APPROVE' }, { 'If-Match': 'something-else' });
      assert.deepEqual([stale.status, CHANGED.test(stale.body.error ?? '')], [409, true], JSON.stringify(stale));
      const review = (await (await fetch(`${base}/${one.batchId}/review`, { headers })).json()) as { fingerprint: string };
      const ok = await post(one.batchId, { decision: 'APPROVE' }, { 'If-Match': review.fingerprint });
      assert.deepEqual([ok.status, ok.body.status], [200, 'APPROVED'], JSON.stringify(ok));
      const two = await upload(workbook([cableRow(material('ROUTE2'))]));
      assert.equal((await post(two.batchId, { decision: 'REJECT', reason: 'Not needed.' })).status, 200);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
