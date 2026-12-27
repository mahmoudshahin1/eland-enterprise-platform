import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { ensureIdentitySeed } from '../identityService';
import { deleteTestInquiries, testPerson } from '../costingDoneTestFixture';
import { runQuotationFlowAction } from '../quotationFlowService';
import { getTechnicalOfficeQuotation, updateTechnicalOfficeLine } from '../quotationFlowTechnicalRepository';
import { loadFingerprintLines, technicalDrumFingerprint } from '../technicalContainerStamp';
import { loadCableBom } from '../costing/quotationCostingRates';
import { decideCableImport, listCableImports, reviewCableImport } from './cableImportService';
import { acceptExactItemProposals, bindItemProposal, listItemProposals } from './cableProposalService';
import { addReviewedCables, reviewCableFiles, reviewCableNumbers, type ReviewCable } from './quotationCableUpload';
import { buildQuotationLineCable } from './quotationNewCableService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** A file that comes back for a cable that is on the quotation already: the engineer sees what differs, and the line is updated or a new one added. Every number is invented. */
describe('a returned cable on a line of the quotation', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `RL${Date.now().toString(36)}`;
  const digits = String(Date.now()).slice(-5);
  const no = (n: number) => `7${digits}${String(n).padStart(2, '0')}`;
  const code = (n: number) => `ZR${digits}${n}`;
  const drum = `RLDRUM-${stamp}`;
  const people: Record<string, RequestActor> = {};
  let customerId = '';
  let storageRoot = '';
  let seq = 0;
  const previousRoot = process.env.STORAGE_ROOT;

  type Line = [string, number, string];
  const BOM: Line[] = [[code(1), 60, 'kg'], [code(2), 23, 'kg'], [code(3), 1, 'kg']];
  const file = (n: number, over: { lines?: Line[]; weight?: number; diameter?: number; size?: number } = {}) => {
    const { lines = BOM, weight = 84, diameter = 24.5, size = 16 } = over;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Cable Desc:', `Cu / XLPE / PVC 0.6/1 kV 4x${size} mm2 IEC 60502-1`], ['Cable Material Number  : ', no(n)], ['Total Cable Weight:', weight], ['Cable Diameter :', diameter], ['Component', 'Description', 'Quantity', 'Unit'], ...lines.map(([c, q, u]) => [c, `Material ${c}`, q, u])]), 'Sheet');
    return { fileName: `${no(n)} BOM.xlsx`, contentBase64: (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64') };
  };
  const heavier = { lines: [[code(1), 70, 'kg'], [code(2), 23, 'kg'], [code(3), 1, 'kg']] as Line[], weight: 94, diameter: 25.5 };

  async function quotation() {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, customerMasterId: customerId, inquiryGroupKey: number, currency: 'USD', createdBy: people.sales.name,
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessSource: 'CREATED_BY_SALES' }, attachments: { create: [{ fileName: 'request.txt', mimeType: 'text/plain', byteSize: 2, content: Buffer.from('4x') }] },
      },
    });
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.engineer);
    return row.id;
  }
  const readOne = async (id: string, f: ReturnType<typeof file>) => (await reviewCableFiles(id, { files: [f] }, people.engineer)).cables[0];
  const input = (c: ReviewCable, over: Record<string, unknown> = {}) => ({ ...c, useBom: 'FILE', lengthMeters: 1000, ...over });
  const add = (id: string, ...cables: unknown[]) => addReviewedCables(id, { cables }, people.engineer);
  /** Update this line, as the review showed it. */
  const onto = (c: ReviewCable, i = 0) => ({ updateLine: { lineId: c.onLines[i].lineId, stamp: c.onLines[i].stamp } });
  const lineRow = (lineId: string) => getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId }, include: { cableImportRow: true, cableVersion: true, attachments: { orderBy: { fileName: 'asc' } } } });
  const bomOfLine = async (lineId: string, n: number) => Object.fromEntries((await loadCableBom(no(n), lineId, new Date())).lines.map((l) => [l.materialCode, l.kgPerKm]));
  const saveDrums = (id: string, lineId: string, metres = 1000) => updateTechnicalOfficeLine(id, lineId, { drumSchedule: { rows: [{ drumCode: drum, noOfDrums: 1, cuttingLengthM: metres }], source: 'MANUAL' } }, people.engineer);
  const fingerprint = async (id: string) => technicalDrumFingerprint(await loadFingerprintLines(getPrisma()!, id));
  const tds = (lineId: string, kind: string, fileName: string) => getPrisma()!.commercialInquiryLineAttachment.create({ data: { inquiryLineId: lineId, kind, fileName, mimeType: 'application/pdf', byteSize: 4, content: Buffer.from('%PDF'), source: 'MANUAL_UPLOAD' } });
  /** The entries of one cable in the approval queue. */
  const waiting = async (n: number) => (await listCableImports(people.manager)).batches.flatMap((b) => b.rows).filter((r) => r.materialNumber === no(n) && r.status === 'PENDING_APPROVAL').length;
  /** A cable of the Cable Master, approved. */
  async function master(n: number) {
    const id = await quotation();
    const line = (await add(id, input(await readOne(id, file(n))))).added[0];
    const row = (await lineRow(line.lineId)).cableImportRow!;
    await decideCableImport(row.batchId, { decision: 'APPROVE' }, people.manager, { rematchInquiryIds: [], fingerprint: (await reviewCableImport(row.batchId, people.manager)).fingerprint });
  }

  before(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'rl-storage-'));
    process.env.STORAGE_ROOT = storageRoot;
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    const prisma = getPrisma()!;
    customerId = (await prisma.customer.create({ data: { code: `RLC-${stamp}`, name: `Owner ${stamp}` } })).id;
    await prisma.drumMaster.create({ data: { drumCode: drum, drumType: 'Wooden', flange: 1800, barrel: 1000, innerWidth: 1100, outerWidth: 1280, capacity: 4000, maxWeight: 6000, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', unitPrice: 260, priceCurrency: 'USD', sourceBatch: stamp } });
    await master(1);
  });

  after(async () => {
    await deleteTestInquiries(`INQ-${stamp}`);
    await getPrisma()!.drumMaster.deleteMany({ where: { drumCode: drum } });
    if (previousRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = previousRoot;
    await rm(storageRoot, { recursive: true, force: true });
    await disconnectPrisma();
  });

  it('the review shows the line and what differs; without a choice nothing is written; the update keeps the line and takes its drums off', async () => {
    const id = await quotation();
    const first = (await add(id, input(await readOne(id, file(10)), { tolerancePercent: 2 }))).added[0];
    await saveDrums(id, first.lineId);
    await getPrisma()!.commercialInquiryLine.update({ where: { id: first.lineId }, data: { notes: 'Keep it dry', materialCost: 10 } });
    await tds(first.lineId, 'TECHNICAL_OFFER', 'old TDS.pdf');
    await tds(first.lineId, 'COSTING_TECHNICAL_SHEET', 'sheet.pdf');
    const planned = await fingerprint(id);

    const back = await readOne(id, file(10, heavier));
    assert.deepEqual([back.onLines.length, back.updateLineId, back.ownOfLine], [1, first.lineId, 'UPLOADED']);
    assert.deepEqual([back.onLines[0].lineNumber, back.onLines[0].lengthMeters, back.onLines[0].tolerancePercent, back.onLines[0].tdsFileName, back.onLines[0].hasDrums], [1, 1000, 2, 'old TDS.pdf', true]);
    assert.deepEqual([back.difference!.changed, back.difference!.weight, back.difference!.diameter], [[{ code: code(1), uom: 'kg', from: 60, to: 70 }], { from: 84, to: 94 }, { from: 24.5, to: 25.5 }]);
    await assert.rejects(add(id, input(back)), /already on line 1\. Choose the line to update, or add it as a new line/);
    assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: id } }), 1, 'never doubled in silence');

    const done = await add(id, input(back, { ...onto(back), lengthMeters: 1200, tolerancePercent: 2 }));
    assert.deepEqual([done.added.length, done.updated.map((u) => [u.lineId, u.lineNumber, u.drumsToRedo, u.tdsRemoved, u.waits])], [0, [[first.lineId, 1, true, ['old TDS.pdf'], true]]]);
    const line = await lineRow(first.lineId);
    assert.deepEqual([Number(line.requestedLengthMeters), Number(line.cableTolerancePercent), line.notes, line.drumSchedule, line.cuttingLengthMeters, line.costingReadinessStatus], [1200, 2, 'Keep it dry', null, null, 'STALE']);
    assert.deepEqual(line.attachments.map((a) => a.fileName), ['sheet.pdf'], 'the other files of the line stay');
    assert.deepEqual(await bomOfLine(first.lineId, 10), { [code(1)]: 70, [code(2)]: 23, [code(3)]: 1 });
    const cable = await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: no(10) } });
    assert.deepEqual([Number(cable.weight), Number(cable.diameter), cable.approvalStatus], [94, 25.5, 'PENDING_TO_APPROVAL']);
    assert.notEqual(await fingerprint(id), planned, 'a container plan saved before reads as out of date');
    await assert.rejects(runQuotationFlowAction(id, { action: 'release' }, people.engineer), /Cutting & Drums/, 'Release asks for the drums again');
    assert.equal(await waiting(10), 1, 'one entry in the queue, the later one');
    const said = (await getPrisma()!.auditEvent.findMany({ where: { entityId: id, action: 'LINE_CHANGED' }, orderBy: { at: 'desc' } }))[0].message;
    assert.match(said ?? '', /Line 1 updated from the returned cable .*required length 1,000 m to 1,200 m; the cable design, with its size; Cutting & Drums to be done again \(they were 1 drum, 1,000 m\)\..*old TDS\.pdf/);

    // The manager's decision covers what is on the line now.
    const { batchId } = line.cableImportRow!;
    await decideCableImport(batchId, { decision: 'APPROVE' }, people.manager, { rematchInquiryIds: [], fingerprint: (await reviewCableImport(batchId, people.manager)).fingerprint });
    assert.equal((await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: no(10) } })).approvalStatus, 'APPROVED');
    assert.deepEqual([(await bomOfLine(first.lineId, 10))[code(1)], (await getTechnicalOfficeQuotation(id, people.engineer)).lines[0].masterState], [70, null]);
  });

  it('a line that changed after the review is refused with a reload message, and nothing of the whole list is written', async () => {
    const id = await quotation();
    const line = (await add(id, input(await readOne(id, file(1))))).added[0];
    const seen = (await reviewCableNumbers(id, { numbers: no(1) }, people.engineer)).cables[0];
    const other = await readOne(id, file(11));
    await updateTechnicalOfficeLine(id, line.lineId, { requestedLengthMeters: 700 }, people.engineer);
    await assert.rejects(add(id, input(other), input(seen, { ...onto(seen), useBom: 'MASTER', lengthMeters: 1500 })), /Line 1 changed after you looked\. Nothing was saved\. Read it again/);
    assert.deepEqual([Number((await lineRow(line.lineId)).requestedLengthMeters), await getPrisma()!.cableMaster.count({ where: { materialNumber: no(11) } })], [700, 0]);
    // Two updates of the same review: the first wins, the second reads again.
    const again = (await reviewCableNumbers(id, { numbers: no(1) }, people.engineer)).cables[0];
    const both = await Promise.allSettled([1500, 1600].map((lengthMeters) => add(id, input(again, { ...onto(again), useBom: 'MASTER', lengthMeters }))));
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.match(String((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason), /changed after you looked/);
  });

  it('the line is on another quotation or has another cable: refused', async () => {
    const [a, b] = [await quotation(), await quotation()];
    await add(a, input(await readOne(a, file(1))));
    const seen = (await reviewCableNumbers(a, { numbers: no(1) }, people.engineer)).cables[0];
    const free = (await reviewCableNumbers(b, { numbers: no(1) }, people.engineer)).cables[0];
    assert.deepEqual(free.onLines, []);
    await assert.rejects(add(b, input(free, { ...onto(seen), useBom: 'MASTER' })), /changed after you looked/);
  });

  it('two lines with the same number: none is chosen for the engineer, and only the chosen one changes', async () => {
    const id = await quotation();
    const one = (await add(id, input(await readOne(id, file(1)), { lengthMeters: 300 }))).added[0];
    const seen = (await reviewCableNumbers(id, { numbers: no(1) }, people.engineer)).cables[0];
    const two = (await add(id, input(seen, { addAsNew: true, useBom: 'MASTER', lengthMeters: 400 }))).added[0];
    assert.equal(two.lineNumber, 2);
    await saveDrums(id, one.lineId, 300);
    const c = await readOne(id, file(1, heavier));
    assert.deepEqual([c.onLines.map((l) => l.lineNumber), c.updateLineId, c.state], [[1, 2], null, 'IN_MASTER_DIFFERS']);
    await assert.rejects(add(id, input(c)), /already on line 1 and line 2/);
    const done = await add(id, input(c, { ...onto(c, 1), lengthMeters: 400 }));
    assert.deepEqual(done.updated.map((u) => u.lineNumber), [2]);
    assert.deepEqual([(await bomOfLine(one.lineId, 1))[code(1)], (await bomOfLine(two.lineId, 1))[code(1)], (await lineRow(two.lineId)).cableVersion!.status], [60, 70, 'PROPOSED']);
    assert.notEqual((await lineRow(one.lineId)).drumSchedule, null, 'the other line keeps its drums');
    assert.equal(Number((await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: no(1) } })).weight), 84, 'the master is not touched');
    // The same line again with the master's design: the proposed one leaves the queue.
    const back = (await reviewCableNumbers(id, { numbers: no(1) }, people.engineer)).cables[0];
    assert.deepEqual(back.onLines[1].fromMaster!.weight, { from: 94, to: 84 });
    await add(id, input(back, { ...onto(back, 1), useBom: 'MASTER', lengthMeters: 400 }));
    assert.deepEqual([(await bomOfLine(two.lineId, 1))[code(1)], await waiting(1)], [60, 0]);
  });

  it('only the tolerance changes: the drums stay and take it; the same file again changes nothing', async () => {
    const id = await quotation();
    const line = (await add(id, input(await readOne(id, file(1))))).added[0];
    await saveDrums(id, line.lineId);
    const seen = async () => (await reviewCableNumbers(id, { numbers: no(1) }, people.engineer)).cables[0];
    const a = await seen();
    const changed = await add(id, input(a, { ...onto(a), useBom: 'MASTER', tolerancePercent: 3 }));
    assert.deepEqual([changed.updated[0].drumsToRedo, changed.updated[0].changes], [false, ['tolerance ±3 %']]);
    assert.match(JSON.stringify((await lineRow(line.lineId)).drumSchedule), new RegExp(drum));
    const b = await seen();
    const same = await add(id, input(b, { ...onto(b), useBom: 'MASTER', tolerancePercent: 3 }));
    assert.deepEqual([same.updated[0].changes, same.updated[0].waits], [[], false]);
    const c = await seen();
    const longer = await add(id, input(c, { ...onto(c), useBom: 'MASTER', tolerancePercent: 3, lengthMeters: 1100 }));
    assert.deepEqual([longer.updated[0].drumsToRedo, (await lineRow(line.lineId)).drumSchedule, Number((await lineRow(line.lineId)).requestedQuantity)], [true, null, 1], 'another length: to be done again');
  });

  it('returned by the manager, corrected and uploaded again: it waits again on the same line, once', async () => {
    const id = await quotation();
    const line = (await add(id, input(await readOne(id, file(12))))).added[0];
    const first = (await lineRow(line.lineId)).cableImportRow!;
    await decideCableImport(first.batchId, { decision: 'REJECT', reason: 'The sheath is wrong.' }, people.manager, { rematchInquiryIds: [] });
    assert.equal(await waiting(12), 0);
    const c = await readOne(id, file(12, heavier));
    assert.deepEqual([c.updateLineId, c.ownOfLine], [line.lineId, 'UPLOADED']);
    await add(id, input(c, onto(c)));
    const now = await lineRow(line.lineId);
    assert.deepEqual([await waiting(12), now.cableImportRow!.id !== first.id, (await getTechnicalOfficeQuotation(id, people.engineer)).lines[0].masterState?.state], [1, true, 'NOT_IN_MASTER']);
    assert.deepEqual((await bomOfLine(line.lineId, 12))[code(1)], 70);
  });

  it('a cable built on its line takes the figures and BOM of its file there, and cannot be put on a second line', async () => {
    const id = await quotation();
    const prisma = getPrisma()!;
    const custom = await prisma.commercialInquiryLine.create({ data: { inquiryId: id, lineNumber: 1, materialNumber: null, cableDescription: 'Special 4x16 mm2', requestedLengthMeters: 1000 } });
    await prisma.rawMaterial.updateMany({ where: { code: { in: [code(1), code(2)] } }, data: { status: 'ACTIVE' } });
    await buildQuotationLineCable(id, custom.id, { materialNumber: no(13), description: 'Special 4x16 mm2', outerDiameterMm: 20, weightKgKm: 80, attributes: { conductor: 'Copper', cores: '4', conductorSize: '16', insulation: 'XLPE', sheath: 'PVC' }, bomLines: [{ rawMaterialCode: code(1), consumption: 55, uom: 'kg', stage: 'CONDUCTOR' }] }, people.engineer);
    const c = await readOne(id, file(13, heavier));
    assert.deepEqual([c.ownOfLine, c.updateLineId], ['BUILT', custom.id]);
    await assert.rejects(add(id, input(c, { addAsNew: true })), /was built on line 1 .*Update line 1/);
    const done = await add(id, input(c, onto(c)));
    assert.equal(done.updated[0].lineId, custom.id);
    assert.deepEqual(await bomOfLine(custom.id, 13), { [code(1)]: 70, [code(2)]: 23, [code(3)]: 1 });
    const queue = await listCableImports(people.manager);
    const mine = queue.quotationCables!.filter((q) => q.materialNumber === no(13));
    assert.deepEqual([mine.length, mine[0].weightKgKm, mine[0].bomLines.length, await waiting(13)], [1, 94, 3, 0], 'still one entry, with the new design');
  });

  it('a line with no material number is named in the review, so the engineer knows the upload adds beside it', async () => {
    const id = await quotation();
    await getPrisma()!.commercialInquiryLine.create({ data: { inquiryId: id, lineNumber: 1, materialNumber: null, cableDescription: 'Special 4x16 mm2', requestedLengthMeters: 1000 } });
    const review = await reviewCableNumbers(id, { numbers: no(1) }, people.engineer);
    assert.deepEqual(review.linesWithoutCable, [{ lineNumber: 1, description: 'Special 4x16 mm2' }]);
  });

  it('an item of an attached list whose cable is on a line: the line takes its length or a new line is added; Accept all never doubles it', async () => {
    const prisma = getPrisma()!;
    const id = await quotation();
    const line = (await add(id, input(await readOne(id, file(1))))).added[0];
    await saveDrums(id, line.lineId);
    const list = await prisma.commercialInquiryAttachment.create({ data: { inquiryId: id, fileName: 'drums.xlsx', mimeType: 'application/octet-stream', byteSize: 1, content: Buffer.from('x'), visibility: 'INTERNAL', uploadedByDepartment: 'TECHNICAL_OFFICE' } });
    const candidate = { source: 'CABLE_MASTER', id: no(1), materialNumber: no(1), description: 'x', reference: no(1), exactMaterialNumber: true, matchPercent: 100, parameterScore: 100, textSimilarity: 100, exact: true, coreMatch: true, matched: [], differences: [], unknown: [], materialNumberConflict: false };
    const item = (itemNo: number, quantity: number) => prisma.cableItemProposal.create({ data: { inquiryId: id, attachmentId: list.id, itemNo, itemText: `${no(1)} Cu XLPE PVC 0.6/1 kV 4x16 mm2`, materialNumber: no(1), quantity, uom: 'M', params: {}, candidates: [candidate] } });
    const [p1, p2] = [await item(1, 1500), await item(2, 600)];
    const seen = await listItemProposals(id, people.engineer);
    assert.deepEqual([seen.itemLists.find((l) => l.id === list.id)!.addedBy, seen.onLines[no(1)].map((l) => l.lineNumber)], ['TECHNICAL_OFFICE', [1]]);
    const all = await acceptExactItemProposals(id, people.engineer);
    assert.equal(all.accepted, 0);
    assert.match(all.skipped.map((s) => s.reason).join(), /already on line 1/);
    const use = { source: 'CABLE_MASTER', id: no(1) };
    await assert.rejects(bindItemProposal(id, p1.id, use, people.engineer), /already on line 1/);
    const chosen = { lineId: line.lineId, stamp: seen.onLines[no(1)][0].stamp };
    await bindItemProposal(id, p1.id, { ...use, updateLine: chosen }, people.engineer);
    const now = await lineRow(line.lineId);
    assert.deepEqual([Number(now.requestedLengthMeters), now.drumSchedule, (await prisma.cableItemProposal.findUniqueOrThrow({ where: { id: p1.id } })).boundLineId], [1500, null, line.lineId]);
    await assert.rejects(bindItemProposal(id, p2.id, { ...use, updateLine: chosen }, people.engineer), /changed after you looked/);
    assert.equal((await prisma.cableItemProposal.findUniqueOrThrow({ where: { id: p2.id } })).status, 'OPEN', 'the item is not taken by a refusal');
    await bindItemProposal(id, p2.id, { ...use, addAsNew: true }, people.engineer);
    assert.deepEqual((await prisma.commercialInquiryLine.findMany({ where: { inquiryId: id }, orderBy: { lineNumber: 'asc' } })).map((l) => Number(l.requestedLengthMeters)), [1500, 600]);
  });
});
