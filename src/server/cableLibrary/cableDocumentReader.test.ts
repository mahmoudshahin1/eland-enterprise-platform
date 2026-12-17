import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readCableDocuments, readIntakeFileLines } from './cableDocumentReader';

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
