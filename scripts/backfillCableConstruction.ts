/**
 * One-off, idempotent: fills blank Cable Master construction columns (conductor, size, cores, insulation,
 * screen, armour, sheath, standard, voltage) from each cable's own description, and blank colour coding
 * from sibling cables of the same construction whose stored colours agree.
 * Stored values are never changed, so running it again changes nothing.
 *
 * Usage:
 *   npx tsx scripts/backfillCableConstruction.ts --dry-run
 *   npx tsx scripts/backfillCableConstruction.ts
 *
 * Also runs after every cable import (persistImportTransaction), after the Cables Parameters overlay in
 * scripts/importAllMasters.ts and scripts/applyCableFamilyFromSource.ts, and at deploy start
 * (scripts/deployStartup.mjs, unless APPLY_CABLE_CONSTRUCTION_BACKFILL=0).
 */
import dotenv from 'dotenv';
import { backfillCableConstructionFromDescriptions } from '../src/server/masterDataRepository';
import { disconnectPrisma } from '../src/server/db';

dotenv.config();

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const result = await backfillCableConstructionFromDescriptions({
    dryRun,
    actor: { id: 'system', name: 'cable-construction-backfill' },
  });
  const rate = (n: number) => (result.scanned ? `${((n / result.scanned) * 100).toFixed(1)}%` : '0%');
  const fields = Object.keys(result.before) as Array<keyof typeof result.before>;
  console.log(JSON.stringify({ label: 'CABLE_CONSTRUCTION_BACKFILL', dryRun, scanned: result.scanned, updatedCables: result.updatedCables }));
  console.table(
    Object.fromEntries(
      fields.map((f) => [f, { before: result.before[f], filled: result.filled[f], after: result.after[f], fillRate: rate(result.after[f]) }])
    )
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await disconnectPrisma();
  });
