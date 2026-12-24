// R13-14.3: what the "approved TDS on a quotation" click-through needs (an _e2e database only), made through the same server actions the
// screens use. Modes:
//   (none)                a new cable (a copy of E2E-NYY-4X50 with its BOM, so it can be costed) gets its TDS by a real cable import
//                         (uploaded by to.local.2, approved by to.aya); a Local Sales quotation of sales.local.1 with that cable and
//                         E2E-N2XSY-1X240 (no approved TDS) is sent to the Technical Office, taken by to.local.1, drums saved.
//                         Prints { id, number, material, tds }.
//   newer <material>      a second TDS for the same cable is imported and approved. Prints { tds }.
//   costing <quotation>   costing.flow.1 finishes the costing. Prints { ok }.
//   lines <quotation>     prints { lines: [{ line, source, fileName }] } of the technical offer files.
// An error prints { error }. App: E2E_APP_ROOT.
import * as XLSX from 'xlsx';
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const { runQuotationFlowAction } = await appImport('src/server/quotationFlowService.ts');
const { updateTechnicalOfficeLine } = await appImport('src/server/quotationFlowTechnicalRepository.ts');
const { decideCableImport, uploadCableImport } = await appImport('src/server/cableLibrary/cableImportService.ts');
const { addImportTds } = await appImport('src/server/cableLibrary/cableImportTdsService.ts');
const { IMPORT_CABLE_COLUMNS, IMPORT_BOM_COLUMNS } = await appImport('src/domain/cableLibrary/cableImport.ts');
const prisma = getPrisma();
if (!prisma) throw new Error('DATABASE_URL is required');

async function actorOf(username: string) {
  const user = await prisma.userAccount.findFirstOrThrow({ where: { username }, include: { roles: { include: { role: true } } } });
  return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: user.roles.map((r: { role: { code: string } }) => r.role.code) };
}

async function approveTds(material: string): Promise<string> {
  const uploader = await actorOf('to.local.2');
  const manager = await actorOf('to.aya');
  const cable = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: material } });
  const stamp = Date.now().toString(36).slice(-6).toUpperCase();
  const row: Record<string, string> = {
    'Material No.': material, Designation: cable.description, Conductor: cable.conductor ?? '', 'Size mm2': cable.conductorSize ?? '', Cores: cable.cores ?? '',
    'Outer Diameter mm': String(cable.diameter ?? ''), 'Weight kg/km': String(cable.weight ?? ''),
  };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_COLUMNS], IMPORT_CABLE_COLUMNS.map((c: string) => row[c] ?? '')]), 'Cables');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[...IMPORT_BOM_COLUMNS]]), 'BOM');
  const contentBase64 = (XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  const { batchId } = await uploadCableImport({ fileName: `approved-tds-${stamp}.xlsx`, contentBase64 }, uploader);
  const fileName = `${material} TDS ${stamp}.pdf`;
  await addImportTds(batchId, { fileName, contentBase64: Buffer.from(`%PDF-1.4\n% ${fileName}\n%%EOF\n`).toString('base64') }, uploader);
  await decideCableImport(batchId, { decision: 'APPROVE' }, manager, { rematchInquiryIds: [] });
  await prisma.cableTds.findFirstOrThrow({ where: { cableMaterialNumber: material, fileName, status: 'CURRENT' } });
  return fileName;
}

async function seed() {
  const rep = await actorOf('sales.local.1');
  const engineer = await actorOf('to.local.1');
  const customer = await prisma.customer.findFirstOrThrow({ where: { code: 'C-TEST-STD' } });
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  const material = `E2E143-${stamp}`;
  const { id: _id, materialNumber: _m, createdAt: _c, updatedAt: _u, ...source } = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: 'E2E-NYY-4X50' } });
  await prisma.cableMaster.create({ data: { ...source, materialNumber: material, itemCode: material, customerCode: `CC-${material}` } });
  const bom = await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: 'E2E-NYY-4X50' } });
  await prisma.cableBomLine.createMany({ data: bom.map(({ id: _i, createdAt: _a, updatedAt: _b, ...line }: Record<string, unknown>) => ({ ...line, cableMaterialNumber: material })) });
  const tds = await approveTds(material);

  const number = `E2E-TDS-${stamp}`;
  const inquiry = await prisma.commercialInquiry.create({
    data: {
      inquiryNumber: number, inquiryGroupKey: number, customerId: customer.id, customerName: customer.name, projectName: `E2E approved TDS ${stamp}`, status: 'DRAFT', marketRegion: 'LOCAL',
      salesAssigneeUserId: rep.id, createdBy: rep.name, currency: 'USD', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' },
      lines: { create: [material, 'E2E-N2XSY-1X240'].map((materialNumber, i) => ({ lineNumber: i + 1, materialNumber, cableDescription: `E2E approved TDS cable ${i + 1}`, requestedLengthMeters: 300, requestedQuantity: 1, cableTolerancePercent: 1, status: 'CABLE_VALIDATED' })) },
    },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  await runQuotationFlowAction(inquiry.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, rep);
  await runQuotationFlowAction(inquiry.id, { action: 'take' }, engineer);
  for (const line of inquiry.lines) {
    await updateTechnicalOfficeLine(inquiry.id, line.id, { cableTolerancePercent: 1, drumSchedule: { rows: [{ drumCode: 'E2E-D1400', noOfDrums: 1, cuttingLengthM: 300 }], source: 'MANUAL' } }, engineer);
  }
  return { id: inquiry.id, number, material, tds };
}

const [mode, target] = process.argv.slice(2);
try {
  if (mode === 'newer') console.log(JSON.stringify({ tds: await approveTds(target) }));
  else if (mode === 'costing') {
    await runQuotationFlowAction(target, { action: 'costing_complete' }, await actorOf('costing.flow.1'));
    console.log(JSON.stringify({ ok: true }));
  } else if (mode === 'lines') {
    const rows = await prisma.commercialInquiryLineAttachment.findMany({ where: { kind: 'TECHNICAL_OFFER', inquiryLine: { inquiryId: target } }, include: { inquiryLine: { select: { lineNumber: true } } }, orderBy: { inquiryLine: { lineNumber: 'asc' } } });
    console.log(JSON.stringify({ lines: rows.map((r: { source: string; fileName: string; inquiryLine: { lineNumber: number } }) => ({ line: r.inquiryLine.lineNumber, source: r.source, fileName: r.fileName })) }));
  } else console.log(JSON.stringify(await seed()));
} catch (e) {
  console.log(JSON.stringify({ error: e instanceof Error ? e.message.slice(0, 300) : String(e) }));
}
await disconnectPrisma();
