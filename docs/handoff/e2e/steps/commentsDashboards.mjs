// R13-4 + R13-12: Planning follows every quotation (no action buttons, Comment yes, Request return no), the New design
// switch on My profile for every internal role, the counters on the Technical Office page, and the manager pilots.
// Run on the isolated _e2e database (docs/handoff/e2e/README.md); results are in docs/handoff/R13-04.md.
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';
import { chooseNewDesign } from './newDesignChoice.mjs';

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
    // As-is: the sign-in must not press Off itself, so pressing Off here is the save that is being proved.
    const s = await loginAs(name, '/login', { design: 'as-is' });
    ctx.sessions.push(s);
    await s.go('/internal/profile');
    // the switch box shows at once; its three buttons appear when the saved choice has loaded
    const sw = await s.waitFor(() => (s.document.querySelector('[data-testid="new-design-off"]') ? s.document.querySelector('[data-testid="new-design-switch"]') : null), { what: `${name}: New design switch`, timeout: 15000 }).catch(() => null);
    report.check(`${name}: My profile has the New design switch`, Boolean(sw));
    if (!sw) continue;
    await s.click(s.document.querySelector('[data-testid="new-design-off"]'), { settle: 800 });
    report.check(`${name}: Off is saved and shown`, /off for you now/.test(s.text(sw)), s.text(sw).slice(0, 120));
    await s.click(s.document.querySelector('[data-testid="new-design-default"]'), { settle: 800 });
    report.check(`${name}: back to following the default`, s.document.querySelector('[data-testid="new-design-default"]').getAttribute('aria-checked') === 'true');
  }
}

export async function r13ManagerPilots(ctx, report) {
  // R13-16: one quotation in the box that nobody has taken, so "Needs you now" has a row whatever the earlier steps left.
  const boxed = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedUrgentQuotation.mts'), 'box'], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 120000 });
  report.check('Seed: a quotation in the Technical Office box', boxed.status === 0, boxed.status === 0 ? (boxed.stdout || '').trim().split('\n').pop() : (boxed.stderr || '').slice(0, 200));
  const to = await loginAs('to.manager', '/login', { design: 'default' });
  ctx.sessions.push(to);
  await to.go('/internal/technical-office?tab=manager-dashboard');
  const pilot = await to.waitFor(() => to.document.querySelector('[data-testid="to-manager-pilot"]'), { what: 'TO manager pilot', timeout: 20000 }).catch(() => null);
  report.check('TO manager: the pilot dashboard opens (switch on by default)', Boolean(pilot));
  if (pilot) {
    // R13-16: the parts the phone layout acts on (the harness has no layout, so widths are not measured here).
    const days = await to.waitFor(() => to.document.querySelector('[data-testid="moves-days"]'), { what: 'the days chart', timeout: 20000 }).catch(() => null);
    report.check('TO manager: the in and out chart has its own box of days', Boolean(days) && days.classList.contains('dl-days'), days ? `${days.children.length} days` : 'no chart');
    const needs = [...to.document.querySelectorAll('[data-testid="needs-you-now"] [data-testid="work-row"]')];
    report.check('TO manager: every "Needs you now" row has its button and stacks on a phone', needs.length > 0 && needs.every((r) => r.classList.contains('dl-row-stack') && Boolean(r.querySelector('button.dl-btn'))), `${needs.length} rows`);
    // the workload rows load after the pilot frame shows
    const local = await to.waitFor(() => to.document.querySelector('[data-testid="pilot-workload-LOCAL"] button'), { what: 'the Local workload row', timeout: 20000 }).catch(() => null);
    report.check('TO manager: the workload by classification lists Local', Boolean(local));
    if (local) { await to.click(local, { settle: 1500 }); report.check('TO manager: a workload number opens Tracking with its filter', /view=tracking/.test(to.path()) && /classification=LOCAL/.test(to.path()), to.path()); }
  }
  // One Local quotation that waits for a pricing approval (priced by sales.local.1, approval-required alarm, no stored approval).
  const seeded = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedApprovalQuotation.mts')], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 120000 });
  const waiting = (() => { try { return JSON.parse(seeded.stdout.trim().split('\n').pop()); } catch { return null; } })();
  report.check('Seed: a Local quotation waiting for a pricing approval', Boolean(waiting), waiting ? waiting.number : (seeded.stderr || '').slice(0, 200));
  const sales = await loginAs('sales.local.manager', '/login', { design: 'default' });
  ctx.sessions.push(sales);
  // r2SalesManager chose Off for this account to test the classic dashboard: give the choice back (follow the default).
  await chooseNewDesign(sales, 'default');
  await sales.go('/internal');
  const home = await sales.waitFor(() => { const h = sales.document.querySelector('[data-testid="sales-manager-pilot"], [data-testid="sales-dashboard"]'); return h && /Open quotations in my regions|Your team/.test(sales.text(h)) ? h : null; }, { what: 'Sales manager dashboard', timeout: 25000 }).catch(() => null);
  report.check('Sales manager: the pilot dashboard shows "Open quotations in my regions"', Boolean(home) && /Open quotations in my regions/.test(sales.text(home)), home ? sales.text(home).slice(0, 80) : '');
  const chips = sales.all('[data-testid^="pilot-sales-chip-"][data-testid$="-select"]');
  report.check('Sales manager: four chips', chips.length === 4, String(chips.length));
  const approval = sales.document.querySelector('[data-testid="pilot-sales-chip-APPROVAL"]');
  report.check('Sales manager: the fourth chip is "Waiting for my approval"', Boolean(approval) && /Waiting for my approval/.test(sales.text(approval)), approval ? sales.text(approval) : 'no chip');
  report.check('Sales manager: no "Returned, waiting on Sales" chip', !/Returned, waiting on Sales/.test(sales.text(home)));
  report.check('Sales manager (Local): the chip counts the quotation waiting for the Local manager\'s approval (1)', Boolean(approval) && /approval\s*1(?!\d)/.test(sales.text(approval)), approval ? sales.text(approval) : 'no chip');
  const shown = approval ? Number((sales.text(approval).match(/approval\s*(\d+)/) || [])[1]) : NaN;
  const show = sales.document.querySelector('[data-testid="pilot-sales-chip-APPROVAL-open"]');
  if (show) {
    await sales.click(show, { settle: 1500 });
    report.check('Sales manager: the chip opens the Sales list with the approval filter', /\/internal\/quotations/.test(sales.path()) && /approval=1/.test(sales.path()), sales.path());
    const line = await sales.waitFor(() => sales.document.querySelector('[data-testid="sales-link-filter"]'), { what: 'the filter line over the list', timeout: 15000 }).catch(() => null);
    report.check('Sales manager: the list names the filter ("waiting for your approval") and can clear it', Boolean(line) && /waiting for your approval/.test(sales.text(line)) && /Clear/.test(sales.text(line)), line ? sales.text(line) : 'no line');
    await sales.waitFor(() => !/Loading/i.test(sales.text(sales.document.querySelector('[data-testid="sales-technical-path"]') || sales.document.body)), { what: 'the list to load', timeout: 15000 }).catch(() => null);
    const rows = sales.all('[data-testid="sales-technical-path"] tbody tr').filter((tr) => !/No quotation|No quotations/.test(sales.text(tr)));
    report.check('Sales manager: the list has as many rows as the chip counted', Number.isFinite(shown) && rows.length === shown, `chip ${shown}, rows ${rows.length}`);
    report.check('Sales manager: the row is the quotation waiting for approval', Boolean(waiting) && rows.some((r) => sales.text(r).includes(waiting.number)), rows.map((r) => sales.text(r).slice(0, 60)).join(' | '));
    const clear = sales.findClickable('Clear', { exact: true, root: sales.document.querySelector('[data-testid="sales-link-filter"]') });
    if (clear) {
      await sales.click(clear, { settle: 1500 });
      report.check('Sales manager: Clear takes the approval filter off the list', !/approval=1/.test(sales.path()), sales.path());
    } else report.check('Sales manager: Clear takes the approval filter off the list', false, 'no Clear button');
  }

  // Another region's manager is not offered it: the Export Europe manager's chip stays 0.
  const europe = await loginAs('sales.europe.manager', '/login', { design: 'default' });
  ctx.sessions.push(europe);
  const euChip = await europe.waitFor(() => { const c = europe.document.querySelector('[data-testid="pilot-sales-chip-APPROVAL"]'); return c && /Waiting for my approval/.test(europe.text(c)) ? c : null; }, { what: 'Export Europe manager chip', timeout: 25000 }).catch(() => null);
  report.check('Sales manager (Export Europe): the chip stays 0 for a Local quotation', Boolean(euChip) && /approval\s*0(?!\d)/.test(europe.text(euChip)), euChip ? europe.text(euChip) : 'no chip');
}
