import assert from 'node:assert/strict';
import { cableMarksOf, priceWithCorrectedDesign, readCableMarks } from './quotationCableMarks';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { ensureIdentitySeed } from '../identityService';
import { deleteTestInquiries, ensureCostingReferenceData, removeCostingReferenceData, testPerson } from '../costingDoneTestFixture';
import { runQuotationFlowAction, linesWithNewCableAwaitingApproval } from '../quotationFlowService';
import { getTechnicalOfficeQuotation, removeTechnicalOffer, uploadTechnicalOffer } from '../quotationFlowTechnicalRepository';
import { approvedTdsOfCable } from '../approvedLineTds';
import { uploadCombinedTechnicalOffer } from '../technicalOfferCombinedService';
import { readStoredFile } from '../fileStorage';
import { readPdfText } from './cableDocumentReader';
import { getCostingPreview } from '../costingPreviewService';
import { copyInquiryToNewVersion } from '../inquiryPortalLifecycleRepository';
import { createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing } from '../v2QuotationRepository';
import { buildPricingScopeKey } from '../../domain/commercialPricingEngine';
import { loadCableBom } from '../costing/quotationCostingRates';
import { setAdminSetting } from '../platform/settingsRegistry';
import { decideCableImport, listCableImports, reviewCableImport } from './cableImportService';
import { addCableTds, addReviewedCables, numbersIn, reviewCableFiles, reviewCableNumbers, type ReviewCable } from './quotationCableUpload';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** The cables C2 made, uploaded on a quotation: the quotation goes on with them, and the Cable Master takes them later. Every number is invented. */
describe('cables uploaded on a quotation', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `QU${Date.now().toString(36)}`;
  const digits = String(Date.now()).slice(-5);
  const no = (n: number) => `8${digits}${String(n).padStart(2, '0')}`;
  const code = (n: number) => `ZU${digits}${n}`;
  const drum = `QUDRUM-${stamp}`;
  const people: Record<string, RequestActor> = {};
  let customerId = '';
  let storageRoot = '';
  let seq = 0;
  let ref: Awaited<ReturnType<typeof ensureCostingReferenceData>> | null = null;
  const previousRoot = process.env.STORAGE_ROOT;

  type Line = [string, number, string];
  const BOM: Line[] = [[code(1), 60, 'kg'], [code(2), 23, 'kg'], [code(4), 1, 'kg']];
  const file = (n: number, lines = BOM, weight = 84, size = 16) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Cable Desc:', `Cu / XLPE / PVC 0.6/1 kV 4x${size} mm2 IEC 60502-1`], ['Cable Material Number  : ', no(n)], ['Total Cable Weight:', weight], ['Cable Diameter :', 24.5], ['Component', 'Description', 'Quantity', 'Unit'], ...lines.map(([c, q, u]) => [c, `Material ${c}`, q, u])]), 'Sheet');
    return { fileName: `${no(n)} BOM.xlsx`, contentBase64: (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64') };
  };
  const pdf = Buffer.from(`%PDF-1.4\n% ${stamp}\n%%EOF\n`).toString('base64');

  async function quotation(items: Array<{ text: string; quantity: number; uom: string }> = []) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, customerMasterId: customerId, inquiryGroupKey: number, currency: 'USD', createdBy: people.sales.name,
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessSource: 'CREATED_BY_SALES' }, attachments: { create: [{ fileName: 'request.txt', mimeType: 'text/plain', byteSize: 2, content: Buffer.from('4x') }] },
      },
      include: { attachments: true },
    });
    for (const [i, it] of items.entries()) {
      await getPrisma()!.cableItemProposal.create({ data: { inquiryId: row.id, attachmentId: row.attachments[0].id, itemNo: i + 1, itemText: it.text, quantity: it.quantity, uom: it.uom, params: { cores: 4, sizeMm2: Number(/x(\d+)/.exec(it.text)![1]) }, candidates: [] } });
    }
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.engineer);
    return row.id;
  }
  const ready = (c: ReviewCable, over: Record<string, unknown> = {}) => ({ ...c, useBom: 'FILE', lengthMeters: c.lengthMeters ?? 1000, ...over });
  const add = (id: string, cables: unknown[]) => addReviewedCables(id, { cables }, people.engineer);
  const readOne = async (id: string, f: ReturnType<typeof file>) => (await reviewCableFiles(id, { files: [f] }, people.engineer)).cables[0];
  const batchOf = async (lineId: string) => (await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId }, include: { cableImportRow: true } })).cableImportRow!;
  const toMaster = async (lineId: string, actor = people.manager) => {
    const { batchId } = await batchOf(lineId);
    return decideCableImport(batchId, { decision: 'APPROVE' }, actor, { rematchInquiryIds: [], fingerprint: (await reviewCableImport(batchId, actor)).fingerprint });
  };
  const bomOfLine = async (lineId: string, n: number) => Object.fromEntries((await loadCableBom(no(n), lineId, new Date())).lines.map((l) => [l.materialCode, l.kgPerKm]));
  const master = (n: number) => getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: no(n) } });
  const versionStatus = async (lineId: string) => (await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId }, include: { cableVersion: true } })).cableVersion!.status;

  before(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'qu-storage-'));
    process.env.STORAGE_ROOT = storageRoot;
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.other = await testPerson(stamp, 'eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    const prisma = getPrisma()!;
    customerId = (await prisma.customer.create({ data: { code: `QUC-${stamp}`, name: `Owner ${stamp}` } })).id;
    await prisma.drumMaster.create({ data: { drumCode: drum, drumType: 'Wooden', flange: 1800, barrel: 1000, innerWidth: 1100, outerWidth: 1280, capacity: 4000, maxWeight: 6000, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', unitPrice: 260, priceCurrency: 'USD', sourceBatch: stamp } });
    ref = await ensureCostingReferenceData(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialPricingRule.deleteMany({ where: { ruleCode: { startsWith: `GM-${stamp}` } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.drumMaster.deleteMany({ where: { drumCode: drum } });
    await removeCostingReferenceData(ref);
    // The cables keep their versions for good, so these invented numbers stay in the test database.
    if (previousRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = previousRoot;
    await rm(storageRoot, { recursive: true, force: true });
    await disconnectPrisma();
  });

  it('from the files to the issued offer without the master; then the manager adds the cable and nothing of the offer moves', async () => {
    const prisma = getPrisma()!;
    const id = await quotation([{ text: '4x16 mm2 Cu XLPE PVC', quantity: 2, uom: 'KM' }]);
    const review = await reviewCableFiles(id, { files: [file(1)], tdsNames: [`TDS ${no(1)}.pdf`, 'brochure.pdf'] }, people.engineer);
    const c = review.cables[0];
    assert.deepEqual([c.state, c.sumKg, c.lines.map((l) => l.isNew), c.tdsFileName, c.lengthMeters, c.itemId], ['NEW', 84, [true, true, true], `TDS ${no(1)}.pdf`, 2000, review.items[0].id]);
    assert.deepEqual(review.unusedFiles.map((u) => u.fileName), ['brochure.pdf']);
    assert.equal(await prisma.cableMaster.count({ where: { materialNumber: no(1) } }), 0, 'reading writes nothing');

    const { added, technical } = await add(id, [ready(c, { lengthMeters: 1000 })]);
    const line = technical.lines.find((l) => l.id === added[0].lineId)!;
    assert.deepEqual([added[0].waits, line.materialNumber, line.masterState], [true, no(1), { state: 'NOT_IN_MASTER', reason: null }]);
    const cable = await master(1);
    assert.deepEqual([cable.approvalStatus, cable.visibilityScope, cable.ownerCustomerId], ['PENDING_TO_APPROVAL', 'CUSTOMER_ONLY', null]);
    assert.equal((await prisma.rawMaterial.findUniqueOrThrow({ where: { code: code(1) } })).status, 'REVIEW');
    assert.equal((await prisma.cableItemProposal.findFirstOrThrow({ where: { inquiryId: id } })).boundLineId, line.id);
    await addCableTds(id, line.id, { fileName: `TDS ${no(1)}.pdf`, contentBase64: pdf }, people.engineer);
    const queued = (await listCableImports(people.manager)).batches.find((b) => b.quotation?.inquiryId === id)!;
    assert.deepEqual([queued.canDecide, queued.rows[0].cannotApprove, queued.rows[0].tds!.length], [true, [], 1]);

    await prisma.commercialInquiryLine.update({ where: { id: line.id }, data: { drumSchedule: { rows: [{ drumCode: drum, noOfDrums: 1, cuttingLengthM: 1000 }], source: 'MANUAL' }, cableTolerancePercent: 1 } });
    for (const c1 of [code(1), code(2), code(4)]) await prisma.rawMaterialPrice.create({ data: { rawMaterialCode: c1, price: 5, currency: 'USD', uom: 'kg', priceBasis: 'PER_KG', workflowStatus: 'APPROVED', isCurrent: true, temporalStatus: 'EFFECTIVE', effectiveFrom: new Date('2026-01-01'), approvedBy: 'test', approvedAt: new Date(), sourceBatch: stamp } });
    const scope = { scope: 'CUSTOMER_SPECIFIC' as const, currency: 'USD', customerId };
    await prisma.commercialPricingRule.create({ data: { ruleCode: `GM-${stamp}`, ruleName: `Margin ${stamp}`, ruleType: 'GROSS_MARGIN', ...scope, scopeKey: buildPricingScopeKey(scope), percentageValue: 20, priority: 100, workflowStatus: 'APPROVED', status: 'ACTIVE', isCurrent: true, effectiveFrom: new Date('2026-01-01'), approvedBy: 'test', approvedAt: new Date() } });
    await runQuotationFlowAction(id, { action: 'release' }, people.engineer);
    const preview = await getCostingPreview(id, people.costing);
    assert.deepEqual([preview.complete, preview.lines[0].bom.map((b) => [b.materialCode, b.kgPerKm])], [true, [[code(1), 60], [code(2), 23], [code(4), 1]]]);
    await runQuotationFlowAction(id, { action: 'costing_complete' }, people.costing);
    assert.deepEqual((await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } })).alarmCodes, []);
    await createV2QuotationDraft(id, people.sales);
    await persistV2QuotationPricing(id, people.sales);
    assert.ok((await issueV2Quotation(id, people.sales)).issuedAt);
    const offer = () => prisma.commercialQuotationLine.findFirstOrThrow({ where: { inquiryLineId: line.id }, include: { pricingSnapshot: true } });
    const before = await offer();

    const done = await toMaster(line.id);
    assert.deepEqual([done.createdCables, done.tdsFiles], [[no(1)], 1]);
    const added1 = await master(1);
    assert.deepEqual([added1.approvalStatus, added1.visibilityScope], ['APPROVED', 'GLOBAL']);
    assert.equal((await prisma.rawMaterial.findUniqueOrThrow({ where: { code: code(1) } })).status, 'ACTIVE');
    assert.equal(await prisma.cableTds.count({ where: { cableMaterialNumber: no(1), status: 'CURRENT' } }), 1);
    const after1 = await offer();
    assert.deepEqual([after1.cableVersionId, String(after1.pricingSnapshot!.finalSellingPrice)], [before.cableVersionId, String(before.pricingSnapshot!.finalSellingPrice)]);
    assert.equal((await getTechnicalOfficeQuotation(id, people.manager)).lines[0].masterState, null);
  });

  it('a TDS put on the line later enters the master with its cable, the last one only, and the next quotation shows it', async () => {
    const prisma = getPrisma()!;
    const id = await quotation();
    const { added } = await add(id, [ready(await readOne(id, file(60)))]);
    const lineId = added[0].lineId;
    const send = (fileName: string, mark: string) => uploadTechnicalOffer(id, lineId, { fileName, mimeType: 'application/pdf', contentBase64: Buffer.from(`%PDF-1.4\n% ${stamp} ${mark}\n%%EOF\n`).toString('base64') }, people.engineer);
    const waiting = async () => (await prisma.cableImportTds.findMany({ where: { rowId: (await batchOf(lineId)).id, status: 'PENDING_APPROVAL' } })).map((f) => f.fileName);
    await send('datasheet old.pdf', 'old');
    await send('datasheet.pdf', 'new');
    assert.deepEqual(await waiting(), ['datasheet.pdf'], 'one file, so the approval is not stopped');
    const offer = await prisma.commercialInquiryLineAttachment.findFirstOrThrow({ where: { inquiryLineId: lineId, kind: 'TECHNICAL_OFFER' } });
    await removeTechnicalOffer(id, lineId, offer.id, people.engineer);
    assert.deepEqual(await waiting(), [], 'taken off the line, it does not enter the master');
    await send('datasheet.pdf', 'new');
    const done = await toMaster(lineId);
    assert.deepEqual([done.createdCables, done.tdsFiles], [[no(60)], 1]);

    assert.equal((await approvedTdsOfCable(prisma, no(60)))?.fileName, 'datasheet.pdf', 'the Cable Master shows it');
    const next = await quotation();
    const found = (await reviewCableNumbers(next, { numbers: no(60) }, people.engineer)).cables[0];
    assert.equal(found.state, 'IN_MASTER');
    const again = await add(next, [{ ...found, useBom: 'MASTER', lengthMeters: 500 }]);
    const line = again.technical.lines.find((l) => l.id === again.added[0].lineId)!;
    assert.equal(line.approvedTds?.fileName, 'datasheet.pdf');
    assert.deepEqual(await bomOfLine(line.id, 60), { [code(1)]: 60, [code(2)]: 23, [code(4)]: 1 });
  });

  it('one combined PDF: each cable takes only its own pages into the master, and nothing of the others is in its file', async () => {
    const prisma = getPrisma()!;
    const id = await quotation();
    const cables = [await readOne(id, file(70)), await readOne(id, file(71, BOM, 84, 25))];
    const { added } = await add(id, cables.map((c) => ready(c)));
    const PDFDocument = (await import('pdfkit')).default;
    const combined = await new Promise<Buffer>((resolve) => {
      const doc = new PDFDocument({ autoFirstPage: false });
      const parts: Buffer[] = [];
      doc.on('data', (d: Buffer) => parts.push(d)).on('end', () => resolve(Buffer.concat(parts)));
      doc.addPage().text(`Material No. ${no(71)}`).addPage().text(`Material No. ${no(70)}`).link(50, 50, 50, 50, 'https://example.test').addPage().text('Page 2 of 2');
      doc.end();
    });
    await uploadCombinedTechnicalOffer(id, { fileName: 'all.pdf', contentBase64: combined.toString('base64') }, people.engineer);
    for (const a of added) assert.equal((await prisma.cableImportTds.count({ where: { rowId: (await batchOf(a.lineId)).id, status: 'PENDING_APPROVAL' } })), 1);
    await toMaster(added[0].lineId);
    for (const [n, pages] of [[70, 2], [71, 1]] as const) {
      const tds = await approvedTdsOfCable(prisma, no(n));
      const text = await readPdfText((await readStoredFile(people.engineer, tds!.storedFileId)).content, 10);
      const words = text.lines.map((l) => l.text).join(' ');
      assert.deepEqual([tds!.fileName, text.pageCount, words.includes(no(n)), words.includes(no(n === 70 ? 71 : 70))], [`TDS ${no(n)}.pdf`, pages, true, false]);
    }
  });

  it('a new version of the quotation keeps the TDS of each cable, with its pages, and leaves the earlier version as it was', async () => {
    const prisma = getPrisma()!;
    const id = await quotation();
    const { added } = await add(id, [ready(await readOne(id, file(80))), ready(await readOne(id, file(81, BOM, 84, 25)))]);
    await uploadTechnicalOffer(id, added[0].lineId, { fileName: 'own.pdf', mimeType: 'application/pdf', contentBase64: pdf }, people.engineer);
    await prisma.commercialInquiryLineAttachment.updateMany({ where: { inquiryLineId: added[0].lineId }, data: { pageFrom: 2, pageTo: 3 } });
    await prisma.commercialInquiryLineAttachment.create({ data: { inquiryLineId: added[1].lineId, kind: 'TECHNICAL_OFFER', fileName: 'made.pdf', mimeType: 'application/pdf', byteSize: 1, content: Buffer.from('x'), source: 'SYSTEM_TDS' } });
    const next = await copyInquiryToNewVersion(id, people.sales, { mode: 'STAFF', reason: 'Again' });
    // Pricing the copy makes a system sheet for its lines before the Technical Office has it.
    await prisma.commercialInquiryLineAttachment.create({ data: { inquiryLineId: next.lines[0].id, kind: 'TECHNICAL_OFFER', fileName: 'made.pdf', mimeType: 'application/pdf', byteSize: 1, content: Buffer.from('x'), source: 'SYSTEM_TDS' } });
    await runQuotationFlowAction(next.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    const files = async (inquiryId: string) => (await prisma.commercialInquiryLineAttachment.findMany({ where: { inquiryLine: { inquiryId } }, orderBy: { inquiryLine: { lineNumber: 'asc' } } })).map((f) => [f.fileName, f.pageFrom, f.pageTo]);
    assert.deepEqual(await files(next.id), [['own.pdf', 2, 3]]);
    assert.deepEqual(await files(id), [['own.pdf', 2, 3], ['made.pdf', null, null]]);
  });

  it('another BOM of a cable in the master: this quotation reads the file, every other one the master, until a manager adds it as the next version', async () => {
    const other = await quotation();
    const theirs = (await add(other, [ready(await readOne(other, file(1)))])).added[0];
    assert.equal(theirs.waits, false, 'the same as the master: the master is used');
    const id = await quotation();
    const c = await readOne(id, file(1, [[code(1), 61, 'kg'], [code(3), 23, 'kg'], [code(4), 1, 'kg']], 85));
    assert.equal(c.state, 'IN_MASTER_DIFFERS');
    assert.deepEqual([c.difference!.changed, c.difference!.added.map((l) => l.code), c.difference!.removed.map((l) => l.code), c.difference!.weight], [[{ code: code(1), uom: 'kg', from: 60, to: 61 }], [code(3)], [code(2)], { from: 84, to: 85 }]);
    const mine = (await add(id, [ready(c)])).added[0];
    assert.deepEqual([await bomOfLine(mine.lineId, 1), await bomOfLine(theirs.lineId, 1), await versionStatus(mine.lineId)], [{ [code(1)]: 61, [code(3)]: 23, [code(4)]: 1 }, { [code(1)]: 60, [code(2)]: 23, [code(4)]: 1 }, 'PROPOSED']);
    const view = (await getTechnicalOfficeQuotation(id, people.engineer)).lines[0];
    assert.deepEqual([view.masterState?.state, view.weightKgPerKm], ['NEW_BOM_WAITING', 85]);
    assert.equal(Number((await master(1)).weight), 84, 'the master is not touched');
    assert.deepEqual(await linesWithNewCableAwaitingApproval(id), []);
    // A third quotation, opened now, still gets the master.
    const third = await quotation();
    const fresh = (await add(third, [ready((await reviewCableNumbers(third, { numbers: no(1) }, people.engineer)).cables[0])])).added[0];
    assert.deepEqual([await versionStatus(fresh.lineId), (await bomOfLine(fresh.lineId, 1))[code(2)]], ['CURRENT', 23]);

    const done = await toMaster(mine.lineId);
    assert.equal(done.versioned.length, 1);
    assert.deepEqual([await versionStatus(mine.lineId), await bomOfLine(mine.lineId, 1), Number((await master(1)).weight)], ['CURRENT', { [code(1)]: 61, [code(3)]: 23, [code(4)]: 1 }, 85]);
    assert.deepEqual(await bomOfLine(theirs.lineId, 1), { [code(1)]: 60, [code(2)]: 23, [code(4)]: 1 }, 'the other quotation keeps what it was made with');
  });

  it('the engineer may keep the master BOM of a cable whose file differs: nothing waits', async () => {
    const id = await quotation();
    const c = await readOne(id, file(1, [[code(1), 70, 'kg'], [code(3), 23, 'kg'], [code(4), 1, 'kg']], 94));
    const line = (await add(id, [ready(c, { useBom: 'MASTER' })])).added[0];
    assert.deepEqual([line.waits, (await bomOfLine(line.lineId, 1))[code(1)]], [false, 61]);
  });

  it('two quotations bring the same new cable before it is in the master: each goes on, with its own BOM; adding the first settles the same one', async () => {
    const [a, b, d] = [await quotation(), await quotation(), await quotation()];
    const first = (await add(a, [ready(await readOne(a, file(2)))])).added[0];
    const cb = await readOne(b, file(2));
    assert.deepEqual([cb.state, cb.waiting], ['IN_MASTER', true]);
    const same = (await add(b, [ready(cb)])).added[0];
    const differs = (await add(d, [ready(await readOne(d, file(2, [[code(1), 50, 'kg'], [code(2), 33, 'kg'], [code(4), 1, 'kg']])))])).added[0];
    for (const id of [a, b, d]) assert.deepEqual(await linesWithNewCableAwaitingApproval(id), []);
    assert.deepEqual([(await bomOfLine(same.lineId, 2))[code(1)], (await bomOfLine(differs.lineId, 2))[code(1)]], [60, 50]);
    await assert.rejects(toMaster(differs.lineId), /came with another upload.*Add that one first/s);
    await toMaster(first.lineId);
    assert.equal((await batchOf(same.lineId)).status, 'APPROVED_APPLIED');
    assert.equal((await toMaster(differs.lineId)).versioned.length, 1);
    assert.deepEqual([(await bomOfLine(first.lineId, 2))[code(1)], (await bomOfLine(differs.lineId, 2))[code(1)]], [60, 50]);
    // By its number alone on a quotation that did not bring it, before it is added, a waiting cable is usable too: it takes a row of its own.
    await add(a, [ready(await readOne(a, file(3)))]);
    const byNumber = (await add(b, [ready((await reviewCableNumbers(b, { numbers: no(3) }, people.engineer)).cables[0])])).added[0];
    assert.equal(byNumber.waits, true);
    assert.deepEqual(await linesWithNewCableAwaitingApproval(b), []);
  });

  it('returned with a reason: the quotation keeps the cable and shows why; a new version of the quotation keeps it too', async () => {
    const id = await quotation();
    const line = (await add(id, [ready(await readOne(id, file(4)))])).added[0];
    const { batchId } = await batchOf(line.lineId);
    await decideCableImport(batchId, { decision: 'REJECT', reason: 'The sheath is wrong.' }, people.manager, { rematchInquiryIds: [] });
    assert.deepEqual((await getTechnicalOfficeQuotation(id, people.engineer)).lines[0].masterState, { state: 'RETURNED', reason: 'The sheath is wrong.' });
    assert.deepEqual(await linesWithNewCableAwaitingApproval(id), []);
    await runQuotationFlowAction(id, { action: 'return_to_sales', comment: 'The length is missing' }, people.engineer);
    const next = await copyInquiryToNewVersion(id, people.sales, { mode: 'STAFF' });
    assert.deepEqual(await linesWithNewCableAwaitingApproval(next.id), []);
    await setAdminSetting('cables.quotationWaitsForMaster', true);
    try {
      assert.deepEqual((await linesWithNewCableAwaitingApproval(next.id)).map((w) => w.onLine), [false], 'waits only when Administration says so');
    } finally {
      await setAdminSetting('cables.quotationWaitsForMaster', false);
    }
  });

  it('what is not sure waits for the engineer; what they send is checked here; nothing is half added', async () => {
    const prisma = getPrisma()!;
    const id = await quotation();
    const off = await readOne(id, file(5, BOM, 200));
    assert.deepEqual([off.state, /add up to 84, the file says 200/.test(off.reasons.join())], ['CHECK', true]);
    const lines = () => prisma.commercialInquiryLine.count({ where: { inquiryId: id } });
    const good = ready(await readOne(id, file(6)));
    for (const [bad, why] of [
      [{ lengthMeters: 0 }, /required length/], [{ lines: [{ code: code(1), quantity: 0, uom: 'kg' }] }, /above zero/], [{ lines: [{ code: code(1), quantity: 1, uom: 'ton' }] }, /kg, m2 or pcs/], [{ lines: [] }, /needs its BOM/],
      [{ diameterMm: null }, /diameter and its weight/], [{ description: '' }, /enter its description/], [{ description: 'كابل' }, /English/i], [{ materialNumber: 'x y' }, /not valid/], [{ itemId: 'nope' }, /already has its cable/],
    ] as Array<[Record<string, unknown>, RegExp]>) await assert.rejects(add(id, [good, ready(off, bad)]), why, JSON.stringify(bad));
    await assert.rejects(add(id, [good, good]), /twice/);
    assert.deepEqual([await lines(), await prisma.cableMaster.count({ where: { materialNumber: { in: [no(5), no(6)] } } })], [0, 0], 'all or nothing');
    // Corrected or accepted by the engineer: added, with both weights for the approver.
    const done = await add(id, [ready(off)]);
    const batch = await prisma.cableImportBatch.findUniqueOrThrow({ where: { id: (await batchOf(done.added[0].lineId)).batchId } });
    assert.match(JSON.stringify(batch.readNotes), /add up to 84, the cable weight is 200\. Taken by/);
    await assert.rejects(reviewCableFiles(id, { files: [file(6)] }, people.other), /./, 'another engineer');
    await assert.rejects(add(id, [good]).then(() => addReviewedCables(id, { cables: [good] }, people.sales)), /Technical Office/i);
  });

  it('a BOM corrected at Add to master: the uploaded one is added as it was priced, the correction is the next version, and Costing decides', async () => {
    const prisma = getPrisma()!;
    const id = await quotation();
    const { added } = await add(id, [ready(await readOne(id, file(40)))]);
    const lineId = added[0].lineId;
    await addCableTds(id, lineId, { fileName: `TDS ${no(40)}.pdf`, contentBase64: pdf }, people.engineer);
    await prisma.commercialInquiryLine.update({ where: { id: lineId }, data: { drumSchedule: { rows: [{ drumCode: drum, noOfDrums: 1, cuttingLengthM: 1000 }], source: 'MANUAL' }, cableTolerancePercent: 1 } });
    await runQuotationFlowAction(id, { action: 'release' }, people.engineer);
    assert.deepEqual((await readCableMarks(id, people.sales)).marks, [{ lineId, lineNumber: 1, materialNumber: no(40), state: 'NOT_IN_MASTER' }], 'Sales reads the number and the state only');
    await runQuotationFlowAction(id, { action: 'costing_complete' }, people.costing);
    const priced = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId } });

    const { batchId, id: rowId } = await batchOf(lineId);
    const approve = async (edits: unknown) => decideCableImport(batchId, { decision: 'APPROVE', edits }, people.manager, { rematchInquiryIds: [], fingerprint: (await reviewCableImport(batchId, people.manager)).fingerprint });
    const lines = [{ code: code(1), quantity: 70, uom: 'kg' }, { code: code(2), quantity: 23, uom: 'kg' }, { code: `${code(9)}`, quantity: 2, uom: 'kg', description: '' }];
    await assert.rejects(approve([{ rowId, lines }]), /needs a description/);
    await assert.rejects(approve([{ rowId: 'other', lines: lines.slice(0, 2) }]), /not being added now/);
    assert.equal((await master(40)).approvalStatus, 'PENDING_TO_APPROVAL', 'nothing half added');
    lines[2].description = 'New tape';
    const done = await approve([{ rowId, lines, weightKgKm: '95' }]);
    assert.equal(done.corrected!.length, 1);
    assert.equal(done.tdsFiles, 1);
    const cable = await master(40);
    assert.deepEqual([cable.approvalStatus, Number(cable.weight)], ['APPROVED', 95]);
    assert.equal((await prisma.rawMaterial.findUniqueOrThrow({ where: { code: code(9) } })).description, 'New tape');
    const after1 = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId } });
    assert.deepEqual([after1.cableVersionId, String(after1.materialCost), after1.costingCalculationId], [priced.cableVersionId, String(priced.materialCost), priced.costingCalculationId], 'the priced line did not move');
    assert.deepEqual(await bomOfLine(lineId, 40), { [code(1)]: 60, [code(2)]: 23, [code(4)]: 1 });
    assert.deepEqual((await cableMarksOf(id)).map((m) => m.state), ['DESIGN_CHANGED']);
    for (const who of [people.costing, people.sales]) assert.equal(await prisma.userNotification.count({ where: { userAccountId: who.id, eventCode: 'CABLE_DESIGN_CHANGED_AFTER_PRICING', entityId: id } }), 1);

    await assert.rejects(priceWithCorrectedDesign(id, people.costing), /./, 'only while Costing holds it');
    await runQuotationFlowAction(id, { action: 'return_to_costing', comment: 'Price it again' }, people.sales);
    await assert.rejects(priceWithCorrectedDesign(id, people.sales), /Costing/);
    assert.deepEqual(await priceWithCorrectedDesign(id, people.costing), { lines: [1] });
    assert.deepEqual(await bomOfLine(lineId, 40), { [code(1)]: 70, [code(2)]: 23, [code(9)]: 2 });
    assert.deepEqual(await cableMarksOf(id), []);
    await assert.rejects(priceWithCorrectedDesign(id, people.costing), /No cable/);
    // Any other change of the cable later is not a correction of what this quotation brought.
    await prisma.cableMaster.update({ where: { materialNumber: no(40) }, data: { weight: 96 } });
    assert.deepEqual(await cableMarksOf(id), []);
  });

  it('numbers pasted from a sheet; a number that is not there is said', async () => {
    assert.deepEqual(numbersIn(' 1, 2;3\n4\t4 '), ['1', '2', '3', '4']);
    const id = await quotation();
    const r = await reviewCableNumbers(id, { numbers: `${no(1)}\n${no(99)}` }, people.engineer);
    assert.deepEqual([r.cables.map((c) => c.state), r.unusedFiles], [['IN_MASTER'], [{ fileName: no(99), reason: 'It is not in the Cable Master. Upload its BOM file.' }]]);
  });
});
