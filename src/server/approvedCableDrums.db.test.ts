import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction } from './quotationFlowService';
import { getTechnicalOfficeQuotation, recalculateTechnicalOfficeLine, recalculateTechnicalOfficeQuotation, suggestTechnicalOfficeDrums, updateTechnicalOfficeLine } from './quotationFlowTechnicalRepository';
import { autoOptimizeInquiryLineDrumSchedule } from './commercialRepository';
import { decideCableImport, reviewCableImport, uploadCableImport } from './cableLibrary/cableImportService';
import { IMPORT_CABLE_COLUMNS } from '../domain/cableLibrary/cableImport';
import { IMPORT_CABLE_DRUM_COLUMNS, IMPORT_DRUM_COLUMNS } from '../domain/cableLibrary/importDrumSheets';
import { createV2QuotationDraft, persistV2QuotationPricing } from './v2QuotationRepository';
import { setTechnicalLinePacking } from './packing/linePackingService';
import { createPackingOption } from './packing/packingMasterService';
import type { RequestActor } from './auth';
import {
  cleanupCostableMasters, deleteSalesTeams, deleteTestInquiries, joinSalesTeam, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters,
} from './costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-14.6 against a real database: a cable's approved default drum is a suggestion on the Technical Office's Cutting and Drums only.
 * A customer's own (VIP) drums are chosen as before, and a released quotation keeps its saved drum figures.
 */
describe('R13-14.6 the approved drum on a quotation', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `AD${Date.now().toString(36)}`.toUpperCase();
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  const extraCables: string[] = [];
  let seq = 0;

  /** A costable cable of its own, so that a drum list given to it touches no other test. */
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

  /** Uploads a workbook with these drum sheets and approves it, as two people of the Technical Office. */
  async function importDrums(sheets: { drums?: Array<Array<string | number | null>>; lists?: Array<Array<string | number | null>> }) {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_COLUMNS]]), 'Cables');
    if (sheets.drums) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_DRUM_COLUMNS], ...sheets.drums]), 'Drums');
    if (sheets.lists) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_DRUM_COLUMNS], ...sheets.lists]), 'Cable drums');
    const contentBase64 = (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
    const { batchId } = await uploadCableImport({ fileName: `list-${stamp}-${(seq += 1)}.xlsx`, contentBase64 }, people.engineer);
    const seen = await reviewCableImport(batchId, people.manager);
    await decideCableImport(batchId, { decision: 'APPROVE' }, people.manager, { fingerprint: seen.fingerprint, rematchInquiryIds: [] });
  }
  const approveList = (material: string, drumCode: string, lengthM: number) => importDrums({ lists: [[material, drumCode, lengthM, null]] });

  /** A Sales quotation the engineer holds, with one cable line per material and nothing entered about drums. */
  const atTechnicalOffice = (name: string, materials: string[], requiredM = 1000) =>
    quotationWithCosting(stamp, name, materials.map((materialNumber) => ({ materialNumber, drums: null })), { sales: people.sales, engineer: people.engineer }, { stopBeforeRelease: true }).then(async (made) => {
      await getPrisma()!.commercialInquiryLine.updateMany({ where: { inquiryId: made.inquiryId }, data: { requestedLengthMeters: requiredM } });
      return made;
    });
  const viewLines = async (inquiryId: string) => (await getTechnicalOfficeQuotation(inquiryId, people.engineer)).lines;
  const savedRows = async (lineId: string) => {
    const line = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId } });
    const schedule = line.drumSchedule as null | { source?: string; rows: Array<{ drumCode: string; noOfDrums: number; cuttingLengthM: number }> };
    return schedule ? { source: schedule.source, rows: schedule.rows.map((r) => [r.drumCode, r.noOfDrums, r.cuttingLengthM]) } : null;
  };

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await testPerson(stamp, 'tomgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.mgrLocal = await testPerson(stamp, 'mgrlocal', 'SALES_MANAGER');
    people.customer = { id: `cu-${stamp}`, name: 'Customer', userType: 'customer', customerId: `C-${stamp}`, roles: [] };
    await joinSalesTeam(stamp, people.mgrLocal, 'LOCAL');
    masters = await seedCostableMasters(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.packingOption.deleteMany({ where: { createdBy: people.manager.id } });
    await prisma.cableImportBatch.deleteMany({ where: { fileName: { contains: stamp } } });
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
  });

  it('nothing is suggested before approval; after it the view and Suggest offer the approved drum, another cable the best fit', async () => {
    const listed = await freshCable('SUG');
    const plain = await freshCable('PLAIN');
    const { inquiryId, lineIds } = await atTechnicalOffice('SUG', [listed, plain]);
    assert.deepEqual((await viewLines(inquiryId)).map((l) => l.approvedDrum), [null, null]);
    const before = await suggestTechnicalOfficeDrums(inquiryId, lineIds[0], {}, people.engineer);
    assert.equal(before.source, undefined);

    await approveList(listed, masters!.drums.small, 400);
    assert.deepEqual((await viewLines(inquiryId)).map((l) => l.approvedDrum), [{ drumCode: masters!.drums.small, lengthM: 400, capacity: { usableM: 450, reasons: [] } }, null]);
    const suggested = await suggestTechnicalOfficeDrums(inquiryId, lineIds[0], {}, people.engineer);
    assert.equal(suggested.source, 'APPROVED_CABLE_DRUMS');
    assert.deepEqual(suggested.rows.map((r) => [r.drumCode, r.noOfDrums, r.cuttingLengthM]), [[masters!.drums.small, 2, 400], [masters!.drums.small, 1, 200]]);
    assert.deepEqual((await suggestTechnicalOfficeDrums(inquiryId, lineIds[1], {}, people.engineer)).rows, before.rows);
    assert.equal(await savedRows(lineIds[0]), null, 'Suggest saves nothing');

    await getPrisma()!.drumMaster.update({ where: { drumCode: masters!.drums.small }, data: { status: 'INACTIVE' } });
    assert.equal((await viewLines(inquiryId))[0].approvedDrum, null, 'an inactive drum is not suggested');
    await getPrisma()!.drumMaster.update({ where: { drumCode: masters!.drums.small }, data: { status: 'ACTIVE' } });
  });

  it('Recalculate gives a cable with nothing entered its approved drum, keeps drums set by hand, and the engineer changes it freely', async () => {
    const listed = await freshCable('REC');
    const plain = await freshCable('RECP');
    await approveList(listed, masters!.drums.small, 400);
    const { inquiryId, lineIds } = await atTechnicalOffice('REC', [listed, listed, plain]);
    const byHand = { drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 };
    await updateTechnicalOfficeLine(inquiryId, lineIds[1], { drumSchedule: { rows: [byHand], source: 'MANUAL' } }, people.engineer);

    const { results } = await recalculateTechnicalOfficeQuotation(inquiryId, people.engineer);
    assert.deepEqual(results.map((r) => r.status), ['UPDATED', 'KEPT', 'UPDATED']);
    assert.match(results[0].message, /from the cable's approved drums/);
    assert.deepEqual(await savedRows(lineIds[0]), { source: 'AUTO', rows: [[masters!.drums.small, 2, 400], [masters!.drums.small, 1, 200]] });
    assert.deepEqual((await savedRows(lineIds[1]))!.rows, [[masters!.drums.large, 1, 1000]]);
    assert.doesNotMatch(results[2].message, /approved drums/);

    await updateTechnicalOfficeLine(inquiryId, lineIds[0], { drumSchedule: { rows: [byHand], source: 'MANUAL' } }, people.engineer);
    assert.deepEqual((await savedRows(lineIds[0]))!.rows, [[masters!.drums.large, 1, 1000]]);
    await assert.rejects(recalculateTechnicalOfficeLine(inquiryId, lineIds[0], { totalLengthM: 1000 }, people.engineer), /manual drum plan/);
    assert.deepEqual((await savedRows(lineIds[0]))!.rows, [[masters!.drums.large, 1, 1000]]);
  });

  /* The approved drum is used only when the capacity rule says it holds the length with the line's tolerance. */

  const words = (length: number, required: number) => new RegExp(`Approved drum ${masters!.drums.small} cannot hold ${length} m: Maximum usable length is 450 m, while the required maximum length is ${required} m`);
  const activityOf = async (inquiryId: string) => (await getPrisma()!.auditEvent.findMany({ where: { entity: 'QuotationTechnical', entityId: inquiryId, action: 'DRUMS_RECALCULATED' }, orderBy: { at: 'asc' } })).map((a) => a.message ?? '');

  it('Suggest takes the best fit, with the rule\'s words, when the approved drum cannot hold the length; a shorter one still gets it', async () => {
    const listed = await freshCable('BIG');
    const plain = await freshCable('BIGP');
    await approveList(listed, masters!.drums.small, 600);
    const { inquiryId, lineIds } = await atTechnicalOffice('BIG', [listed, plain]);
    const suggest = (line: number, body: Record<string, unknown> = {}) => suggestTechnicalOfficeDrums(inquiryId, lineIds[line], body, people.engineer);
    const best = await suggest(1);
    const over = await suggest(0);
    assert.equal(over.source, undefined);
    assert.deepEqual(over.rows, best.rows);
    assert.match(over.warnings[0], words(600, 606));
    const short = await suggest(0, { totalLengthM: 400 });
    assert.deepEqual([short.source, short.rows.map((r) => [r.drumCode, r.noOfDrums, r.cuttingLengthM])], ['APPROVED_CABLE_DRUMS', [[masters!.drums.small, 1, 400]]]);
    // The tolerance counts: 448 m fits with none on top, and not with 1 %.
    assert.match((await suggest(0, { totalLengthM: 448 })).warnings[0], words(448, 452));
    assert.equal((await suggest(0, { totalLengthM: 448, cableTolerancePercent: 0 })).source, 'APPROVED_CABLE_DRUMS');
    assert.equal(await savedRows(lineIds[0]), null);
  });

  it('Recalculate, of one cable and of the whole quotation, saves the best fit when the approved drum cannot hold the length, and says why', async () => {
    const listed = await freshCable('OVR');
    const plain = await freshCable('OVRP');
    await approveList(listed, masters!.drums.small, 600);
    const { inquiryId, lineIds } = await atTechnicalOffice('OVR', [listed, listed, plain]);

    await recalculateTechnicalOfficeLine(inquiryId, lineIds[0], { totalLengthM: 1000 }, people.engineer);
    await recalculateTechnicalOfficeLine(inquiryId, lineIds[2], { totalLengthM: 1000 }, people.engineer);
    const bestFit = await savedRows(lineIds[2]);
    assert.deepEqual(await savedRows(lineIds[0]), bestFit);
    assert.ok(bestFit!.rows.every(([code, , length]) => !(code === masters!.drums.small && Number(length) > 450)));
    assert.match((await activityOf(inquiryId))[0], words(600, 606));
    assert.doesNotMatch((await activityOf(inquiryId))[1], /Approved drum/);

    const { results } = await recalculateTechnicalOfficeQuotation(inquiryId, people.engineer);
    assert.deepEqual(results.map((r) => r.status), ['UPDATED', 'UPDATED', 'UPDATED']);
    assert.match(results[1].message, words(600, 606));
    assert.doesNotMatch(results[2].message, /Approved drum/);
    assert.deepEqual(await savedRows(lineIds[1]), bestFit);
  });

  it('a customer own (Eland / VIP) inquiry chooses its drums as before: the approved list changes nothing there', async () => {
    const listed = await freshCable('VIP');
    const control = await freshCable('VIPC');
    await approveList(listed, masters!.drums.small, 137);
    const number = `INQ-${stamp}-VIP`;
    const inquiry = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number, inquiryGroupKey: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, currency: 'USD', createdBy: 'Customer',
        commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' },
        lines: { create: [listed, control].map((materialNumber, i) => ({ lineNumber: i + 1, materialNumber, cableDescription: 'VIP line', requestedLengthMeters: 1200 })) },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    for (const line of inquiry.lines) await autoOptimizeInquiryLineDrumSchedule(inquiry.id, line.id, { totalLengthM: 1200 }, people.customer);
    const [ofListed, ofControl] = [await savedRows(inquiry.lines[0].id), await savedRows(inquiry.lines[1].id)];
    assert.deepEqual(ofListed, ofControl);
    assert.ok(ofListed!.rows.every(([, , length]) => length !== 137));
    assert.deepEqual((await viewLines(inquiry.id)).map((l) => l.approvedDrum), [null, null]);
    await assert.rejects(suggestTechnicalOfficeDrums(inquiry.id, inquiry.lines[0].id, {}, people.customer), /Customers cannot|Only the Technical Office/);
  });

  it('while Packing is on, a drum the cable\'s packing rules do not allow is not suggested', async () => {
    const cable = await freshCable('PACK');
    await approveList(cable, masters!.drums.small, 400);
    await createPackingOption({ packingKind: 'DRUM', drumCode: masters!.drums.large, sizeLabel: '4x70' }, people.manager);
    const { inquiryId, lineIds } = await atTechnicalOffice('PACK', [cable]);
    const suggested = async () => (await viewLines(inquiryId))[0].approvedDrum?.drumCode ?? null;
    assert.equal(await suggested(), masters!.drums.small);
    await setTechnicalLinePacking(inquiryId, lineIds[0], { enabled: true }, people.engineer);
    assert.equal(await suggested(), null);
    await setTechnicalLinePacking(inquiryId, lineIds[0], { enabled: false }, people.engineer);
    assert.equal(await suggested(), masters!.drums.small);
  });

  it('a released quotation keeps its saved drum figures when its drum and its cable\'s list are changed by an import', async () => {
    const prisma = getPrisma()!;
    const cable = await freshCable('REL');
    const drumCode = masters!.drums.large;
    const made = await quotationWithCosting(stamp, 'REL', [{ materialNumber: cable, drums: [{ drumCode, noOfDrums: 2, cuttingLengthM: 600 }] }], { sales: people.sales, engineer: people.engineer }, { engineerSavesDrums: true });
    await runQuotationFlowAction(made.inquiryId, { action: 'costing_complete' }, people.costing);
    await createV2QuotationDraft(made.inquiryId, people.sales, {});
    await persistV2QuotationPricing(made.inquiryId, people.sales, {});
    const figures = async () => ({
      line: await prisma.commercialInquiryLine.findMany({ where: { inquiryId: made.inquiryId }, select: { drumSchedule: true, drumType: true, requestedLengthMeters: true, requestedQuantity: true, cableTolerancePercent: true, updatedAt: true } }),
      plans: await prisma.v2DrumPlanLine.findMany({ where: { drumPlan: { inquiryLineId: { in: made.lineIds } } }, orderBy: [{ drumPlanId: 'asc' }, { lineNo: 'asc' }] }),
      quotation: await prisma.commercialQuotation.findMany({ where: { inquiryId: made.inquiryId }, include: { lines: { orderBy: { lineNumber: 'asc' } } } }),
      costing: await prisma.costingRun.findMany({ where: { materialNumber: cable }, orderBy: { id: 'asc' } }),
    });
    const kept = await figures();
    assert.ok(kept.plans.length > 0 && kept.quotation.length > 0 && kept.costing.length > 0, 'there are saved figures to keep');

    await importDrums({
      drums: [[drumCode, 2200, 1100, 1200, 1400, 5000, 60, 4000, 400, 'Changed by import', null, null, null]],
      lists: [[cable, masters!.drums.small, 250, null]],
    });
    assert.equal(Number((await prisma.drumMaster.findUniqueOrThrow({ where: { drumCode } })).flange), 2200);
    assert.deepEqual(await figures(), kept);
    assert.deepEqual((await savedRows(made.lineIds[0]))!.rows, [[drumCode, 2, 600]]);
  });
});
