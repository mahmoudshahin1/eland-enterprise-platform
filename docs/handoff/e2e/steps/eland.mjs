// Eland (VIP) customer pages still load. Read only: nothing is created.
import { Session } from '../harness.mjs';

// eland.cables is a demo customer persona (identityService demo seed), not one of the TEST_ACCOUNTS accounts:
// its password is DEMO_CUSTOMER_PASSWORD, or the app's development default when that is not set.
const ELAND_PASSWORD = process.env.DEMO_CUSTOMER_PASSWORD || 'Customer@2026!';

export async function elandView(ctx, report) {
  const s = new Session('eland.cables');
  await s.open('/login');
  await s.login('eland.cables', ELAND_PASSWORD);
  ctx.sessions.push(s);
  const landing = s.path();
  report.check('Eland: customer signs in and lands on the customer portal', /customer|portal/i.test(landing) || s.has(/Eland/i), landing);
  report.note(`Eland landing: ${landing} :: ${s.text(s.document.querySelector('main') || s.document.body).slice(0, 400)}`);
  const navs = s.all('a, button').map((b) => s.text(b)).filter((t) => t && t.length < 40);
  report.note(`Eland nav: ${[...new Set(navs)].slice(0, 30).join(' | ')}`);
  report.check('Eland: no Technical Office path on customer pages', !s.has(/Technical Office path|Send to Technical Office/));
  // Open each sidebar entry that looks like a page and make sure it renders without an app error.
  const entries = s.all('aside a, aside button, nav a, nav button').filter((b) => /Inquir|Quot|Order|Request|Dashboard|Home|Cable/i.test(s.text(b)) && s.text(b).length < 40);
  const seen = new Set();
  for (const e of entries.slice(0, 8)) {
    const label = s.text(e);
    if (seen.has(label) || !s.document.contains(e)) continue;
    seen.add(label);
    await s.click(e, { settle: 1500 });
    const errs = s.takeErrors ? s.takeErrors() : [];
    const body = s.text(s.document.querySelector('main') || s.document.body);
    report.check(`Eland: "${label}" page loads`, body.length > 50 && !/Something went wrong|Unexpected Application Error/i.test(body) && errs.length === 0, `${s.path()} ${errs.join(' ; ').slice(0, 200)}`);
  }
}
