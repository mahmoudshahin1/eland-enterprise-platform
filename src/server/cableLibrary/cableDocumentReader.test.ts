import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CABLE_DOCUMENT_MAX_ENTRIES, readCableDocuments, readIntakeFileLines, readItemListLines } from './cableDocumentReader';
import { CABLE_UPLOAD_MAX_CABLES } from '../../domain/cableLibrary/cableDocumentSplit';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => ({ name, contentBase64: readFileSync(path.join(here, 'fixtures', name)).toString('base64') });

/** Real sample files (made by fixtures/makeCableFixtures.ts) with several cables each. */
describe('reading cable documents', () => {
  it('an Excel cable list gives one entry per cable with its parameters and length', async () => {
    const { entries, warnings } = await readCableDocuments([fixture('customer-cable-list.xlsx')]);
    assert.deepEqual(warnings, []);
    assert.equal(entries.length, 4);
    assert.deepEqual(entries.map((e) => e.index), [1, 2, 3, 4]);
    assert.deepEqual(entries.map((e) => e.lengthMeters), [1500, 2000, 750, 300]);
    const first = entries[0];
    assert.equal(first.params.conductor, 'CU');
    assert.equal(first.params.cores, 4);
    assert.equal(first.params.sizeMm2, 240);
    assert.equal(first.params.voltage, '0.6/1');
    assert.equal(first.params.insulation, 'XLPE');
    assert.equal(first.params.outerDiameterMm, 52.4);
    assert.equal(first.params.approxWeightKgKm, 11250);
    assert.equal(first.fileName, 'customer-cable-list.xlsx');
    assert.ok(entries.every((e) => !/^\d+$/.test(e.description)), 'the description column is used, not the item number');
  });

  it('a C2 workbook with one design per sheet gives one entry per sheet', async () => {
    const { entries } = await readCableDocuments([fixture('c2-design-sheets.xlsx')]);
    assert.equal(entries.length, 3);
    const [mv, al, control] = entries;
    assert.equal(mv.params.cores, 1);
    assert.equal(mv.params.sizeMm2, 95);
    assert.equal(mv.params.voltage, '12/20');
    assert.equal(mv.params.outerDiameterMm, 31.6);
    assert.equal(al.params.conductor, 'AL');
    assert.equal(al.params.armour, 'STA');
    assert.equal(al.params.approxWeightKgKm, 2150);
    assert.equal(control.params.cores, 7);
    assert.equal(control.params.sizeMm2, 2.5);
    assert.equal(control.lengthMeters, 500);
  });

  it('a PDF with a table and a labelled section gives every cable', async () => {
    const { entries } = await readCableDocuments([fixture('customer-cable-list.pdf')]);
    assert.equal(entries.length, 4);
    assert.equal(entries[0].params.sizeMm2, 240);
    assert.equal(entries[0].lengthMeters, 1500);
    assert.equal(entries[0].params.outerDiameterMm, 52.4);
    assert.equal(entries[2].params.conductor, 'AL');
    assert.equal(entries[3].params.sizeMm2, 16);
    assert.equal(entries[3].lengthMeters, 400);
  });

  it('several files are read together and numbered in order', async () => {
    const { entries } = await readCableDocuments([fixture('customer-cable-list.xlsx'), fixture('c2-design-sheets.xlsx')]);
    assert.equal(entries.length, 7);
    assert.deepEqual(entries.map((e) => e.index), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(entries[4].fileName, 'c2-design-sheets.xlsx');
  });

  it('an empty or unknown file is a warning, not an error', async () => {
    const { entries, warnings } = await readCableDocuments([{ name: 'empty.xlsx', contentBase64: '' }, { name: 'photo.png', contentBase64: Buffer.from('x').toString('base64') }]);
    assert.equal(entries.length, 0);
    assert.equal(warnings.length, 2);
  });

  it('the RFQ intake still reads BOQ rows from the same Excel reader', () => {
    const warnings: string[] = [];
    const lines = readIntakeFileLines(fixture('customer-cable-list.xlsx'), warnings);
    assert.ok(lines.length >= 4, `got ${lines.length}`);
  });
});

describe('reading limits', () => {
  const workbook = async (sheets: Array<{ name: string; rows: number }>) => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    for (const sheet of sheets) {
      const rows: unknown[][] = [['Description', 'Length (m)']];
      for (let i = 0; i < sheet.rows; i += 1) rows.push([`Cu/XLPE/PVC 0.6/1 kV 4x${(i % 300) + 1} mm2`, 100 + i]);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheet.name);
    }
    return { name: 'big.xlsx', contentBase64: (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64') };
  };

  it('stops at 300 cables, reads no further sheet or file, and says so', async () => {
    const big = await workbook([{ name: 'A', rows: 320 }, { name: 'B', rows: 50 }]);
    const { entries, warnings } = await readCableDocuments([big, fixture('customer-cable-list.xlsx')]);
    assert.equal(entries.length, 300);
    assert.ok(entries.every((e) => e.fileName === 'big.xlsx'), 'the second file is not read');
    assert.equal(warnings.filter((w) => /first 300 cables/.test(w)).length, 1, 'said once');
    assert.equal(CABLE_DOCUMENT_MAX_ENTRIES, CABLE_UPLOAD_MAX_CABLES, 'the reader and the bulk add share one limit');
  });

  it('reads at most 5000 rows of a sheet', async () => {
    const { XLSX_READ_OPTIONS } = await import('./cableDocumentReader');
    assert.equal(XLSX_READ_OPTIONS.sheetRows, 5000);
    assert.equal(XLSX_READ_OPTIONS.cellFormula, false);
    assert.equal(XLSX_READ_OPTIONS.cellHTML, false);
    const XLSX = await import('xlsx');
    const big = await workbook([{ name: 'A', rows: 6000 }]);
    const wb = XLSX.read(Buffer.from(big.contentBase64, 'base64'), XLSX_READ_OPTIONS);
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets.A, { header: 1 });
    assert.equal(rows.length, 5000);
  });
});

describe('R13-9 reading the items of an item list (the proposals job)', () => {
  const bytes = (name: string) => readFileSync(path.join(here, 'fixtures', name));

  it('a text PDF gives its item lines; an Excel list gives the same kind of lines', async () => {
    const warnings: string[] = [];
    const pdf = await readItemListLines({ name: 'customer-cable-list.pdf', bytes: bytes('customer-cable-list.pdf') }, warnings);
    // The three cable lines are items; the lines under them ("Overall diameter 52.4 mm, weight ...", "OD 41 mm ...") and the block text are not.
    assert.equal(pdf.length, 3, `${pdf.length} items read from the PDF: ${pdf.map((l) => l.text).join(' | ')}`);
    assert.ok(pdf.some((l) => /240/.test(l.text)), 'a cable of the list is among them');
    assert.ok(pdf.every((l) => /\d\s*x\s*\d/i.test(l.text)), 'every item reads as a cable');
    assert.ok(warnings.some((w) => /do not read as a cable/.test(w)), 'the lines left out are counted and said');
    const sheetWarnings: string[] = [];
    const xlsx = await readItemListLines({ name: 'customer-cable-list.xlsx', bytes: bytes('customer-cable-list.xlsx') }, sheetWarnings);
    assert.ok(xlsx.length >= 4);
    assert.deepEqual(sheetWarnings, []);
  });

  it('a PDF with no text (a scan) says so in plain words and makes up no item; an empty file says it is empty', async () => {
    const warnings: string[] = [];
    const scan = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
    assert.deepEqual(await readItemListLines({ name: 'scan.pdf', bytes: scan }, warnings), []);
    assert.ok(warnings.some((w) => /no cable text was found\. A scanned PDF has no text to read/.test(w) || /could not be read/.test(w)), warnings.join(' | '));
    const empty: string[] = [];
    assert.deepEqual(await readItemListLines({ name: 'empty.pdf', bytes: Buffer.alloc(0) }, empty), []);
    assert.match(empty[0], /the file is empty/);
  });
});

describe('R13-9 a PDF line is an item only when it reads as a cable', () => {
  it('a cable line, and a line with a material number, are items; a page number, a date and an address are not', async () => {
    const { looksLikeCableItem } = await import('./cableDocumentReader');
    for (const text of ['4x240 mm2 Cu XLPE SWA PVC 0.6/1 kV', 'Cable 10009500 as per spec']) assert.equal(looksLikeCableItem({ text }), true, text);
    for (const text of ['Page 3 of 12', 'Date: 12/02/2026', '12 Nile Street, Cairo 11511', 'Tel 0100 555 1212']) assert.equal(looksLikeCableItem({ text }), false, text);
  });
});
