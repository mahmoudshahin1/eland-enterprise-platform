// Every test account signs in through the real login form and lands on a page that renders: no app error, no
// server error, not left on /login. Covers every role (and both customer kinds: Eland VIP and standard).
import { loginAs } from '../harness.mjs';
import { E2E_ACCOUNTS } from '../accounts.mjs';

export async function allAccountsSignIn(ctx, report) {
  const roles = new Set();
  for (const account of E2E_ACCOUNTS) {
    let s;
    try {
      s = await loginAs(account.username, '/login', { design: 'as-is' });
      await s.settle(1500);
      const main = s.document.querySelector('main') || s.document.body;
      const text = s.text(main);
      const errors = s.takeErrors();
      const serverErrors = s.requests.filter((r) => r.status >= 500).map((r) => `${r.method} ${r.url.split('?')[0]} ${r.status}`);
      const ok = !/\/login/.test(s.path()) && text.length > 40 && !/Something went wrong|Unexpected Application Error/.test(text) && errors.length === 0 && serverErrors.length === 0;
      report.check(`${account.username} (${account.role}) signs in and lands on ${s.path()}`, ok,
        ok ? '' : `${text.slice(0, 160)}${errors.length ? ' :: ERR ' + errors.map((e) => e.msg).join(';').slice(0, 200) : ''}${serverErrors.length ? ' :: HTTP ' + serverErrors.join(', ') : ''}`);
      if (ok) roles.add(account.role);
    } catch (e) {
      report.check(`${account.username} (${account.role}) signs in`, false, e.message);
    } finally {
      s?.close();
    }
  }
  const allRoles = new Set(E2E_ACCOUNTS.map((a) => a.role));
  report.check(`Every role signed in (${roles.size} of ${allRoles.size})`, roles.size === allRoles.size, [...allRoles].filter((r) => !roles.has(r)).join(', '));
}
