// Where the e2e harness finds the app, its own scripts and its work folder: environment variables with defaults
// relative to this repository (no machine-specific path). The shell scripts set the same values in env.sh.
//   E2E_APP_ROOT (the app checkout; default: this repository), E2E_SCRIPTS (default: this folder),
//   E2E_WORK (default: <app root>/.e2e-work, git-ignored), and under it the bundle, logs and state unless
//   E2E_BUILD, E2E_BUILD_STRICT, E2E_VITE_DIST_OUT, E2E_LOG_DIR, E2E_STATE are set. E2E_TOOLS: the node_modules
//   folder that holds jsdom (default: <work>/tools/node_modules). E2E_BASE / E2E_PORT: the server (127.0.0.1:3847).
//   The steps run only against the server server.sh or cleanInstall.sh started (its pid in <work>/server.pid, the
//   address it was started on in <work>/server.base, which must equal BASE).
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
export const BASE = process.env.E2E_BASE || `http://127.0.0.1:${process.env.E2E_PORT || 3847}`;
/** The pid of the server server.sh / cleanInstall.sh started (server.winpid: its Windows pid, written by Git Bash). */
export const SERVER_PID_FILE = path.join(WORK, 'server.pid');
export const SERVER_WINPID_FILE = path.join(WORK, 'server.winpid');
/** The address (E2E_BASE) the server was started on, written by server.sh / cleanInstall.sh. */
export const SERVER_BASE_FILE = path.join(WORK, 'server.base');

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

/** Whether a process with this pid runs (EPERM: it runs under another user). */
export function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return Boolean(e && e.code === 'EPERM');
  }
}

/**
 * Whether the steps may run: the server server.sh (or cleanInstall.sh) started is still running, and it was started on
 * the same address (E2E_BASE) as this run's, so the steps can never reach another server that answers on this run's
 * port (for example npm run dev). Pure: the pid and base files' text (null when missing), this run's base and the
 * liveness check are passed in. On Windows Node needs the Windows pid that Git Bash wrote to server.winpid (the MSYS pid
 * in server.pid is not a Windows pid), so a missing server.winpid is refused there; elsewhere the pid in server.pid.
 * Residual risk: if the server stopped without server.sh, a reused pid can look alive; restart with server.sh first.
 * @param {{ pidText: string | null, winPidText?: string | null, baseText?: string | null, base?: string, platform?: string, isAlive: (pid: number) => boolean, pidFile?: string }} input
 * @returns {{ ok: true, pid: number } | { ok: false, reason: string }}
 */
export function decideE2eServer({ pidText, winPidText = null, baseText = null, base = BASE, platform = process.platform, isAlive, pidFile = SERVER_PID_FILE }) {
  const start = `start the e2e server with server.sh first (bash docs/handoff/e2e/server.sh); the steps drive only that server`;
  if (pidText == null) return { ok: false, reason: `no ${pidFile}: ${start}.` };
  let text = pidText;
  if (platform === 'win32') {
    if (winPidText == null || !winPidText.trim()) {
      return { ok: false, reason: `no Windows pid next to ${pidFile} (server.winpid): run server.sh from Git Bash so it records server.winpid.` };
    }
    text = winPidText;
  }
  const pid = Number(text.trim());
  if (!Number.isInteger(pid) || pid <= 0) return { ok: false, reason: `${pidFile} holds no pid: ${start}.` };
  if (!isAlive(pid)) return { ok: false, reason: `the server in ${pidFile} (pid ${pid}) is not running: ${start}.` };
  if (baseText == null || !baseText.trim()) {
    return { ok: false, reason: `the e2e server did not record the address it runs on (server.base): restart it with server.sh.` };
  }
  const recorded = baseText.trim();
  if (recorded !== base) {
    return {
      ok: false,
      reason: `the e2e server runs on ${recorded}, but E2E_BASE is ${base}; export the same E2E_PORT (export E2E_PORT=...) in this shell, so every e2e script uses that port.`,
    };
  }
  return { ok: true, pid };
}

/** decideE2eServer on this machine's pid and base files and BASE; throws with the reason when the steps may not run. */
export function assertE2eServer() {
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
  const decision = decideE2eServer({
    pidText: read(SERVER_PID_FILE),
    winPidText: read(SERVER_WINPID_FILE),
    baseText: read(SERVER_BASE_FILE),
    base: BASE,
    isAlive: processIsAlive,
  });
  if (!decision.ok) throw new Error(`Refusing: ${decision.reason}`);
  return decision;
}

/** Throws unless something answers on BASE/api/health (the server started but may not be up yet, or died). */
export async function assertE2eServerAnswers(base = BASE) {
  try {
    await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(10000) });
  } catch (e) {
    throw new Error(`Refusing: nothing answers on ${base}/api/health (${e instanceof Error ? e.message : e}); restart it with server.sh.`);
  }
}

/**
 * Every script that drives the server (run.mjs, probe.mjs, smoke.mjs, look.mjs, explore.mjs) calls this first: exits
 * with the reason unless DATABASE_URL passes the e2e guard and the server server.sh started is running and answers.
 */
export async function refuseUnlessE2eServer() {
  try {
    await assertE2eDatabase();
    assertE2eServer();
    await assertE2eServerAnswers();
  } catch (e) {
    console.error(`[e2e] ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
