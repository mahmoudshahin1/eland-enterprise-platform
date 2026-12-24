// The Excel files the flow check uploads (made from data.mjs on each run).
import { createRequire } from 'node:module';

const XLSX = createRequire(import.meta.url)('xlsx');
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const book = (sheets) => {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
};
const file = (name, sheets) => ({ name, mimeType: XLSX_MIME, buffer: book(sheets) });

export const rawMaterialsFile = (materials) => file('FC raw materials.xlsx', { 'Raw Materials': [
  ['Raw Material Code', 'Description', 'Short Description', 'Material Type', 'UOM', 'Pricing Category', 'Metal Type', 'Status', 'Notes'],
  ...materials.map((m) => [m.code, m.description, m.description, m.type, 'kg', m.metal ? `MARKET_METAL_${m.metal}` : 'STANDARD_RAW_MATERIAL', m.metal || 'NONE', 'ACTIVE', 'Flow check: invented']),
] });

const CABLE_HEAD = ['Material No.', 'C2 No.', 'Designation', 'Family', 'Voltage', 'Conductor', 'Size mm2', 'Cores', 'Insulation', 'Screen', 'Armour', 'Sheath', 'Outer Diameter mm', 'Weight kg/km', 'Standard'];
const cableRow = (c) => [c.materialNumber, c.c2, c.designation, c.family, c.voltage, c.conductor, c.size, c.cores, c.insulation, c.screen, c.armour, c.sheath, c.diameter, c.weight, c.standard];
/** The Technical Office's own cable file: cables, their BOM and the drums. */
export const cableFile = (name, cables, drums = []) => file(name, {
  Cables: [CABLE_HEAD, ...cables.map(cableRow)],
  BOM: [['Material No.', 'Raw Material Code', 'Consumption', 'UoM', 'Process Stage'], ...cables.flatMap((c) => (c.bom || []).map(([code, kg, stage]) => [c.materialNumber, code, kg, 'kg', stage]))],
  ...(drums.length ? { Drums: [['Drum Code', 'Flange', 'Barrel', 'Inner Width', 'Outer Width', 'Capacity', 'Clearance Mm', 'Max Load Kg', 'Empty Drum Net Weight Kg', 'Description'], ...drums.map((d) => [d.code, d.flange, d.barrel, d.inner, d.outer, d.maxLoad, d.clearance, d.maxLoad, d.empty, 'Flow check drum'])] } : {}),
});
/** Costing's BOM file. The same material twice with two weights is what makes a BOM conflict. */
export const bomFile = (name, rows) => file(name, { BOM: [['Cable Material Number', 'Raw Material Code', 'Consumption', 'UOM'], ...rows.map(([m, c, kg]) => [m, c, kg, 'kg'])] });
/** The list a customer attaches: item, description, metres. */
export const boqFile = (name, rows) => file(name, { BOQ: [['Item', 'Description', 'Qty', 'Unit'], ...rows.map(([d, metres], i) => [i + 1, d, metres, 'm'])] });
export const pdfFile = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000053 00000 n \n0000000102 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n167\n%%EOF') });
