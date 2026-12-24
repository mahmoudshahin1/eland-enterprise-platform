// One-off data-gathering run for docs/superpowers/plans/2026-12-12-c2-import-center.md Task 8.5
// (the mandatory stop gate before Task 9). Stages all three real C2 files' importable sheets at
// full scale in one batch, builds relations, and writes a JSON summary with real counts --
// including the CREATE_REQUIRES_FIELD analysis Task 9 would apply, computed here without Task 9
// existing yet (it does not write to CableMaster/DrumMaster; it only reads what already exists
// there and compares against what each staged row has).
//
// Run with: npx tsx scripts/c2/canonicalMappingReview.ts
// Writes: docs/import-center/canonical-mapping-review-data.json

import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import { getPrisma, disconnectPrisma } from '../../src/server/db';
import { inspectUpload, persistSourceFile } from '../../src/server/importCenter/fileIntake';
import { discoverWorkbook, type SheetDiscovery } from '../../src/server/importCenter/discovery';
import { proposeMapping } from '../../src/server/importCenter/columnMatcher';
import { markDuplicates, stageSheet } from '../../src/server/importCenter/stagingService';
import { buildRelations } from '../../src/server/importCenter/relations';
import { FIELD_CATALOG, type ImportDataType } from '../../src/server/importCenter/fieldCatalog';

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const FILES: { path: string; sheets: { name: string; dataType: ImportDataType }[] }[] = [
  {
    path: path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx'),
    sheets: [
      { name: 'Cables', dataType: 'c2_cable' },
      { name: 'Drums', dataType: 'c2_drum' },
      { name: 'Put-up to Drums', dataType: 'c2_putup_drum' },
      { name: 'Drums Used per Cable', dataType: 'c2_drum_usage' },
    ],
  },
  {
    path: path.join(FIXTURE_DIR, 'Energya_C2_Data_2_DBOM_Routing.xlsx'),
    sheets: [
      { name: 'DBOM', dataType: 'c2_dbom' },
      { name: 'DBOM Items', dataType: 'c2_dbom_item' },
      { name: 'Routings', dataType: 'c2_routing' },
    ],
  },
  {
    path: path.join(FIXTURE_DIR, 'Energya_C2_Data_3_MBOM.xlsx'),
    sheets: [{ name: 'MBOM (Preferred Routing)', dataType: 'c2_mbom' }],
  },
];

const actor = { id: 'u-canonical-review', name: 'Canonical Mapping Review', email: 'canonical-review@import.center' };

async function main() {
  const prisma = getPrisma()!;
  const startedAt = Date.now();

  const batch = await prisma.importBatch.create({
    data: {
      batchNumber: `REVIEW-${Date.now()}`,
      sourceFile: 'all three C2 files',
      importedBy: actor.email,
      dataType: 'staged_workbook',
      rowCount: 0,
      successCount: 0,
      errorCount: 0,
      warningCount: 0,
      status: 'PREVIEWED',
      errorsJson: {},
      warningsJson: {},
      lifecycleStatus: 'DRAFT',
    },
  });
  console.log('batch', batch.id, batch.batchNumber);

  const sheetSummaries: Record<string, unknown>[] = [];

  for (const file of FILES) {
    // persistSourceFile moves (renames) its input: copy the real fixture to a temp file first so
    // the file under data/c2-source/ is never touched or removed by this script.
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'import-center-review-'));
    const tempPath = path.join(tempDir, path.basename(file.path));
    await fs.copyFile(file.path, tempPath);

    const inspected = await inspectUpload(tempPath, path.basename(file.path));
    const { storedFileId } = await persistSourceFile(tempPath, inspected, path.basename(file.path), actor);
    await fs.rm(tempDir, { recursive: true, force: true });

    const storedFile = await prisma.storedFile.findUnique({ where: { id: storedFileId } });
    const storedPath = path.join(process.cwd(), '.storage', storedFile!.storageKey);
    const discovery = await discoverWorkbook({ path: storedPath, kind: 'xlsx' });

    const fileRow = await prisma.importSourceFile.create({
      data: {
        batchId: batch.id,
        storedFileId,
        fileName: path.basename(file.path),
        sizeBytes: inspected.sizeBytes,
        sha256: inspected.sha256,
        fingerprintJson: discovery.fingerprint,
      },
    });

    for (const target of file.sheets) {
      const sheetDiscovery = discovery.sheets.find((s: SheetDiscovery) => s.sheetName === target.name);
      if (!sheetDiscovery) {
        console.error('MISSING SHEET', target.name, 'in', file.path);
        continue;
      }
      const sheetRow = await prisma.importSourceSheet.create({
        data: {
          fileId: fileRow.id,
          batchId: batch.id,
          sheetName: sheetDiscovery.sheetName,
          sheetIndex: sheetDiscovery.sheetIndex,
          rowCount: sheetDiscovery.rowCount,
          maxColumns: sheetDiscovery.maxColumns,
          excludedReason: sheetDiscovery.excludedReason,
          detectedDataType: target.dataType,
          detectionConfidence: 1,
          headerRowNumber: sheetDiscovery.header?.rowNumber ?? 1,
          headerConfidence: sheetDiscovery.header?.confidence ?? 1,
          selectedDataType: target.dataType,
          action: 'IMPORT',
          columnsJson: sheetDiscovery.columns as unknown as object,
          sampleJson: sheetDiscovery.sample as unknown as object,
        },
      });

      const proposals = proposeMapping(target.dataType, sheetDiscovery.columns);
      const confirmable = proposals.filter((p) => p.targetField && !p.ambiguous);
      if (confirmable.length) {
        await prisma.sourceColumnMapping.createMany({
          data: confirmable.map((p) => ({
            batchId: batch.id,
            sheetId: sheetRow.id,
            sourceColumnKey: p.sourceColumnKey,
            sourceHeader: p.sourceHeader,
            sourceIndex: sheetDiscovery.columns.find((c) => c.key === p.sourceColumnKey)!.index,
            targetField: p.targetField,
            confidence: p.confidence,
            matchReason: p.matchReason,
            ambiguous: false,
            status: 'CONFIRMED' as const,
          })),
        });
      }

      const t0 = Date.now();
      const counts = await stageSheet(batch.id, sheetRow.id);
      const duplicates = await markDuplicates(batch.id, sheetRow.id);
      const ms = Date.now() - t0;
      console.log(target.name, counts, 'duplicates', duplicates, `${ms}ms`);
      sheetSummaries.push({ sheet: target.name, dataType: target.dataType, ...counts, duplicate: duplicates, stageMs: ms });
    }
  }

  console.log('building relations...');
  const relationCounts = await buildRelations(batch.id);

  // CREATE_REQUIRES_FIELD analysis (what Task 9 would refuse to create, D1/D2) -- read-only,
  // never writes to CableMaster/DrumMaster.
  async function createGapAnalysis(dataType: 'c2_cable' | 'c2_drum', masterTable: 'cableMaster' | 'drumMaster', key: string) {
    const catalog = FIELD_CATALOG[dataType];
    const createFields = catalog.fields.filter((f) => f.requiredFor.includes('create'));
    const rows = await prisma.importSourceRow.findMany({
      where: { batchId: batch.id, sheet: { selectedDataType: dataType }, status: { not: 'DUPLICATE' } },
      select: { normalizedJson: true },
    });
    const keys = [...new Set(rows.map((r) => (r.normalizedJson as Record<string, unknown>)?.[key]).filter(Boolean))] as string[];
    const existing = new Set(
      (
        await (prisma[masterTable] as unknown as { findMany: (args: unknown) => Promise<{ [k: string]: string }[]> }).findMany({
          where: { [key]: { in: keys } },
          select: { [key]: true },
        })
      ).map((r) => r[key])
    );
    let newCount = 0;
    const missingFieldCounts: Record<string, number> = {};
    for (const row of rows) {
      const normalized = (row.normalizedJson as Record<string, unknown>) ?? {};
      const k = normalized[key] as string | undefined;
      if (!k || existing.has(k)) continue; // existing record: update path, no create fields needed.
      newCount += 1;
      for (const f of createFields) {
        const v = normalized[f.key];
        if (v === null || v === undefined || v === '') missingFieldCounts[f.key] = (missingFieldCounts[f.key] ?? 0) + 1;
      }
    }
    return { totalStaged: rows.length, existingInMaster: keys.length - newCount, newRecords: newCount, missingFieldCounts };
  }

  const cableGap = await createGapAnalysis('c2_cable', 'cableMaster', 'materialNumber');
  const drumGap = await createGapAnalysis('c2_drum', 'drumMaster', 'drumCode');

  const statusCounts = await prisma.validationIssue.groupBy({ by: ['code', 'severity'], where: { batchId: batch.id }, _count: { _all: true } });

  const summary = {
    batchId: batch.id,
    batchNumber: batch.batchNumber,
    generatedAt: new Date().toISOString(),
    totalMs: Date.now() - startedAt,
    sheets: sheetSummaries,
    relations: relationCounts,
    createGapAnalysis: { cable: cableGap, drum: drumGap },
    validationIssueCounts: statusCounts.map((s) => ({ code: s.code, severity: s.severity, count: s._count._all })),
  };

  await fs.mkdir(path.join(process.cwd(), 'docs', 'import-center'), { recursive: true });
  await fs.writeFile(
    path.join(process.cwd(), 'docs', 'import-center', 'canonical-mapping-review-data.json'),
    JSON.stringify(summary, null, 2)
  );
  console.log('wrote docs/import-center/canonical-mapping-review-data.json');
  console.log(JSON.stringify(summary, null, 2));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
