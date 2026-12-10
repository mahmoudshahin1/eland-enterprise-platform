// First-boot costing data for the standalone package (rc6).
//   node docker/applyCostingSeed.cjs            -> applies database/costing_seed_ready.sql when no CostingEstimateSetting exists
//   node docker/applyCostingSeed.cjs --force    -> applies it even when settings exist (every INSERT is ON CONFLICT DO NOTHING)
// The file holds the verified CostSheet parameters, CBE FX rates, LME metal prices, formulas, the 20% USD pricing rule and
// the priced raw materials, so VIP "Calculate" works on all imported cables without SETTINGS_MISSING.
// Runs in one transaction: either all rows are applied or none.
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const SEED_FILE = process.env.COSTING_SEED_FILE || path.join(__dirname, '..', 'database', 'costing_seed_ready.sql');

/** Splits a pg_dump data-only file into executable statements (one INSERT per line in this dump). */
function statements(sql) {
  const out = [];
  let buf = '';
  for (const line of sql.split(/\r?\n/)) {
    if (!buf && (line.startsWith('--') || !line.trim())) continue;
    buf += (buf ? '\n' : '') + line;
    if (/;\s*$/.test(line)) {
      const stmt = buf.trim();
      buf = '';
      // Session settings of pg_dump are not needed (and set_config('search_path','') would break unqualified names).
      if (/^SET\s/i.test(stmt) || /^SELECT pg_catalog\.set_config/i.test(stmt)) continue;
      out.push(stmt.replace(/;\s*$/, ''));
    }
  }
  return out;
}

async function main() {
  const force = process.argv.includes('--force');
  if (!fs.existsSync(SEED_FILE)) {
    console.log(`[costing-seed] ${SEED_FILE} not found: skipped`);
    return;
  }
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.$queryRawUnsafe('SELECT COUNT(*)::int AS n FROM "CostingEstimateSetting"');
    const existing = Number(rows[0].n);
    if (existing > 0 && !force) {
      console.log(`[costing-seed] ${existing} costing estimate setting(s) present: skipped`);
      return;
    }
    const list = statements(fs.readFileSync(SEED_FILE, 'utf8'));
    await prisma.$transaction(
      async (tx) => {
        for (const stmt of list) await tx.$executeRawUnsafe(stmt);
      },
      { timeout: 120000, maxWait: 30000 }
    );
    const after = await prisma.$queryRawUnsafe(
      'SELECT (SELECT COUNT(*)::int FROM "CostingEstimateSetting") AS settings, (SELECT COUNT(*)::int FROM "RawMaterialPrice") AS prices, (SELECT COUNT(*)::int FROM "CostingExchangeRate") AS fx'
    );
    console.log(`[costing-seed] applied ${list.length} statements: ${JSON.stringify(after[0])}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[costing-seed] failed:', err && err.message ? err.message : err);
  process.exit(1);
});
