// Ad-hoc probe: node probe.mjs <user> <file.mjs>   (file exports default async (s, ctx) => {})
import { loginAs, Session } from './harness.mjs';
import fs from 'node:fs';
const [who, file] = process.argv.slice(2);
let s;
if (/^eland|customer/.test(who)) { s = new Session(who); await s.open('/login'); await s.login(who, process.env.DEMO_CUSTOMER_PASSWORD || 'Customer@2026!'); }
else s = await loginAs(who);
const state = JSON.parse(fs.readFileSync('/home/user/e2e-scripts/state-r2.json', 'utf8'));
const mod = await import(file);
try { await mod.default(s, { state, q: state.q }); } catch (e) { console.log('PROBE ERROR', e.message, e.screen || ''); }
const errs = s.takeErrors();
if (errs.length) console.log('ERRORS', JSON.stringify(errs).slice(0, 2000));
const bad = s.requests.filter((r) => r.status >= 400);
if (bad.length) console.log('HTTP>=400', bad.map((r) => `${r.method} ${r.url} ${r.status}`).join(' ; ').slice(0, 1500));
s.close(); process.exit(0);
