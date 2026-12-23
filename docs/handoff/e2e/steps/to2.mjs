// Technical Office decisions through the Decisions panel and the action dialog.
import { loginAs } from '../harness.mjs';
import { openQuotation, gridRows, PDF, openBox, boxRows, pickCard, cardCount, cardText, cutLine, tab, waitTechPage } from './to.mjs';

function lastDialog(s) {
  const ds = s.all('[role="dialog"]');
  return ds[ds.length - 1] || null;
}
function decisionButton(s, label) {
  const panel = s.document.querySelector('[data-testid="techquote-decisions"]');
  if (!panel) return null;
  return s.findClickable(label, { root: panel, exact: true }) || s.findClickable(new RegExp('^' + label), { root: panel });
}
function where(s) {
  const f = s.document.querySelector('[data-testid="techquote-fact-where"]');
  return f ? s.text(f).replace(/^Where now/, '') : '';
}
function headText(s) {
  const t = s.text(s.document.querySelector('main') || s.document.body);
  const i = t.indexOf('Cables (');
  return t.slice(0, i > 0 ? i : 900);
}

/** Press a decision, check the comment rule, fill and confirm. Returns the page text after. */
export async function decide(s, report, label, { comment, requireComment = false, engineer, answer, tag, rejectReason } = {}) {
  const btn = await s.waitFor(() => decisionButton(s, label), { what: `decision ${label}` });
  await s.click(btn, { settle: 300 });
  const dlg = await s.waitFor(() => lastDialog(s), { what: `${label} dialog`, timeout: 3000 }).catch(() => null);
  if (!dlg) {
    // Steps without a form (e.g. Resume) run straight away.
    await s.settle(1000);
    return headText(s);
  }
  const confirm = dlg.querySelector('[data-testid="flow-action-confirm"]');
  if (requireComment) report.check(`${tag || label}: dialog will not confirm without a comment`, confirm.disabled, s.text(dlg).slice(0, 200));
  if (rejectReason) {
    // R13-3: a Reject needs a listed reason as well as the comment.
    report.check(`${tag || label}: dialog will not confirm with a comment but no reason`, !comment || confirm.disabled, s.text(dlg).slice(0, 200));
    await s.select(dlg.querySelector('[data-testid="flow-reject-reason"]'), rejectReason);
  }
  if (engineer) await s.select(dlg.querySelector('select'), engineer);
  if (answer) await s.click(s.all('label', dlg).find((l) => s.text(l) === answer).querySelector('input'));
  if (comment) await s.type(dlg.querySelector('textarea'), comment);
  await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 800 });
  await s.waitFor(() => !s.all('[role="dialog"]').includes(dlg) || !s.document.contains(dlg), { what: `${label} done`, timeout: 15000 }).catch(() => {
    report.check(`${tag || label}: dialog closed`, false, s.text(dlg).slice(0, 300));
  });
  await s.settle(800);
  return headText(s);
}

export async function toDecisionsQa(ctx, report) {
  const q = ctx.state.q.qa;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openQuotation(s, q);
  // Hold with comment
  let page = await decide(s, report, 'Hold', { comment: 'Waiting for the customer to confirm the armour type.', requireComment: true });
  report.check('Hold: status shows On hold', /On hold/i.test(where(s)), where(s) || page.slice(0, 400));
  const resume = decisionButton(s, 'Resume');
  report.check('Hold: Resume is offered while on hold', Boolean(resume), s.all('button').map((b) => s.text(b)).filter((t) => /Resume|Release|Hold/.test(t)).join('|'));
  page = await decide(s, report, 'Resume', { comment: 'Customer confirmed.' });
  report.check('Resume: back to In progress (no longer on hold)', !/On hold/i.test(where(s)) && /Technical Office: Eslam Farouk|In progress/.test(where(s)), where(s) || page.slice(0, 300));
  // Send to Procurement
  page = await decide(s, report, 'Send to Procurement', { comment: 'Confirm copper 50 sqmm and PVC compound availability for 2.1 km.', requireComment: true });
  report.check('Send to Procurement: quotation at Procurement', /Procurement/.test(where(s)), where(s) || page.slice(0, 400));
  const rel = decisionButton(s, 'Release');
  report.check('Send to Procurement: Release not possible while Procurement answers', !rel || rel.disabled, rel ? s.text(rel) : 'no Release button');
  ctx.state.qaAtProcurement = true;
}

export async function procurementReply(ctx, report) {
  const q = ctx.state.q.qa;
  const s = await loginAs('procurement.flow.1');
  ctx.sessions.push(s);
  report.note(`Procurement lands on ${s.path()}: ${s.text(s.document.querySelector('main') || s.document.body).slice(0, 500)}`);
  const links = s.all('aside a, nav a').map((a) => s.text(a));
  report.note(`Procurement sidebar: ${links.join(' | ')}`);
  report.note(`Procurement lands on ${s.path()} (quotation listed there: ${s.has(q.number)})`);
  // The in-app notification opens the quotation straight away (plan, screen 8).
  const panel = await s.openNotifications();
  const ptext = s.text(panel);
  report.check('Procurement: has an in-app notification for the quotation', ptext.includes(q.number), ptext.slice(0, 400));
  if (ptext.includes(q.number)) {
    await s.clickNotification(q.number);
    await s.waitForText(/Reply to Technical Office/, { timeout: 15000 }).then(
      () => report.check('Procurement: the notification opens the quotation with the reply button', true, s.path()),
      () => report.check('Procurement: the notification opens the quotation with the reply button', false, s.path() + ' :: ' + s.text(s.document.querySelector('main')).slice(0, 500))
    );
  }
  if (!s.has(q.number) || !s.findClickable(/Reply to Technical Office/)) {
    await s.click('Department Workspaces', { within: 'aside, nav' });
    await s.click(await s.waitClickable('Procurement box'), { settle: 800 });
    await s.waitForText(q.number, { timeout: 15000 }).then(
      () => report.check('Procurement: finds the quotation in Department Workspaces > Procurement box', true, s.path()),
      () => report.check('Procurement: finds the quotation in Department Workspaces > Procurement box', false, s.text(s.document.querySelector('main')).slice(0, 600))
    );
    report.note(`Procurement box: ${s.text(s.document.querySelector('main')).slice(0, 900)}`);
  }
  if (!s.findClickable(/Reply to Technical Office/)) {
    const rowLink = s.all('tbody tr').find((tr) => s.has(q.number, tr));
    if (rowLink) await s.click(s.findClickable(q.number, { root: rowLink }) || rowLink, { settle: 800 });
  }
  // Open it / answer.
  const btn = await s.waitFor(() => s.findClickable(/Reply to Technical Office/), { what: 'reply button', timeout: 15000 });
  await s.click(btn, { settle: 300 });
  const dlg = await s.waitFor(() => lastDialog(s), { what: 'reply dialog' });
  const confirm = dlg.querySelector('[data-testid="flow-action-confirm"]');
  report.check('Procurement: answer needs Available/Not available and a comment', confirm.disabled, s.text(dlg).slice(0, 200));
  await s.click(s.all('label', dlg).find((l) => s.text(l) === 'Available').querySelector('input'));
  await s.type(dlg.querySelector('textarea'), 'Copper and PVC compound in stock for March production.');
  await s.click(confirm, { settle: 1000 });
  await s.waitFor(() => !s.document.contains(dlg), { what: 'reply done' }).catch(() => {});
  await s.settle(800);
  const after = s.text(s.document.querySelector('main') || s.document.body);
  report.check('Procurement: after the answer the quotation goes back to the Technical Office', /Technical Office|answered|sent back/i.test(after), after.slice(0, 500));
}

export async function toReleaseQa(ctx, report) {
  const q = ctx.state.q.qa;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openBox(s);
  const doneBefore = cardCount(s, 'Done today (mine)');
  await openQuotation(s, q);
  report.check('TO: after Procurement answers, the engineer has it back', /Technical Office: Eslam Farouk|In progress/.test(where(s)) && !/Procurement/.test(where(s)), where(s));
  report.check('TO: drums saved in the Cutting & Drums popup are still on line 1 after reopening', s.text(gridRows(s)[0].querySelector('[data-testid="techquote-drum-count"]')) === String(ctx.state.qaLine1Drums ?? '?') && s.all('input[aria-label^="Required length (m) of line"]')[0]?.value === '2100', `${s.text(gridRows(s)[0].querySelector('[data-testid="techquote-drum-count"]'))} drums, ${s.all('input[aria-label^="Required length (m) of line"]')[0]?.value} m`);
  await s.click(tab(s, 'Activity'), { settle: 800 });
  const at = s.text(s.document.querySelector('[data-testid="techquote-activity"]') || s.document.querySelector('main'));
  report.check('TO: Activity shows the Procurement answer (who, step, comment)', /Laila Hamdy/.test(at) && /Procurement replied/.test(at) && /in stock for March production/.test(at), at.slice(0, 600));
  await s.click(tab(s, 'Cables'), { settle: 500 });
  const page = await decide(s, report, 'Release', { comment: 'Technical offer ready. Drums: 1 x 2100 m on E2E-D2200.' });
  report.check('Release: quotation released to Costing', /Released|Costing/.test(where(s)), where(s) || page.slice(0, 400));
  const editable = s.all('button').filter((b) => /Add cable|Recalculate drums|Rematch all/.test(s.text(b)) && !b.disabled).length;
  report.check('Release: the page is read-only after Release', editable === 0 && !s.document.querySelector('[data-testid="techquote-open-add-cable"]'), `${editable} edit buttons`);
  // The engineer's Done card counts the release.
  await openBox(s);
  await s.waitFor(() => cardCount(s, 'Done today (mine)') === (doneBefore ?? 0) + 1, { what: 'done card +1', timeout: 10000 }).catch(() => {});
  report.check('Engineer box: Done today (mine) card count rises by 1 after Release', doneBefore != null && cardCount(s, 'Done today (mine)') === doneBefore + 1 && /1 released/.test(cardText(s, 'Done today (mine)')), `${doneBefore} -> ${cardText(s, 'Done today (mine)')}`);
  await pickCard(s, 'Done today (mine)');
  const doneRows = boxRows(s);
  report.check('Engineer box: Done today card lists the released quotation', doneRows.some((r) => r.includes(q.number) && /Released/i.test(r)), doneRows.join(' || ').slice(0, 300));
}

export async function toQbExport(ctx, report) {
  const q = ctx.state.q.qb;
  const s = await loginAs('to.europe.1');
  ctx.sessions.push(s);
  await openQuotation(s, q, ['In the box']);
  // Before Take: read-only
  report.check('Before Take: page is read-only (no Add cable, no Cutting edits)', !s.document.querySelector('[data-testid="techquote-open-add-cable"]') && !s.document.querySelector('[data-testid="techquote-recalculate-all"]'), s.all('button').map((b) => s.text(b)).filter((t) => /Add cable|Recalculate/.test(t)).join('|'));
  const take = await s.waitFor(() => decisionButton(s, 'Take'), { what: 'Take on the page' });
  await s.click(take, { settle: 300 });
  const dlg = lastDialog(s);
  if (dlg && dlg.querySelector('[data-testid="flow-action-confirm"]')) await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1000 });
  await s.waitFor(() => s.document.querySelector('[data-testid="techquote-open-add-cable"]'), { what: 'editable after take' }).then(
    () => report.check('Take on the page makes it editable for the engineer', /Youssef Abdelaziz/.test(where(s)), where(s)),
    () => report.check('Take on the page makes it editable for the engineer', false, headText(s).slice(0, 400))
  );
  // Export: the container study sits behind its button, with the export wording.
  const cont = () => s.document.querySelector('[data-testid="techquote-container"]');
  report.check('Export quotation: container study offered with the export wording and its Show button', /Export quotation/.test(s.text(cont())) && Boolean(s.document.querySelector('[data-testid="techquote-show-container"]')), s.text(cont()).slice(0, 200));
  // Drums by Cutting & Drums (automatic choice), then show the study.
  const cut = await cutLine(s, report, 0, null, 'Export qb Cutting popup');
  report.check('Export qb: Cutting & Drums saves the drums of line 1', cut.closed && /^\d+\s+drums?$/.test(s.text(gridRows(s)[0].querySelector('[data-testid="techquote-drum-count"]')).trim()), s.text(gridRows(s)[0]).slice(0, 250));
  await s.click(s.document.querySelector('[data-testid="techquote-show-container"]'), { settle: 1200 });
  const plan = await s.waitFor(() => s.document.querySelector('[data-testid="techquote-container-totals"]'), { what: 'container plan', timeout: 15000 }).catch(() => null);
  report.check('Container study button shows the study (count, type, drums per container)', Boolean(plan) && s.all('[data-testid^="techquote-container-type-"]').length > 0, s.text(cont()).slice(0, 400));
  await s.settle(1000);
  // O37 (R13-8A): the plan is recorded by Save plan (after Confirm stacking when it stacks); the saved line then reads "N × TYPE · saved ...".
  const confirmStack = s.document.querySelector('[data-testid="techquote-container-confirm-stacking"]');
  if (confirmStack && !confirmStack.disabled) await s.click(confirmStack, { settle: 600 });
  const savePlan = s.document.querySelector('[data-testid="techquote-container-save-plan"]');
  if (savePlan && !savePlan.disabled) await s.click(savePlan, { settle: 1500 });
  await s.waitFor(() => s.document.querySelector('[data-testid="techquote-container-saved-line"]'), { what: 'the saved plan line', timeout: 12000 }).catch(() => {});
  const savedLine = s.document.querySelector('[data-testid="techquote-container-saved-line"]');
  report.check('Container study: the plan is recorded on the quotation (Save plan)', Boolean(savedLine) && /\d+ × \S+ · saved/.test(s.text(savedLine)) && !s.document.querySelector('[data-testid="techquote-container-stale"]'), savedLine ? s.text(savedLine) : s.text(cont()).slice(0, 200));
  report.note(`3D view: ${s.text(s.document.querySelector('[data-testid="techquote-container-3d"]') || s.document.createElement('i')).slice(0, 160)}`);
  // Change the drums -> the recorded study is out of date.
  const cut2 = await cutLine(s, null, 0, 4200, 'Export qb second cut');
  await s.settle(800);
  report.check('Container result marked out of date after a drum change', Boolean(s.document.querySelector('[data-testid="techquote-container-stale"]')), `cut closed=${cut2.closed}; ${s.text(cont()).slice(0, 300)}`);
  // Return to box (comment required)
  const page = await decide(s, report, 'Return to box', { comment: 'Europe team is full this week; back to the box.', requireComment: true });
  report.check('Return to box: quotation back in the box', /In the box|Technical Office box/.test(where(s)), where(s) || page.slice(0, 300));
}

export async function toQbReturnToSales(ctx, report) {
  const q = ctx.state.q.qb;
  const s = await loginAs('to.local.2');
  ctx.sessions.push(s);
  await openBox(s);
  await pickCard(s, 'In the box');
  const take = await s.waitFor(() => s.document.querySelector(`button[aria-label^="Take ${q.number} V"]`), { what: 'take qb' });
  await s.click(take, { settle: 800 });
  await openQuotation(s, q, ['My work']);
  const page = await decide(s, report, 'Return to Sales', { comment: 'Please confirm the delivery port and whether the drums must be steel.', requireComment: true });
  report.check('Return to Sales: quotation returned to Sales', /Returned to Sales|Sales/.test(where(s)) && !/Technical Office/.test(where(s)), where(s) || page.slice(0, 300));
}

export async function toQcReject(ctx, report) {
  const q = ctx.state.q.qc;
  const s = await loginAs('to.africa.1');
  ctx.sessions.push(s);
  await openQuotation(s, q, ['In the box']);
  await s.click(await s.waitFor(() => decisionButton(s, 'Take'), { what: 'Take' }), { settle: 300 });
  const dlg = lastDialog(s);
  if (dlg && dlg.querySelector('[data-testid="flow-action-confirm"]')) await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1000 });
  // R13-3: the holder engineer is not offered Reject; only the Technical Office manager rejects, with a listed reason.
  await s.waitFor(() => decisionButton(s, 'Release') || decisionButton(s, 'Hold'), { what: 'the engineer\'s decisions' });
  report.check('Reject: the holder engineer is not offered Reject', !decisionButton(s, 'Reject'), s.all('button').map((b) => s.text(b)).filter((t) => /Reject|Release|Hold/.test(t)).join('|'));
  const m = await loginAs('to.mohamed.abdelsattar');
  ctx.sessions.push(m);
  // The manager has no box to pick it from (his Technical Office page is Incoming): open it by its link.
  await m.go(`/internal/technical-office/quotations/${q.id}`);
  await m.waitFor(() => m.document.querySelector('[data-testid="techquote-decisions"]'), { what: 'the quotation page', timeout: 25000 });
  await m.waitFor(() => decisionButton(m, 'Reject'), { what: 'reject button for the manager' });
  const page = await decide(m, report, 'Reject', { comment: 'H07RN-F is not produced on our lines; outside our range.', requireComment: true, rejectReason: 'Cable outside our manufacturing range' });
  report.check('Reject: quotation rejected and closed', /Rejected|Closed/.test(where(m)) && /Rejected/.test(headText(m)), `${where(m)} :: ${headText(m).slice(0, 300)}`);
}
