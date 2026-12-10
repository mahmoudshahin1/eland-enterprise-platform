import { PrismaClient } from '@prisma/client';

const url = process.env.DATABASE_URL;
const expectedName = process.env.TARGET_DB_NAME;
const allow = process.env.ALLOW_DESTRUCTIVE_DB === '1';

if (!url) throw new Error('DATABASE_URL is required');
if (!expectedName) throw new Error('TARGET_DB_NAME is required for database operations');
if (!allow) throw new Error('Set ALLOW_DESTRUCTIVE_DB=1 only after confirming the target database');

const client = new PrismaClient({ datasources: { db: { url } } });
try {
  const rows = await client.$queryRaw<Array<{ name: string; host: string | null }>>`
    SELECT current_database() AS name, inet_server_addr()::text AS host
  `;
  const row = rows[0];
  if (!row || row.name !== expectedName) {
    throw new Error(`Target database mismatch: expected ${expectedName}, received ${row?.name ?? 'unknown'}`);
  }
  console.log(JSON.stringify({ ok: true, database: row.name, host: row.host }));
} finally {
  await client.$disconnect();
}
