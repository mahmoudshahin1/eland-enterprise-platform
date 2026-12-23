// TO manager (R3, R5): their home page (/internal) with the Dashboard first (cards, today's rings and forecast, regions,
// engineers, follow-up pages), the Incoming page (Home and Incoming tabs; filters from a link, Assign), and an
// engineer's Delegate.
import { loginAs } from '../harness.mjs';
import { chooseNewDesign } from './newDesignChoice.mjs';
import { openBox, pickCard, boxRows } from './to.mjs';

function lastDialog(s) { const d = s.all('[role="dialog"]'); return d[d.length - 1] || null; }
function statCard(s, rootSel, label) {
  const root = s.document.querySelector(rootSel);
  return root ? Array.from(root.children).find((c) => s.text(c).startsWith(label)) : null;
}
function statValue(s, rootSel, label) {
  const c = statCard(s, rootSel, label);
  const t = c && c.children[1] ? s.text(c.children[1]) : '';
  return /^\d+$/.test(t) ? Number(t) : null;
}
/** The Sales part of a Dashboard card ("2 Sales · 1 VIP"). */
function salesOf(s, label) {
  const m = s.text(statCard(s, '[data-testid="manager-cards"]', label) || s.document.createElement('i')).match(/(\d+) Sales/);
  return m ? Number(m[1]) : null;
}
function incomingRows(s) {
  return s.all('[data-testid="assign-row"]').map((r) => s.text(r));
}
function query(s) {
  return Object.fromEntries(new URLSearchParams(s.window.location.search));
}
async function managerTab(s, label) {
  const t = await s.waitFor(() => s.all('[role="tab"]').find((x) => s.text(x) === label), { what: `tab ${label}` });
  if (t.getAttribute('aria-selected') !== 'true') await s.click(t, { settle: 800 });
}
async function waitDashboard(s) {
  await s.waitFor(() => s.document.querySelector('[data-testid="manager-cards"]') && s.document.querySelector('[data-testid="to-forecast"]'), { timeout: 20000, what: 'manager Dashboard' });
}
async function waitIncoming(s) {
  await s.waitFor(() => s.document.querySelector('[data-testid="to-incoming-page"]'), { timeout: 15000, what: 'Incoming page' });
  await s.settle(1200);
}

export async function managerDashboard(ctx, report) {
  const q = ctx.state.q;
  const s = await loginAs('to.mohamed.abdelsattar');
  ctx.sessions.push(s);
  // This step checks the classic manager dashboard; the new design (the default) is checked by r13ManagerPilots.
  await chooseNewDesign(s, 'off');
  await s.go('/internal');
  await waitDashboard(s);
  await s.waitForText(/Updated (just now|\d+ (s|sec|min))/, { timeout: 20000 });
  const main = () => s.text(s.document.querySelector('main'));
  // R5: one home page per user; the manager's Dashboard is its first part.
  report.check('Manager lands on their home page with the Dashboard first', s.path() === '/internal' && Boolean(s.document.querySelector('[data-testid="home-page"][data-work="technical_office_manager"]')), s.path());
  const menu = s.all('aside a, aside button').map((b) => s.text(b)).filter((t) => /^(Home|Dashboard|Company overview|Incoming)$/.test(t));
  report.check('Manager: one Home entry in the menu (no second dashboard), and Incoming', menu.includes('Home') && menu.includes('Incoming') && !menu.includes('Dashboard') && !menu.includes('Company overview'), menu.join(' | '));
  report.check('Manager: "Updated x ago" shown', /Updated (just now|\d+)/.test(main()), (main().match(/Updated[^R]{0,30}/) || [''])[0]);

  // Cards: each opens Incoming on what it counts.
  for (const card of ['In the box', 'In progress', 'On hold', 'Waiting for Procurement', 'Close to the limit', 'Late', 'Done today', 'Released this week']) {
    report.check(`Manager: card "${card}"`, Boolean(statCard(s, '[data-testid="manager-cards"]', card)));
  }
  report.check('Manager: card counts match the flow (In the box 1 Sales, Done today 3 Sales: released, returned, rejected)', salesOf(s, 'In the box') === 1 && salesOf(s, 'Done today') === 3, `box=${salesOf(s, 'In the box')} done=${salesOf(s, 'Done today')}`);
  const waitingOnSales = s.document.querySelector('[data-testid="attention-sales"]');
  report.check('Manager: needs attention shows "Waiting on Sales" for the quotation returned to Sales', Boolean(waitingOnSales) && /1/.test(s.text(waitingOnSales)), waitingOnSales ? s.text(waitingOnSales) : 'none');

  // Today: the received rings and the forecast to 17:00.
  const rings = s.all('[data-testid="to-received-ring"]');
  const ringLabels = rings.map((r) => (r.querySelector('[aria-label]') || r).getAttribute('aria-label') || s.text(r));
  report.check('Manager: received-today rings for Local, Export Europe, Export Africa and Total', rings.length === 4 && ['Local', 'Export Europe', 'Export Africa', 'Total'].every((r) => ringLabels.some((l) => l.startsWith(r + ':'))), ringLabels.join(' | '));
  const totalRing = ringLabels.find((l) => l.startsWith('Total:')) || '';
  report.check('Manager: Total ring counts the 4 received today, 3 done (released, returned, rejected), 1 not done', /Total: 4 received today/.test(totalRing) && /3 done, 1 not done/.test(totalRing), totalRing);
  report.check('Manager: Today block with the forecast to 17:00', /Forecast to 17:00/.test(s.text(s.document.querySelector('[data-testid="to-forecast"]'))), s.text(s.document.querySelector('[data-testid="to-forecast"]')).slice(0, 200));
  report.check(
    'Manager: regions table and engineers with a row per team and the whole office',
    Boolean(s.document.querySelector('[data-testid="manager-regions"]')) && s.all('[data-testid="manager-team-row"]').length >= 3 && s.all('[data-testid="manager-engineer-row"]').length >= 6 && Boolean(s.document.querySelector('[data-testid="manager-office-row"]')),
    `${s.all('[data-testid="manager-team-row"]').length} teams, ${s.all('[data-testid="manager-engineer-row"]').length} engineers`
  );
  ctx.state.managerCards = { box: salesOf(s, 'In the box'), progress: salesOf(s, 'In progress'), done: salesOf(s, 'Done today') };

  // The Export Europe ring opens Incoming on today's Export Europe sends.
  await s.click(rings.find((r) => /^Export Europe:/.test((r.querySelector('[aria-label]') || r).getAttribute('aria-label') || '')), { settle: 800 });
  await waitIncoming(s);
  const europe = incomingRows(s);
  report.check(
    'Manager: the Export Europe ring opens Incoming on today\'s Export Europe sends',
    query(s).received === 'today' && query(s).region === 'EXPORT_EUROPE' && europe.length > 0 && europe.some((r) => r.includes(q.qb.number)),
    `${s.path()} :: ${europe.map((r) => r.slice(0, 60)).join(' | ')}`
  );

  // Follow-up pages: an engineer's name, a team's name and Whole office; Back returns to the Dashboard.
  // The page's own tab bar (the first tablist). Shared Box and Tracking (R13-3) are two more tabs, in their own list below Incoming.
  const pageTabs = s.all('[role="tablist"]')[0];
  const tabs = pageTabs ? s.all('[role="tab"]', pageTabs).map((t) => s.text(t)) : [];
  report.check('Manager: the Technical Office page has the Home, Incoming and Cable import tabs only (R13-9 added Cable import)', tabs.length === 3 && tabs[0] === 'Home' && tabs[1] === 'Incoming' && tabs[2] === 'Cable import', tabs.join(' | '));
  await managerTab(s, 'Home');
  await waitDashboard(s);
  report.check('Manager: the Home tab returns to the home page', s.path() === '/internal', s.path());
  const firstEngineer = s.document.querySelector('[data-testid="manager-engineer-row"] td button');
  const engineerName = firstEngineer ? s.text(firstEngineer) : '';
  if (firstEngineer) await s.click(firstEngineer, { settle: 1200 });
  await s.waitFor(() => s.document.querySelector('[data-testid="team-follow-up"]'), { timeout: 10000, what: 'engineer follow-up' }).catch(() => {});
  report.check(
    "Manager: an engineer's name opens their follow-up page (output, time and quality)",
    /^engineer:/.test(query(s).follow || '') && s.text(s.document.querySelector('[data-testid="follow-title"]')) === engineerName && ['follow-output', 'follow-time', 'follow-quality'].every((t) => s.document.querySelector(`[data-testid="${t}"]`)),
    `${s.path()} :: ${s.text(s.document.querySelector('[data-testid="follow-title"]'))}`
  );
  await s.click(s.findClickable('Back', { root: s.document.querySelector('[data-testid="team-follow-up"]'), exact: true }), { settle: 1200 });
  await waitDashboard(s);
  report.check('Manager: Back on a follow-up page returns to the home page', s.path() === '/internal', s.path());
  await s.click(s.findClickable('Local', { root: s.document.querySelector('[data-testid="manager-engineers"]'), exact: true }), { settle: 1200 });
  await s.waitFor(() => s.document.querySelector('[data-testid="team-follow-up"]'), { timeout: 10000, what: 'team follow-up' }).catch(() => {});
  report.check("Manager: a team's name opens the team's follow-up page with its load", query(s).follow === 'team:LOCAL' && Boolean(s.document.querySelector('[data-testid="follow-load"]')), s.path());
  await s.click(s.findClickable('Back', { root: s.document.querySelector('[data-testid="team-follow-up"]'), exact: true }), { settle: 1200 });
  await waitDashboard(s);
  await s.click(s.findClickable('Whole office', { root: s.document.querySelector('[data-testid="manager-office-row"]'), exact: true }), { settle: 1200 });
  await s.waitFor(() => s.text(s.document.querySelector('[data-testid="follow-title"]')) === 'Whole office', { timeout: 10000, what: 'office follow-up' }).catch(() => {});
  report.check('Manager: Whole office opens the office follow-up page', query(s).follow === 'office' && s.text(s.document.querySelector('[data-testid="follow-title"]')) === 'Whole office', s.path());
  await s.click(s.findClickable('Back', { root: s.document.querySelector('[data-testid="team-follow-up"]'), exact: true }), { settle: 1200 });
  await waitDashboard(s);

  // The In the box card opens Incoming on the box; Assign gives the waiting quotation to an engineer.
  await s.click(s.findClickable('Show', { root: statCard(s, '[data-testid="manager-cards"]', 'In the box'), exact: true }), { settle: 800 });
  await waitIncoming(s);
  const box = incomingRows(s);
  report.check('Incoming: the In the box card lists the quotation in the box', query(s).view === 'unassigned' && box.some((r) => r.includes(q.qd.number)), box.map((r) => r.slice(0, 80)).join(' | '));
  const assignBtn = await s.waitFor(() => s.document.querySelector(`button[aria-label="Assign ${q.qd.number}"]`), { what: 'assign button' }).catch(() => null);
  report.check('Incoming: the waiting quotation has an Assign button', Boolean(assignBtn), box.join(' || ').slice(0, 400));
  if (!assignBtn) return;
  await s.click(assignBtn, { settle: 400 });
  const dlg = await s.waitFor(() => lastDialog(s), { what: 'assign dialog' });
  const choices = s.all('[data-testid="assign-engineer-choice"]', dlg);
  report.note(`Assign engineer choices: ${choices.map((c) => s.text(c)).join(' | ')}`);
  const target = choices.find((c) => /Mona Ragab/.test(s.text(c))) || choices[0];
  const nameSpan = target.querySelector('span.flex-1');
  const targetName = ((nameSpan && nameSpan.firstChild && nameSpan.firstChild.textContent) || s.text(target)).trim();
  await s.click(target.querySelector('input'), { settle: 100 });
  const note = dlg.querySelector('textarea');
  if (note) await s.type(note, 'Urgent: please start today.');
  await s.click(dlg.querySelector('[data-testid="assign-confirm"]'), { settle: 1200 });
  await s.waitFor(() => !s.document.contains(dlg), { what: 'assign done' }).catch(() => report.check('Assign dialog closed', false, s.text(dlg)));
  const notice = s.all('[role="status"]').map((e) => s.text(e)).join(' ');
  await s.waitFor(() => !incomingRows(s).some((r) => r.includes(q.qd.number)), { timeout: 10000 }).catch(() => {});
  report.check('Incoming: Assign gives the quotation to the engineer (it leaves the box)', !incomingRows(s).some((r) => r.includes(q.qd.number)) && /assigned to/.test(notice), notice);
  await s.select(s.document.querySelector('[data-testid="incoming-status"]'), 'In progress');
  await s.settle(1200);
  const row = await s.waitFor(() => incomingRows(s).find((r) => r.includes(q.qd.number)), { what: 'qd in progress', timeout: 8000 }).catch(() => '');
  report.check('Incoming: In progress lists it with the engineer', row.includes(targetName), `${targetName} :: ${row}`);
  // A finished view turns Due off (finished work has no due time).
  await s.select(s.document.querySelector('[data-testid="incoming-status"]'), 'Done today');
  await s.settle(1000);
  report.check('Incoming: on Done today the Due filter is off', s.document.querySelector('[data-testid="incoming-due"]').disabled === true);
  ctx.state.qdAssignedTo = targetName;
}

export async function engineerDelegate(ctx, report) {
  const q = ctx.state.q.qd;
  const who = { 'Mona Ragab': 'to.local.2', 'Eslam Farouk': 'to.local.1' }[ctx.state.qdAssignedTo] || 'to.local.2';
  const s = await loginAs(who);
  ctx.sessions.push(s);
  await openBox(s);
  await pickCard(s, 'My work');
  const delegateBtn = await s.waitFor(() => s.document.querySelector(`button[aria-label="Delegate ${q.number} V1"]`), { what: 'delegate button' }).catch(() => null);
  report.check('Assigned engineer sees it in My work with a Delegate action', Boolean(delegateBtn), boxRows(s).join(' || ').slice(0, 400));
  if (!delegateBtn) return;
  await s.click(delegateBtn, { settle: 300 });
  const dlg = await s.waitFor(() => lastDialog(s), { what: 'delegate dialog' });
  const sel = dlg.querySelector('select');
  const options = Array.from(sel.options).map((o) => o.textContent);
  const target = options.find((o) => /Eslam Farouk/.test(o) && who !== 'to.local.1') || options.find((o) => /Mona Ragab/.test(o));
  await s.select(sel, target);
  await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1200 });
  await s.waitFor(() => !s.document.contains(dlg), { what: 'delegate done' }).catch(() => report.check('Delegate dialog closed', false, s.text(dlg)));
  await s.waitFor(() => !boxRows(s).some((r) => r.includes(q.number)), { timeout: 8000 }).catch(() => {});
  report.check('Delegate: it leaves my My work list', !boxRows(s).some((r) => r.includes(q.number)), boxRows(s).join(' || ').slice(0, 300));
  const name = target.split(' · ')[0].trim();
  const other = await loginAs(name === 'Eslam Farouk' ? 'to.local.1' : 'to.local.2');
  ctx.sessions.push(other);
  await openBox(other);
  await pickCard(other, 'My work');
  const row = boxRows(other).find((r) => r.includes(q.number)) || '';
  report.check('Delegate: the colleague now holds the quotation (in their My work)', row.includes(name), row);
  ctx.state.qdHolder = name;
}
