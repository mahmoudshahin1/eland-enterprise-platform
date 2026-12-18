// TO manager: live dashboard (rings, cards, teams, forecast, click-to-filter), the Assign screen, Delegate.
import { loginAs } from '../harness.mjs';
import { openBox, pickCard, boxRows, cardCount as boxCardCount } from './to.mjs';

function lastDialog(s) { const d = s.all('[role="dialog"]'); return d[d.length - 1] || null; }
function liveRows(s) {
  const t = s.document.querySelector('[data-testid="to-all-open-table"]');
  return t ? s.all('tbody tr', t).map((tr) => s.text(tr)).filter((r) => /(QUO|INQ)\d/.test(r)) : [];
}
function statCard(s, rootSel, label) {
  const root = s.document.querySelector(rootSel);
  return root ? Array.from(root.children).find((c) => s.text(c).startsWith(label)) : null;
}
function statValue(s, rootSel, label) {
  const c = statCard(s, rootSel, label);
  const t = c && c.children[1] ? s.text(c.children[1]) : '';
  return /^\d+$/.test(t) ? Number(t) : null;
}
async function managerTab(s, label) {
  const t = await s.waitFor(() => s.all('[role="tab"]').find((x) => s.text(x) === label), { what: `tab ${label}` });
  if (t.getAttribute('aria-selected') !== 'true') await s.click(t, { settle: 800 });
}

export async function managerDashboard(ctx, report) {
  const q = ctx.state.q;
  const s = await loginAs('to.mohamed.abdelsattar');
  ctx.sessions.push(s);
  const tabs = s.all('[role="tab"]').map((t) => s.text(t));
  report.check('Manager: one Technical Office screen with Dashboard, Assign and Live dashboard tabs', ['Dashboard', 'Assign', 'Live dashboard'].every((t) => tabs.includes(t)), tabs.join(' | '));
  await s.waitFor(() => s.document.querySelector('[data-testid="to-live-cards"]'), { timeout: 20000, what: 'live cards' });
  await s.waitForText(/Updated (just now|\d+ (s|sec|min))/, { timeout: 20000 });
  const main = () => s.text(s.document.querySelector('main'));
  report.check('Manager lands on the live dashboard', /quotations-live/.test(s.path()) && /Live dashboard/.test(main()), s.path());
  report.check('Manager: "Updated x ago" shown', /Updated (just now|\d+)/.test(main()), (main().match(/Updated[^R]{0,30}/) || [''])[0]);
  const rings = s.all('[data-testid="to-received-ring"]');
  const ringLabels = rings.map((r) => (r.querySelector('[aria-label]') || r).getAttribute('aria-label') || s.text(r));
  report.check('Manager: rings for Local, Export Europe, Export Africa and Total', rings.length === 4 && ['Local', 'Export Europe', 'Export Africa', 'Total'].every((r) => ringLabels.some((l) => l.startsWith(r + ':'))), ringLabels.join(' | '));
  const totalRing = ringLabels.find((l) => l.startsWith('Total:')) || '';
  report.check('Manager: Total ring counts the 4 received today, 3 done (released, returned, rejected), 1 not done', /Total: 4 received today/.test(totalRing) && /3 done, 1 not done/.test(totalRing), totalRing);
  for (const card of ['In the box', 'In progress', 'Close to the limit', 'Late', 'On hold', 'At Procurement', 'Returned to Sales', 'Done today', 'Not done (open)', 'VIP cable requests']) {
    report.check(`Manager: status card "${card}"`, Boolean(statCard(s, '[data-testid="to-live-cards"]', card)));
  }
  const v = (l) => statValue(s, '[data-testid="to-live-cards"]', l);
  const doneCard = s.text(statCard(s, '[data-testid="to-live-cards"]', 'Done today') || s.document.createElement('i'));
  report.check('Manager: card counts match the flow (In the box 1, Returned to Sales 1, Done today 3 = 1 released · 1 returned · 1 rejected)', v('In the box') === 1 && v('Returned to Sales') === 1 && v('Done today') === 3 && /1 released · 1 returned · 1 rejected/.test(doneCard), `box=${v('In the box')} returned=${v('Returned to Sales')} done=${doneCard}`);
  report.check('Manager: forecast panel and teams per region with engineers', Boolean(s.document.querySelector('[data-testid="to-forecast"]')) && s.all('[data-testid="to-team-column"]').length >= 3 && s.all('[data-testid="to-engineer-row"]').length >= 6, `${s.all('[data-testid="to-team-column"]').length} teams, ${s.all('[data-testid="to-engineer-row"]').length} engineers`);
  ctx.state.managerCards = { box: v('In the box'), progress: v('In progress'), returned: v('Returned to Sales'), done: v('Done today') };

  // Click-to-filter: the Export Europe ring.
  await s.click(rings.find((r) => /^Export Europe:/.test((r.querySelector('[aria-label]') || r).getAttribute('aria-label') || '')), { settle: 1200 });
  await s.waitFor(() => liveRows(s).length > 0, { timeout: 8000 }).catch(() => {});
  const rows = liveRows(s);
  report.check('Manager: clicking the Export Europe ring filters the table to Europe', rows.length > 0 && rows.every((r) => r.includes('Export Europe')) && rows.some((r) => r.includes(q.qb.number)), `${s.text(s.document.querySelector('[data-testid="to-live-table-title"]'))}: ${rows.map((r) => r.slice(0, 50)).join(' | ')}`);
  // The In the box card's Show filters the table to the box.
  await s.click(s.findClickable('Show', { root: statCard(s, '[data-testid="to-live-cards"]', 'In the box'), exact: true }), { settle: 1200 });
  await s.waitFor(() => /In the box/.test(s.text(s.document.querySelector('[data-testid="to-live-table-title"]'))), { timeout: 8000 }).catch(() => {});
  const r2 = liveRows(s);
  report.check('Manager: the In the box card filters the table to quotations in the box', r2.length === 1 && r2[0].includes(q.qd.number) && /In the box/.test(r2[0]), r2.map((r) => r.slice(0, 80)).join(' | '));

  // Assign screen: cards, the waiting quotation, Assign to an engineer.
  await managerTab(s, 'Assign');
  await s.waitFor(() => s.document.querySelector('[data-testid="to-assign-screen"]') && s.document.querySelector('[data-testid="assign-table"]'), { what: 'assign screen' });
  await s.waitFor(() => statValue(s, '[data-testid="assign-cards"]', 'Waiting for an engineer') !== null, { what: 'assign counts' });
  const waiting = statValue(s, '[data-testid="assign-cards"]', 'Waiting for an engineer');
  report.check('Assign screen: Waiting for an engineer counts the urgent quotation in the box', waiting === 1, s.text(statCard(s, '[data-testid="assign-cards"]', 'Waiting for an engineer')));
  const assignBtn = await s.waitFor(() => s.document.querySelector(`button[aria-label="Assign ${q.qd.number}"]`), { what: 'assign button' }).catch(() => null);
  report.check('Assign screen: the waiting quotation has an Assign button', Boolean(assignBtn), s.text(s.document.querySelector('[data-testid="assign-table"]')).slice(0, 400));
  if (!assignBtn) return;
  await s.click(assignBtn, { settle: 400 });
  const dlg = await s.waitFor(() => lastDialog(s), { what: 'assign dialog' });
  const choices = s.all('label', dlg).filter((l) => l.querySelector('input[type="radio"]'));
  report.note(`Assign engineer choices: ${choices.map((c) => s.text(c)).join(' | ')}`);
  const target = choices.find((c) => /Mona Ragab/.test(s.text(c))) || choices[0];
  const nameSpan = target.querySelector('span.flex-1');
  const targetName = ((nameSpan && nameSpan.firstChild && nameSpan.firstChild.textContent) || s.text(target)).trim();
  await s.click(target.querySelector('input'), { settle: 100 });
  await s.type(dlg.querySelector('textarea'), 'Urgent: please start today.');
  await s.click(dlg.querySelector('[data-testid="assign-confirm"]'), { settle: 1200 });
  await s.waitFor(() => !s.document.contains(dlg), { what: 'assign done' }).catch(() => report.check('Assign dialog closed', false, s.text(dlg)));
  const notice = s.all('[role="status"]').map((e) => s.text(e)).join(' ');
  await s.waitFor(() => statValue(s, '[data-testid="assign-cards"]', 'Waiting for an engineer') === 0, { what: 'waiting 0', timeout: 10000 }).catch(() => {});
  report.check('Assign screen: Assign gives the quotation to the engineer (Waiting drops to 0)', statValue(s, '[data-testid="assign-cards"]', 'Waiting for an engineer') === 0, `${notice} :: ${s.text(statCard(s, '[data-testid="assign-cards"]', 'Waiting for an engineer'))}`);
  await s.click(s.findClickable('Show', { root: statCard(s, '[data-testid="assign-cards"]', 'In progress'), exact: true }), { settle: 1000 });
  const row = await s.waitFor(() => s.all('[data-testid="assign-row"]').map((r) => s.text(r)).find((r) => r.includes(q.qd.number)), { what: 'qd in progress', timeout: 8000 }).catch(() => '');
  report.check('Assign screen: In progress lists it with the engineer', row.includes(targetName), `${targetName} :: ${row}`);
  ctx.state.qdAssignedTo = targetName;

  // Dashboard tab: the office follow-up opens.
  await managerTab(s, 'Dashboard');
  await s.settle(1500);
  report.check('Manager: Dashboard tab shows the office follow-up', /Technical Office|follow-up|Engineer/i.test(main()) && !s.document.querySelector('[data-testid="to-assign-screen"]'), main().slice(0, 300));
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
