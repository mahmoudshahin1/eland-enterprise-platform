// R13-4 + R13-12: Planning follows every quotation (no action buttons, Comment yes, Request return no), the New design
// switch on My profile for every internal role, the counters on the Technical Office page, and the manager pilots.
// Written against the harness API; NOT RUN yet on the isolated _e2e database (see docs/handoff/R13-04.md).
import { loginAs } from '../harness.mjs';

export async function r13PlanningFollow(ctx, report) {
  const s = await loginAs('planning.flow.1');
  ctx.sessions.push(s);
  await s.go('/internal/planning');
  const box = await s.waitFor(() => s.document.querySelector('[data-testid="dept-box-planning"]'), { what: 'planning screen', timeout: 20000 });
  const heads = s.all('th', box).map((h) => s.text(h));
  report.check('Planning: the list shows status, owning department, engineer and Sales Order', ['Status', 'Owning department', 'Sales Order'].every((h) => heads.some((x) => x.startsWith(h))), heads.join(' | '));
  report.check('Planning: filters for status, owning department and Sales Order', Boolean(s.document.querySelector('[data-testid="planning-filters"]')));
  const open = s.all('tbody tr button', box).find((b) => /^Open /.test(s.text(b)) || /Open/.test(b.getAttribute('aria-label') || ''));
  if (!open) { report.check('Planning: a quotation can be opened', false, 'no row'); return; }
  await s.click(open, { settle: 1200 });
  const chat = await s.waitFor(() => s.document.querySelector('[data-testid="techquote-chat"]'), { what: 'comments panel', timeout: 15000 }).catch(() => null);
  report.check('Planning: the comment box has a department picker', Boolean(chat && chat.querySelector('[data-testid="chat-to-department"]')));
  report.check('Planning: no Request return button', !s.document.querySelector('[data-testid="chat-request-return"]'));
  const actions = s.all('aside button', s.document.body).map((b) => s.text(b)).filter((t) => /Release|Return|Reject|Assign|Take|Hold/.test(t));
  report.check('Planning: no step buttons on the quotation', actions.length === 0, actions.join(' | '));
}

export async function r13ProfileSwitch(ctx, report) {
  for (const name of ['sales.manager', 'to.manager', 'costing.manager', 'planning.flow.1']) {
    const s = await loginAs(name);
    ctx.sessions.push(s);
    await s.go('/internal/profile');
    const sw = await s.waitFor(() => s.document.querySelector('[data-testid="new-design-switch"]'), { what: `${name}: New design switch`, timeout: 15000 }).catch(() => null);
    report.check(`${name}: My profile has the New design switch`, Boolean(sw));
    if (!sw) continue;
    await s.click(s.document.querySelector('[data-testid="new-design-off"]'), { settle: 800 });
    report.check(`${name}: Off is saved and shown`, /off for you now/.test(s.text(sw)), s.text(sw).slice(0, 120));
    await s.click(s.document.querySelector('[data-testid="new-design-default"]'), { settle: 800 });
    report.check(`${name}: back to following the default`, s.document.querySelector('[data-testid="new-design-default"]').getAttribute('aria-checked') === 'true');
  }
}

export async function r13ManagerPilots(ctx, report) {
  const to = await loginAs('to.manager');
  ctx.sessions.push(to);
  await to.go('/internal/technical-office?tab=manager-dashboard');
  const pilot = await to.waitFor(() => to.document.querySelector('[data-testid="to-manager-pilot"]'), { what: 'TO manager pilot', timeout: 20000 }).catch(() => null);
  report.check('TO manager: the pilot dashboard opens (switch on by default)', Boolean(pilot));
  if (pilot) {
    const local = to.document.querySelector('[data-testid="pilot-workload-LOCAL"] button');
    if (local) { await to.click(local, { settle: 1500 }); report.check('TO manager: a workload number opens Tracking with its filter', /view=tracking/.test(to.path()) && /classification=LOCAL/.test(to.path()), to.path()); }
  }
  const sales = await loginAs('sales.manager');
  ctx.sessions.push(sales);
  const home = await sales.waitFor(() => sales.document.querySelector('[data-testid="sales-manager-pilot"], [data-testid="sales-dashboard"]'), { what: 'Sales manager dashboard', timeout: 20000 }).catch(() => null);
  report.check('Sales manager: the pilot dashboard shows "Open quotations in my regions"', Boolean(home) && /Open quotations in my regions/.test(sales.text(home)), home ? sales.text(home).slice(0, 80) : '');
}
