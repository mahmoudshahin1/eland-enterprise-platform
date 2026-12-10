import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDatabaseUrl } from './db';

test('normalizeDatabaseUrl correctly injects -pooler for neon hosts', () => {
  const directUrl = 'postgresql://neondb_owner:pass@ep-twilight-sun-b4q3sdni.c-6.us-east-2.aws.neon.tech/neondb';
  const pooledUrl = normalizeDatabaseUrl(directUrl);
  assert.match(pooledUrl!, /ep-twilight-sun-b4q3sdni-pooler\.c-6\.us-east-2\.aws\.neon\.tech/);
  assert.match(pooledUrl!, /sslmode=require/);
  assert.match(pooledUrl!, /connect_timeout=15/);
});

test('normalizeDatabaseUrl preserves already pooled URLs', () => {
  const pooled = 'postgresql://neondb_owner:pass@ep-twilight-sun-b4q3sdni-pooler.c-6.us-east-2.aws.neon.tech/neondb?sslmode=require&connect_timeout=15';
  const result = normalizeDatabaseUrl(pooled);
  assert.equal(result, pooled);
  assert.equal((result!.match(/-pooler/g) || []).length, 1);
});
