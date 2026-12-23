// R13-9: what the "cable matching and import" click-through needs (an _e2e database only), made through the same server actions the
// screens use. Cable Master cables (approved ones, and one waiting for approval); one Local Sales quotation of sales.local.1 with a cable
// and an Excel ITEM LIST attached by Sales (so the proposals job runs), sent to the Technical Office and taken by to.local.1; and two
// import workbooks as base64 (a good one: one new cable and a change to an existing cable, with a BOM for that cable that has a same, a
// changed, a removed and an added line against the BOM it has now; and one missing the Armour column).
// R13-14.6: a third workbook with drums only ("Drums": one new drum and one changed; "Cable drums": the list of a cable of its own), and a
// second Sales quotation with that cable and nothing entered about drums, taken by to.local.1.
// Prints a JSON line: { id, number, materials, goodFile, badFile, drumsFile, drumQuotationId, drums }. App: E2E_APP_ROOT.
import * as XLSX from 'xlsx';
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const { runQuotationFlowAction } = await appImport('src/server/quotationFlowService.ts');
const { addInquiryAttachment } = await appImport('src/server/commercialRepository.ts');
const { pendingProposalJobs, proposeForAttachment } = await appImport('src/server/cableLibrary/cableProposalService.ts');
const { IMPORT_CABLE_COLUMNS, IMPORT_BOM_COLUMNS } = await appImport('src/domain/cableLibrary/cableImport.ts');
const { IMPORT_DRUM_COLUMNS, IMPORT_CABLE_DRUM_COLUMNS } = await appImport('src/domain/cableLibrary/importDrumSheets.ts');
const prisma = getPrisma();
if (!prisma) throw new Error('DATABASE_URL is required');

async function actorOf(username: string) {
  const user = await prisma.userAccount.findFirstOrThrow({ where: { username }, include: { roles: { include: { role: true } } } });
  return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: user.roles.map((r: { role: { code: string } }) => r.role.code) };
}

const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const M = { a: 'E2E9-A', b: 'E2E9-B', c: 'E2E9-C', pend: 'E2E9-PEND', imp: `E2E9-IMP-${stamp}` };
const base = { conductor: 'Copper', voltage: '0.6/1 kV', insulation: 'XLPE', armour: 'SWA', diameter: 50, weight: 9000, status: 'ACTIVE', visibilityScope: 'GLOBAL', uom: 'M', sourceBatch: 'E2E', family: 'Power' } as const;
const cables = [
  { materialNumber: M.a, description: 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X240 mm2 IEC 60502-1', cores: '4', conductorSize: '240', sheath: 'PVC', approvalStatus: 'APPROVED' },
  { materialNumber: M.b, description: 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X95 mm2 IEC 60502-1', cores: '4', conductorSize: '95', sheath: 'PVC', approvalStatus: 'APPROVED' },
  { materialNumber: M.c, description: 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X240 mm2 IEC 60502-1', cores: '4', conductorSize: '240', sheath: 'LSHF', approvalStatus: 'APPROVED' },
  { materialNumber: M.pend, description: 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X240 mm2 waiting for approval', cores: '4', conductorSize: '240', sheath: 'PVC', approvalStatus: 'PENDING_TO_APPROVAL' },
];
for (const c of cables) {
  await prisma.cableMaster.upsert({ where: { materialNumber: c.materialNumber }, update: {}, create: { ...base, ...c, itemCode: `IC-${c.materialNumber}`, customerCode: `CC-${c.materialNumber}` } });
}

// The BOM cable E2E9-C has now: the good workbook keeps the first line, changes the second, drops the third and adds a fourth.
const RM = [1, 2, 3, 4].map((n) => `E2E9-RM${n}`);
for (const [i, code] of RM.entries()) await prisma.rawMaterial.upsert({ where: { code }, update: {}, create: { code, description: `E2E9 raw material ${i + 1}`, uom: 'kg' } });
await prisma.cableBomLine.createMany({
  data: [[RM[0], 2000, 'CONDUCTOR'], [RM[1], 300, 'INSULATION'], [RM[2], 90, 'ARMOUR']].map(([rawMaterialCode, consumption, processStage]) => ({ cableMaterialNumber: M.c, rawMaterialCode: String(rawMaterialCode), consumption: Number(consumption), uom: 'kg', processStage: String(processStage), bomVersion: 1 })),
  skipDuplicates: true,
});

const rep = await actorOf('sales.local.1');
const engineer = await actorOf('to.local.1');
const customer = await prisma.customer.findFirstOrThrow({ where: { code: 'C-TEST-STD' } });
const number = `E2E-MATCH-${stamp}`;
const inquiry = await prisma.commercialInquiry.create({
  data: {
    inquiryNumber: number, inquiryGroupKey: number, customerId: customer.id, customerName: customer.name, customerMasterId: customer.id, projectName: `E2E matching ${stamp}`, status: 'DRAFT', marketRegion: 'LOCAL',
    salesAssigneeUserId: rep.id, createdBy: rep.name, currency: 'USD', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' },
    lines: { create: [{ lineNumber: 1, materialNumber: 'E2E-NYY-4X50', cableDescription: 'E2E existing line', requestedLengthMeters: 300, requestedQuantity: 1, cableTolerancePercent: 1, status: 'CABLE_VALIDATED' }] },
  },
});

// The item list Sales attaches (while the quotation is still with Sales): the job reads it and stores the proposals.
const list = XLSX.utils.aoa_to_sheet([
  ['Item', 'Material No.', 'Description', 'Qty', 'Unit'],
  ['1', M.a, '4x240 Cu XLPE SWA PVC 0.6/1kV', '1', 'km'],
  ['2', '', '4x95 Cu XLPE SWA PVC 0.6/1kV', '2', 'km'],
  ['3', M.a, '4x95 Cu XLPE SWA PVC 0.6/1kV', '1', 'km'],
  ['4', '', '4x240 Cu XLPE SWA LSHF 0.6/1kV', '', ''],
]);
const listBook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(listBook, list, 'Items');
const attached = await addInquiryAttachment(inquiry.id, { fileName: `item-list-${stamp}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', contentBase64: (XLSX.write(listBook, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64') }, rep);
await Promise.allSettled([...pendingProposalJobs]);
// The job normally runs by itself after the upload; running it here again is harmless (it is idempotent) and makes the seed certain.
await proposeForAttachment(inquiry.id, attached.id, rep);
await runQuotationFlowAction(inquiry.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, rep);
await runQuotationFlowAction(inquiry.id, { action: 'take' }, engineer);

// The import workbooks.
const row = (mat: string, over: Record<string, string> = {}) => {
  const v: Record<string, string> = { 'Material No.': mat, 'C2 No.': `C2-${mat}`, Designation: `Cu / XLPE / SWA / PVC 0.6/1 kV 4X16 mm2 ${mat}`, Family: 'Power', Voltage: '0.6/1', Conductor: 'Cu', 'Size mm2': '16', Cores: '4', Insulation: 'XLPE', Screen: '', Armour: 'SWA', Sheath: 'PVC', 'Outer Diameter mm': '24', 'Weight kg/km': '1200', Standard: 'IEC 60502-1', ...over };
  return IMPORT_CABLE_COLUMNS.map((c: string) => v[c] ?? '');
};
const book = (cableRows: string[][], drop: string[] = [], bom: Array<Array<string | number>> = []) => {
  const cols = IMPORT_CABLE_COLUMNS.filter((c: string) => !drop.includes(c));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cols, ...cableRows.map((r) => cols.map((c: string) => r[IMPORT_CABLE_COLUMNS.indexOf(c)]))]), 'Cables');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_BOM_COLUMNS], ...bom]), 'BOM');
  return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
};
const goodFile = book([row(M.imp), row(M.c, { Designation: `Changed designation ${stamp}`, Sheath: 'HDPE' })], [], [[M.c, RM[0], 2000, 'kg', 'CONDUCTOR'], [M.c, RM[1], 320, 'kg', 'INSULATION'], [M.c, RM[3], 45, 'kg', 'SHEATH']]);
const ownFile = book([row(`E2E9-OWN-${stamp}`)]);
const badFile = book([row(`E2E9-BAD-${stamp}`)], ['Armour']);

// R13-14.6: the drums workbook, and the quotation that shows the suggestion.
const drums = { kept: 'E2E9-DR-KEPT', added: `E2E9-DR-${stamp}`, material: `E2E9-DRM-${stamp}` };
const keptDrum = { description: 'E2E9 drum', flange: 2000, barrel: 1000, innerWidth: 1200, outerWidth: 1400, capacity: 5000, maxWeight: 5000, clearanceMm: 50, emptyDrumNetWeightKg: 400, status: 'ACTIVE', sourceBatch: 'E2E' } as const;
await prisma.drumMaster.upsert({ where: { drumCode: drums.kept }, update: keptDrum, create: { drumCode: drums.kept, ...keptDrum } });
await prisma.cableMaster.create({ data: { ...base, materialNumber: drums.material, description: `Cu / XLPE / SWA / PVC 0.6/1 kV 4X120 mm2 ${drums.material}`, cores: '4', conductorSize: '120', sheath: 'PVC', approvalStatus: 'APPROVED', itemCode: `IC-${drums.material}`, customerCode: `CC-${drums.material}` } });
const drumRow = (values: Record<string, string | number>) => IMPORT_DRUM_COLUMNS.map((c: string) => values[c] ?? null);
const drumBook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(drumBook, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_COLUMNS]]), 'Cables');
XLSX.utils.book_append_sheet(drumBook, XLSX.utils.aoa_to_sheet([[...IMPORT_DRUM_COLUMNS],
  drumRow({ 'Drum Code': drums.added, Flange: 1800, Barrel: 900, 'Inner Width': 1100, 'Outer Width': 1280, Capacity: 4000 }),
  drumRow({ 'Drum Code': drums.kept, Flange: 2100 }),
]), 'Drums');
XLSX.utils.book_append_sheet(drumBook, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_DRUM_COLUMNS], [drums.material, drums.kept, 200, 'Yes'], [drums.material, drums.added, 100, null]]), 'Cable drums');
const drumsFile = (XLSX.write(drumBook, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
const drumNumber = `E2E-DRUMS-${stamp}`;
const drumQuotation = await prisma.commercialInquiry.create({
  data: {
    inquiryNumber: drumNumber, inquiryGroupKey: drumNumber, customerId: customer.id, customerName: customer.name, customerMasterId: customer.id, projectName: `E2E drums ${stamp}`, status: 'DRAFT', marketRegion: 'LOCAL',
    salesAssigneeUserId: rep.id, createdBy: rep.name, currency: 'USD', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' },
    lines: { create: [{ lineNumber: 1, materialNumber: drums.material, cableDescription: 'E2E drum suggestion line', requestedLengthMeters: 500, requestedQuantity: 1, cableTolerancePercent: 1, status: 'CABLE_VALIDATED' }] },
  },
});
await runQuotationFlowAction(drumQuotation.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, rep);
await runQuotationFlowAction(drumQuotation.id, { action: 'take' }, engineer);
console.log(JSON.stringify({ id: inquiry.id, number, materials: M, goodFile, ownFile, badFile, stamp, drums, drumsFile, drumQuotationId: drumQuotation.id }));
await disconnectPrisma();
