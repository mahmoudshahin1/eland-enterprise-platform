// The app must start in the browser:
//  1. the run's own bundle is the normal one (node built-ins as Vite's throwing browser externals), and it boots;
//  2. the real production build (`vite build`, into a temp dir, never the tracked dist/) succeeds, and its
//     index.html + ES-module chunks boot in jsdom to the login page and sign in.
// E2E_NODE_BUILTINS=lenient (opt-in only) builds the run bundle with stand-ins; this step then builds a separate
// normal bundle for check 1 and says the rest of the run used the lenient one.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bundleIsLenient } from '../harness.mjs';
import { APP_ROOT as APP, BUILD as MAIN, BUILD_STRICT as STRICT, SCRIPTS, VITE_DIST_OUT as VITE_DIST, scriptFileUrl } from '../e2eEnv.mjs';

function probe(env, label, { login = false } = {}) {
  const code = `
    import { Session, password } from ${JSON.stringify(scriptFileUrl('harness.mjs'))};
    const s = new Session(${JSON.stringify(label)});
    try {
      await s.open('/login');
      await s.waitFor(() => s.document.getElementById('email'), { timeout: 30000, what: 'login form' });
      console.log('BOOT-OK');
      if (${login}) { await s.login('sales.local.1', password()); console.log('LOGIN-OK ' + s.path()); }
    } catch (e) { console.log('BOOT-FAIL ' + (e && e.stack || e)); }
    for (const e of s.takeErrors()) console.log('APP-ERROR ' + e.msg.slice(0, 400));
    s.close(); process.exit(0);`;
  const p = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 180000 });
  return (p.stdout || '') + (p.stderr || '');
}
const firstErrors = (out) => out.split('\n').filter((l) => /Error|APP-ERROR|at src\//.test(l)).slice(0, 8).join(' | ').slice(0, 600);

export async function appBoot(ctx, report) {
  // 1. The run's bundle.
  const lenientRun = process.env.E2E_NODE_BUILTINS === 'lenient';
  const mainLenient = bundleIsLenient(MAIN);
  report.check('Run uses the normal app bundle (no node built-in stand-ins)', !mainLenient || lenientRun,
    mainLenient ? (lenientRun ? '' : `${MAIN}/app.js is a lenient build; rebuild with node build.mjs`) : '');
  let dir = MAIN;
  if (mainLenient) {
    report.note('E2E_NODE_BUILTINS=lenient: the rest of this run uses the LENIENT bundle; building a normal bundle for the boot check.');
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'build.mjs'), APP, STRICT], { encoding: 'utf8', env: { ...process.env, E2E_NODE_BUILTINS: '' } });
    if (r.status !== 0 || !fs.existsSync(STRICT + '/app.js')) { report.check('Normal app bundle builds', false, (r.stderr || r.stdout).slice(-300)); return; }
    dir = STRICT;
  }
  const out = probe({ E2E_BUILD: dir, E2E_NODE_BUILTINS: '', E2E_VITE_DIST: '' }, 'boot-bundle');
  const ok = /BOOT-OK/.test(out) && !/APP-ERROR/.test(out);
  report.check('App starts in the browser (client bundle with Vite browser externals)', ok, ok ? '' : firstErrors(out));
  if (!ok) report.note(`App start failure (normal bundle): ${out.slice(0, 1500)}`);

  // 2. The real production build.
  if (process.env.E2E_VITE_SKIP_BUILD !== '1') {
    // npx is npx.cmd on Windows, which needs a shell; the shell splits arguments on spaces, so the output folder is
    // quoted there (JSON.stringify gives "C:\\...\\vite-dist", which cmd reads as one argument).
    const win = process.platform === 'win32';
    const outDir = win ? JSON.stringify(VITE_DIST) : VITE_DIST;
    const b = spawnSync('npx', ['vite', 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], { cwd: APP, encoding: 'utf8', timeout: 300000, env: process.env, shell: win });
    const bout = (b.stdout || '') + (b.stderr || '');
    const built = b.status === 0 && fs.existsSync(VITE_DIST + '/index.html');
    report.check('vite build succeeds (into a temp dir)', built, built ? '' : bout.slice(-400));
    if (!built) return;
    const warns = bout.split('\n').filter((l) => /externalized|error/i.test(l));
    if (warns.length) report.note(`vite build warnings: ${warns.slice(0, 5).join(' | ').slice(0, 400)}`);
  }
  const vout = probe({ E2E_VITE_DIST: VITE_DIST }, 'boot-vite', { login: true });
  const vok = /BOOT-OK/.test(vout) && /LOGIN-OK/.test(vout) && !/APP-ERROR/.test(vout);
  report.check('Real Vite production build boots to the login page and signs in', vok, vok ? '' : firstErrors(vout));
  if (!vok) report.note(`Vite build start failure: ${vout.slice(0, 1500)}`);
}
