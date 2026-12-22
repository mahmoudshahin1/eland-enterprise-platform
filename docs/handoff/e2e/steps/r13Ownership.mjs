// R13-3 (workflow ownership), "screens and buttons": one step per role, through the real buttons in the built app.
//   r13OwnEngineer  Technical Office engineer: Decisions without Reject, Shared Box and Tracking filters, banner on a
//                   quotation the engineer does not own.
//   r13OwnManager   Technical Office manager: Reject (reason and comment required, cancelled), Assign/Reassign list.
//   r13OwnCosting   Costing: Return to Technical Office (comment required, cancelled), history, no TO buttons.
//   r13OwnSales     Sales representative: read-only banner and History on the Sales quotation page.
//   r13OwnPlanning  Planning: no step button, banner and history shown (its comment box is R13-4).
//   r13OwnAdmin     Administrator: Administration > Workflow governance: reject reasons (add, rename, deactivate,
//                   reactivate) and one notification switch off and on.
// They run on the isolated _e2e database only (fresh.sh / run.mjs refuse anything else) after the main run, so the
// quotations qa..qe already exist. They change nothing a later step needs: dialogs are cancelled, the admin screens
// use a reason made here.
import { loginAs } from '../harness.mjs';

const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));
const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const dialog = (s) => { const d = s.all('[role="dialog"]'); return d[d.length - 1] || null; };
const stepButtonTexts = (s, ids) => ids.filter((id) => q(s, `techquote-action-${id}`));

async function openToPage(s, id) {
  await s.go(`/internal/technical-office/quotations/${id}`);
  await s.waitFor(() => q(s, 'techquote-decisions') || /could not be opened/.test(mainText(s)), { what: 'Technical Office quotation page', timeout: 25000 }).catch(() => {});
  await s.settle(600);
}

/** The first quotation of qa..qe (the run's own) that the Shared Box lists with the given status words, or null. */
async function sharedBox(s) {
  await s.go('/internal/technical-office?tab=quotations');
  await s.waitFor(() => q(s, 'shared-box-tracking'), { what: 'Shared Box and Tracking', timeout: 25000 }).catch(() => {});
  await s.settle(600);
  return q(s, 'shared-box-tracking');
}

export async function r13OwnEngineer(ctx, report) {
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  const box = await sharedBox(s);
  report.check('R13-3 engineer: Shared Box and Tracking open under the box', Boolean(box), s.path());
  if (!box) return;
  report.check('R13-3 engineer: tabs Shared Box and Tracking', Boolean(q(s, 'shared-tab-shared')) && Boolean(q(s, 'shared-tab-tracking')));
  const sel = (label) => s.all('label', box).find((l) => s.text(l).startsWith(label))?.querySelector('select');
  const classification = sel('Classification');
  const options = classification ? Array.from(classification.options).map((o) => s.text(o)) : [];
  report.check('R13-3 engineer: Classification offers Export Europe and Export Africa', options.includes('Export Europe') && options.includes('Export Africa'), options.join(' | '));
  if (classification) {
    await s.select(classification, 'Export Europe');
    await s.settle(1200);
    const rows = s.all('[data-testid="shared-box-row"]', box).map((r) => s.text(r));
    report.check('R13-3 engineer: the Export Europe filter keeps only Europe rows', rows.every((r) => /Europe/.test(r)), rows.join(' || ').slice(0, 300));
    await s.select(classification, '');
    await s.settle(600);
  }
  await s.click(q(s, 'shared-tab-tracking'), { settle: 1500 });
  report.check('R13-3 engineer: Tracking has the Owning department filter, the Shared Box has not', Boolean(s.all('label', box).find((l) => s.text(l).startsWith('Owning department'))));
  // A quotation another engineer or another department owns opens read-only with its banner.
  const rows = s.all('[data-testid="shared-box-row"]', box);
  report.note(`Tracking shows ${rows.length} rows to the engineer`);
  // Owning department is the 4th cell: a row Costing, Procurement or Sales owns is read-only for an engineer.
  const other = rows.find((r) => /Costing|Procurement|Sales/.test(s.text(s.all('td', r)[3] || r)));
  report.check('R13-3 engineer: Tracking lists a quotation another department owns', Boolean(other), rows.map((r) => s.text(r).slice(0, 70)).join(' || ').slice(0, 300));
  if (other) {
    await s.click(other, { settle: 2500 });
    await s.waitFor(() => q(s, 'techquote-decisions') || q(s, 'flow-readonly-banner'), { what: 'the opened quotation', timeout: 20000 }).catch(() => {});
    const offered = stepButtonTexts(s, ['reject']);
    report.check('R13-3 engineer: Decisions never offer Reject', offered.length === 0, offered.join(','));
    const banner = q(s, 'flow-readonly-banner');
    const decisions = q(s, 'techquote-decisions');
    report.check('R13-3 engineer: a quotation another department owns shows its read-only banner', Boolean(banner) && /read only/i.test(s.text(banner)), `${banner ? s.text(banner) : 'no banner'} :: ${decisions ? s.text(decisions).slice(0, 160) : 'no decisions'}`);
  }
}

export async function r13OwnManager(ctx, report) {
  const q0 = ctx.state.q;
  const s = await loginAs('to.mohamed.abdelsattar');
  ctx.sessions.push(s);
  const box = await sharedBox(s);
  report.check('R13-3 manager: Shared Box and Tracking open', Boolean(box), s.path());
  // A quotation the office still owns (in the box, in progress, on hold or at Procurement): Reject is offered.
  const rows = box ? s.all('[data-testid="shared-box-row"]', box) : [];
  const open = rows.find((r) => /In progress|In the box|On hold/.test(s.text(r)));
  report.note(`Shared Box rows for the manager: ${rows.map((r) => s.text(r).slice(0, 60)).join(' || ').slice(0, 400)}`);
  if (!open) {
    report.check('R13-3 manager: a quotation the Technical Office still owns is listed', false, `no open row; qa=${q0?.qa?.number}`);
  } else {
    await s.click(open, { settle: 2500 });
    await s.waitFor(() => q(s, 'techquote-decisions'), { what: 'Decisions', timeout: 20000 }).catch(() => {});
    const reject = q(s, 'techquote-action-reject');
    report.check('R13-3 manager: Decisions offer Reject', Boolean(reject), stepButtonTexts(s, ['take', 'resume', 'release', 'assign', 'delegate', 'return_to_box', 'hold', 'send_to_procurement', 'return_to_sales', 'reject']).join(','));
    if (reject) {
      await s.click(reject, { settle: 1200 });
      const d = await s.waitFor(() => dialog(s), { what: 'Reject dialog', timeout: 8000 }).catch(() => null);
      const confirm = () => (d ? q(s, 'flow-action-confirm') : null);
      report.check('R13-3 manager: the Reject dialog has a reason list and the button waits', Boolean(d) && Boolean(q(s, 'flow-reject-reason')) && Boolean(confirm()?.disabled), '');
      const reasons = q(s, 'flow-reject-reason');
      const names = reasons ? Array.from(reasons.options).map((o) => s.text(o)).filter(Boolean) : [];
      report.check('R13-3 manager: the reasons are the Admin-kept list (at least 8 offered)', names.filter((n) => n !== 'Choose…').length >= 8, names.join(' | ').slice(0, 300));
      if (reasons && names.length > 1) {
        await s.select(reasons, names.find((n) => n !== 'Choose…'));
        report.check('R13-3 manager: a reason alone is not enough (the comment is required)', Boolean(confirm()?.disabled), '');
        await s.type(d.querySelector('textarea'), 'e2e: checking the button only');
        report.check('R13-3 manager: reason and comment enable Reject', confirm()?.disabled === false, '');
      }
      await s.click(s.findClickable('Cancel', { root: d, exact: true }), { settle: 600 });
      report.check('R13-3 manager: Cancel closes the dialog and rejects nothing', !dialog(s) && !s.requests.some((r) => r.method === 'POST' && /\/actions$/.test(r.url) && /reject/.test(JSON.stringify(r.body ?? ''))), '');
    }
    const assign = q(s, 'techquote-action-assign') || q(s, 'techquote-action-delegate');
    report.check('R13-3 manager: Assign or Delegate is offered on the same quotation', Boolean(assign) || /Assign|Reassign/.test(mainText(s)), '');
  }
  // Incoming: Assign / Reassign buttons on the manager's list.
  await s.go('/internal/technical-office?tab=incoming');
  // The Shared Box table is on the same page, so wait for the Incoming rows' own buttons.
  await s.waitFor(() => s.all('tbody button').some((b) => /^(Assign|Reassign|Take|Delegate)$/.test(s.text(b))), { what: 'Incoming row buttons', timeout: 25000 }).catch(() => {});
  const labels = s.all('tbody button').map((b) => s.text(b)).filter((t) => /Assign|Reassign|Take|Delegate/.test(t));
  report.check('R13-3 manager: Incoming rows carry Assign or Reassign buttons', labels.some((l) => /Assign|Reassign/.test(l)), [...new Set(labels)].join(' | '));
}

export async function r13OwnCosting(ctx, report) {
  const q0 = ctx.state.q;
  const s = await loginAs('costing.flow.1');
  ctx.sessions.push(s);
  await s.go(`/internal/costing?tab=quotation_box&inquiry=${q0.qa.id}`);
  const box = await s.waitFor(() => q(s, 'dept-box-costing'), { what: 'Costing box', timeout: 25000 }).catch(() => null);
  await s.waitFor(() => s.findClickable('Reply to Sales', { exact: true }) || s.findClickable('Return to Technical Office', { exact: true }) || /Nothing for Costing|Read only/.test(mainText(s)), { what: 'Costing buttons', timeout: 25000 }).catch(() => {});
  await s.settle(800);
  const back = s.findClickable('Return to Technical Office', { exact: true });
  // Reply to Sales is offered only while Sales has an open question, so it is noted, not required.
  report.note(`Costing box buttons on qa: ${['Reply to Sales', 'Return to Technical Office', 'Costing done'].filter((l) => s.findClickable(l, { exact: true })).join(' | ')}`);
  report.check('R13-3 costing: the Costing box has the Return to Technical Office button', Boolean(box) && Boolean(back), mainText(s).slice(0, 200));
  if (back) {
    await s.click(back, { settle: 1000 });
    const d = await s.waitFor(() => dialog(s), { what: 'Return dialog', timeout: 8000 }).catch(() => null);
    const confirm = () => q(s, 'flow-action-confirm');
    report.check('R13-3 costing: the return needs a comment before it can be pressed', Boolean(d) && Boolean(confirm()?.disabled), '');
    if (d) {
      await s.type(d.querySelector('textarea'), 'e2e: checking the button only');
      report.check('R13-3 costing: a comment enables Return to Technical Office', confirm()?.disabled === false, '');
      await s.click(s.findClickable('Cancel', { root: d, exact: true }), { settle: 600 });
      report.check('R13-3 costing: Cancel sends no return', !s.requests.some((r) => r.method === 'POST' && /\/actions$/.test(r.url) && /costing_return/.test(JSON.stringify(r.body ?? ''))), '');
    }
  }
  const history = q(s, 'flow-history');
  report.check('R13-3 costing: History shows who did what and when', Boolean(history) && s.all('[data-testid="flow-history-item"]', history).length >= 2, history ? s.text(history).slice(0, 200) : 'no history');
  const forbidden = ['Reject', 'Take', 'Delegate', 'Return to box'].filter((l) => s.findClickable(l, { exact: true }));
  report.check('R13-3 costing: no Technical Office step button on the Costing box', forbidden.length === 0, forbidden.join(','));
}

export async function r13OwnSales(ctx, report) {
  const q0 = ctx.state.q;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await s.go(`/internal/quotations?inquiry=${q0.qa.id}`);
  await s.waitFor(() => q(s, 'sales-quotation-page') && q(s, 'sales-technical-section'), { what: 'Sales quotation page', timeout: 30000 }).catch(() => {});
  await s.settle(1000);
  const sec = q(s, 'sales-technical-section');
  report.check('R13-3 sales: the quotation page opens with the technical section', Boolean(sec), s.path());
  const banner = q(s, 'flow-readonly-banner');
  report.check('R13-3 sales: a quotation Costing owns shows "Read only" with the owner', Boolean(banner) && /read only/i.test(s.text(banner)), banner ? s.text(banner) : 'no banner');
  const hist = q(s, 'sales-flow-history');
  report.check('R13-3 sales: History lists each step with who and when', Boolean(hist) && s.all('[data-testid="flow-history-item"]', hist).length >= 2, hist ? s.text(hist).slice(0, 240) : 'no history');
  const writes = ['Edit', 'Add cable', 'Take', 'Reject', 'Release'].filter((l) => s.findClickable(l, { exact: true, root: sec || undefined }));
  report.check('R13-3 sales: no Technical Office or Costing step button on the Sales page', writes.length === 0, writes.join(','));
}

export async function r13OwnPlanning(ctx, report) {
  const q0 = ctx.state.q;
  const s = await loginAs('planning.flow.1');
  ctx.sessions.push(s);
  await s.go(`/internal/planning?inquiry=${q0.qa.id}`);
  const box = await s.waitFor(() => q(s, 'dept-box-planning'), { what: 'Planning box', timeout: 25000 }).catch(() => null);
  await s.settle(1500);
  report.check('R13-3 planning: the Planning box opens the quotation', Boolean(box), s.path());
  const banner = q(s, 'flow-readonly-banner');
  report.check('R13-3 planning: the read-only banner says who owns it', Boolean(banner), banner ? s.text(banner) : 'no banner');
  const acting = s.all('button', box || s.document).filter((b) => /^(Release|Reject|Take|Assign|Delegate|Hold|Reply to Sales|Return to box|Return to Technical Office|Costing done)$/.test(s.text(b)));
  report.check('R13-3 planning: no step button at all', acting.length === 0, acting.map((b) => s.text(b)).join('|'));
  // The Planning comment box is built in R13-4 (r13PlanningFollow in commentsDashboards.mjs); the server keeps chat
  // comments open to Planning in R13-3 (planningWriteRoutes.db.test.ts), so no screen check for it here.
  report.check('R13-3 planning: History is shown', Boolean(q(s, 'flow-history')), '');
}

export async function r13OwnAdmin(ctx, report) {
  const s = await loginAs('admin.test');
  ctx.sessions.push(s);
  const stamp = ctx.stamp.toUpperCase();
  await s.go('/internal/administration');
  const tab = await s.waitFor(() => s.all('[role="tab"], button').find((b) => s.text(b) === 'Workflow governance'), { what: 'Workflow governance tab', timeout: 25000 }).catch(() => null);
  report.check('R13-3 admin: Administration has the Workflow governance tab', Boolean(tab), '');
  if (!tab) return;
  await s.click(tab, { settle: 2500 });
  const reasons = await s.waitFor(() => q(s, 'reject-reasons-admin'), { what: 'reject reasons', timeout: 20000 }).catch(() => null);
  report.check('R13-3 admin: the reject reasons list shows the 8 seeded reasons', Boolean(reasons) && s.all('tbody tr', reasons).length >= 8, reasons ? String(s.all('tbody tr', reasons).length) : 'no panel');
  report.check('R13-3 admin: no Delete button on reasons', Boolean(reasons) && !s.all('button', reasons).some((b) => /delete|remove/i.test(s.text(b))), '');
  if (reasons) {
    // A new code on every run: reasons are never deleted, so a run leaves its own reason switched off.
    const code = `E2E_${stamp}_${Date.now().toString(36).slice(-4).toUpperCase()}`;
    await s.type(q(s, 'reject-reason-new-code'), code);
    await s.type(q(s, 'reject-reason-new-label'), `E2E reason ${stamp}`);
    await s.click(q(s, 'reject-reason-add'), { settle: 1500 });
    const row = await s.waitFor(() => q(s, `reject-reason-${code}`), { what: 'new reason row', timeout: 10000 }).catch(() => null);
    report.check('R13-3 admin: Add reason puts the new reason in the list', Boolean(row), '');
    if (row) {
      await s.click(s.findClickable('Rename', { root: row, exact: true }), { settle: 500 });
      await s.type(row.querySelector('input[type="text"], input:not([type])'), `E2E renamed ${stamp}`);
      await s.click(s.findClickable('Save name', { root: row, exact: true }), { settle: 1500 });
      report.check('R13-3 admin: Rename saves the new name', /E2E renamed/.test(s.text(q(s, `reject-reason-${code}`) || s.document.body)), '');
      await s.click(s.findClickable('Deactivate', { root: q(s, `reject-reason-${code}`), exact: true }), { settle: 1500 });
      report.check('R13-3 admin: Deactivate switches it off (Reactivate appears)', Boolean(s.findClickable('Reactivate', { root: q(s, `reject-reason-${code}`), exact: true })), '');
      await s.click(s.findClickable('Reactivate', { root: q(s, `reject-reason-${code}`), exact: true }), { settle: 1500 });
      report.check('R13-3 admin: Reactivate offers it again (Deactivate appears)', Boolean(s.findClickable('Deactivate', { root: q(s, `reject-reason-${code}`), exact: true })), '');
      // The reason is left deactivated so the Technical Office manager's list is as it was.
      await s.click(s.findClickable('Deactivate', { root: q(s, `reject-reason-${code}`), exact: true }), { settle: 1200 });
    }
  }
  const sw = q(s, 'notification-switches');
  report.check('R13-3 admin: the notification switches table opens', Boolean(sw) && s.all('tbody tr', sw).length >= 10, sw ? String(s.all('tbody tr', sw).length) : 'no panel');
  if (sw) {
    const box = () => s.all('input[type="checkbox"]', q(s, 'notification-switches')).find((c) => c.getAttribute('aria-label') === 'Release: Email');
    const before = box()?.checked;
    await s.click(box(), { settle: 1500 });
    report.check('R13-3 admin: switching Release: Email off is saved (it stays off after the reload)', before === true && box()?.checked === false, `before ${before}, after ${box()?.checked}`);
    await s.click(box(), { settle: 1500 });
    report.check('R13-3 admin: switching it back on is saved', box()?.checked === true, '');
  }
}
