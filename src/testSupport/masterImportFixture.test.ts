import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { commitKind, memoryImportStores, sheetToObjects } from '../services/importPipelineService';
import { BOM_IMPORT_CHUNK_SIZE } from '../server/bomImportLines';
import { writeMasterImportFixture } from './masterImportFixture';

// The sequence's DB test (src/server/masterImportSequence.db.test.ts) relies on these counts; this checks them without a database.
describe('master import fixture parses like the official workbooks', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'master-import-fixture-'));
  after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const fx = writeMasterImportFixture(rootDir, 'X1FIXTEST');
  const load = (file: string) => XLSX.read(fs.readFileSync(path.join(rootDir, 'data', 'source', file)), { type: 'buffer' });

  it('every step reads with no row error and the expected counts', () => {
    const rm = commitKind('raw_materials', sheetToObjects(load('Raw Material List.xlsx')), 'Raw Material List.xlsx', 't', { persist: false, stores: memoryImportStores() });
    assert.equal(rm.batch.errorCount, 0, JSON.stringify(rm.batch.errors.slice(0, 3)));
    assert.equal(rm.rawMaterials?.length, fx.rawMaterialCodes.length);

    const cableWb = load('Energya Cable Master Data.xlsx');
    const cables = commitKind('cables', sheetToObjects(cableWb, 'Cable List'), 'Energya Cable Master Data.xlsx (Cable List)', 't', { persist: false, stores: memoryImportStores() });
    assert.equal(cables.batch.errorCount, 0, JSON.stringify(cables.batch.errors.slice(0, 3)));
    assert.deepEqual(cables.cables?.map((c) => c.cableCode), fx.cableCodes);

    const boms = commitKind('boms', sheetToObjects(cableWb, 'Cable Materials'), 'Energya Cable Master Data.xlsx (Cable Materials)', 't', {
      persist: false,
      stores: memoryImportStores({ cables: cables.cables, rawMaterials: rm.rawMaterials }),
      enforceForeignKeys: true,
      sourceWorksheet: 'Cable Materials',
    });
    assert.equal(boms.batch.errorCount, 0, JSON.stringify(boms.batch.errors.slice(0, 3)));
    assert.equal(boms.boms?.length, fx.bomLines);
    assert.ok(fx.bomLines > 2 * BOM_IMPORT_CHUNK_SIZE, 'the BOM crosses the write chunk more than once');
    assert.deepEqual(
      boms.duplicateObservations?.map((d) => [d.cableMaterialNumber, d.rawMaterialCode]),
      [[fx.conflict.cableMaterialNumber, fx.conflict.rawMaterialCode]],
    );

    const drums = commitKind('drums', sheetToObjects(load('Drum List.xlsx')), 'Drum List.xlsx', 't', { persist: false, stores: memoryImportStores() });
    assert.equal(drums.batch.errorCount, 0, JSON.stringify(drums.batch.errors.slice(0, 3)));
    assert.deepEqual(drums.drums?.map((d) => d.drumCode).sort(), [...fx.drumCodes].sort());
  });
});
