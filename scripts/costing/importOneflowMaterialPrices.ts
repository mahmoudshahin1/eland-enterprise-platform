/**
 * Import OneFlow's material prices (sql_materials) as DRAFT raw material prices for the Costing manager to approve.
 *
 *   pg_restore -a -t sql_materials -f /tmp/sql_materials.sql <OneFlow data dump>   # once, to get the text file
 *   npx tsx scripts/costing/importOneflowMaterialPrices.ts /tmp/sql_materials.sql           # dry-run (default)
 *   npx tsx scripts/costing/importOneflowMaterialPrices.ts /tmp/sql_materials.sql --apply   # writes the drafts
 *
 * Reads only the file named on the command line. Writes nothing without --apply. Never submits or approves a price:
 * every row it writes is a DRAFT made through createRawMaterialPriceDraft, the same call the Raw material prices
 * screen uses. Safe to run again: a price it already imported (same material, price, currency and unit, not
 * rejected or cancelled) is skipped.
 */
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { disconnectPrisma, getPrisma } from '../../src/server/db';
import { createRawMaterialPriceDraft } from '../../src/server/governanceRepository';
import {
  ONEFLOW_PRICE_SOURCE,
  parseOneflowMaterialDump,
  planOneflowMaterialPriceImport,
  summarizeMaterialPricePlan,
} from '../../src/domain/costing/oneflowMaterialPrices';

dotenv.config();

const ACTOR = { id: 'system:oneflow-price-import', name: 'system:oneflow-price-import' };

function usage(): never {
  console.error('Usage: npx tsx scripts/costing/importOneflowMaterialPrices.ts <sql_materials text file> [--apply]');
  process.exit(2);
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) usage();
  const text = fs.readFileSync(path.resolve(file), 'utf8');
  const rows = parseOneflowMaterialDump(text);
  console.log(`${rows.length} OneFlow material rows read from ${path.basename(file)}.`);

  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable (DATABASE_URL).');
  const [materials, existing] = await Promise.all([
    prisma.rawMaterial.findMany({ select: { code: true } }),
    prisma.rawMaterialPrice.findMany({
      where: { source: { startsWith: ONEFLOW_PRICE_SOURCE } },
      select: { rawMaterialCode: true, price: true, currency: true, uom: true, source: true, workflowStatus: true },
    }),
  ]);
  const plan = planOneflowMaterialPriceImport(rows, {
    elandCodes: materials.map((m) => m.code),
    existing: existing.map((p) => ({ ...p, price: p.price != null ? Number(p.price) : null })),
  });

  for (const a of plan) {
    if (a.action === 'create') {
      console.log(`  create  ${a.oneflowCode} -> ${a.draft.rawMaterialCode}: ${a.draft.price} ${a.draft.currency} per MT (DRAFT)`);
    } else {
      console.log(`  skip    ${a.oneflowCode}: ${a.reason}`);
    }
  }
  const summary = summarizeMaterialPricePlan(plan);
  console.log(`\n${summary.create} draft price(s) to create.`);
  for (const [reason, n] of Object.entries(summary.skip)) console.log(`${n} skipped: ${reason}`);

  if (!apply) {
    console.log('\nDry run: nothing was written. Run again with --apply to create the drafts.');
    return;
  }
  let created = 0;
  for (const a of plan) {
    if (a.action !== 'create') continue;
    await createRawMaterialPriceDraft(
      {
        rawMaterialCode: a.draft.rawMaterialCode,
        price: a.draft.price,
        currency: a.draft.currency,
        uom: a.draft.uom,
        priceBasis: a.draft.priceBasis,
        effectiveFrom: a.draft.effectiveFrom,
        source: `${a.draft.source} ${path.basename(file)}`,
        comment: a.draft.comment,
      },
      ACTOR
    );
    created += 1;
  }
  console.log(`\n${created} DRAFT price(s) created. The Costing manager submits and approves them in Raw material prices.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
