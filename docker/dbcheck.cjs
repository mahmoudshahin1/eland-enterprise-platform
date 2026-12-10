// Small database probe for docker/entrypoint.sh (no secrets printed).
//   node docker/dbcheck.cjs wait     -> exits 0 once SELECT 1 succeeds (up to ~120 s)
//   node docker/dbcheck.cjs cables   -> prints the CableMaster row count (0 if the table is missing)
const { PrismaClient } = require('@prisma/client');

async function main() {
  const mode = process.argv[2] || 'wait';
  const prisma = new PrismaClient();
  try {
    if (mode === 'wait') {
      for (let i = 1; i <= 60; i++) {
        try {
          await prisma.$queryRawUnsafe('SELECT 1');
          console.log('[entrypoint] database is reachable');
          return;
        } catch (err) {
          if (i === 60) throw err;
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    }
    if (mode === 'cables') {
      try {
        const rows = await prisma.$queryRawUnsafe('SELECT COUNT(*)::int AS n FROM "CableMaster"');
        console.log(String(rows[0].n));
      } catch {
        console.log('0');
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[entrypoint] database check failed:', err && err.message ? err.message : err);
  process.exit(1);
});
