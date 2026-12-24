import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import type { RequestActor } from '../auth';
import { DRUMS_CHANGED_SINCE_SEEN_MESSAGE, decideCableImport, listCableImports, reviewCableImport, uploadCableImport } from './cableImportService';
import { IMPORT_BOM_COLUMNS, IMPORT_CABLE_COLUMNS } from '../../domain/cableLibrary/cableImport';
import { IMPORT_CABLE_DRUM_COLUMNS, IMPORT_DRUM_COLUMNS } from '../../domain/cableLibrary/importDrumSheets';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

type Value = string | number | null;
type Drum = Partial<Record<(typeof IMPORT_DRUM_COLUMNS)[number], Value>>;

/**
 * R13-14.6 against a real database, with real .xlsx bytes: the "Drums" and "Cable drums" sheets are staged, refused, reviewed and
 * approved with the cable import; drums are written by the Drum Master's rules and a cable's drum list is replaced, keeping history.
 */
describe('R13-14.6 drums in the cable import', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `R146${Date.now().toString(36)}`.toUpperCase();
  const people: Record<string, RequestActor> = {};
  const userIds: string[] = [];
  const material = (key: string) => `${key}-${stamp}`;
  const code = (key: string) => `DR-${key}-${stamp}`;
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

  const cableRow = (mat: string, over: Record<string, Value> = {}): Value[] => {
    const v: Record<string, Value> = { 'Material No.': mat, Designation: `Cable ${mat}`, Conductor: 'Cu', Cores: '4', 'Size mm2': '16', 'Weight kg/km': 1200, 'Outer Diameter mm': 24, ...over };
    return IMPORT_CABLE_COLUMNS.map((c) => v[c] ?? null);
  };
  const drumRow = (drumCode: string, over: Drum = {}): Value[] => {
    const v: Drum = { 'Drum Code': drumCode, Flange: 1400, Barrel: 800, 'Inner Width': 900, 'Outer Width': 1050, Capacity: 2500, ...over };
    return IMPORT_DRUM_COLUMNS.map((c) => v[c] ?? null);
  };
  const listRow = (mat: string, drumCode: string, length: Value, mark: Value = null): Value[] => [mat, drumCode, length, mark];

  function workbook(sheets: { cables?: Value[][]; drums?: Value[][]; lists?: Value[][]; drumHeader?: string[] }): Buffer {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_COLUMNS], ...(sheets.cables ?? [])]), 'Cables');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_BOM_COLUMNS]]), 'BOM');
    if (sheets.drums) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([sheets.drumHeader ?? [...IMPORT_DRUM_COLUMNS], ...sheets.drums]), 'Drums');
    if (sheets.lists) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_DRUM_COLUMNS], ...sheets.lists]), 'Cable drums');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }

  const upload = (sheets: Parameters<typeof workbook>[0], actor = people.engineer) =>
    uploadCableImport({ fileName: `drums-${stamp}-${(seq += 1)}.xlsx`, contentBase64: workbook(sheets).toString('base64') }, actor);
  const batches = () => getPrisma()!.cableImportBatch.count({ where: { uploadedByUserId: { in: userIds } } });
  const refused = async (sheets: Parameters<typeof workbook>[0], message: RegExp) => {
    const before = await batches();
    await assert.rejects(upload(sheets), message);
    assert.equal(await batches(), before, 'nothing was staged');
  };
  const approve = async (batchId: string, rowIds?: string[], actor = people.manager) => {
    const seen = await reviewCableImport(batchId, actor);
    return decideCableImport(batchId, { decision: 'APPROVE', ...(rowIds ? { rowIds } : {}) }, actor, { fingerprint: seen.fingerprint, rematchInquiryIds: [] });
  };
  const listed = async (batchId: string, actor = people.manager) => (await listCableImports(actor)).batches.find((b) => b.id === batchId)!;
  const drumOf = (drumCode: string) => getPrisma()!.drumMaster.findUnique({ where: { drumCode } });
  const listOf = async (mat: string, status = 'CURRENT') =>
    (await getPrisma()!.cableDrum.findMany({ where: { materialNumber: mat, status }, orderBy: [{ drumCode: 'asc' }, { lengthM: 'asc' }] })).map((r) => [r.drumCode, Number(r.lengthM), r.isDefault]);

  async function drum(key: string, data: Record<string, unknown> = {}) {
    const drumCode = code(key);
    await getPrisma()!.drumMaster.create({
      data: { drumCode, description: `Stored ${key}`, flange: 1400, barrel: 800, innerWidth: 900, outerWidth: 1050, capacity: 2500, maxWeight: 2500, clearanceMm: 50, emptyDrumNetWeightKg: 180, unitPrice: 987654, priceCurrency: 'USD', status: 'ACTIVE', ...data } as never,
    });
    return drumCode;
  }
  async function cable(key: string) {
    const materialNumber = material(key);
    await getPrisma()!.cableMaster.create({
      data: { materialNumber, itemCode: materialNumber, customerCode: 'GLOBAL', description: `Cable ${materialNumber}`, conductor: 'Cu', cores: '4', conductorSize: '16', diameter: 24, weight: 1200, approvalStatus: 'APPROVED' },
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
  });

  after(async () => {
    const prisma = getPrisma()!;
    const made = await prisma.cableImportBatch.findMany({ where: { uploadedByUserId: { in: userIds } }, select: { id: true } });
    await prisma.cableImportBatch.deleteMany({ where: { id: { in: made.map((b) => b.id) } } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ userAccountId: { in: userIds } }, { entityId: { in: made.map((b) => b.id) } }] } });
    await prisma.auditEvent.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: made.map((b) => b.id) } }] } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { endsWith: `-${stamp}` } } });
    await prisma.drumMaster.deleteMany({ where: { drumCode: { endsWith: `-${stamp}` } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await disconnectPrisma();
  });

  it('a file of drums alone is staged: nothing is in the Drum Master, the managers are told, and the queue counts the drums', async () => {
    const done = await upload({ drums: [drumRow(code('ONLY'))] });
    assert.deepEqual([done.rows, done.drums, done.cableDrumLists], [0, 1, undefined]);
    assert.equal(await drumOf(code('ONLY')), null);
    const view = await listed(done.batchId);
    assert.deepEqual([view.canDecide, view.pendingRows, view.rows.length, view.drums!.length, view.drums![0].isNew], [true, 0, 0, 1, true]);
    const told = await getPrisma()!.userNotification.findFirstOrThrow({ where: { userAccountId: people.manager.id, entityId: done.batchId } });
    assert.match(told.message, /with 1 drum\./);
  });

  it('a file with neither cables nor drums is refused', async () => {
    await refused({ drums: [], lists: [] }, /The workbook has no cables and no drums/);
    await refused({}, /The cable sheet has no cables/);
  });

  it('refuses, with nothing staged, what cannot be read one way, what the Drum Master would refuse and what names nothing', async () => {
    const mat = material('REF');
    const known = code('REF');
    const cases: Array<[Parameters<typeof workbook>[0], RegExp]> = [
      [{ drums: [drumRow(known, { Flange: '1,234' })] }, /Sheet "Drums", row 2, column Flange: "1,234" can be read two ways/],
      [{ drums: [drumRow(known), drumRow(known.toLowerCase())] }, /is already on row 2/],
      [{ drums: [drumRow(known, { Barrel: 1500 })] }, /Barrel is greater than or equal to Flange/],
      [{ drums: [drumRow(known, { Capacity: null })] }, /Capacity is required numeric/],
      [{ drums: [drumRow(known)], drumHeader: ['Drum Code', 'Flange'] }, /"Drums" sheet is missing the columns: Barrel/],
      [{ cables: [cableRow(mat)], lists: [listRow(mat, code('NOWHERE'), 500)] }, /Drum Code .*NOWHERE.* is not on the "Drums" sheet or in the Drum Master/],
      [{ drums: [drumRow(known)], lists: [listRow(material('NOCABLE'), known, 500)] }, /Material No. .*NOCABLE.* is not on the cable sheet or in the Cable Master/],
      [{ cables: [cableRow(mat)], drums: [drumRow(known)], lists: [listRow(mat, known, 500, 'Yes'), listRow(mat, known, 250, 'Yes')] }, /has more than one default/],
      [{ cables: [cableRow(mat)], drums: [drumRow(known)], lists: [listRow(mat, known, 500), listRow(mat, known, 250)] }, /none is the default/],
      [{ cables: [cableRow(mat)], drums: [drumRow(known)], lists: [listRow(mat, known, 0)] }, /must be a number above zero/],
    ];
    for (const [sheets, message] of cases) await refused(sheets, message);
  });

  it('the review shows every column of every drum: New, Changed, Same, Not given and Filled in by the system; no price', async () => {
    const changed = await drum('CHG', { description: null });
    const same = await drum('SAME');
    const done = await upload({ drums: [drumRow(code('NEW')), drumRow(changed.toLowerCase(), { Flange: 1500 }), drumRow(same)] });
    const review = await reviewCableImport(done.batchId, people.manager);
    const [fresh, altered, equal] = review.drums!;
    const states = (d: (typeof review.drums & object)[number]) => Object.fromEntries(d.fields.map((f) => [f.label, f.state]));
    assert.equal(fresh.fields.length, 13);
    assert.deepEqual([states(fresh).Flange, states(fresh)['Clearance Mm'], states(fresh)['Max Load Kg'], states(fresh)['Empty Drum Net Weight Kg']], ['NEW', 'FILLED', 'FILLED', 'NOT_GIVEN']);
    assert.deepEqual([altered.drumCode, states(altered).Flange, states(altered).Barrel, states(altered)['Empty Drum Net Weight Kg'], states(altered).Description], [changed, 'CHANGED', 'SAME', 'NOT_GIVEN', 'FILLED']);
    assert.deepEqual(equal.fields.filter((f) => f.state === 'CHANGED' || f.state === 'FILLED'), []);
    assert.doesNotMatch(JSON.stringify(review), /unitPrice|priceCurrency|987654/i);
    assert.equal((await listed(done.batchId)).drums![1].proposedChange!.Flange.to, '1500');
  });

  it('only a Technical Office manager other than the uploader decides; Sales, Costing and Admin by role alone see and decide nothing', async () => {
    const done = await upload({ drums: [drumRow(code('ROLE'))] });
    for (const who of [people.sales, people.costing, people.admin]) {
      await assert.rejects(reviewCableImport(done.batchId, who), /Only the Technical Office/);
      await assert.rejects(decideCableImport(done.batchId, { decision: 'APPROVE' }, who), /Only a Technical Office manager/);
    }
    await assert.rejects(decideCableImport(done.batchId, { decision: 'APPROVE' }, people.engineer), /Only a Technical Office manager/);
    const own = await upload({ drums: [drumRow(code('OWN'))] }, people.manager);
    await assert.rejects(decideCableImport(own.batchId, { decision: 'APPROVE' }, people.manager), /You uploaded this file/);
    assert.equal(await drumOf(code('ROLE')), null);
    assert.equal(await drumOf(code('OWN')), null);
  });

  it('approval writes the new and the changed drum with its audit; an empty cell keeps the stored value and the price is untouched', async () => {
    const changed = await drum('KEEP', { laggedOuterDiameterMm: 1600 });
    const done = await upload({ drums: [drumRow(code('MADE'), { 'Empty Drum Net Weight Kg': null }), drumRow(changed, { Flange: 1500 })] });
    const out = await approve(done.batchId);
    assert.deepEqual([out.status, out.drumsCreated, out.drumsUpdated, out.approved], ['APPROVED', [code('MADE')], [changed], 0]);
    const made = (await drumOf(code('MADE')))!;
    assert.deepEqual([Number(made.flange), Number(made.clearanceMm), Number(made.maxWeight), made.emptyDrumNetWeightKg, made.sourceBatch], [1400, 50, 2500, null, `CABLE_IMPORT:${done.batchId}`]);
    const now = (await drumOf(changed))!;
    assert.deepEqual([Number(now.flange), Number(now.emptyDrumNetWeightKg), Number(now.laggedOuterDiameterMm), now.description, Number(now.unitPrice), now.priceCurrency], [1500, 180, 1600, 'Stored KEEP', 987654, 'USD']);
    const audit = await getPrisma()!.auditEvent.findFirstOrThrow({ where: { entity: 'DrumMaster', entityId: changed, action: 'UPDATE' } });
    assert.equal(audit.actorId, people.manager.id);
    assert.match(audit.message ?? '', new RegExp(`updated from the cable import drums-${stamp}-\\d+\\.xlsx, approved by ${people.manager.name}`));
    await assert.rejects(approve(done.batchId), /Nothing in this import is waiting/);
  });

  it('a drum changed or entered since the approver looked refuses the approval and writes nothing', async () => {
    const target = await drum('SEEN');
    const done = await upload({ drums: [drumRow(target, { Flange: 1500 })] });
    const seen = await reviewCableImport(done.batchId, people.manager);
    await getPrisma()!.drumMaster.update({ where: { drumCode: target }, data: { barrel: 700 } });
    await assert.rejects(decideCableImport(done.batchId, { decision: 'APPROVE' }, people.manager, { fingerprint: seen.fingerprint }), new RegExp(DRUMS_CHANGED_SINCE_SEEN_MESSAGE));
    assert.equal(Number((await drumOf(target))!.flange), 1400);

    const fresh = await upload({ drums: [drumRow(code('LATE'))] });
    await drum('LATE');
    assert.match((await reviewCableImport(fresh.batchId, people.manager)).drums![0].blockers[0], /entered the Drum Master after the file was uploaded/);
    await assert.rejects(approve(fresh.batchId), /entered the Drum Master after/);
  });

  it('cables and drums of one batch are decided apart; a list waits for its new cable and drum, and picking one of its rows takes it whole', async () => {
    const mat = material('APART');
    const done = await upload({
      cables: [cableRow(mat)],
      drums: [drumRow(code('A1')), drumRow(code('A2'), { Flange: 1800, Barrel: 1000 })],
      lists: [listRow(mat, code('A1'), 250), listRow(mat, code('A2'), 500, 'Yes')],
    });
    const review = await reviewCableImport(done.batchId, people.manager);
    const list = review.cableDrums![0];
    assert.deepEqual(list.lines.map((l) => [l.state, l.lengthM, l.isDefault]), [['ADDED', 250, false], ['ADDED', 500, true]]);
    assert.deepEqual(list.blockers, [], 'its cable and drums are in this file');
    assert.equal(list.notes.length, 3);
    // Alone, the list has neither its cable nor its drums.
    await assert.rejects(approve(done.batchId, [list.id]), /Cable .*APART.* is not in the Cable Master yet.*Drum .*A1.* is not in the Drum Master yet/);
    assert.deepEqual(await listOf(mat), []);

    const drumsOnly = await approve(done.batchId, review.drums!.map((d) => d.rowId));
    assert.deepEqual([drumsOnly.status, drumsOnly.drumsCreated!.length, drumsOnly.approved], ['PENDING_APPROVAL', 2, 0]);
    assert.equal(await getPrisma()!.cableMaster.count({ where: { materialNumber: mat } }), 0);

    const secondRow = await getPrisma()!.cableImportCableDrumRow.findFirstOrThrow({ where: { batchId: done.batchId, drumCode: code('A2') } });
    const cableRowId = (await getPrisma()!.cableImportRow.findFirstOrThrow({ where: { batchId: done.batchId } })).id;
    const rest = await approve(done.batchId, [cableRowId, secondRow.id]);
    assert.deepEqual([rest.status, rest.createdCables, rest.cableDrumLists], ['APPROVED', [mat], [mat]]);
    assert.deepEqual(await listOf(mat), [[code('A1'), 250, false], [code('A2'), 500, true]]);
  });

  it('a new list replaces the cable\'s approved list and keeps the earlier one; a cable without a row is not touched', async () => {
    const one = await cable('ONE');
    const two = await cable('TWO');
    const d1 = await drum('L1');
    const d2 = await drum('L2');
    await approve((await upload({ lists: [listRow(one, d1, 500), listRow(two, d1, 300)] })).batchId);
    assert.deepEqual(await listOf(one), [[d1, 500, true]]);

    const next = await upload({ lists: [listRow(one.toLowerCase(), d2.toLowerCase(), 750)] });
    const shown = (await reviewCableImport(next.batchId, people.manager)).cableDrums![0];
    assert.deepEqual([shown.materialNumber, shown.lines.map((l) => [l.drumCode, l.state])], [one, [[d2, 'ADDED'], [d1, 'REMOVED']]]);
    await approve(next.batchId);
    assert.deepEqual(await listOf(one), [[d2, 750, true]]);
    assert.deepEqual(await listOf(one, 'SUPERSEDED'), [[d1, 500, true]]);
    assert.deepEqual(await listOf(two), [[d1, 300, true]]);
    const kept = await getPrisma()!.cableDrum.findFirstOrThrow({ where: { materialNumber: one, status: 'CURRENT' } });
    assert.deepEqual([kept.approvedById, kept.uploadedByUserId, kept.sourceBatchId], [people.manager.id, people.engineer.id, next.batchId]);
  });

  it('a length the drum cannot hold is a warning to the approver, in the capacity rule\'s words, and can still be approved', async () => {
    const mat = await cable('LONG');
    const d = await drum('LONG');
    const done = await upload({ lists: [listRow(mat, d, 100000)] });
    const [line] = (await reviewCableImport(done.batchId, people.manager)).cableDrums![0].lines;
    assert.match(line.warnings[0], /Maximum usable length is \d+ m, while the required maximum length is 100000 m\./);
    assert.deepEqual((await approve(done.batchId)).cableDrumLists, [mat]);
  });

  it('a cable\'s list approved by another import since the approver looked refuses the approval', async () => {
    const mat = await cable('RACE');
    const d = await drum('RACE');
    const first = await upload({ lists: [listRow(mat, d, 500)] });
    const seen = await reviewCableImport(first.batchId, people.manager);
    await approve((await upload({ lists: [listRow(mat, d, 600)] })).batchId);
    await assert.rejects(decideCableImport(first.batchId, { decision: 'APPROVE' }, people.manager, { fingerprint: seen.fingerprint }), new RegExp(DRUMS_CHANGED_SINCE_SEEN_MESSAGE));
    assert.deepEqual(await listOf(mat), [[d, 600, true]]);
  });

  /* A list that fits only with a drum or cable change of the same file is approved with that change, never without it. */

  const needsDrum = (drumCode: string, length: number) => `Drum ${drumCode} holds this only with the drum change in this file (${length} m).`;
  const listIdOf = async (batchId: string) => (await reviewCableImport(batchId, people.manager)).cableDrums![0].id;
  const drumRowIdOf = async (batchId: string) => (await reviewCableImport(batchId, people.manager)).drums![0].rowId;
  const bigger = { Flange: 1800 };

  it('a list the drum holds only with the drum change of the file is said so, and is refused without that drum row', async () => {
    const mat = await cable('DEP');
    const d = await drum('DEP');
    const done = await upload({ drums: [drumRow(d, bigger)], lists: [listRow(mat, d, 1500)] });
    const review = (await reviewCableImport(done.batchId, people.manager)).cableDrums![0];
    assert.deepEqual([review.blockers, review.notes, review.lines[0].warnings], [[], [needsDrum(d, 1500)], []]);
    await assert.rejects(approve(done.batchId, [await listIdOf(done.batchId)]), new RegExp(`The drum list of ${mat} cannot be approved: Drum ${d} holds this only with the drum change in this file \\(1500 m\\)\\.`));
    assert.deepEqual(await listOf(mat), []);
    assert.equal(Number((await drumOf(d))!.flange), 1400);
    // With the drum row it passes.
    const out = await approve(done.batchId, [await listIdOf(done.batchId), await drumRowIdOf(done.batchId)]);
    assert.deepEqual([out.status, out.cableDrumLists, out.drumsUpdated], ['APPROVED', [mat], [d]]);
  });

  it('with the drum row rejected first, the list it needs is refused; after the drum row alone, the list passes', async () => {
    const mat = await cable('REJD');
    const d = await drum('REJD');
    const done = await upload({ drums: [drumRow(d, bigger)], lists: [listRow(mat, d, 1500)] });
    await decideCableImport(done.batchId, { decision: 'REJECT', reason: 'Wrong flange.', rowIds: [await drumRowIdOf(done.batchId)] }, people.manager);
    const review = (await reviewCableImport(done.batchId, people.manager)).cableDrums![0];
    assert.deepEqual(review.blockers, [`Cannot be approved: ${needsDrum(d, 1500)}`]);
    assert.match(review.lines[0].warnings[0], /Maximum usable length is \d+ m/);
    assert.deepEqual((await listed(done.batchId)).cableDrums![0].cannotApprove, [needsDrum(d, 1500)]);
    await assert.rejects(approve(done.batchId), /holds this only with the drum change in this file/);
    assert.deepEqual(await listOf(mat), []);

    const other = await upload({ drums: [drumRow(d, bigger)], lists: [listRow(mat, d, 1500)] });
    await approve(other.batchId, [await drumRowIdOf(other.batchId)]);
    assert.deepEqual((await approve(other.batchId, [await listIdOf(other.batchId)])).cableDrumLists, [mat]);
  });

  it('a list the drum holds only with the cable\'s new weight needs the cable row too', async () => {
    const mat = await cable('HEAVY');
    await getPrisma()!.cableMaster.update({ where: { materialNumber: mat }, data: { weight: 3000 } });
    const d = await drum('HEAVY', { flange: 1800 });
    const done = await upload({ cables: [cableRow(mat, { 'Weight kg/km': 1200 })], lists: [listRow(mat, d, 1500)] });
    const words = `Drum ${d} holds this only with the cable change in this file (1500 m).`;
    assert.deepEqual((await reviewCableImport(done.batchId, people.manager)).cableDrums![0].notes, [words]);
    await assert.rejects(approve(done.batchId, [await listIdOf(done.batchId)]), /holds this only with the cable change in this file/);
    assert.deepEqual((await approve(done.batchId)).cableDrumLists, [mat]);
  });

  it('a length no file value makes fit keeps its warning and can be approved alone, the drum change waiting', async () => {
    const mat = await cable('NEVER');
    const d = await drum('NEVER');
    const done = await upload({ drums: [drumRow(d, bigger)], lists: [listRow(mat, d, 100000)] });
    const review = (await reviewCableImport(done.batchId, people.manager)).cableDrums![0];
    assert.deepEqual([review.blockers, review.notes], [[], []]);
    assert.match(review.lines[0].warnings[0], /Maximum usable length/);
    assert.deepEqual((await approve(done.batchId, [review.id])).cableDrumLists, [mat]);
  });

  it('a cable\'s diameter or weight changed since the approver looked refuses the approval of its list', async () => {
    for (const [key, change] of [['DIA', { diameter: 30 }], ['WGT', { weight: 1500 }]] as const) {
      const mat = await cable(key);
      const d = await drum(key);
      const done = await upload({ lists: [listRow(mat, d, 500)] });
      const seen = await reviewCableImport(done.batchId, people.manager);
      await getPrisma()!.cableMaster.update({ where: { materialNumber: mat }, data: change });
      await assert.rejects(decideCableImport(done.batchId, { decision: 'APPROVE' }, people.manager, { fingerprint: seen.fingerprint }), new RegExp(DRUMS_CHANGED_SINCE_SEEN_MESSAGE));
      assert.deepEqual(await listOf(mat), []);
      assert.deepEqual((await approve(done.batchId)).cableDrumLists, [mat]);
    }
  });

  it('a rejection rejects drums and lists with the reason; nothing is written', async () => {
    const mat = await cable('REJ');
    const d = await drum('REJ');
    const done = await upload({ drums: [drumRow(code('REJNEW'))], lists: [listRow(mat, d, 500)] });
    const out = await decideCableImport(done.batchId, { decision: 'REJECT', reason: 'Wrong drums.' }, people.manager);
    assert.deepEqual([out.status, out.rejectedDrumRows, out.rejectedCableDrumLists], ['REJECTED', 1, 1]);
    assert.equal(await drumOf(code('REJNEW')), null);
    assert.deepEqual(await listOf(mat), []);
    const view = await listed(done.batchId);
    assert.deepEqual([view.canDecide, view.drums![0].status, view.cableDrums![0].decisionReason], [false, 'REJECTED', 'Wrong drums.']);
  });
});
