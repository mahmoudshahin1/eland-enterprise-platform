// One-off correction: the canonical mapping review batch staged Drums before fieldCatalog.ts's
// c2_drum status field was renamed from materialStatus to status (fixing D5's mapRecordStatus so
// it actually looks at the right field). Re-stages just that one sheet in the same review batch.
import { getPrisma, disconnectPrisma } from '../../src/server/db';
import { markDuplicates, stageSheet } from '../../src/server/importCenter/stagingService';
import { proposeMapping } from '../../src/server/importCenter/columnMatcher';
import type { ColumnProfile } from '../../src/server/importCenter/discovery';

async function main() {
  const prisma = getPrisma()!;
  const batch = await prisma.importBatch.findFirst({ where: { batchNumber: { startsWith: 'REVIEW-' } }, orderBy: { importedDate: 'desc' } });
  if (!batch) throw new Error('review batch not found');
  const sheet = await prisma.importSourceSheet.findFirst({ where: { batchId: batch.id, sheetName: 'Drums' } });
  if (!sheet) throw new Error('Drums sheet not found in review batch');

  // The sheet's SourceColumnMapping rows were created before fieldCatalog.ts's c2_drum status
  // field was renamed materialStatus -> status; they still point at the no-longer-existent key,
  // which stageSheet silently skips. Regenerate the mapping fresh before re-staging.
  await prisma.sourceColumnMapping.deleteMany({ where: { sheetId: sheet.id } });
  const columns = sheet.columnsJson as unknown as ColumnProfile[];
  const proposals = proposeMapping('c2_drum', columns).filter((p) => p.targetField && !p.ambiguous);
  await prisma.sourceColumnMapping.createMany({
    data: proposals.map((p) => ({
      batchId: batch.id,
      sheetId: sheet.id,
      sourceColumnKey: p.sourceColumnKey,
      sourceHeader: p.sourceHeader,
      sourceIndex: columns.find((c) => c.key === p.sourceColumnKey)!.index,
      targetField: p.targetField,
      confidence: p.confidence,
      matchReason: p.matchReason,
      ambiguous: false,
      status: 'CONFIRMED' as const,
    })),
  });

  const counts = await stageSheet(batch.id, sheet.id);
  const duplicates = await markDuplicates(batch.id, sheet.id);
  console.log('Drums (corrected)', counts, 'duplicates', duplicates);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
