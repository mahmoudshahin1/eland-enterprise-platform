// Dump what a user sees at a path: node look.mjs <user> <path> [waitText] [maxChars]
import { loginAs } from './harness.mjs';
import { refuseUnlessE2eServer } from './e2eEnv.mjs';
await refuseUnlessE2eServer(); // only the server server.sh started, on an _e2e database
const [who, p, waitText, max] = process.argv.slice(2);
const s = await loginAs(who);
if (p) await s.go(p);
if (waitText) await s.waitForText(waitText, { timeout: 20000 }).catch((e) => console.log('WAIT FAILED', waitText));
await s.settle(1500);
console.log('PATH', s.path());
const main = s.document.querySelector('main') || s.document.body;
console.log(s.text(main).slice(0, Number(max) || 4000));
console.log('BUTTONS:', s.all('button', main).map(b => (b.textContent.trim() || b.getAttribute('aria-label') || '?') + (b.disabled ? '[x]' : '')).filter(Boolean).join(' | ').slice(0, 2500));
console.log('ERRORS', JSON.stringify(s.takeErrors()).slice(0, 2000));
s.close(); process.exit(0);
