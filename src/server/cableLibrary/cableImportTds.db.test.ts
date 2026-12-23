import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import dotenv from 'dotenv';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { signTestToken, type RequestActor } from '../auth';
import { deleteUnusedStoredFile } from '../fileStorage';
import { cableImportRouter } from './cableImportRoutes';
import { decideCableImport, listCableImports, reviewCableImport, uploadCableImport } from './cableImportService';
import { addImportTds, matchImportTds, readImportTds, removeImportTds } from './cableImportTdsService';
import { TDS_MAX_BYTES } from '../../domain/cableLibrary/tdsFileMatch';
import { whileApprovalWaitsOn } from './holdCableVersion.testutil';
import { IMPORT_BOM_COLUMNS, IMPORT_CABLE_COLUMNS } from '../../domain/cableLibrary/cableImport';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** R13-14.2 against a real database: the TDS PDFs of a cable import, from the upload to the approved TDS of a cable version. */
describe('R13-14.2 TDS files of a cable import', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `R142${Date.now().toString(36)}`.toUpperCase();
  const people: Record<string, RequestActor> = {};
  const userIds: string[] = [];
  const material = (key: string) => `${key}-${stamp}`;
  let storageRoot = '';
  const previousRoot = process.env.STORAGE_ROOT;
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

  const workbook = (mats: string[], over: Record<string, string> = {}): string => {
    const wb = XLSX.utils.book_new();
    const rows = mats.map((mat) => {
      const v: Record<string, string | number> = { 'Material No.': mat, Designation: `Cable ${mat}`, Conductor: 'Cu', Cores: '4', 'Size mm2': '16', 'Weight kg/km': 1200, 'Outer Diameter mm': 24, ...over };
      return IMPORT_CABLE_COLUMNS.map((c) => v[c] ?? null);
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_COLUMNS], ...rows]), 'Cables');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_BOM_COLUMNS]]), 'BOM');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };
  const upload = (mats: string[], over: Record<string, string> = {}, actor = people.engineer) => uploadCableImport({ fileName: `tds-${stamp}-${(seq += 1)}.xlsx`, contentBase64: workbook(mats, over) }, actor);
  const pdfBytes = (text: string) => Buffer.from(`%PDF-1.4\n% ${stamp} ${text}\n%%EOF\n`);
  const add = (batchId: string, fileName: string, text = fileName, actor = people.engineer) => addImportTds(batchId, { fileName, contentBase64: pdfBytes(text).toString('base64') }, actor);
  const decide = (batchId: string, decision: 'APPROVE' | 'REJECT', actor = people.manager, rowIds?: string[], fingerprint?: string) =>
    decideCableImport(batchId, { decision, ...(decision === 'REJECT' ? { reason: 'Not needed.' } : {}), ...(rowIds ? { rowIds } : {}) }, actor, { rematchInquiryIds: [], ...(fingerprint ? { fingerprint } : {}) });
  const rowsOf = (batchId: string) => getPrisma()!.cableImportRow.findMany({ where: { batchId }, orderBy: { sheetRow: 'asc' } });
  const view = async (batchId: string, actor = people.manager) => (await listCableImports(actor)).batches.find((b) => b.id === batchId)!;
  const tdsOf = (materialNumber: string) => getPrisma()!.cableTds.findMany({ where: { cableMaterialNumber: materialNumber }, include: { cableVersion: true }, orderBy: { approvedAt: 'asc' } });
  const storedCount = async () => (await getPrisma()!.storedFile.count({ where: { uploadedById: { in: userIds } } }));
  const blobsOnDisk = async () => {
    let n = 0;
    for (const day of await readdir(storageRoot)) n += (await readdir(path.join(storageRoot, day))).length;
    return n;
  };
  async function cable(key: string) {
    const materialNumber = material(key);
    await getPrisma()!.cableMaster.create({
      data: { materialNumber, itemCode: `IC-${materialNumber}`, customerCode: 'GLOBAL', description: `Cable ${materialNumber}`, conductor: 'Cu', cores: '4', conductorSize: '16', sheath: 'PVC', diameter: 24, weight: 1200, approvalStatus: 'APPROVED' } as never,
    });
    return materialNumber;
  }

  before(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'r142-storage-'));
    process.env.STORAGE_ROOT = storageRoot;
    await ensureIdentitySeed();
    people.engineer = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.head = await person('head', 'TECHNICAL_OFFICE_MANAGER');
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.costing = await person('cost', 'COSTING_MANAGER');
    people.admin = await person('admin', 'SYSTEM_ADMINISTRATOR');
    people.customer = { ...(await person('cust', 'SALES_REPRESENTATIVE')), userType: 'customer' };
  });

  after(async () => {
    const prisma = getPrisma()!;
    const mine = { endsWith: `-${stamp}` };
    const made = (await prisma.cableImportBatch.findMany({ where: { uploadedByUserId: { in: userIds } }, select: { id: true } })).map((b) => b.id);
    await prisma.cableTds.deleteMany({ where: { sourceBatchId: { in: made } } });
    await prisma.cableImportBatch.deleteMany({ where: { id: { in: made } } });
    await prisma.storedFile.deleteMany({ where: { uploadedById: { in: userIds } } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ userAccountId: { in: userIds } }, { entityId: { in: made } }] } });
    await prisma.auditEvent.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: made } }] } });
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: `INQ-${stamp}` } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: mine } });
    await prisma.bomVersion.deleteMany({ where: { cableMaterialNumber: mine } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: mine } });
    await prisma.rawMaterial.deleteMany({ where: { code: `${stamp}-RM1` } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    if (previousRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = previousRoot;
    await rm(storageRoot, { recursive: true, force: true });
    await disconnectPrisma();
  });

  it('a PDF is matched by its name and stored; the same file again changes nothing; an unmatched one says why', async () => {
    const [a, b] = [material('UPA'), material('UPB')];
    const done = await upload([a, b]);
    const first = await add(done.batchId, `TDS ${a} rev2.pdf`);
    const [rowA] = await rowsOf(done.batchId);
    assert.deepEqual([first.rowId, first.why, first.unchanged], [rowA.id, null, false]);
    const counts = [await storedCount(), await blobsOnDisk()];
    const again = await add(done.batchId, `TDS ${a} rev2.pdf`);
    assert.deepEqual([again.id, again.unchanged], [first.id, true]);
    assert.deepEqual([await storedCount(), await blobsOnDisk()], counts, 'no second copy is kept');
    const lost = await add(done.batchId, 'datasheet.pdf');
    assert.deepEqual([lost.rowId, /No Material No/.test(lost.why ?? '')], [null, true]);
    const shown = await view(done.batchId);
    assert.deepEqual(shown.rows.map((r) => r.tds!.map((t) => t.fileName)), [[`TDS ${a} rev2.pdf`], []]);
    assert.deepEqual(shown.unmatchedTds!.map((t) => t.fileName), ['datasheet.pdf']);
    const audits = await getPrisma()!.auditEvent.findMany({ where: { entityId: done.batchId, action: 'CABLE_IMPORT_TDS_ADDED' } });
    assert.equal(audits.length, 2);
  });

  it('a file that is not a PDF, one over 10 MB and a person outside the Technical Office are refused with nothing kept', async () => {
    const done = await upload([material('BADPDF')]);
    const counts = [await storedCount(), await blobsOnDisk()];
    await assert.rejects(addImportTds(done.batchId, { fileName: 'x.pdf', contentBase64: Buffer.from('PK not a pdf').toString('base64') }, people.engineer), /x\.pdf is not a PDF file/);
    await assert.rejects(addImportTds(done.batchId, { fileName: 'big.pdf', contentBase64: Buffer.concat([pdfBytes('big'), Buffer.alloc(TDS_MAX_BYTES)]).toString('base64') }, people.engineer), /big\.pdf is larger than 10 MB/);
    for (const who of [people.sales, people.costing, people.admin, people.customer]) await assert.rejects(add(done.batchId, 'ok.pdf', 'ok', who), /Technical Office/);
    assert.deepEqual([await storedCount(), await blobsOnDisk()], counts);
    assert.equal((await view(done.batchId)).canChangeTds, true);
  });

  it('a person matches an unmatched file and removes a file; a removed file is kept, not deleted', async () => {
    const [a, b] = [material('MANA'), material('MANB')];
    const done = await upload([a, b]);
    const [rowA, rowB] = await rowsOf(done.batchId);
    const lost = await add(done.batchId, 'sheet.pdf');
    await assert.rejects(matchImportTds(done.batchId, lost.id, { rowId: 'another' }, people.engineer), /Choose a waiting cable/);
    await assert.rejects(matchImportTds(done.batchId, lost.id, { rowId: rowB.id }, people.sales), /Technical Office/);
    await matchImportTds(done.batchId, lost.id, { rowId: rowB.id }, people.engineer);
    const stored = await getPrisma()!.cableImportTds.findUniqueOrThrow({ where: { id: lost.id } });
    assert.deepEqual([stored.rowId, stored.matchedBy], [rowB.id, 'PERSON']);
    await removeImportTds(done.batchId, lost.id, people.manager);
    assert.equal((await getPrisma()!.cableImportTds.findUniqueOrThrow({ where: { id: lost.id } })).status, 'REMOVED');
    assert.equal((await view(done.batchId)).rows[1].tds!.length, 0);
    await assert.rejects(removeImportTds(done.batchId, lost.id, people.manager), /not waiting/);
    assert.ok(rowA);
  });

  it('two files for one cable refuse the approval until one is removed; then the version, approver and time are stored', async () => {
    const a = material('TWO');
    const done = await upload([a]);
    const one = await add(done.batchId, `${a}.pdf`, 'first');
    const two = await add(done.batchId, `${a} rev2.pdf`, 'second');
    const [row] = (await view(done.batchId)).rows;
    assert.match(row.cannotApprove!.join(' '), /It has 2 TDS files/);
    assert.match((await reviewCableImport(done.batchId, people.manager)).rows[0].blockers!.join(' '), /Cannot be approved: It has 2 TDS files/);
    await assert.rejects(decide(done.batchId, 'APPROVE'), /It has 2 TDS files/);
    assert.equal((await tdsOf(a)).length, 0);
    await removeImportTds(done.batchId, one.id, people.engineer);
    const result = await decide(done.batchId, 'APPROVE');
    assert.equal(result.tdsFiles, 1);
    const [tds] = await tdsOf(a);
    assert.deepEqual([tds.status, tds.cableVersion.versionNo, tds.approvedById, tds.approvedByName, tds.uploadedByUserId, tds.sourceBatchId], ['CURRENT', 1, people.manager.id, people.manager.name, people.engineer.id, done.batchId]);
    assert.ok(tds.approvedAt);
    assert.equal((await getPrisma()!.cableImportTds.findUniqueOrThrow({ where: { id: two.id } })).status, 'APPROVED');
    const shown = (await view(done.batchId)).rows[0].tds!;
    assert.deepEqual([shown[0].approved!.byName, shown[0].approved!.versionNo], [people.manager.name, 1]);
    const event = await getPrisma()!.auditEvent.findFirstOrThrow({ where: { entityId: done.batchId, action: 'CABLE_IMPORT_APPROVED' } });
    assert.equal((event.newValue as { tdsFiles: number }).tdsFiles, 1);
    const notice = await getPrisma()!.userNotification.findFirstOrThrow({ where: { entityId: done.batchId, eventCode: 'CABLE_IMPORT_APPROVED' } });
    assert.match(notice.message, /1 TDS file\b/);
    // A file in use is never removed.
    await deleteUnusedStoredFile(tds.storedFileId);
    assert.ok(await getPrisma()!.storedFile.findUnique({ where: { id: tds.storedFileId } }));
  });

  it('an existing cable gets the TDS on the version in force after its row: the new one, or the unchanged one, superseding the earlier file', async () => {
    const a = await cable('VER');
    const changed = await upload([a], { Sheath: 'LSHF' });
    await add(changed.batchId, `${a}.pdf`, 'v2 first');
    await decide(changed.batchId, 'APPROVE');
    const same = await upload([a], { Sheath: 'LSHF' });
    await add(same.batchId, `${a}.pdf`, 'v2 second');
    await decide(same.batchId, 'APPROVE');
    const all = await tdsOf(a);
    assert.deepEqual(all.map((t) => [t.cableVersion.versionNo, t.status, t.supersededAt !== null]), [[2, 'SUPERSEDED', true], [2, 'CURRENT', false]]);
    assert.equal(all[0].cableVersionId, all[1].cableVersionId);
    // A later version does not take the earlier version's file away; a row with no PDF is approved and adds none.
    const next = await upload([a], { Sheath: 'PVC' });
    assert.equal((await view(next.batchId)).rows[0].tds!.length, 0);
    await decide(next.batchId, 'APPROVE');
    assert.deepEqual((await tdsOf(a)).map((t) => t.status), ['SUPERSEDED', 'CURRENT']);
  });

  it('whoever uploaded the PDF cannot approve that row (another manager can); the uploader of the file cannot approve at all', async () => {
    const [a, b] = [material('OWNA'), material('OWNB')];
    const done = await upload([a, b]);
    const [rowA, rowB] = await rowsOf(done.batchId);
    await add(done.batchId, `${a}.pdf`, 'by the manager', people.manager);
    assert.match((await view(done.batchId)).rows[0].cannotApprove!.join(' '), /You uploaded its TDS/);
    assert.deepEqual((await view(done.batchId, people.head)).rows[0].cannotApprove, []);
    await assert.rejects(decide(done.batchId, 'APPROVE', people.manager, [rowA.id]), /You uploaded its TDS/);
    assert.equal((await tdsOf(a)).length, 0);
    assert.equal((await decide(done.batchId, 'APPROVE', people.manager, [rowB.id])).approved, 1);
    assert.equal((await decide(done.batchId, 'APPROVE', people.head, [rowA.id])).tdsFiles, 1);
    const own = await upload([material('OWNC')], {}, people.head);
    await assert.rejects(decide(own.batchId, 'APPROVE', people.head), /You uploaded this file/);
  });

  it('rejecting a row rejects its PDF; nothing is added once nothing waits', async () => {
    const [a, b] = [material('REJA'), material('REJB')];
    const done = await upload([a, b]);
    const [rowA] = await rowsOf(done.batchId);
    const file = await add(done.batchId, `${a}.pdf`);
    const other = await add(done.batchId, `${b}.pdf`);
    const result = await decide(done.batchId, 'REJECT', people.manager, [rowA.id]);
    assert.equal(result.tdsFiles, 1);
    const status = async (id: string) => (await getPrisma()!.cableImportTds.findUniqueOrThrow({ where: { id } })).status;
    assert.deepEqual([await status(file.id), await status(other.id)], ['REJECTED', 'PENDING_APPROVAL']);
    assert.equal((await tdsOf(a)).length, 0);
    await decide(done.batchId, 'APPROVE');
    const counts = await storedCount();
    await assert.rejects(add(done.batchId, 'late.pdf'), /Nothing in this import is waiting/);
    assert.equal(await storedCount(), counts);
  });

  it('a PDF added after the approver looked refuses the approval; looking again lets it through', async () => {
    const a = material('SEEN');
    const done = await upload([a]);
    const seen = (await reviewCableImport(done.batchId, people.manager)).fingerprint;
    await add(done.batchId, `${a}.pdf`);
    await assert.rejects(decide(done.batchId, 'APPROVE', people.manager, undefined, seen), /changed since you opened this/);
    assert.equal((await tdsOf(a)).length, 0);
    const again = (await reviewCableImport(done.batchId, people.manager)).fingerprint;
    assert.equal((await decide(done.batchId, 'APPROVE', people.manager, undefined, again)).tdsFiles, 1);
  });

  it('an approval that fails half way leaves no TDS; while one runs, a new enquiry line on its cable is saved without waiting', async () => {
    const prisma = getPrisma()!;
    const [a, b, c] = [await cable('RUNA'), await cable('RUNB'), await cable('RUNC')];
    const done = await upload([a, b, c], { Sheath: 'LSHF' });
    const file = await add(done.batchId, `${a}.pdf`);
    const fingerprint = async () => (await reviewCableImport(done.batchId, people.manager)).fingerprint;
    const first = await fingerprint();
    // Stopped at the second cable, the first one and its TDS are written; a BOM written for the third then refuses the whole approval.
    await assert.rejects(
      whileApprovalWaitsOn(b, () => decide(done.batchId, 'APPROVE', people.manager, undefined, first), async () => {
        await prisma.bomVersion.create({ data: { cableMaterialNumber: c, versionNo: 1, label: 'v1', status: 'APPROVED', source: 'TEST' } });
        await prisma.rawMaterial.upsert({ where: { code: `${stamp}-RM1` }, create: { code: `${stamp}-RM1`, description: 'Raw', uom: 'kg' }, update: {} });
        await prisma.cableBomLine.create({ data: { cableMaterialNumber: c, rawMaterialCode: `${stamp}-RM1`, consumption: 1, uom: 'kg', processStage: 'SHEATH', bomVersion: 1 } });
      }),
      /changed since you opened this/,
    );
    assert.equal((await tdsOf(a)).length, 0);
    assert.equal((await prisma.cableImportTds.findUniqueOrThrow({ where: { id: file.id } })).status, 'PENDING_APPROVAL');

    const inquiry = await prisma.commercialInquiry.create({ data: { inquiryNumber: `INQ-${stamp}`, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: `INQ-${stamp}`, createdBy: people.sales.name, commercialMetadata: {} } });
    const second = await fingerprint();
    let saved: string | null = null;
    await whileApprovalWaitsOn(b, () => decide(done.batchId, 'APPROVE', people.manager, undefined, second), async () => {
      // Cable A has its new version written and not yet committed: a line on it must not wait for the approval.
      const line = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '3s'");
        return tx.commercialInquiryLine.create({ data: { inquiryId: inquiry.id, lineNumber: 1, materialNumber: a, cableDescription: 'bound while approving', requestedLengthMeters: 100, configurationPayload: {} } });
      });
      saved = line.cableVersionId;
    });
    // It keeps the version that was current when it was saved.
    const versions = await prisma.cableVersion.findMany({ where: { cableMaterialNumber: a }, orderBy: { versionNo: 'asc' } });
    assert.equal(saved, versions[0].id);
    assert.equal(versions.length, 2);
    assert.equal((await tdsOf(a))[0].cableVersionId, versions[1].id);
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: inquiry.id } });
  });

  it('the PDF route: the Technical Office opens it inline with safe headers; a customer, Sales and Admin are refused', async () => {
    const a = material('OPEN');
    const done = await upload([a]);
    const file = await add(done.batchId, `${a}.pdf`, 'open me');
    const app = express();
    app.use(express.json());
    app.use('/api/cable-library', cableImportRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/cable-library/imports/${done.batchId}/tds/${file.id}/file`;
      const as = async (key: string, actor: RequestActor) => {
        const sessionId = `s-${key}-${stamp}`;
        await getPrisma()!.userSession.create({ data: { id: sessionId, userId: actor.id!, refreshTokenHash: `${sessionId}-refresh`, expiresAt: new Date(Date.now() + 3600_000) } });
        return fetch(url, { headers: { Authorization: `Bearer ${signTestToken({ ...actor, sessionId })}` } });
      };
      const ok = await as('eng', people.engineer);
      assert.deepEqual([ok.status, ok.headers.get('content-type'), ok.headers.get('x-content-type-options')], [200, 'application/pdf', 'nosniff']);
      assert.match(ok.headers.get('content-disposition') ?? '', /^inline; filename="/);
      assert.match(await ok.text(), /open me/);
      for (const [key, actor] of [['cust', people.customer], ['sales', people.sales], ['admin', people.admin], ['cost', people.costing]] as const) {
        const refused = await as(key, actor);
        assert.ok([401, 403].includes(refused.status), `${key}: ${refused.status}`);
        assert.doesNotMatch(await refused.text(), /open me/);
      }
      assert.ok((await stat(storageRoot)).isDirectory());
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  /** The routes on a real server, called as a person. */
  async function withRoutes(run: (call: (actor: RequestActor, method: string, url: string, body?: unknown) => Promise<{ status: number; text: string }>) => Promise<void>) {
    const app = express();
    app.use(express.json({ limit: '20mb' }));
    app.use('/api/cable-library', cableImportRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const sessions = new Map<string, string>();
    try {
      await run(async (actor, method, url, body) => {
        let sessionId = sessions.get(actor.id!);
        if (!sessionId) {
          sessionId = `s${(seq += 1)}-${stamp}`;
          await getPrisma()!.userSession.create({ data: { id: sessionId, userId: actor.id!, refreshTokenHash: `${sessionId}-refresh`, expiresAt: new Date(Date.now() + 3600_000) } });
          sessions.set(actor.id!, sessionId);
        }
        const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/cable-library${url}`, {
          method, headers: { Authorization: `Bearer ${signTestToken({ ...actor, sessionId })}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
        });
        return { status: res.status, text: await res.text() };
      });
    } finally {
      await new Promise((r) => server.close(r));
    }
  }
  const stored = (id: string) => getPrisma()!.cableImportTds.findUniqueOrThrow({ where: { id } });

  it('a decided row counts: its file is not given to a waiting cable with a shorter number', async () => {
    const [base, variant, other] = [material('AB900'), `${material('AB900')}-1`, material('OTHERY')];
    const done = await upload([base, variant, other]);
    const [, rowVariant, rowOther] = await rowsOf(done.batchId);
    await decide(done.batchId, 'APPROVE', people.manager, [rowVariant.id, rowOther.id]);
    const late = await add(done.batchId, `${variant} rev2.pdf`);
    assert.deepEqual([late.rowId, /already decided/.test(late.why ?? '')], [null, true]);
    const both = await add(done.batchId, `${base} and ${other}.pdf`);
    assert.deepEqual([both.rowId, /more than one cable/.test(both.why ?? '')], [null, true]);
    assert.equal((await stored(late.id)).unmatchedReason, late.why);
    assert.deepEqual((await view(done.batchId)).unmatchedTds!.map((t) => t.why), [late.why, both.why]);
  });

  it('a number of another cable of the Cable Master, its own number or its item code, leaves the file unmatched', async () => {
    const elsewhere = await cable('ELSE');
    const a = material('MINE');
    const done = await upload([a]);
    for (const name of [`${elsewhere} replaced by ${a}.pdf`, `IC-${elsewhere} ${a}.pdf`]) {
      const made = await add(done.batchId, name);
      assert.deepEqual([made.rowId, made.why?.includes(elsewhere)], [null, true], name);
    }
    assert.notEqual((await add(done.batchId, `TDS ${a} final.pdf`)).rowId, null);
  });

  it('the whole name is matched, then cut: a number beyond the cut still counts', async () => {
    const [a, b] = [material('LONGA'), material('LONGB')];
    const done = await upload([a, b]);
    const filler = 'sheet '.repeat(40);
    const one = await add(done.batchId, `${filler}${a}.pdf`, 'long one');
    const [rowA] = await rowsOf(done.batchId);
    assert.equal(one.rowId, rowA.id);
    assert.ok(Buffer.byteLength(one.fileName) <= 180 && one.fileName.endsWith('.pdf') && !one.fileName.includes(a));
    const two = await add(done.batchId, `${a} ${filler}${b}.pdf`, 'long two');
    assert.deepEqual([two.rowId, /more than one cable/.test(two.why ?? '')], [null, true]);
    const wide = await add(done.batchId, `${'\u0639'.repeat(200)}.pdf`, 'wide');
    assert.ok(Buffer.byteLength(wide.fileName) <= 180);
  });

  it('a name with ".." or a broken character is cleaned and taken', async () => {
    const done = await upload([material('DOTS')]);
    await withRoutes(async (call) => {
      for (const [n, fileName] of ['a..pdf', '../up.pdf', 'x...y.pdf', 'broken\uD800name.pdf', `${'\u{1F600}'.repeat(100)}.pdf`].entries()) {
        const res = await call(people.engineer, 'POST', `/imports/${done.batchId}/tds`, { fileName, contentBase64: pdfBytes(`dots ${n}`).toString('base64') });
        assert.equal(res.status, 201, `${fileName}: ${res.text}`);
        const made = JSON.parse(res.text) as { id: string; fileName: string };
        assert.ok(!made.fileName.includes('..') && !/\p{Surrogate}/u.test(made.fileName), made.fileName);
        assert.equal((await call(people.engineer, 'GET', `/imports/${done.batchId}/tds/${made.id}/file`)).status, 200);
      }
    });
  });

  it('the review gives each waiting row the files the approval would take, and a matched file can be moved to another cable', async () => {
    const [a, b] = [material('MOVEA'), material('MOVEB')];
    const done = await upload([a, b]);
    const [rowA, rowB] = await rowsOf(done.batchId);
    const file = await add(done.batchId, `${a}.pdf`);
    const read = async () => (await reviewCableImport(done.batchId, people.manager)).rows.map((r) => r.tds);
    assert.deepEqual(await read(), [[{ id: file.id, fileName: `${a}.pdf`, matchedBy: 'FILE_NAME' }], []]);
    await matchImportTds(done.batchId, file.id, { rowId: rowB.id }, people.engineer);
    assert.deepEqual(await read(), [[], [{ id: file.id, fileName: `${a}.pdf`, matchedBy: 'PERSON' }]]);
    await decide(done.batchId, 'APPROVE', people.manager, [rowA.id]);
    assert.equal((await reviewCableImport(done.batchId, people.manager)).rows[0].tds, undefined, 'a decided row has no files to approve');
  });

  it('a file is changed or opened only through its own import, and a removed one is not opened', async () => {
    const one = await upload([material('ONE')]);
    const two = await upload([material('TWOB')]);
    const file = await add(one.batchId, 'loose.pdf');
    const [otherRow] = await rowsOf(two.batchId);
    await assert.rejects(matchImportTds(two.batchId, file.id, { rowId: otherRow.id }, people.engineer), /not waiting in this import/);
    await assert.rejects(removeImportTds(two.batchId, file.id, people.engineer), /not waiting in this import/);
    await assert.rejects(readImportTds(two.batchId, file.id, people.engineer), /was not found/);
    assert.deepEqual([(await stored(file.id)).status, (await stored(file.id)).rowId], ['PENDING_APPROVAL', null]);
    assert.ok((await readImportTds(one.batchId, file.id, people.engineer)).content.length);
    await removeImportTds(one.batchId, file.id, people.engineer);
    await assert.rejects(readImportTds(one.batchId, file.id, people.engineer), /was not found/);
  });

  it('the add, match and remove routes take the Technical Office and refuse everybody else', async () => {
    const done = await upload([material('ROLES')]);
    const [row] = await rowsOf(done.batchId);
    const file = await add(done.batchId, 'roles.pdf');
    const body = { fileName: 'more.pdf', contentBase64: pdfBytes('more').toString('base64') };
    const url = `/imports/${done.batchId}/tds`;
    await withRoutes(async (call) => {
      for (const who of [people.sales, people.costing, people.admin, people.customer]) {
        for (const [method, path_, sent] of [['POST', url, body], ['POST', `${url}/${file.id}/match`, { rowId: row.id }], ['DELETE', `${url}/${file.id}`, undefined]] as const) {
          const res = await call(who, method, path_, sent);
          assert.ok([401, 403].includes(res.status), `${who.name} ${method} ${path_}: ${res.status}`);
        }
      }
      assert.deepEqual([(await stored(file.id)).status, (await stored(file.id)).rowId], ['PENDING_APPROVAL', null]);
      assert.equal((await call(people.engineer, 'POST', url, body)).status, 201);
      assert.equal((await call(people.manager, 'POST', `${url}/${file.id}/match`, { rowId: row.id })).status, 200);
      assert.equal((await call(people.engineer, 'DELETE', `${url}/${file.id}`)).status, 200);
    });
  });
});
