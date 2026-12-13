// Import Center R-1 (relation provenance) and R-2 (per-row COMPONENT_NOT_IN_RAW_MATERIAL_MASTER
// INFO issue). Uses a small synthetic staged batch (rows inserted directly), against the dev DB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { buildRelations, type RelationType } from './relations';

dotenv.config();

const TAG = `PRV${Date.now()}`;
const MATCHED = `${TAG}-RM-MATCH`;
const UNMATCHED = `${TAG}-RM-MISSING`;

const ALL_TYPES: RelationType[] = [
  'CABLE_PUTUP', 'PUTUP_DRUM', 'MATERIAL_DRUM_USAGE', 'MATERIAL_DBOM', 'DBOM_ITEM_COMPONENT',
  'MATERIAL_ROUTING', 'ROUTING_MBOM', 'MBOM_COMPONENT', 'COMPONENT_RAW_MATERIAL',
];

describe('Import Center R-1/R-2: relation provenance and component-not-in-master issues', () => {
  let batchId = '';
  let storedFileId = '';
  const sheetIds: Record<string, string> = {};

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const prisma = getPrisma()!;
    await prisma.rawMaterial.create({ data: { code: MATCHED, description: 'provenance test material', uom: 'KG' } });

    batchId = (await prisma.importBatch.create({
      data: {
        batchNumber: `TEST-PRV-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        sourceFile: 'synthetic', importedBy: 'prv-test', dataType: 'staged_workbook',
        rowCount: 0, successCount: 0, errorCount: 0, warningCount: 0, status: 'PREVIEWED',
        errorsJson: {}, warningsJson: {}, lifecycleStatus: 'DRAFT',
      },
    })).id;
    storedFileId = (await prisma.storedFile.create({
      data: { storageKey: `test/${TAG}`, fileName: 'synthetic.xlsx', mimeType: 'application/octet-stream', sizeBytes: 1, sha256: TAG },
    })).id;
    const file = await prisma.importSourceFile.create({
      data: { batchId, storedFileId, fileName: 'synthetic.xlsx', sizeBytes: 1, sha256: TAG, fingerprintJson: {} },
    });

    const data: Record<string, Record<string, unknown>[]> = {
      c2_cable: [{ materialNumber: `${TAG}-C1`, putUp: `${TAG}-PU1` }],
      c2_putup_drum: [{ putUpCode: `${TAG}-PU1`, drumCode: `${TAG}-D1` }],
      c2_drum: [{ drumCode: `${TAG}-D1` }],
      c2_drum_usage: [{ materialNumber: `${TAG}-C1`, drumCode: `${TAG}-D1` }],
      c2_dbom: [{ materialNumber: `${TAG}-C1`, variant: '1' }],
      c2_dbom_item: [
        { materialNumber: `${TAG}-C1`, variant: '1', position: '10', componentNo: UNMATCHED },
        { materialNumber: `${TAG}-C1`, variant: '1', position: '20', componentNo: UNMATCHED },
        { materialNumber: `${TAG}-C1`, variant: '1', position: '30', componentNo: MATCHED },
      ],
      c2_routing: [{ materialNumber: `${TAG}-C1`, variant: '1' }],
      c2_mbom: [
        { materialNumber: `${TAG}-C1`, routingVariant: '1', operationNo: '0010', item: '1', componentNo: UNMATCHED },
        { materialNumber: `${TAG}-C1`, routingVariant: '1', operationNo: '0010', item: '2', componentNo: MATCHED },
      ],
    };
    let idx = 0;
    for (const [dataType, rows] of Object.entries(data)) {
      const sheet = await prisma.importSourceSheet.create({
        data: {
          fileId: file.id, batchId, sheetName: dataType, sheetIndex: idx++, rowCount: rows.length, maxColumns: 5,
          selectedDataType: dataType, detectedDataType: dataType, action: 'IMPORT', columnsJson: [], sampleJson: [],
        },
      });
      sheetIds[dataType] = sheet.id;
      await prisma.importSourceRow.createMany({
        data: rows.map((r, i) => ({
          batchId, sheetId: sheet.id, rowNumber: i + 2, rawJson: {}, normalizedJson: r as object, status: 'VALID',
        })),
      });
    }
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      await prisma.importBatch.deleteMany({ where: { id: batchId } }); // cascades rows/relations/issues/sheets/files
      await prisma.storedFile.deleteMany({ where: { id: storedFileId } });
      await prisma.sourceMaterial.deleteMany({ where: { firstSeenBatchId: batchId } });
      await prisma.rawMaterial.deleteMany({ where: { code: MATCHED } });
    }
    await disconnectPrisma();
  });

  it('R-1: every relation of every type carries a sourceRowId', async () => {
    const prisma = getPrisma()!;
    const counts = await buildRelations(batchId);
    for (const type of ALL_TYPES) {
      assert.ok(counts[type].total > 0, `${type} should have relations`);
      const nulls = await prisma.importRelation.count({ where: { batchId, relationType: type, sourceRowId: null } });
      assert.equal(nulls, 0, `${type} relations without sourceRowId`);
    }
    assert.equal(await prisma.importRelation.count({ where: { batchId, sourceRowId: null } }), 0);
  });

  it('R-1: a relation points at the row that produced it; aggregated relations point at the first contributing row', async () => {
    const prisma = getPrisma()!;
    await buildRelations(batchId);
    const usage = await prisma.importRelation.findFirstOrThrow({
      where: { batchId, relationType: 'MATERIAL_DRUM_USAGE' }, include: { sourceRow: true },
    });
    assert.equal(usage.fromType, 'MATERIAL');
    assert.equal((usage.sourceRow!.normalizedJson as Record<string, unknown>).materialNumber, `${TAG}-C1`);
    assert.equal(usage.sourceRow!.sheetId, sheetIds.c2_drum_usage);

    const mbomRel = await prisma.importRelation.findFirstOrThrow({
      where: { batchId, relationType: 'MBOM_COMPONENT', toKey: MATCHED }, include: { sourceRow: true },
    });
    assert.equal((mbomRel.sourceRow!.normalizedJson as Record<string, unknown>).item, '2');

    // UNMATCHED appears on DBOM item rows 2 and 3 (position 10, 20) and an MBOM row: the aggregate
    // COMPONENT_RAW_MATERIAL relation points at the lowest-rowNumber DBOM item row (position 10).
    const agg = await prisma.importRelation.findFirstOrThrow({
      where: { batchId, relationType: 'COMPONENT_RAW_MATERIAL', fromKey: UNMATCHED }, include: { sourceRow: true },
    });
    assert.equal(agg.resolved, false);
    assert.equal(agg.sourceRow!.rowNumber, 2);
    assert.equal((agg.sourceRow!.normalizedJson as Record<string, unknown>).position, '10');
  });

  it('R-2: one INFO issue per unmatched dbom_item/mbom row, none for a matched component, row status unchanged', async () => {
    const prisma = getPrisma()!;
    await buildRelations(batchId);
    const issues = await prisma.validationIssue.findMany({
      where: { batchId, code: 'COMPONENT_NOT_IN_RAW_MATERIAL_MASTER' }, include: { row: true },
    });
    assert.equal(issues.length, 3); // 2 dbom_item rows + 1 mbom row
    for (const i of issues) {
      assert.equal(i.severity, 'INFO');
      assert.equal(i.field, 'componentNo');
      assert.equal(i.sheetId, i.row!.sheetId);
      assert.equal(i.rowId, i.row!.id);
      assert.equal((i.row!.normalizedJson as Record<string, unknown>).componentNo, UNMATCHED);
      assert.equal(i.row!.status, 'VALID');
    }
    const matchedRel = await prisma.importRelation.findFirstOrThrow({
      where: { batchId, relationType: 'COMPONENT_RAW_MATERIAL', fromKey: MATCHED },
    });
    assert.equal(matchedRel.resolved, true);
    assert.equal(issues.filter((i) => i.value === MATCHED).length, 0);
  });

  it('R-2: rebuilding relations twice yields identical counts and no duplicate issues', async () => {
    const prisma = getPrisma()!;
    const first = await buildRelations(batchId);
    const issuesFirst = await prisma.validationIssue.count({ where: { batchId, code: 'COMPONENT_NOT_IN_RAW_MATERIAL_MASTER' } });
    const relFirst = await prisma.importRelation.count({ where: { batchId } });
    const second = await buildRelations(batchId);
    assert.deepEqual(second, first);
    assert.equal(await prisma.validationIssue.count({ where: { batchId, code: 'COMPONENT_NOT_IN_RAW_MATERIAL_MASTER' } }), issuesFirst);
    assert.equal(await prisma.importRelation.count({ where: { batchId } }), relFirst);
  });
});
