import { loginAs } from './harness.mjs';
import { refuseUnlessE2eServer } from './e2eEnv.mjs';
await refuseUnlessE2eServer(); // only the server server.sh started, on an _e2e database
const who = process.argv[2] || 'sales.local.1';
const s = await loginAs(who);
await s.settle(3000);
console.log('PATH', s.path());
console.log(s.text().slice(0, 3000));
console.log('ERRORS', JSON.stringify(s.takeErrors(), null, 1).slice(0, 3000));
console.log('LINKS', s.all('aside a, nav a').map(a => a.textContent.trim() + ' -> ' + a.getAttribute('href')).join('\n'));
s.close(); process.exit(0);
