/**
 * Writes the sample cable documents the reader tests use (run: npx tsx src/server/cableLibrary/fixtures/makeCableFixtures.ts).
 * The files are committed; this script documents exactly what they hold.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import PDFDocument from 'pdfkit';

const dir = join(process.cwd(), 'src/server/cableLibrary/fixtures');

// 1. A customer's cable list: one table, four cables, explicit columns.
const list = XLSX.utils.aoa_to_sheet([
  ['ACME Power Station - Cable Schedule'],
  [],
  ['Item', 'Description', 'Cores', 'Size (mm2)', 'Insulation', 'Armour', 'Outer Sheath', 'Voltage', 'Overall Diameter (mm)', 'Weight (kg/km)', 'Length (m)'],
  ['1', 'Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2 IEC 60502-1', '4', '240', 'XLPE', 'SWA', 'PVC', '0.6/1 kV', '52.4', '11250', '1,500'],
  ['2', 'Cu/XLPE/PVC 0.6/1 kV 4x16 mm2', '4', '16', 'XLPE', 'None', 'PVC', '0.6/1 kV', '19.8', '980', '2000'],
  ['3', 'Al/XLPE/AWA/PVC 6.35/11 kV 1x300 mm2', '1', '300', 'XLPE', 'AWA', 'PVC', '6.35/11 kV', '41', '2410', '750'],
  ['4', 'Cu/XLPE/SWA/LSHF 0.6/1 kV 3x25 mm2', '3', '25', 'XLPE', 'SWA', 'LSHF', '0.6/1', '', '', '300'],
]);
const wb1 = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb1, list, 'Schedule');
writeFileSync(join(dir, 'customer-cable-list.xlsx'), XLSX.write(wb1, { type: 'buffer', bookType: 'xlsx' }));

// 2. Three C2-style design sheets: one cable per sheet, "Label | value" rows.
const wb2 = XLSX.utils.book_new();
const sheets: Array<[string, Array<[string, string]>]> = [
  ['Cable A', [['Description', 'Cu/XLPE/CTS/PVC 12/20 kV 1x95/16 mm2'], ['Conductor', 'Copper'], ['Insulation', 'XLPE'], ['Screen', 'CTS'], ['Outer sheath', 'PVC'], ['Overall diameter', '31.6 mm'], ['Approx. weight', '1520 kg/km']]],
  ['Cable B', [['Conductor', 'Aluminium'], ['No. of cores', '4'], ['Cross section', '95'], ['Insulation', 'XLPE'], ['Armour', 'STA'], ['Sheath', 'HDPE'], ['Rated voltage', '0.6/1 kV'], ['Overall diameter', '38.2'], ['Weight', '2150']]],
  ['Cable C', [['Description', 'Cu/PVC/PVC 450/750V 7x2.5 mm2 control cable'], ['Overall diameter', '13.1 mm'], ['Weight', '290 kg/km'], ['Length', '500 m']]],
];
for (const [name, rows] of sheets) XLSX.utils.book_append_sheet(wb2, XLSX.utils.aoa_to_sheet([['Cable data sheet'], ...rows]), name);
writeFileSync(join(dir, 'c2-design-sheets.xlsx'), XLSX.write(wb2, { type: 'buffer', bookType: 'xlsx' }));

// 3. A PDF list: three table rows with figures under each, then a fourth cable written as a heading with labels.
const pdf = new PDFDocument({ size: 'A4', margin: 50 });
const chunks: Buffer[] = [];
pdf.on('data', (c: Buffer) => chunks.push(c));
pdf.on('end', () => writeFileSync(join(dir, 'customer-cable-list.pdf'), Buffer.concat(chunks)));
pdf.fontSize(14).text('Request for quotation - cables');
pdf.moveDown();
pdf.fontSize(10);
pdf.text('Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2 IEC 60502-1 - 1,500 m');
pdf.text('Overall diameter 52.4 mm, weight 11250 kg/km');
pdf.text('Cu/XLPE/PVC 0.6/1 kV 3x70+35 mm2 - 2 km');
pdf.text('Al/XLPE/AWA/PVC 6.35/11 kV 1x300 mm2 - 750 m');
pdf.text('OD 41 mm 2410 kg/km');
pdf.moveDown();
pdf.text('Cable 4');
pdf.text('Conductor: Copper');
pdf.text('Cores: 4');
pdf.text('Size: 16 mm2');
pdf.text('Insulation: XLPE');
pdf.text('Sheath: LSHF');
pdf.text('Voltage: 0.6/1 kV');
pdf.text('Length: 400 m');
pdf.end();
