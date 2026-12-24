// Shared helpers for the Task 8.5 materials investigation. READ-ONLY by construction:
// every psql call runs with default_transaction_read_only=on; only SELECT SQL is passed in.
import { execFileSync } from 'node:child_process';
import XLSX from 'xlsx';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FILE1 = 'Energya_C2_Data_1_Cables_Drums.xlsx';
export const FILE1_PATH = path.resolve('data/c2-source', FILE1);
export const DEV = 'eland-enterprise-platform-db';
export const APP = 'energya-quotation-db';
export const OUT_DIR = path.resolve('docs/import-center/task-8.5-final/data');
export const CACHE_DIR = path.join(os.tmpdir(), 'c2-materials-cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });

export function psqlJson<T = any>(container: string, select: string): T[] {
  if (!/^\s*select\b/i.test(select) && !/^\s*with\b/i.test(select)) throw new Error('only SELECT/WITH allowed');
  const sql = `select coalesce(json_agg(t),'[]'::json) from (${select}) t;`;
  const out = execFileSync(
    'docker',
    ['exec', '-i', '-e', 'PGOPTIONS=-c default_transaction_read_only=on', container, 'sh', '-c', 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1'],
    { input: sql, maxBuffer: 1024 * 1024 * 1024, encoding: 'utf8' },
  );
  return JSON.parse(out.trim());
}
export function currentDb(container: string): string {
  const out = execFileSync('docker', ['exec', '-i', '-e', 'PGOPTIONS=-c default_transaction_read_only=on', container, 'sh', '-c', 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'], { input: 'select current_database();', encoding: 'utf8' });
  return out.trim();
}
export function readWorkbookSheet(name: string): Record<string, any>[] {
  const wb = XLSX.read(fs.readFileSync(FILE1_PATH), { type: 'buffer' });
  return XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[name], { defval: null, raw: true });
}
/** Source row numbers: header is row 1, so data index i (0-based) is Excel row i+2. */
export const excelRow = (i: number) => i + 2;
export const cacheFile = (n: string) => path.join(CACHE_DIR, n);
export const wj = (f: string, v: unknown) => fs.writeFileSync(f, JSON.stringify(v, null, 2));
// Documented normalization used for "normalized" matching: trim, uppercase, strip whitespace, '-', '_', '.', '/'
export const norm = (s: unknown) => String(s ?? '').trim().toUpperCase().replace(/[\s\-_./]+/g, '');
