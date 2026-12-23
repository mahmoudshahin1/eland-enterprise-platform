import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import type { RequestActor } from '../auth';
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

  function workbook(cables: Value[][], bom: Value[][] = [], opts: { extraColumns?: string[]; origin?: string } = {}): Buffer {
    const wb = XLSX.utils.book_new();
    const sheet = (rows: Value[][]) => {
      const ws: XLSX.WorkSheet = {};
      XLSX.utils.sheet_add_aoa(ws, rows.map((r) => r.map((v) => (v && typeof v === 'object' ? 0 : v))), { origin: opts.origin ?? 'A1' });
      const start = XLSX.utils.decode_cell(opts.origin ?? 'A1');
      rows.forEach((r, i) => r.forEach((v, j) => { if (v && typeof v === 'object') ws[XLSX.utils.encode_cell({ r: start.r + i, c: start.c + j })] = v; }));
      return ws;
    };
    XLSX.utils.book_append_sheet(wb, sheet([[...IMPORT_CABLE_COLUMNS, ...(opts.extraColumns ?? [])], ...cables]), 'Cables');
    XLSX.utils.book_append_sheet(wb, sheet([[...IMPORT_BOM_COLUMNS], ...bom]), 'BOM');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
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
    await prisma.cableVersion.deleteMany({ where: { cableMaterialNumber: mine } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: mine } });
    await prisma.bomVersion.deleteMany({ where: { cableMaterialNumber: mine } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: mine } });
    await prisma.rawMaterial.deleteMany({ where: { code: { startsWith: `${stamp}-RM` } } });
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
});
