// Guards for scripts that write test data or run the whole suite against a database (npm run test:full,
// npm run seed:test-accounts). Pure: every input is passed in, nothing is read from the environment here.

/** A database meant for tests: its name ends in test, dev or e2e as a whole word (eland_test, energya_dev, eland_e2e). */
export const TEST_DATABASE_NAME_PATTERN = /(^|_)(test|dev|e2e)$/;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** @param {string | undefined} url @returns {{ name: string, host: string } | null} */
export function parseDatabaseUrl(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return { name: decodeURIComponent(parsed.pathname.replace(/^\//, '')), host: parsed.hostname };
  } catch {
    return null;
  }
}

/** @param {string} name */
export function isTestDatabaseName(name) {
  return TEST_DATABASE_NAME_PATTERN.test(name);
}

/**
 * Whether `npm run test:full` may migrate, seed and test this database.
 * @param {{ databaseUrl?: string, nodeEnv?: string, confirmDb?: string }} input
 * @returns {{ ok: true, dbName: string, warnings: string[] } | { ok: false, reason: string }}
 */
export function decideFullTestRun({ databaseUrl, nodeEnv, confirmDb }) {
  if (nodeEnv === 'production') return { ok: false, reason: 'NODE_ENV is production; test:full never runs there.' };
  const db = parseDatabaseUrl(databaseUrl);
  if (!db) return { ok: false, reason: 'DATABASE_URL is not set or is not a valid URL.' };
  if (!db.name) return { ok: false, reason: 'DATABASE_URL names no database.' };
  const confirmed = Boolean(confirmDb) && confirmDb === db.name;
  if (!isTestDatabaseName(db.name) && !confirmed) {
    return {
      ok: false,
      reason: `database "${db.name}" does not look like a test database (name ending in _test, _dev or _e2e). Set TEST_FULL_CONFIRM_DB=${db.name} to run on it anyway.`,
    };
  }
  const warnings = [];
  if (!LOCAL_HOSTS.has(db.host)) warnings.push(`the database host "${db.host}" is not localhost; make sure it is a test server.`);
  return { ok: true, dbName: db.name, warnings };
}

/**
 * Whether the one test-account seed may write to this database.
 * @param {{ databaseUrl?: string, nodeEnv?: string, optIn?: string }} input
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function decideTestAccountSeed({ databaseUrl, nodeEnv, optIn }) {
  if (nodeEnv === 'production') return { ok: false, reason: 'NODE_ENV is production; test accounts are never seeded there.' };
  if (optIn === '1') return { ok: true };
  const db = parseDatabaseUrl(databaseUrl);
  if (db && db.name && isTestDatabaseName(db.name)) return { ok: true };
  return {
    ok: false,
    reason: `database "${db?.name ?? ''}" is not a dev, test or e2e database (name ending in _dev, _test or _e2e). Set SEED_TEST_ACCOUNTS=1 to seed it anyway.`,
  };
}
