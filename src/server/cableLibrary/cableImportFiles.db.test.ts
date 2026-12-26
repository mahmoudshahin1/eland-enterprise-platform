import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import { hydrateActorFromDatabase, type RequestActor } from '../auth';
import { ensureIdentitySeed } from '../identityService';
import { openTdsImport, uploadCableFiles } from './cableImportFiles';
import { decideCableImport, listCableImports, reviewCableImport } from './cableImportService';
import { addImportTds } from './cableImportTdsService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** The BOM files C2 makes, many at once, and TDS PDFs alone, on a real database. Every number and code is invented. */
describe('cable import from C2 files', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = String(Date.now()).slice(-5);
  const no = (n: number) => `9${stamp}${String(n).padStart(2, '0')}`;
  const code = (n: number) => `ZQ${stamp}${n}`;
  const people: Record<string, RequestActor> = {};
  const userIds: string[] = [];
  let storageRoot = '';
  const previousRoot = process.env.STORAGE_ROOT;

  async function person(key: string, role: string, extra: Record<string, unknown> = {}): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const row = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: { username: `c2f.${stamp}.${key}`, email: `c2f.${stamp}.${key}@example.test`, fullName: `C2F ${key}`, passwordHash: 'x', userType: 'internal', status: 'ACTIVE', isActive: true, roles: { create: { roleId: row.id } }, ...extra } as never,
    });
    userIds.push(user.id);
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', role, roles: [role] };
  }

  type Line = [string, number, string];
  const BOM: Line[] = [[code(1), 60, 'kg'], [code(2), 10, 'kg'], [code(2), 10, 'kg'], [code(3), 35, 'm2']];
  const cable = (n: number, lines = BOM, over: { weight?: number | null; diameter?: number | null } = {}) => [
    ['Cable Desc:', 'Cu / XLPE / PVC 0.6/1 kV 4x16 mm2 IEC 60502-1'], ['Cable Material Number  : ', no(n)],
    ...(over.weight === null ? [] : [['Total Cable Weight:', over.weight ?? 84]]), ...(over.diameter === null ? [] : [['Cable Diameter :', over.diameter ?? 24.5]]),
    ['Component', 'Description', 'Quantity', 'Unit'], ...lines.map(([c, q, u]) => [c, `Material ${c}`, q, u]),
  ];
  const file = (fileName: string, ...sheets: unknown[][][]) => {
    const wb = XLSX.utils.book_new();
    sheets.forEach((s, i) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s), `S${i}`));
    return { fileName, contentBase64: (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64') };
  };
  const pdf = (text: string) => Buffer.from(`%PDF-1.4\n% ${stamp} ${text}\n%%EOF\n`).toString('base64');
  const approve = async (batchId: string, actor: RequestActor) => decideCableImport(batchId, { decision: 'APPROVE' }, actor, { rematchInquiryIds: [], fingerprint: (await reviewCableImport(batchId, actor)).fingerprint });
  const bomOf = async (n: number, bomVersion = 1) => (await getPrisma()!.cableBomLine.findMany({ where: { cableMaterialNumber: no(n), bomVersion }, orderBy: { rawMaterialCode: 'asc' } })).map((l) => [l.rawMaterialCode, Number(l.consumption), l.uom]);

  before(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'c2f-storage-'));
    process.env.STORAGE_ROOT = storageRoot;
    await ensureIdentitySeed();
    people.engineer = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.head = { ...(await person('head', 'TECHNICAL_OFFICE_ENGINEER', { isTechnicalOfficeSectionHead: true })), technicalOfficeSectionHead: true };
    // A Section Head acts for the own team (decision 5), so this one has a team.
    const department = await getPrisma()!.orgDepartment.upsert({ where: { code: 'TECHNICAL_OFFICE' }, create: { code: 'TECHNICAL_OFFICE', name: 'Technical Office' }, update: {} });
    await getPrisma()!.orgTeam.create({ data: { code: `C2F-${stamp}`, name: `Team ${stamp}`, departmentId: department.id, marketRegion: 'LOCAL', members: { create: { userId: people.head.id!, position: 'MANAGER' } } } });
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const mine = { startsWith: `9${stamp}` };
    const made = (await prisma.cableImportBatch.findMany({ where: { uploadedByUserId: { in: userIds } }, select: { id: true } })).map((b) => b.id);
    await prisma.cableTds.deleteMany({ where: { sourceBatchId: { in: made } } });
    await prisma.cableImportBatch.deleteMany({ where: { id: { in: made } } });
    await prisma.storedFile.deleteMany({ where: { uploadedById: { in: userIds } } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ userAccountId: { in: userIds } }, { entityId: { in: made } }] } });
    await prisma.auditEvent.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: made } }] } });
    // Two cables have a second BOM version, which their history keeps for good; the others go.
    const kept = (await prisma.bomVersion.findMany({ where: { cableMaterialNumber: mine }, select: { cableMaterialNumber: true } })).map((v) => v.cableMaterialNumber);
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { ...mine, notIn: kept } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { ...mine, notIn: kept } } });
    await prisma.rawMaterial.deleteMany({ where: { code: { startsWith: `ZQ${stamp}` }, bomLines: { none: {} } } });
    await prisma.orgTeam.deleteMany({ where: { code: `C2F-${stamp}` } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    if (previousRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = previousRoot;
    await rm(storageRoot, { recursive: true, force: true });
    await disconnectPrisma();
  });

  it('a manager uploads several files at once and adds them alone: cables, summed BOM, new materials without a price, and each TDS', async () => {
    const r = await uploadCableFiles({ files: [file(`${no(1)} BOM.xlsx`, cable(1)), file('two cables.xlsx', cable(2), cable(3))] }, people.manager);
    assert.deepEqual([r.rows, r.notTaken, [...r.newMaterials].sort()], [3, [], [code(1), code(2), code(3)]]);
    assert.equal(await getPrisma()!.cableMaster.count({ where: { materialNumber: no(1) } }), 0, 'nothing is a cable before it is added');
    assert.equal(await getPrisma()!.rawMaterial.count({ where: { code: code(1) } }), 0);
    for (const n of [1, 2, 3]) assert.equal((await addImportTds(r.batchId, { fileName: `TDS ${no(n)}.pdf`, contentBase64: pdf(`t${n}`) }, people.manager)).why, null);
    const done = await approve(r.batchId, people.manager);
    assert.deepEqual([done.createdCables.length, done.tdsFiles, done.newMaterials?.length], [3, 3, 3]);
    assert.deepEqual(await bomOf(1), [[code(1), 60, 'kg'], [code(2), 20, 'kg'], [code(3), 35, 'm2']]);
    const made = await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: no(1) } });
    assert.deepEqual([made.approvalStatus, Number(made.weight), Number(made.diameter), made.cores, made.conductorSize], ['APPROVED', 84, 24.5, '4', '16']);
    const material = await getPrisma()!.rawMaterial.findUniqueOrThrow({ where: { code: code(3) } });
    assert.deepEqual([material.description, material.uom, material.priceStatus, material.status], [`Material ${code(3)}`, 'm2', 'PRICE_NOT_CONFIGURED', 'ACTIVE']);
    assert.equal(await getPrisma()!.cableTds.count({ where: { cableMaterialNumber: { in: [no(1), no(2), no(3)] }, status: 'CURRENT' } }), 3);
  });

  it('a Section Head adds their own upload; an engineer without the mark cannot; the mark comes from the account only', async () => {
    const own = await uploadCableFiles({ files: [file('a.xlsx', cable(4))] }, people.head);
    assert.equal((await listCableImports(people.head)).canAddToMaster, true);
    assert.equal((await approve(own.batchId, people.head)).approved, 1);
    const waiting = await uploadCableFiles({ files: [file('b.xlsx', cable(5))] }, people.engineer);
    assert.equal((await listCableImports(people.engineer)).canAddToMaster, false);
    await assert.rejects(approve(waiting.batchId, people.engineer), /manager or Section Head/);
    await assert.rejects(uploadCableFiles({ files: [file('c.xlsx', cable(6))] }, people.sales), /Only Technical Office/);
    const session = await getPrisma()!.userSession.create({ data: { userId: people.head.id!, refreshTokenHash: `c2f-${stamp}`, expiresAt: new Date(Date.now() + 3600_000) } });
    assert.equal((await hydrateActorFromDatabase({ id: people.head.id!, sessionId: session.id })).technicalOfficeSectionHead, true);
    const other = await getPrisma()!.userSession.create({ data: { userId: people.engineer.id!, refreshTokenHash: `c2f2-${stamp}`, expiresAt: new Date(Date.now() + 3600_000) } });
    assert.equal((await hydrateActorFromDatabase({ id: people.engineer.id!, sessionId: other.id, technicalOfficeSectionHead: true })).technicalOfficeSectionHead, undefined);
  });

  it('a cable that cannot be read surely is left out with its reason and never stops the others', async () => {
    const r = await uploadCableFiles({ files: [
      file('good.xlsx', cable(10)), file('no weight.xlsx', cable(11, BOM, { weight: null })), file('no diameter.xlsx', cable(12, BOM, { diameter: null })), file('off.xlsx', cable(13, BOM, { weight: 200 })),
      file('twice 1.xlsx', cable(14)), file('twice 2.xlsx', cable(14, [[code(1), 64, 'kg'], [code(2), 20, 'kg']])), file('same 1.xlsx', cable(15)), file('same 2.xlsx', cable(15)),
      { fileName: 'notes.txt', contentBase64: 'eA==' }, file('list.xlsx', [['hello', 1]]),
    ] }, people.engineer);
    assert.equal(r.rows, 2);
    const why = Object.fromEntries(r.notTaken.map((n) => [n.materialNumber ?? n.fileName, n.reasons.join(' ')]));
    assert.match(why[no(11)], /no cable weight/);
    assert.match(why[no(12)], /no diameter/);
    assert.match(why[no(13)], /add up to 80, the file says 200/);
    assert.deepEqual(r.notTaken.filter((n) => n.canAccept).map((n) => n.materialNumber), [no(13)], 'only the one whose weight alone is wrong can be taken as it is');
    const files = [file('off.xlsx', cable(13, BOM, { weight: 200 })), file('good.xlsx', cable(10))];
    const taken = await uploadCableFiles({ files, acceptWeightOf: [no(13), no(11)] }, people.engineer);
    assert.deepEqual([taken.rows, taken.notTaken, /add up to 80, the file says 200.*Taken by C2F eng/.test(taken.readNotes.join(' '))], [1, [], true]);
    assert.match(why[no(14)], /several files or sheets with different figures/);
    assert.match(why['notes.txt'], /not an Excel/);
    assert.match(why['list.xlsx'], /No materials/);
    await assert.rejects(uploadCableFiles({ files: [file('off.xlsx', cable(13, BOM, { weight: 200 }))] }, people.engineer), /No cable could be taken.*add up to 80/s);
  });

  it('a cable that is already there: the same BOM changes nothing, another BOM is the next version and the first one stays', async () => {
    const same = await uploadCableFiles({ files: [file('same.xlsx', cable(1))] }, people.manager);
    const shown = (await listCableImports(people.manager)).batches.find((b) => b.id === same.batchId)!.rows[0];
    assert.deepEqual([shown.existingMaterial, shown.proposedChange], [true, {}]);
    const other = await uploadCableFiles({ files: [file('other.xlsx', cable(1, [[code(1), 62, 'kg'], [code(2), 20, 'kg'], [code(3), 35, 'm2']]))] }, people.manager);
    const change = (await listCableImports(people.manager)).batches.find((b) => b.id === other.batchId)!.rows[0].proposedChange!;
    assert.deepEqual(Object.values(change), [{ from: '60 kg', to: '62 kg' }]);
    const done = await approve(other.batchId, people.manager);
    assert.equal(done.versioned[0].versionNo, 2);
    assert.deepEqual([(await bomOf(1, 1))[0][1], (await bomOf(1, 2))[0][1]], [60, 62]);
  });

  it('TDS files alone go to cables already in the master, matched by name; a name without a cable is said', async () => {
    const names = [`${no(4)}.pdf`, 'brochure.pdf'];
    const r = await openTdsImport({ fileNames: names }, people.manager);
    assert.deepEqual([r.rows, r.notTaken.map((n) => n.fileName)], [1, ['brochure.pdf']]);
    await addImportTds(r.batchId, { fileName: names[0], contentBase64: pdf('late') }, people.manager);
    const done = await approve(r.batchId, people.manager);
    assert.deepEqual([done.tdsFiles, done.versioned[0].versionNo], [1, null], 'the cable itself is not changed');
    assert.equal(await getPrisma()!.cableTds.count({ where: { cableMaterialNumber: no(4), status: 'CURRENT' } }), 1);
    await assert.rejects(openTdsImport({ fileNames: ['brochure.pdf'] }, people.manager), /None of these files names a cable/);
  });
});
