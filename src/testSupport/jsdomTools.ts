/**
 * Test support only (never imported by the app): where the jsdom click tests find jsdom, which is not a project
 * dependency. The same default as the e2e harness (docs/handoff/e2e/e2eEnv.mjs): <repo>/.e2e-work/tools/node_modules
 * (git-ignored), filled once with `npm i --prefix .e2e-work/tools jsdom@31.3.0`. E2E_TOOLS (that node_modules folder)
 * and JSDOM_PATH (the jsdom folder itself, for the two DB-backed button tests) override it.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository root (this file is <repo>/src/testSupport/jsdomTools.ts). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The node_modules folder that holds jsdom: E2E_TOOLS, or <repo>/.e2e-work/tools/node_modules. */
export function jsdomToolsDir(env: Record<string, string | undefined> = process.env): string {
  const set = env.E2E_TOOLS?.trim();
  return set ? set : path.join(REPO_ROOT, '.e2e-work', 'tools', 'node_modules');
}

/** The jsdom package folder: JSDOM_PATH, or jsdom inside jsdomToolsDir(). */
export function jsdomPackageDir(env: Record<string, string | undefined> = process.env): string {
  const set = env.JSDOM_PATH?.trim();
  return set ? set : path.join(jsdomToolsDir(env), 'jsdom');
}

/** The skip reason the jsdom tests show when jsdom is missing. */
export const JSDOM_MISSING = 'jsdom is not available (npm i --prefix .e2e-work/tools jsdom@31.3.0, or set E2E_TOOLS)';
