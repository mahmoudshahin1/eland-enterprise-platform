// Where the e2e harness finds the app, its own scripts and its work folder: environment variables with defaults
// relative to this repository (no machine-specific path). The shell scripts set the same values in env.sh.
//   E2E_APP_ROOT (the app checkout; default: this repository), E2E_SCRIPTS (default: this folder),
//   E2E_WORK (default: <app root>/.e2e-work, git-ignored), and under it the bundle, logs and state unless
//   E2E_BUILD, E2E_BUILD_STRICT, E2E_VITE_DIST_OUT, E2E_LOG_DIR, E2E_STATE are set. E2E_TOOLS: the node_modules
//   folder that holds jsdom (default: <work>/tools/node_modules).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pick = (value, fallback) => path.resolve(value && value.trim() ? value : fallback);

export const SCRIPTS = pick(process.env.E2E_SCRIPTS, here);
export const APP_ROOT = pick(process.env.E2E_APP_ROOT, path.join(here, '..', '..', '..'));
export const WORK = pick(process.env.E2E_WORK, path.join(APP_ROOT, '.e2e-work'));
export const BUILD = pick(process.env.E2E_BUILD, path.join(WORK, 'build'));
export const BUILD_STRICT = pick(process.env.E2E_BUILD_STRICT, path.join(WORK, 'build-strict'));
export const VITE_DIST_OUT = pick(process.env.E2E_VITE_DIST_OUT, path.join(WORK, 'vite-dist'));
export const LOG_DIR = pick(process.env.E2E_LOG_DIR, path.join(WORK, 'logs'));
export const STATE = pick(process.env.E2E_STATE, path.join(WORK, 'state.json'));
export const TOOLS = pick(process.env.E2E_TOOLS, path.join(WORK, 'tools', 'node_modules'));

/** A file:// URL for a path under the app root (Windows drive paths cannot be imported as plain strings). */
export function appFileUrl(rel) {
  return pathToFileURL(path.join(APP_ROOT, rel)).href;
}

/** Imports a module of the app (for example 'src/server/db.ts') from E2E_APP_ROOT. */
export function appImport(rel) {
  return import(appFileUrl(rel));
}

/** A file:// URL for one of these scripts (for code run with node -e). */
export function scriptFileUrl(rel) {
  return pathToFileURL(path.join(SCRIPTS, rel)).href;
}

/**
 * Throws unless DATABASE_URL may be used by the e2e scripts: the npm run test:full rules (never NODE_ENV=production,
 * DATABASE_URL_UNPOOLED on the same database, a test name), and, because resetFlow deletes every quotation, a name
 * ending in _e2e. Uses scripts/lib/testDatabaseGuard.mjs of the app.
 */
export async function assertE2eDatabase(env = process.env) {
  const { decideE2eRun } = await import(appFileUrl('scripts/lib/testDatabaseGuard.mjs'));
  const decision = decideE2eRun({ databaseUrl: env.DATABASE_URL, databaseUrlUnpooled: env.DATABASE_URL_UNPOOLED, nodeEnv: env.NODE_ENV });
  if (!decision.ok) throw new Error(`Refusing: ${decision.reason}`);
  for (const warning of decision.warnings) console.warn(`[e2e] Warning: ${warning}`);
  return decision;
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
