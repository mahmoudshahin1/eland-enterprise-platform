// Ad-hoc probe: node probe.mjs <user> <file.mjs>   (file exports default async (s, ctx) => {})
// The state file is the run's (E2E_STATE, default <E2E_WORK>/state.json); <file.mjs> is a path or a file:// URL.
import { loginAs, Session } from './harness.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { STATE, refuseUnlessE2eServer } from './e2eEnv.mjs';
await refuseUnlessE2eServer(); // only the server server.sh started, on an _e2e database
const [who, file] = process.argv.slice(2);
let s;
if (/^eland|customer/.test(who)) { s = new Session(who); await s.open('/login'); await s.login(who, process.env.DEMO_CUSTOMER_PASSWORD || 'Customer@2026!'); }
else s = await loginAs(who);
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
const mod = await import(/^file:/.test(file) ? file : pathToFileURL(path.resolve(file)).href);
try { await mod.default(s, { state, q: state.q }); } catch (e) { console.log('PROBE ERROR', e.message, e.screen || ''); }
const errs = s.takeErrors();
if (errs.length) console.log('ERRORS', JSON.stringify(errs).slice(0, 2000));
const bad = s.requests.filter((r) => r.status >= 400);
if (bad.length) console.log('HTTP>=400', bad.map((r) => `${r.method} ${r.url} ${r.status}`).join(' ; ').slice(0, 1500));
s.close(); process.exit(0);
