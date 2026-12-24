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

/** NODE_ENV trimmed and lower-cased, so " Production " still counts as production. @param {string | undefined} value */
export function normalizeNodeEnv(value) {
  return (value ?? '').trim().toLowerCase();
}

/** The SEED_TEST_ACCOUNTS opt-in: "1" or "true" (trimmed, any case). Shared by every test-account seed. @param {string | undefined} value */
export function isTestAccountSeedOptIn(value) {
  const v = (value ?? '').trim().toLowerCase();
  return v === '1' || v === 'true';
}

/**
 * Whether `npm run test:full` may migrate, seed and test this database.
 * `prisma migrate deploy` connects through directUrl = DATABASE_URL_UNPOOLED, so that URL must name the same database
 * on the same host as DATABASE_URL when it is set (runFullTests then passes it, or DATABASE_URL, to every step).
 * @param {{ databaseUrl?: string, databaseUrlUnpooled?: string, nodeEnv?: string, confirmDb?: string }} input
 * @returns {{ ok: true, dbName: string, warnings: string[] } | { ok: false, reason: string }}
 */
export function decideFullTestRun({ databaseUrl, databaseUrlUnpooled, nodeEnv, confirmDb }) {
  if (normalizeNodeEnv(nodeEnv) === 'production') return { ok: false, reason: 'NODE_ENV is production; test:full never runs there.' };
  const db = parseDatabaseUrl(databaseUrl);
  if (!db) return { ok: false, reason: 'DATABASE_URL is not set or is not a valid URL.' };
  if (!db.name) return { ok: false, reason: 'DATABASE_URL names no database.' };
  if (databaseUrlUnpooled) {
    const direct = parseDatabaseUrl(databaseUrlUnpooled);
    if (!direct || !direct.name) return { ok: false, reason: 'DATABASE_URL_UNPOOLED is set but is not a valid URL naming a database.' };
    if (direct.name !== db.name || direct.host !== db.host) {
      return {
        ok: false,
        reason: `DATABASE_URL_UNPOOLED names database "${direct.name}" on "${direct.host}", but DATABASE_URL names "${db.name}" on "${db.host}"; prisma migrate deploy would use DATABASE_URL_UNPOOLED. Unset it or point it at the same database.`,
      };
    }
  }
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

/** An e2e database: its name ends in e2e as a whole word (eland_e2e). */
export const E2E_DATABASE_NAME_PATTERN = /(^|_)e2e$/;

/**
 * Whether the e2e button harness (docs/handoff/e2e) may use this database. The npm run test:full rules (never
 * NODE_ENV=production, DATABASE_URL_UNPOOLED on the same database and host), and, because the harness's reset deletes
 * every quotation on it, a name ending in _e2e; TEST_FULL_CONFIRM_DB does not widen this.
 * @param {{ databaseUrl?: string, databaseUrlUnpooled?: string, nodeEnv?: string }} input
 * @returns {{ ok: true, dbName: string, warnings: string[] } | { ok: false, reason: string }}
 */
export function decideE2eRun({ databaseUrl, databaseUrlUnpooled, nodeEnv }) {
  // The name rule is the stricter one below, so test:full's own name refusal (which offers TEST_FULL_CONFIRM_DB) is
  // skipped by confirming the name here; every other test:full refusal still applies.
  const decision = decideFullTestRun({ databaseUrl, databaseUrlUnpooled, nodeEnv, confirmDb: parseDatabaseUrl(databaseUrl)?.name });
  if (!decision.ok) return decision;
  if (!E2E_DATABASE_NAME_PATTERN.test(decision.dbName)) {
    return {
      ok: false,
      reason: `the e2e harness deletes every quotation on its database, so it runs only on a database whose name ends in _e2e (DATABASE_URL names "${decision.dbName}").`,
    };
  }
  return decision;
}

/**
 * Whether the one test-account seed may write to this database.
 * The seed connects through src/server/db.ts, which uses DATABASE_URL and falls back to DATABASE_URL_UNPOOLED when
 * DATABASE_URL is unset; the name rule applies to that effective URL.
 * @param {{ databaseUrl?: string, databaseUrlUnpooled?: string, nodeEnv?: string, optIn?: string }} input
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function decideTestAccountSeed({ databaseUrl, databaseUrlUnpooled, nodeEnv, optIn }) {
  if (normalizeNodeEnv(nodeEnv) === 'production') return { ok: false, reason: 'NODE_ENV is production; test accounts are never seeded there.' };
  if (isTestAccountSeedOptIn(optIn)) return { ok: true };
  const effectiveUrl = databaseUrl || databaseUrlUnpooled;
  const source = databaseUrl ? 'DATABASE_URL' : 'DATABASE_URL_UNPOOLED';
  const db = parseDatabaseUrl(effectiveUrl);
  if (db && db.name && isTestDatabaseName(db.name)) return { ok: true };
  return {
    ok: false,
    reason: `database "${db?.name ?? ''}" (from ${source}) is not a dev, test or e2e database (name ending in _dev, _test or _e2e). Set SEED_TEST_ACCOUNTS=1 to seed it anyway.`,
  };
}

/**
 * The environment of each `npm run test:full` step. `prisma migrate deploy` uses directUrl = DATABASE_URL_UNPOOLED,
 * and the Prisma CLI (and dotenv in the scripts) fill unset variables from .env; setting it here, to itself or to
 * DATABASE_URL, means no step can reach a database other than the one decideFullTestRun checked.
 * @param {Record<string, string | undefined>} env @param {Record<string, string>} [extraEnv]
 */
export function fullTestStepEnv(env, extraEnv = {}) {
  return { ...env, DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED || env.DATABASE_URL, ...extraEnv };
}
