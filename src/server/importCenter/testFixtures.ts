// Shared helpers for Import Center persistence tests that need a small real batch (the Drums sheet
// of the real C2 file 1) staged-ready: real intake path, discovery, confirmed built-in mapping.
// Test-only; never imported by production code.

import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { getPrisma } from '../db';
import { inspectUpload, persistSourceFile } from './fileIntake';
import { discoverWorkbook } from './discovery';
import { proposeMapping } from './columnMatcher';

export const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
export const FILE_1 = path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx');

export async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Creates a DRAFT Import Center batch holding only the real "Drums" sheet (1,639 rows), mapped. */
export async function createDrumsBatch(actor: { id: string; email: string }): Promise<string> {
  const prisma = getPrisma()!;
  const batch = await prisma.importBatch.create({
    data: {
      batchNumber: `TEST-DRUMS-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      sourceFile: path.basename(FILE_1), importedBy: actor.email, dataType: 'staged_workbook',
      rowCount: 0, successCount: 0, errorCount: 0, warningCount: 0, status: 'PREVIEWED',
      errorsJson: {}, warningsJson: {}, lifecycleStatus: 'DRAFT',
    },
  });
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-drums-fixture-'));
  const tempPath = path.join(tempDir, path.basename(FILE_1));
  await fs.copyFile(FILE_1, tempPath);
  const inspected = await inspectUpload(tempPath, path.basename(FILE_1));
  const { storedFileId, storageKey } = await persistSourceFile(tempPath, inspected, path.basename(FILE_1), actor as never);
  await fs.rm(tempDir, { recursive: true, force: true });
  const discovery = await discoverWorkbook({ path: path.join(process.cwd(), '.storage', storageKey), kind: 'xlsx' });
  const fileRow = await prisma.importSourceFile.create({
    data: {
      batchId: batch.id, storedFileId, fileName: path.basename(FILE_1), sizeBytes: inspected.sizeBytes,
      sha256: inspected.sha256, fingerprintJson: discovery.fingerprint,
    },
  });
  const sheet = discovery.sheets.find((s) => s.sheetName === 'Drums')!;
  const sheetRow = await prisma.importSourceSheet.create({
    data: {
      fileId: fileRow.id, batchId: batch.id, sheetName: sheet.sheetName, sheetIndex: sheet.sheetIndex,
      rowCount: sheet.rowCount, maxColumns: sheet.maxColumns, detectedDataType: 'c2_drum', detectionConfidence: 1,
      headerRowNumber: sheet.header?.rowNumber ?? 1, headerConfidence: 1, selectedDataType: 'c2_drum', action: 'IMPORT',
      columnsJson: sheet.columns as unknown as object, sampleJson: sheet.sample as unknown as object,
    },
  });
  const confirmable = proposeMapping('c2_drum', sheet.columns).filter((p) => p.targetField && !p.ambiguous);
  await prisma.sourceColumnMapping.createMany({
    data: confirmable.map((p) => ({
      batchId: batch.id, sheetId: sheetRow.id, sourceColumnKey: p.sourceColumnKey, sourceHeader: p.sourceHeader,
      sourceIndex: sheet.columns.find((c) => c.key === p.sourceColumnKey)!.index, targetField: p.targetField,
      confidence: p.confidence, matchReason: p.matchReason, ambiguous: false, status: 'CONFIRMED',
    })),
  });
  return batch.id;
}

export async function deleteBatchCascade(batchIds: string[]): Promise<void> {
  const prisma = getPrisma();
  if (!prisma || batchIds.length === 0) return;
  const files = await prisma.importSourceFile.findMany({ where: { batchId: { in: batchIds } }, select: { storedFileId: true } });
  await prisma.importBatch.deleteMany({ where: { id: { in: batchIds } } }); // cascades staged rows/issues/relations/sheets/files
  await prisma.storedFile.deleteMany({ where: { id: { in: files.map((f) => f.storedFileId) } } });
  await prisma.sourceMaterial.deleteMany({ where: { firstSeenBatchId: { in: batchIds } } });
}
