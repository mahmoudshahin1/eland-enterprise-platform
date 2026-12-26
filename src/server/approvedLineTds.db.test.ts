import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import * as XLSX from 'xlsx';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { linesMissingEngineerTechnicalOffer, runQuotationFlowAction } from './quotationFlowService';
import { getTechnicalOfficeQuotation, readApprovedTds, readTechnicalOffer, uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import { useLatestCableVersionOnLine } from './cableVersions/cableVersionLineService';
import { attachMissingLineTds } from './lineTdsAttachment';
import { downloadLineAttachmentForActor, uploadLineAttachmentForActor } from './inquiryLineAttachmentService';
import { findCombinedTechnicalOffer, uploadCombinedTechnicalOffer } from './technicalOfferCombinedService';
import { copyLineAttachmentsToLine } from './attachmentRepository';
import { quotationFlowRouter } from './quotationFlowRoutes';
import { decideCableImport, uploadCableImport } from './cableLibrary/cableImportService';
import { addImportTds } from './cableLibrary/cableImportTdsService';
import { IMPORT_BOM_COLUMNS, IMPORT_CABLE_COLUMNS } from '../domain/cableLibrary/cableImport';
import { decideUrgent, requestUrgent } from './urgentRequestService';
import { issueMissingUploadedTds } from './urgentRelease';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { approveV2Quotation, createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing } from './v2QuotationRepository';
import { writeStoredFile } from './fileStorage';
import { signTestToken, type RequestActor } from './auth';
import { drumSchedule,
  cleanupCostableMasters,
  deleteSalesTeams,
  deleteTestInquiries,
  joinSalesTeam,
  quotationWithCosting,
  seedCostableMasters,
  testPerson,
  type CostableMasters,
} from './costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** R13-14.3 against a real database: the approved TDS of the line's cable version on a quotation, at Release and at Issue. */
describe('R13-14.3 approved TDS on a quotation', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `AT${Date.now().toString(36)}`.toUpperCase();
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  const extraCables: string[] = [];
  let storageRoot = '';
  const previousRoot = process.env.STORAGE_ROOT;

  const pdfBytes = (text: string) => Buffer.from(`%PDF-1.4\n% ${stamp} ${text}\n%%EOF\n`);
  const upload = (name: string) => ({ fileName: `${name}.pdf`, mimeType: 'application/pdf', contentBase64: pdfBytes(name).toString('base64') });

  /** A costable cable of its own, so that an approved TDS given to it touches no other test. */
  async function freshCable(key: string) {
    const prisma = getPrisma()!;
    const materialNumber = `${key}-${stamp}`;
    await prisma.cableMaster.create({
      data: {
        materialNumber, itemCode: materialNumber, customerCode: `CC-${materialNumber}`, description: `Cable ${materialNumber}`, family: 'NYY', voltage: '0.6/1 kV', conductor: 'Copper',
        conductorSize: '70', cores: '4', insulation: 'PVC', sheath: 'PVC', diameter: 36, weight: 3400, approvalStatus: 'APPROVED', status: 'ACTIVE', uom: 'M', visibilityScope: 'GLOBAL', sourceBatch: stamp,
      },
    });
    const bom = await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: masters!.material } });
    await prisma.cableBomLine.createMany({ data: bom.map(({ id: _id, createdAt: _c, updatedAt: _u, ...line }: any) => ({ ...line, cableMaterialNumber: materialNumber })) });
    extraCables.push(materialNumber);
    return materialNumber;
  }

  /** The approved TDS of the cable's current version, as an approved import leaves it (an earlier one of that version is superseded). */
  async function approveTds(materialNumber: string, name: string) {
    const prisma = getPrisma()!;
    const version = await prisma.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: materialNumber, validTo: null } });
    const stored = await writeStoredFile(people.engineer, { fileName: `${name}.pdf`, mimeType: 'application/pdf', content: pdfBytes(name) });
    await prisma.cableTds.updateMany({ where: { cableVersionId: version.id, status: 'CURRENT' }, data: { status: 'SUPERSEDED', supersededAt: new Date() } });
    return prisma.cableTds.create({
      data: {
        cableMaterialNumber: materialNumber, cableVersionId: version.id, storedFileId: stored.id, fileName: `${name}.pdf`, uploadedByUserId: people.engineer.id!, uploadedByName: people.engineer.name,
        approvedById: people.manager.id, approvedByName: people.manager.name, approvedAt: new Date(), sourceBatchId: stamp,
      },
    });
  }

  /** A change of the cable opens its next version (the database does it). */
  const nextCableVersion = (materialNumber: string) => getPrisma()!.cableMaster.update({ where: { materialNumber }, data: { weight: { increment: 1 } } });

  const atTechnicalOffice = (name: string, materials: string[]) =>
    quotationWithCosting(
      stamp,
      name,
      materials.map((materialNumber) => ({ materialNumber, drums: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] })),
      { sales: people.sales, engineer: people.engineer },
      { engineerSavesDrums: true, stopBeforeRelease: true }
    );
  const release = (inquiryId: string) => runQuotationFlowAction(inquiryId, { action: 'release' }, people.engineer);
  const offersOf = (inquiryId: string) =>
    getPrisma()!.commercialInquiryLineAttachment.findMany({
      where: { kind: 'TECHNICAL_OFFER', inquiryLine: { inquiryId } },
      orderBy: [{ inquiryLine: { lineNumber: 'asc' } }, { createdAt: 'asc' }],
    });
  const viewLines = async (inquiryId: string) => (await getTechnicalOfficeQuotation(inquiryId, people.engineer)).lines;

  /** Presses the open route of a line's approved TDS, signed in as this person. */
  async function openApprovedRoute(actor: RequestActor, inquiryId: string, lineId: string) {
    const app = express();
    app.use(express.json());
    app.use('/api/quotation-flow', quotationFlowRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      const sessionId = `s-${actor.id}-${inquiryId}`;
      await getPrisma()!.userSession.create({ data: { id: sessionId, userId: actor.id!, refreshTokenHash: `${sessionId}-refresh`, expiresAt: new Date(Date.now() + 3600_000) } });
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/quotation-flow/quotations/${inquiryId}/technical/lines/${lineId}/approved-tds`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${signTestToken({ ...actor, sessionId })}` } });
      return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), text: await res.text() };
    } finally {
      await new Promise((r) => server.close(r));
    }
  }

  async function priced(inquiryId: string) {
    await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(inquiryId, people.sales, {});
    await persistV2QuotationPricing(inquiryId, people.sales, {});
  }
  const currentQuotation = (inquiryId: string) =>
    getPrisma()!.commercialQuotation.findFirstOrThrow({ where: { inquiryId, isCurrent: true }, orderBy: { versionNo: 'desc' }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });

  before(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'r143-storage-'));
    process.env.STORAGE_ROOT = storageRoot;
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await testPerson(stamp, 'tomgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.mgrLocal = await testPerson(stamp, 'mgrlocal', 'SALES_MANAGER');
    people.customer = { id: `cu-${stamp}`, name: 'Customer', userType: 'customer', customerId: `C-${stamp}`, roles: [] };
    people.otherCustomer = { id: `cu2-${stamp}`, name: 'Other customer', userType: 'customer', customerId: `C2-${stamp}`, roles: [] };
    await joinSalesTeam(stamp, people.mgrLocal, 'LOCAL');
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { contains: stamp } }, select: { id: true } });
    const ids = inquiries.map((i) => i.id);
    await prisma.inquiryUrgentRequest.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialInquiryLineAttachment.deleteMany({ where: { inquiryLine: { inquiryId: { in: ids } } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await prisma.cableImportBatch.deleteMany({ where: { fileName: { contains: stamp } } });
    await prisma.cableTds.deleteMany({ where: { cableMaterialNumber: { in: [...extraCables, masters?.material ?? ''] } } });
    const runs = await prisma.costingRun.findMany({ where: { materialNumber: { in: extraCables } }, select: { id: true } });
    await prisma.costingLine.deleteMany({ where: { costingRunId: { in: runs.map((r) => r.id) } } });
    await prisma.costingRun.deleteMany({ where: { materialNumber: { in: extraCables } } });
    await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: { in: extraCables } } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: extraCables } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: extraCables } } });
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
    if (previousRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = previousRoot;
    await rm(storageRoot, { recursive: true, force: true });
  });

  it('Release puts the approved TDS on the line: that very file, not a copy', async () => {
    const cable = await freshCable('REL');
    const { inquiryId } = await atTechnicalOffice('REL', [cable, cable]);
    assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), [1, 2]);
  
    const tds = await approveTds(cable, 'rel-a');
    const [line] = await viewLines(inquiryId);
    assert.equal(line.technicalOffer, null);
    assert.equal(line.approvedTds?.fileName, 'rel-a.pdf');
    assert.equal(line.approvedTds?.approvedByName, people.manager.name);
    assert.equal(line.approvedTds?.versionNo, 1);
    assert.equal(line.approvedTdsNote, null);
    assert.equal((await readApprovedTds(inquiryId, line.id, people.engineer)).content.toString(), pdfBytes('rel-a').toString());
    assert.deepEqual(await offersOf(inquiryId), [], 'nothing is on the line before Release');

    const stored = await getPrisma()!.storedFile.count();
    await release(inquiryId);
    const offers = await offersOf(inquiryId);
    assert.equal(offers.length, 2);
    for (const o of offers) {
      assert.equal(o.source, 'APPROVED_CABLE_TDS');
      assert.equal(o.cableTdsId, tds.id);
      assert.equal(o.storedFileId, tds.storedFileId);
      assert.equal(o.content, null);
    }
    assert.equal(await getPrisma()!.storedFile.count(), stored, 'no copy of the bytes');
    assert.equal(await findCombinedTechnicalOffer(inquiryId), null, 'two lines of one cable are not a combined offer');
  });

  it('a TDS approved for version 1 does not cover a line on version 2; a line on version 1 keeps it though the cable moved on', async () => {
    const cable = await freshCable('VER');
    const onOne = await atTechnicalOffice('VER1', [cable]);
    await approveTds(cable, 'ver-1');
    await nextCableVersion(cable);
    const onTwo = await atTechnicalOffice('VER2', [cable]);

    const [line] = await viewLines(onTwo.inquiryId);
    assert.equal(line.approvedTds, null);
    assert.equal(line.approvedTdsNote, 'Approved TDS is for version 1; this line uses version 2');
    await assert.rejects(readApprovedTds(onTwo.inquiryId, line.id, people.engineer), /no approved TDS/);
    await release(onTwo.inquiryId);
    assert.deepEqual(await offersOf(onTwo.inquiryId), []);

    assert.deepEqual(await linesMissingEngineerTechnicalOffer(onOne.inquiryId), []);
    await release(onOne.inquiryId);
    assert.deepEqual((await offersOf(onOne.inquiryId)).map((o) => [o.source, o.fileName]), [['APPROVED_CABLE_TDS', 'ver-1.pdf']]);
  });

  it('the engineer upload wins and is never replaced; an upload replaces an approved TDS already on the line', async () => {
    const cable = await freshCable('UPL');
    const { inquiryId, lineIds } = await atTechnicalOffice('UPL', [cable, cable]);
    await uploadTechnicalOffer(inquiryId, lineIds[0], upload('own-1'), people.engineer);
    await approveTds(cable, 'upl-a');
    await attachMissingLineTds(inquiryId, people.engineer);
    assert.deepEqual((await offersOf(inquiryId)).map((o) => [o.source, o.fileName]), [['MANUAL_UPLOAD', 'own-1.pdf'], ['APPROVED_CABLE_TDS', 'upl-a.pdf']]);
    // Line 2 has the approved file; the engineer's own file takes its place.
    await uploadTechnicalOffer(inquiryId, lineIds[1], upload('own-2'), people.engineer);
    assert.deepEqual((await offersOf(inquiryId)).map((o) => [o.source, o.fileName, o.cableTdsId]), [['MANUAL_UPLOAD', 'own-1.pdf', null], ['MANUAL_UPLOAD', 'own-2.pdf', null]]);
    await assert.rejects(
      uploadLineAttachmentForActor(people.engineer, inquiryId, lineIds[0], { kind: 'TECHNICAL_OFFER', ...upload('fake'), source: 'APPROVED_CABLE_TDS' }),
      /kept for the approved TDS/
    );
    await release(inquiryId);
    assert.deepEqual((await offersOf(inquiryId)).map((o) => [o.source, o.fileName]), [['MANUAL_UPLOAD', 'own-1.pdf'], ['MANUAL_UPLOAD', 'own-2.pdf']]);
  });

  it('a covered line gets the approved TDS instead of a generated sheet; Release takes the one approved by then', async () => {
    const cable = await freshCable('SYS');
    const { inquiryId, lineIds } = await atTechnicalOffice('SYS', [cable, cable]);
    const system = { kind: 'TECHNICAL_OFFER', fileName: 'generated.pdf', mimeType: 'application/pdf', byteSize: 4, content: Buffer.from('%PDF'), source: 'SYSTEM_TDS' };
    await getPrisma()!.commercialInquiryLineAttachment.create({ data: { inquiryLineId: lineIds[0], ...system } });
    await approveTds(cable, 'sys-a');
    assert.deepEqual(await attachMissingLineTds(inquiryId, people.engineer), [cable, cable]);
    assert.deepEqual((await offersOf(inquiryId)).map((o) => [o.source, o.fileName]), [['APPROVED_CABLE_TDS', 'sys-a.pdf'], ['APPROVED_CABLE_TDS', 'sys-a.pdf']]);
    assert.deepEqual(await attachMissingLineTds(inquiryId, people.engineer), [], 'a second call changes nothing');
    await approveTds(cable, 'sys-b');
    await release(inquiryId);
    assert.deepEqual((await offersOf(inquiryId)).map((o) => o.fileName), ['sys-b.pdf', 'sys-b.pdf']);
  });

  it('only an approved file of an import counts: not while it waits, not when its row is rejected', async () => {
    const cable = await freshCable('IMP');
    const { inquiryId } = await atTechnicalOffice('IMP', [cable]);
    const workbook = (weight: number) => {
      const wb = XLSX.utils.book_new();
      const v: Record<string, string | number> = { 'Material No.': cable, Designation: `Cable ${cable}`, Conductor: 'Cu', Cores: '4', 'Size mm2': '70', 'Weight kg/km': weight, 'Outer Diameter mm': 36 };
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_COLUMNS], IMPORT_CABLE_COLUMNS.map((c) => v[c] ?? null)]), 'Cables');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_BOM_COLUMNS]]), 'BOM');
      return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
    };
    const importWithTds = async (name: string) => {
      const { batchId } = await uploadCableImport({ fileName: `${name}-${stamp}.xlsx`, contentBase64: workbook(3400) }, people.engineer);
      await addImportTds(batchId, { fileName: `${cable}.pdf`, contentBase64: pdfBytes(name).toString('base64') }, people.engineer);
      return batchId;
    };
    const refused = async () => assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), [1], 'no TDS covers the line');
    const first = await importWithTds('imp-rejected');
    await refused();
    await decideCableImport(first, { decision: 'REJECT', reason: 'Wrong datasheet.' }, people.manager, { rematchInquiryIds: [] });
    await refused();
    const second = await importWithTds('imp-approved');
    await decideCableImport(second, { decision: 'APPROVE' }, people.manager, { rematchInquiryIds: [] });
    // The approval may open a version of the cable; the line keeps version 1 until the engineer takes the newer one.
    const [line] = await viewLines(inquiryId);
    if (!line.approvedTds) {
      assert.match(line.approvedTdsNote ?? '', /this line uses version 1$/);
      await useLatestCableVersionOnLine(inquiryId, line.id, { expectedLatestVersionNo: line.cableVersion!.latestVersionNo }, people.engineer);
    }
    assert.equal((await viewLines(inquiryId))[0].approvedTds?.fileName, `${cable}.pdf`);
  });

  it('a combined upload, a copied line and the file carried to a new version keep the engineer upload over the approved TDS', async () => {
    const cable = await freshCable('CPY');
    const moved = await freshCable('CPYB');
    const { inquiryId, lineIds } = await atTechnicalOffice('CPY', [cable, cable, moved]);
    await approveTds(cable, 'cpy-a');
    await attachMissingLineTds(inquiryId, people.engineer);
    // A copy takes the approved file only when it uses the same cable version. Line 3 (another cable, no approved TDS) is left as it was.
    const prisma = getPrisma()!;
    const extra = await prisma.commercialInquiryLine.create({ data: { inquiryId, lineNumber: 4, materialNumber: cable, cableDescription: 'copy' } });
    await copyLineAttachmentsToLine(lineIds[0], extra.id, people.engineer);
    await copyLineAttachmentsToLine(lineIds[0], lineIds[2], people.engineer);
    const approvedOn = (await offersOf(inquiryId)).filter((o) => o.source === 'APPROVED_CABLE_TDS').map((o) => o.inquiryLineId);
    assert.deepEqual(approvedOn, [lineIds[0], lineIds[1], extra.id]);
    await prisma.commercialInquiryLineAttachment.deleteMany({ where: { inquiryLineId: extra.id } });
    await prisma.commercialInquiryLine.delete({ where: { id: extra.id } });
    await uploadCombinedTechnicalOffer(inquiryId, { fileName: 'all.pdf', mimeType: 'application/pdf', contentBase64: pdfBytes('all').toString('base64') }, people.engineer);
    assert.deepEqual((await offersOf(inquiryId)).map((o) => [o.source, o.cableTdsId]), Array(3).fill(['MANUAL_UPLOAD', null]));
    await release(inquiryId);
    await priced(inquiryId);

    // As a quotation Sales created carries it: the new version is one before it reaches the Technical Office.
    const { commercialMetadata } = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: { ...(commercialMetadata as object), inquiryProcessSource: 'CREATED_BY_SALES' } } });
    const second = await copyInquiryToNewVersion(inquiryId, people.sales, { mode: 'STAFF' });
    // Pricing the new version may put the approved TDS on its lines before it reaches the Technical Office.
    await attachMissingLineTds(second.id, people.sales);
    const ofCable = async () => (await offersOf(second.id)).slice(0, 2).map((o) => [o.source, o.fileName]);
    assert.deepEqual(await ofCable(), Array(2).fill(['APPROVED_CABLE_TDS', 'cpy-a.pdf']));
    await runQuotationFlowAction(second.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    assert.deepEqual(await ofCable(), Array(2).fill(['MANUAL_UPLOAD', 'all.pdf']));
  });

  it('the routes: the Technical Office opens the approved TDS, a customer is refused there and downloads it from the own line, under any file name', async () => {
    const cable = await freshCable('RTE');
    const { inquiryId, lineIds } = await atTechnicalOffice('RTE', [cable]);
    await approveTds(cable, 'نشرة rte');
    await release(inquiryId);
    const ok = await openApprovedRoute(people.engineer, inquiryId, lineIds[0]);
    assert.deepEqual([ok.status, ok.type], [200, 'application/pdf']);
    assert.match(ok.disposition ?? '', /^attachment; filename="_+ rte\.pdf"; filename\*=UTF-8''%D9/);
    assert.equal(ok.text, pdfBytes('نشرة rte').toString());
    const [offer] = await offersOf(inquiryId);
    assert.equal(Buffer.from((await downloadLineAttachmentForActor(people.customer, inquiryId, lineIds[0], offer.id)).content!).toString(), pdfBytes('نشرة rte').toString());
  });

  it('a customer own (Eland / VIP) inquiry takes no approved TDS: none on its lines, shown or opened', async () => {
    const same = await freshCable('VIP');
    const moved = await freshCable('VIPB');
    await approveTds(same, 'vip-a');
    await approveTds(moved, 'vip-b');
    await nextCableVersion(moved);
    const number = `INQ-${stamp}-VIP`;
    const inquiry = await getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number, inquiryGroupKey: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, currency: 'USD', createdBy: 'Customer',
        commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' },
        lines: { create: [same, moved].map((materialNumber, i) => ({ lineNumber: i + 1, materialNumber, cableDescription: 'VIP line' })) },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    await attachMissingLineTds(inquiry.id, people.customer);
    for (const line of inquiry.lines) {
      const attached = await getPrisma()!.commercialInquiryLineAttachment.findMany({ where: { inquiryLineId: line.id } });
      assert.deepEqual(attached.map((a) => a.source), ['SYSTEM_TDS']);
    }
    // Neither the approved file of its version nor the note about another version.
    assert.deepEqual((await viewLines(inquiry.id)).map((l) => [l.approvedTds, l.approvedTdsNote]), [[null, null], [null, null]]);
    await assert.rejects(readApprovedTds(inquiry.id, inquiry.lines[0].id, people.engineer), /no approved TDS/);
    assert.equal((await openApprovedRoute(people.engineer, inquiry.id, inquiry.lines[0].id)).status, 404);
  });

  it('an engineer file of another cable version does not replace the approved TDS of a new version line', async () => {
    const prisma = getPrisma()!;
    const cable = await freshCable('CARRY');
    const { inquiryId, lineIds } = await atTechnicalOffice('CARRY', [cable]);
    await uploadTechnicalOffer(inquiryId, lineIds[0], upload('car-v1-own'), people.engineer);
    await release(inquiryId);
    await priced(inquiryId);
    await nextCableVersion(cable);
    await approveTds(cable, 'car-v2');
    const { commercialMetadata } = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    await prisma.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: { ...(commercialMetadata as object), inquiryProcessSource: 'CREATED_BY_SALES' } } });
    const second = await copyInquiryToNewVersion(inquiryId, people.sales, { mode: 'STAFF' });
    // The line is removed and added again: the new one uses version 2, and gets its approved TDS as a line added on the screen does.
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: second.id } });
    await prisma.commercialInquiryLine.create({ data: { inquiryId: second.id, lineNumber: 1, materialNumber: cable, cableDescription: 'added again', requestedLengthMeters: 1000, drumSchedule: drumSchedule([{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }]) } });
    await attachMissingLineTds(second.id, people.sales);
    const files = async () => (await offersOf(second.id)).map((o) => [o.source, o.fileName]);
    assert.deepEqual(await files(), [['APPROVED_CABLE_TDS', 'car-v2.pdf']]);
    await runQuotationFlowAction(second.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    assert.deepEqual(await files(), [['APPROVED_CABLE_TDS', 'car-v2.pdf']]);
    const flow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId: second.id } });
    if (!flow.holderUserId) await runQuotationFlowAction(second.id, { action: 'take' }, people.engineer);
    await release(second.id);
    assert.deepEqual(await files(), [['APPROVED_CABLE_TDS', 'car-v2.pdf']]);
  });

  it('a line that moves to another version or another cable loses the approved TDS', async () => {
    const cable = await freshCable('MOV');
    const other = await freshCable('MOVB');
    const { inquiryId, lineIds } = await atTechnicalOffice('MOV', [cable, cable]);
    await approveTds(cable, 'mov-a');
    await attachMissingLineTds(inquiryId, people.engineer);
    assert.equal((await offersOf(inquiryId)).length, 2);
    await nextCableVersion(cable);
    assert.equal((await offersOf(inquiryId)).length, 2, 'the lines still use version 1');
    await useLatestCableVersionOnLine(inquiryId, lineIds[0], { expectedLatestVersionNo: 2 }, people.engineer);
    assert.deepEqual((await offersOf(inquiryId)).map((o) => o.inquiryLineId), [lineIds[1]]);
    await getPrisma()!.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { materialNumber: other } });
    assert.deepEqual(await offersOf(inquiryId), []);
    assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), [1, 2]);
  });

  it('a released and issued quotation keeps its file when a newer TDS is approved; customers open only their own; a new version takes the newer one', async () => {
    const cable = masters!.material;
    const first = await approveTds(cable, 'iss-a');
    const { inquiryId, lineIds } = await atTechnicalOffice('ISS', [cable]);
    await release(inquiryId);
    await priced(inquiryId);
    await approveTds(cable, 'iss-b');
    await approveV2Quotation(inquiryId, people.mgrLocal);
    const issued = await issueV2Quotation(inquiryId, people.sales);
    assert.ok(issued.issuedAt);

    const offers = await offersOf(inquiryId);
    assert.deepEqual(offers.map((o) => [o.source, o.cableTdsId]), [['APPROVED_CABLE_TDS', first.id]]);
    const [quoted] = (await currentQuotation(inquiryId)).lines;
    assert.deepEqual((quoted.technicalOfferAttachmentIds as Array<{ id: string }>).map((a) => a.id), [offers[0].id]);
    assert.equal((await viewLines(inquiryId))[0].approvedTds?.fileName, 'iss-a.pdf', 'the screen shows the file the quotation keeps');
    const bytes = pdfBytes('iss-a').toString();
    assert.equal(Buffer.from((await readTechnicalOffer(inquiryId, lineIds[0], offers[0].id, people.sales)).content!).toString(), bytes);
    assert.equal(Buffer.from((await readApprovedTds(inquiryId, lineIds[0], people.sales)).content).toString(), bytes);
    assert.equal(Buffer.from((await downloadLineAttachmentForActor(people.customer, inquiryId, lineIds[0], offers[0].id)).content!).toString(), bytes);
    await assert.rejects(downloadLineAttachmentForActor(people.otherCustomer, inquiryId, lineIds[0], offers[0].id), /only view your own/);
    await assert.rejects(readApprovedTds(inquiryId, lineIds[0], people.customer), /Customers cannot/);

    const second = await copyInquiryToNewVersion(inquiryId, people.sales, { mode: 'STAFF' });
    await runQuotationFlowAction(second.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    const flow = await getPrisma()!.quotationFlow.findUniqueOrThrow({ where: { inquiryId: second.id } });
    if (!flow.holderUserId) await runQuotationFlowAction(second.id, { action: 'take' }, people.engineer);
    await release(second.id);
    assert.deepEqual((await offersOf(second.id)).map((o) => [o.source, o.fileName]), [['APPROVED_CABLE_TDS', 'iss-b.pdf']]);
    assert.deepEqual((await offersOf(inquiryId)).map((o) => o.fileName), ['iss-a.pdf'], 'the first version is unchanged');
  });

  it('approved Urgent: released without a TDS, Issue is refused until one covers the line, then issues with the approved file', async () => {
    const cable = masters!.material;
    await nextCableVersion(cable);
    const { inquiryId, lineIds } = await atTechnicalOffice('URG', [cable]);
    const asked = await requestUrgent(inquiryId, 'The customer closes the tender on Thursday', people.sales);
    await decideUrgent(inquiryId, asked.request!.id, { approve: true }, people.mgrLocal);
    await release(inquiryId);
    assert.deepEqual(await offersOf(inquiryId), []);
    assert.deepEqual(await issueMissingUploadedTds(inquiryId), [1]);
    await priced(inquiryId);
    // A sheet the system put there does not stand in for the TDS.
    await getPrisma()!.commercialInquiryLineAttachment.deleteMany({ where: { inquiryLineId: lineIds[0] } });
    await getPrisma()!.commercialInquiryLineAttachment.create({
      data: { inquiryLineId: lineIds[0], kind: 'TECHNICAL_OFFER', fileName: 'generated.pdf', mimeType: 'application/pdf', byteSize: 4, content: Buffer.from('%PDF'), source: 'SYSTEM_TDS' },
    });
    await approveV2Quotation(inquiryId, people.mgrLocal);
    await assert.rejects(
      issueV2Quotation(inquiryId, people.sales),
      /Upload the technical offer \(TDS\) for line 1 before issue\..* Line 1: Approved TDS is for version \d+; this line uses version \d+\.$/
    );
    assert.equal((await currentQuotation(inquiryId)).issuedAt, null);

    await approveTds(cable, 'urg-a');
    assert.deepEqual(await issueMissingUploadedTds(inquiryId), []);
    const issued = await issueV2Quotation(inquiryId, people.sales);
    assert.ok(issued.issuedAt);
    const offers = await offersOf(inquiryId);
    assert.deepEqual(offers.map((o) => [o.source, o.fileName]), [['APPROVED_CABLE_TDS', 'urg-a.pdf']]);
  });
});
