import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import type { RequestActor } from './auth';
import { saveQuotationLineColour, useCableMatchOnLine } from './cableLibrary/technicalQuotationCableService';
import { useLatestCableVersionOnLine } from './cableVersions/cableVersionLineService';
import { followPublishedDraft } from './cableVersions/cableVersionService';
import { updateInquiryLine } from './commercialRepository';
import { quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';
import { transitionCustomCableRequest } from './customCableRequestRepository';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { linesMissingEngineerTechnicalOffer, runQuotationFlowAction } from './quotationFlowService';
import { listTechnicalActivity, uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import { persistV2ConfigurationSnapshot } from './v2InquiryConfigurationRepository';

dotenv.config();

/** 3F question 2 (owner, 24 Dec 2026): a line whose cable changes loses the TDS of the cable before. The database is left as it is: run it on a throw-away copy. */
describe('The TDS of a line whose cable changes', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const stamp = `TC${Date.now().toString(36)}`.toUpperCase();
  let sales: RequestActor;
  let engineer: RequestActor;
  let manager: RequestActor;
  let masters: CostableMasters;
  let storageRoot = '';
  const previousRoot = process.env.STORAGE_ROOT;

  before(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'tds-change-'));
    process.env.STORAGE_ROOT = storageRoot;
    await ensureIdentitySeed();
    sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    await disconnectPrisma();
    if (previousRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = previousRoot;
    await rm(storageRoot, { recursive: true, force: true });
  });

  /** A quotation with the engineer: two lines of the same cable, each with its uploaded TDS. */
  async function withTds(name: string) {
    const drums = [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }];
    const q = await quotationWithCosting(stamp, name, [1, 2].map(() => ({ materialNumber: masters.material, drums })), { sales, engineer }, { engineerSavesDrums: true, stopBeforeRelease: true });
    for (const [i, lineId] of q.lineIds.entries()) await upload(q.inquiryId, lineId, `line-${i + 1}`);
    assert.deepEqual(await linesMissingEngineerTechnicalOffer(q.inquiryId), []);
    return q;
  }
  const upload = (inquiryId: string, lineId: string, name: string) =>
    uploadTechnicalOffer(inquiryId, lineId, { fileName: `${name}.pdf`, mimeType: 'application/pdf', contentBase64: Buffer.from(`%PDF-1.4 ${stamp} ${name}`).toString('base64') }, engineer);
  const filesOf = async (lineId: string) => (await getPrisma()!.commercialInquiryLineAttachment.findMany({ where: { inquiryLineId: lineId, kind: 'TECHNICAL_OFFER' } })).map((f) => f.fileName);
  const told = async (inquiryId: string) => (await listTechnicalActivity(inquiryId, engineer)).items.map((i) => i.message ?? '').filter((m) => /The TDS of the cable before was removed/.test(m));
  const nextVersion = (materialNumber: string) => getPrisma()!.cableMaster.update({ where: { materialNumber }, data: { weight: { increment: 1 } } });
  const currentVersion = (materialNumber: string) => getPrisma()!.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: materialNumber, validTo: null } });

  it('another cable: the file goes, Release asks for the new one, the engineer is told; the other line keeps its file', async () => {
    const { inquiryId, lineIds } = await withTds('CABLE');
    await useCableMatchOnLine(inquiryId, lineIds[0], { source: 'CABLE_MASTER', id: masters.altMaterial }, engineer);
    assert.deepEqual([await filesOf(lineIds[0]), await filesOf(lineIds[1])], [[], ['line-2.pdf']]);
    assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), [1]);
    await assert.rejects(runQuotationFlowAction(inquiryId, { action: 'release' }, engineer));
    assert.deepEqual(await told(inquiryId), ['Line 1: the cable changed. The TDS of the cable before was removed (line-1.pdf). Upload the TDS of the new one.']);
    await upload(inquiryId, lineIds[0], 'new-cable');
    assert.deepEqual(await linesMissingEngineerTechnicalOffer(inquiryId), []);
  });

  it('a newer version of the same cable ("Use latest"): the file goes too', async () => {
    const { inquiryId, lineIds } = await withTds('VERSION');
    await nextVersion(masters.material);
    const { versionNo } = await currentVersion(masters.material);
    assert.deepEqual(await filesOf(lineIds[0]), ['line-1.pdf'], 'a newer version alone does not touch the line');
    await useLatestCableVersionOnLine(inquiryId, lineIds[0], { expectedLatestVersionNo: versionNo }, engineer);
    assert.deepEqual([await filesOf(lineIds[0]), await filesOf(lineIds[1])], [[], ['line-2.pdf']]);
    assert.match((await told(inquiryId)).join(), /now uses version \d+.*\(line-1\.pdf\)/);
  });

  it('the same cable keeps its file: a new length or note, the same material number again, and a custom cable whose approval writes its next version', async () => {
    const { inquiryId, lineIds } = await withTds('SAME');
    await updateInquiryLine(inquiryId, lineIds[0], { requestedLengthMeters: 1500, notes: 'longer' }, engineer);
    await updateInquiryLine(inquiryId, lineIds[0], { materialNumber: masters.material }, engineer);
    const before = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    await nextVersion(masters.material);
    await getPrisma()!.$transaction((tx) => followPublishedDraft(tx, masters.material, before.cableVersionId!));
    const after = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    assert.notEqual(after.cableVersionId, before.cableVersionId, 'the line follows the published draft');
    assert.deepEqual(await filesOf(lineIds[0]), ['line-1.pdf']);
  });

  it('a line with no Cable Master number: "Use this" with other specs removes the file, the same specs again keep it', async () => {
    const earlier = await withTds('SOURCE');
    const { inquiryId, lineIds } = await withTds('CUSTOM');
    const prisma = getPrisma()!;
    await prisma.commercialInquiryLine.update({ where: { id: earlier.lineIds[0] }, data: { materialNumber: null, cableDescription: '4x240 mm2 Al/XLPE/PVC 0.6/1 kV' } });
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[0] }, data: { materialNumber: null } });
    const useThis = () => useCableMatchOnLine(inquiryId, lineIds[0], { source: 'QUOTATION', id: earlier.lineIds[0] }, engineer);
    await useThis();
    assert.deepEqual(await filesOf(lineIds[0]), []);
    assert.match((await told(inquiryId)).join(), /specs taken from.*\(line-1\.pdf\)/);
    await upload(inquiryId, lineIds[0], 'of-the-new-specs');
    await useThis();
    assert.deepEqual(await filesOf(lineIds[0]), ['of-the-new-specs.pdf']);
    // Nor when the line already said the same cable in its own text, with a colour coding of its own.
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { materialNumber: null, cableDescription: '4x240 mm2 Al/XLPE/PVC 0.6/1 kV', configurationPayload: {} } });
    await saveQuotationLineColour(inquiryId, lineIds[1], { colour: 'red' }, engineer);
    await useCableMatchOnLine(inquiryId, lineIds[1], { source: 'QUOTATION', id: earlier.lineIds[0] }, engineer);
    assert.deepEqual(await filesOf(lineIds[1]), ['line-2.pdf']);
  });

  it('a custom cable approved over another cable: that cable\'s file goes; approved on its own line: the file stays', async () => {
    const { inquiryId, lineIds } = await withTds('APPROVE');
    const prisma = getPrisma()!;
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { materialNumber: null } });
    for (const [i, inquiryLineId] of lineIds.entries()) {
      const request = await prisma.technicalOfficeRequest.create({
        data: {
          requestNumber: `TCR-${stamp}-${i}`, canonicalStatus: 'SUBMITTED', displayStatus: 'Submitted', configuration: {}, reason: 'test',
          inquiryId, inquiryLineId, customCableState: 'CABLE_CREATED', createdMaterialNumber: masters.altMaterial, assignedToUserId: engineer.id,
        },
      });
      await transitionCustomCableRequest(request.id, 'approve', {}, manager);
    }
    const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId }, orderBy: { lineNumber: 'asc' } });
    assert.deepEqual(lines.map((l) => l.materialNumber), [masters.altMaterial, masters.altMaterial]);
    assert.deepEqual([await filesOf(lineIds[0]), await filesOf(lineIds[1])], [[], ['line-2.pdf']]);
    assert.match((await told(inquiryId)).join(), /^Line 1: the cable changed\..*\(line-1\.pdf\)/);
  });

  it('the configurator: another cable removes the file and says so, the same cable keeps it', async () => {
    const { inquiryId, lineIds } = await withTds('CONFIG');
    const save = (materialNumber: string) => persistV2ConfigurationSnapshot(inquiryId, lineIds[0], { selections: { selectionMode: 'CUSTOMER', materialNumber } as never, catalogSource: 'POSTGRESQL', catalogAuthoritative: true }, engineer);
    await save(masters.material);
    assert.deepEqual(await filesOf(lineIds[0]), ['line-1.pdf']);
    await save(masters.altMaterial);
    assert.deepEqual([await filesOf(lineIds[0]), await filesOf(lineIds[1])], [[], ['line-2.pdf']]);
    assert.equal((await told(inquiryId)).length, 1);
  });

  it('a new version of the quotation takes the file of the version before only for the same version of the cable', async () => {
    const { inquiryId } = await withTds('CARRY');
    // Sent back to Sales, as a quotation Sales made: its next version is one before it reaches the Technical Office again.
    const { commercialMetadata } = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    await getPrisma()!.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: { ...(commercialMetadata as object), inquiryProcessSource: 'CREATED_BY_SALES' } } });
    await runQuotationFlowAction(inquiryId, { action: 'return_to_sales', comment: 'Confirm the length' }, engineer);
    const copy = await copyInquiryToNewVersion(inquiryId, sales, { mode: 'STAFF' });
    const lines = await getPrisma()!.commercialInquiryLine.findMany({ where: { inquiryId: copy.id }, orderBy: { lineNumber: 'asc' } });
    await nextVersion(masters.material);
    await getPrisma()!.commercialInquiryLine.update({ where: { id: lines[0].id }, data: { cableVersionId: (await currentVersion(masters.material)).id } });
    await runQuotationFlowAction(copy.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, sales);
    assert.deepEqual([await filesOf(lines[0].id), await filesOf(lines[1].id)], [[], ['line-2.pdf']]);
  });
});
