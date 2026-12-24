import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BOM_IMPORT_CHUNK_SIZE,
  bomImportLineData,
  bomLineSourceKey,
  writeImportedBomLines,
  type BomImportLineData,
} from './bomImportLines';
import { commitBoms, memoryImportStores } from '../services/importPipelineService';
import type { CableBomRawMaterial, MasterCableCatalogItem, RawMaterialMasterRecord } from '../types';

type StoredLine = BomImportLineData & { id: string; processStage: string };

/**
 * An in-memory stand-in for the two tables the BOM import writes, with their unique keys:
 * CableBomLine (cableMaterialNumber, rawMaterialCode, bomVersion, processStage) with createMany skipDuplicates, and
 * ImportRecordLink (batchId, entityType, sourceKey), which throws like Prisma P2002 on a second link.
 */
function fakeStore() {
  const lines: StoredLine[] = [];
  const links = new Map<string, { entityId: string; sourceKey: string }>();
  let nextId = 1;
  const lineKey = (l: { cableMaterialNumber: string; rawMaterialCode: string; bomVersion: number; processStage: string }) =>
    `${l.cableMaterialNumber}\u0000${l.rawMaterialCode}\u0000${l.bomVersion}\u0000${l.processStage}`;
  return {
    lines,
    links,
    async createChunk(rows: BomImportLineData[]) {
      const existing = new Set(lines.map(lineKey));
      let count = 0;
      for (const row of rows) {
        const stored = { ...row, id: `line-${nextId++}`, processStage: '' };
        if (existing.has(lineKey(stored))) continue;
        existing.add(lineKey(stored));
        lines.push(stored);
        count += 1;
      }
      return { count };
    },
    async readBatchLines(batchNumber: string) {
      return lines.filter((l) => l.sourceBatch === batchNumber).map((l) => ({ ...l }));
    },
    linker(batchId: string) {
      return async (line: StoredLine, sourceKey: string) => {
        const key = `${batchId}\u0000CableBomLine\u0000${sourceKey}`;
        if (links.has(key)) {
          throw Object.assign(new Error('Unique constraint failed on the fields: (`batchId`,`entityType`,`sourceKey`)'), { code: 'P2002' });
        }
        links.set(key, { entityId: line.id, sourceKey });
      };
    },
  };
}

function bomLines(cables: number, rawMaterials: number, prefix = 'X1C'): CableBomRawMaterial[] {
  const out: CableBomRawMaterial[] = [];
  for (let c = 0; c < cables; c += 1) {
    for (let r = 0; r < rawMaterials; r += 1) {
      out.push({
        customerCode: 'N2XH',
        itemCode: `${prefix}ITEM${c}`,
        cableMaterialNumber: `${prefix}${String(c).padStart(4, '0')}`,
        rawMaterial: `RM${String(r).padStart(3, '0')}`,
        weight: c + r / 1000,
        unitKm: 'kg',
        status: 'ACTIVE',
      });
    }
  }
  return out;
}

async function importBatch(store: ReturnType<typeof fakeStore>, boms: CableBomRawMaterial[], batchNumber: string) {
  return writeImportedBomLines({
    boms,
    batchNumber,
    createChunk: (rows) => store.createChunk(rows),
    readBatchLines: (b) => store.readBatchLines(b),
    linkLine: store.linker(`batch-${batchNumber}`),
  });
}

function linksOf(store: ReturnType<typeof fakeStore>, batchNumber: string) {
  return [...store.links.entries()].filter(([k]) => k.startsWith(`batch-${batchNumber}\u0000`)).map(([, v]) => v);
}

describe('BOM import writes lines in chunks and links each created line once', () => {
  it('imports more lines than one chunk without a duplicate link (the P2002 that stopped import:masters)', async () => {
    const store = fakeStore();
    const boms = bomLines(11, 110); // 1210 lines: three chunks of 500
    assert.ok(boms.length > 2 * BOM_IMPORT_CHUNK_SIZE);
    const result = await importBatch(store, boms, 'IMP-A');
    assert.equal(result.created, 1210);
    assert.equal(store.lines.length, 1210);
    const links = linksOf(store, 'IMP-A');
    assert.equal(links.length, 1210);
    assert.equal(new Set(links.map((l) => l.entityId)).size, 1210);
    assert.deepEqual(new Set(links.map((l) => l.entityId)), new Set(store.lines.map((l) => l.id)));
  });

  it('handles the chunk boundary exactly: 500, 501 and 1000 lines', async () => {
    for (const [cables, rms] of [[5, 100], [1, 501], [10, 100]] as const) {
      const store = fakeStore();
      const boms = bomLines(cables, rms);
      const result = await importBatch(store, boms, `IMP-${boms.length}`);
      assert.equal(result.created, boms.length);
      assert.equal(linksOf(store, `IMP-${boms.length}`).length, boms.length);
    }
  });

  it('a re-run with a new batch adds no line and no link and leaves the stored lines as they were', async () => {
    const store = fakeStore();
    const boms = bomLines(11, 110);
    await importBatch(store, boms, 'IMP-FIRST');
    const before = store.lines.map((l) => ({ ...l }));
    const rerun = await importBatch(store, boms.map((b) => ({ ...b, weight: b.weight + 1 })), 'IMP-SECOND');
    assert.equal(rerun.created, 0);
    assert.equal(linksOf(store, 'IMP-SECOND').length, 0);
    assert.deepEqual(store.lines, before);
    assert.equal(linksOf(store, 'IMP-FIRST').length, 1210);
  });

  it('a batch that adds some new lines to existing ones links only the new lines', async () => {
    const store = fakeStore();
    await importBatch(store, bomLines(6, 100), 'IMP-OLD');
    const result = await importBatch(store, bomLines(9, 100), 'IMP-NEW'); // 600 existing + 300 new
    assert.equal(result.created, 300);
    assert.equal(store.lines.length, 900);
    const newLinks = linksOf(store, 'IMP-NEW');
    assert.equal(newLinks.length, 300);
    const newIds = new Set(store.lines.filter((l) => l.sourceBatch === 'IMP-NEW').map((l) => l.id));
    assert.ok(newLinks.every((l) => newIds.has(l.entityId)));
  });

  it('writes the same line fields as before', () => {
    assert.deepEqual(
      bomImportLineData(
        { customerCode: 'N2XH', itemCode: 'ITEM1', cableMaterialNumber: '10009487', rawMaterial: 'CR01', weight: 135.23, unitKm: 'kg', status: 'INACTIVE' },
        'IMP-1',
      ),
      {
        cableMaterialNumber: '10009487',
        rawMaterialCode: 'CR01',
        itemCode: 'ITEM1',
        customerCode: 'N2XH',
        consumption: 135.23,
        uom: 'kg',
        bomVersion: 1,
        status: 'INACTIVE',
        sourceBatch: 'IMP-1',
      },
    );
    assert.deepEqual(
      bomImportLineData({ customerCode: '', cableMaterialNumber: 'C', rawMaterial: 'R', weight: 0, unitKm: 'PCS' }, 'IMP-2'),
      { cableMaterialNumber: 'C', rawMaterialCode: 'R', itemCode: null, customerCode: null, consumption: 0, uom: 'PCS', bomVersion: 1, status: 'ACTIVE', sourceBatch: 'IMP-2' },
    );
    assert.equal(bomLineSourceKey({ cableMaterialNumber: '10009487', rawMaterialCode: 'CR01', itemCode: null }), '10009487|CR01|');
    assert.equal(bomLineSourceKey({ cableMaterialNumber: '10009487', rawMaterialCode: 'CR01', itemCode: 'ITEM1' }), '10009487|CR01|ITEM1');
  });

  it('the importer keeps one line per cable and raw material, so source keys of a batch never collide', () => {
    const cables = ['10000001', '10000002'].map(
      (code) => ({ id: code, itemCode: `I${code}`, cableCode: code, customerCode: 'N2XH', code, description: code }) as unknown as MasterCableCatalogItem,
    );
    const rawMaterials = ['CR01', 'XL08'].map(
      (code) => ({ id: code, rawMaterialCode: code, description: code, uom: 'kg' }) as unknown as RawMaterialMasterRecord,
    );
    const row = (cable: string, rm: string, extra: Record<string, unknown> = {}) => ({
      'Customer Code': 'N2XH',
      'Item Code': `I${cable}`,
      'Cable Material Number': cable,
      'Raw Material': rm,
      Weight: 10,
      'Unit/Km': 'kg',
      ...extra,
    });
    const result = commitBoms(
      [
        row('10000001', 'CR01'),
        row('10000001', 'CR01', { 'Customer Code': 'N2XS2Y' }), // same weight, other customer code: identical duplicate
        row('10000001', 'cr01', { 'Item Code': 'OTHER' }), // case and item code differ: still the same cable + raw material
        row('10000001', 'XL08'),
        row('10000002', 'CR01'),
        row('10000002', 'XL08', { Weight: 11 }),
        row('10000002', 'XL08', { Weight: 12 }), // conflicting weights: neither is imported
      ],
      'test.xlsx',
      'tester',
      { persist: false, stores: memoryImportStores({ cables, rawMaterials }), enforceForeignKeys: true },
    );
    const lines = result.boms || [];
    assert.equal(lines.length, 3);
    const keys = lines.map((l) => bomLineSourceKey(bomImportLineData(l, result.batch.batchNumber)));
    assert.equal(new Set(keys).size, lines.length);
    assert.equal(result.duplicateObservations?.length, 1);
  });
});
