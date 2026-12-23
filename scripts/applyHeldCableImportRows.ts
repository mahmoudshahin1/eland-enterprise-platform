/**
 * R13-10A: applies the cable import rows that were approved before cable versions existed (status APPROVED_NOT_APPLIED) as the next
 * version of their cable, in approval order, keeping the approver and the batch. Run once after the cable versions migration; running it
 * again does nothing. Uses DATABASE_URL (never point it at a database you do not mean to change).
 *
 *   npx tsx scripts/applyHeldCableImportRows.ts
 */
import { applyHeldCableImportRows } from '../src/server/cableLibrary/cableImportService';

applyHeldCableImportRows()
  .then((done) => {
    console.log(`Applied ${done.length} held import row(s) as new cable versions.`);
    for (const d of done) console.log(`  ${d.materialNumber}: version ${d.versionNo ?? '(no change)'} (approved by ${d.approvedBy ?? 'unknown'})`);
    process.exit(0);
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
