// Sweep a role: land, then click every sidebar entry; print path, heading, text start, errors, failed requests.
// node --experimental-vm-modules --no-warnings explore.mjs <user> [maxChars] [extraPath ...]
import { loginAs, Session } from './harness.mjs';
import { refuseUnlessE2eServer } from './e2eEnv.mjs';
await refuseUnlessE2eServer(); // only the server server.sh started, on an _e2e database
const [who, max, ...extra] = process.argv.slice(2);
const MAX = Number(max) || 700;
let s;
if (who === 'eland.cables') { s = new Session(who); await s.open('/login'); await s.login(who, process.env.DEMO_CUSTOMER_PASSWORD || 'Customer@2026!'); }
else s = await loginAs(who);
await s.settle(2500);
const dump = (label) => {
  const main = s.document.querySelector('main') || s.document.body;
  const errs = s.takeErrors();
  const bad = s.requests.filter((r) => r.status >= 400); s.requests = [];
  console.log(`\n--- ${label} PATH ${s.path()}`);
  console.log(s.text(main).slice(0, MAX));
  console.log('BUTTONS:', s.all('button', main).map((b) => (b.textContent.trim() || b.getAttribute('aria-label') || '?').slice(0, 30) + (b.disabled ? '[x]' : '')).join(' | ').slice(0, 900));
  if (errs.length) console.log('ERRORS', JSON.stringify(errs).slice(0, 1500));
  if (bad.length) console.log('HTTP>=400', bad.map((r) => `${r.method} ${r.url} ${r.status}`).join(' ; ').slice(0, 1500));
};
dump('LANDING');
const nav = s.all('aside a, nav a').map((a) => ({ t: s.text(a), h: a.getAttribute('href') })).filter((x) => x.h);
console.log('\nMENU:', nav.map((x) => `${x.t} -> ${x.h}`).join(' | '));
const seen = new Set();
for (const n of nav) {
  if (seen.has(n.h)) continue; seen.add(n.h);
  const a = s.all('aside a, nav a').find((x) => x.getAttribute('href') === n.h);
  if (!a) continue;
  await s.click(a, { settle: 3000 });
  dump(`MENU ${n.t}`);
}
for (const p of extra) { await s.go(p); await s.settle(3000); dump(`GO ${p}`); }
s.close(); process.exit(0);
