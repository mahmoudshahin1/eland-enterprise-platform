// Recomputes docs/import-center/canonical-mapping-review-data.json's per-sheet counts directly
// from the database, after the Drums sheet was corrected in place (see restageDrumsFix.ts) --
// so the written summary reflects the final, fixed state rather than the original run's.
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { getPrisma, disconnectPrisma } from '../../src/server/db';

async function main() {
  const prisma = getPrisma()!;
  const jsonPath = path.join(process.cwd(), 'docs', 'import-center', 'canonical-mapping-review-data.json');
  const summary = JSON.parse(await fs.readFile(jsonPath, 'utf8'));

  const sheets = await prisma.importSourceSheet.findMany({ where: { batchId: summary.batchId } });
  const refreshedSheets = [];
  for (const sheet of sheets) {
    const grouped = await prisma.importSourceRow.groupBy({ by: ['status'], where: { sheetId: sheet.id }, _count: { _all: true } });
    const byStatus: Record<string, number> = {};
    for (const g of grouped) byStatus[g.status] = g._count._all;
    const original = summary.sheets.find((s: { sheet: string }) => s.sheet === sheet.sheetName);
    refreshedSheets.push({
      sheet: sheet.sheetName,
      dataType: sheet.selectedDataType,
      source: (byStatus.VALID ?? 0) + (byStatus.WARNING ?? 0) + (byStatus.ERROR ?? 0) + (byStatus.DUPLICATE ?? 0),
      valid: byStatus.VALID ?? 0,
      warning: byStatus.WARNING ?? 0,
      error: byStatus.ERROR ?? 0,
      duplicate: byStatus.DUPLICATE ?? 0,
      skipped: 0,
      stageMs: original?.stageMs ?? null,
    });
  }

  summary.sheets = refreshedSheets;
  summary.correctionNote =
    'Drums was originally staged with a field-catalog bug (the Material Status column was keyed ' +
    "as 'materialStatus' instead of 'status', so D5's mapRecordStatus never saw it and every row " +
    'got a STATUS_REQUIRES_REVIEW warning); fixed and this one sheet re-staged in place on ' +
    new Date().toISOString() +
    '. Every other sheet in this summary is from the original, unmodified run.';

  await fs.writeFile(jsonPath, JSON.stringify(summary, null, 2));
  console.log('refreshed', jsonPath);
  for (const s of refreshedSheets) console.log(s.sheet, s);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
