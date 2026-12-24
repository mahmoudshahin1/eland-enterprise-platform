// UI end-to-end runner. Usage: node run.mjs [step ...]   (no args = every step in order)
// Needs: the server server.sh started on E2E_BASE (an _e2e database), the app bundle built by build.mjs,
// TEST_ACCOUNTS_PASSWORD set. Refuses unless DATABASE_URL passes the e2e guard (checkDb.mjs) and the server in
// <E2E_WORK>/server.pid is running, was started on this run's E2E_BASE (<E2E_WORK>/server.base) and answers, so a
// direct `node run.mjs <step>` never drives another server.
// The state and the report go to the work folder (E2E_STATE, E2E_LOG_DIR; see e2eEnv.mjs), never into git.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_ROOT, LOG_DIR, STATE, ensureDir, refuseUnlessE2eServer } from './e2eEnv.mjs';
import { runTsxThroughNode } from './npxTsx.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
await refuseUnlessE2eServer();
runTsxThroughNode(APP_ROOT);
ensureDir(path.dirname(STATE));

class Report {
  constructor() { this.rows = []; this.notes = []; }
  check(name, ok, detail = '') {
    this.rows.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + String(detail).slice(0, 200) : ''}`);
  }
  note(t) { this.notes.push(t); console.log('      · ' + String(t).slice(0, 400)); }
}

const registry = {};
for (const f of fs.readdirSync(path.join(here, 'steps')).filter((f) => f.endsWith('.mjs')).sort()) {
  const mod = await import(pathToFileURL(path.join(here, 'steps', f)).href);
  for (const [k, v] of Object.entries(mod)) if (typeof v === 'function' && v.length === 2) registry[k] = v;
}
const ORDER = (process.env.E2E_ORDER || '').split(',').filter(Boolean);
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ORDER;
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
state.stamp ??= Date.now().toString(36).slice(-5).toUpperCase();
const report = new Report();
let failed = 0;
for (const name of wanted) {
  const fn = registry[name];
  if (!fn) { console.log(`no step ${name}; have ${Object.keys(registry).join(', ')}`); process.exit(2); }
  const ctx = { stamp: state.stamp, state, sessions: [] };
  console.log(`\n=== ${name} ===`);
  const t0 = Date.now();
  try {
    await fn(ctx, report);
  } catch (e) {
    failed++;
    report.check(`${name} crashed`, false, e.message);
    console.log(e.stack);
    if (e.screen) console.log('SCREEN:', e.screen);
  }
  for (const s of ctx.sessions) {
    const errs = s.takeErrors();
    if (errs.length) {
      report.check(`${name}: no app errors in ${s.name}`, false, errs.map((e) => e.msg).join(' | '));
      for (const e of errs) console.log('  APP-ERROR', e.kind, e.msg.slice(0, 1500), e.detail ? '\n' + String(e.detail).slice(0, 1500) : '');
    }
    s.close();
  }
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
  console.log(`--- ${name} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
const bad = report.rows.filter((r) => !r.ok);
console.log(`\n${report.rows.length - bad.length}/${report.rows.length} checks passed`);
fs.writeFileSync(path.join(ensureDir(LOG_DIR), 'last-report.json'), JSON.stringify(report, null, 2));
process.exit(bad.length || failed ? 1 : 0);
