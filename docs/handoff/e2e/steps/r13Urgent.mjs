// R13-5 (Urgent request, release without the technical offer, combined PDF, files, region coverage), "screens and buttons":
// one step per role, through the real buttons in the built app.
//   r13UrgentSales    Sales representative: Request Urgent (reason needed), the waiting state, no Approve button.
//   r13UrgentManager  Local Sales manager: the "Waiting for my approval" chip list shows the requests; Approve (list),
//                     Reject needs a reason (quotation page); the Europe manager is not offered them.
//   r13UrgentTO       Technical Office engineer: files with visibility, combined technical offer PDF, Release refused
//                     without the TDS when Urgent was rejected, Release allowed without it when Urgent was approved.
//   r13UrgentSalesFiles Sales representative: the Files list of the quotation shows the file the Technical Office shared (who added it, Download) and not the Internal one.
//   r13UrgentCosting  Costing: uploads the TDS of one cable the Technical Office deferred (approved Urgent only).
//   r13UrgentAdmin    Administrator: the region coverage banner is quiet when every region has a manager, and
//                     Deactivate of the only Export Africa manager is refused with the reason (nothing changes).
// They run on the isolated _e2e database only (fresh.sh / run.mjs refuse anything else), after r13ManagerPilots (whose
// "Waiting for my approval" counts must not see these requests). Two quotations are seeded here (seedUrgentQuotation.mts).
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';
import { PDF, tab } from './to.mjs';
import { multiPagePdf } from './pdfFiles.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));
const lastDialog = (s) => { const d = s.all('[role="dialog"]'); return d[d.length - 1] || null; };

function seed(kind) {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedUrgentQuotation.mts'), ...(kind ? [kind] : [])], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 180000 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}

async function openSales(s, id) {
  await s.go(`/internal/quotations?inquiry=${id}`);
  await s.waitFor(() => q(s, 'sales-quotation-page'), { what: 'Sales quotation page', timeout: 25000 }).catch(() => {});
  await s.settle(800);
}
async function openTo(s, id) {
  await s.go(`/internal/technical-office/quotations/${id}`);
  await s.waitFor(() => q(s, 'techquote-decisions') || /could not be opened/.test(mainText(s)), { what: 'Technical Office quotation page', timeout: 25000 }).catch(() => {});
  await s.settle(800);
}
const decisionButton = (s, label) => {
  const panel = q(s, 'techquote-decisions');
  return panel ? s.findClickable(label, { root: panel, exact: true }) || s.findClickable(new RegExp('^' + label), { root: panel }) : null;
};

export async function r13UrgentSales(ctx, report) {
  const a = seed();
  const b = seed();
  const c = seed('bad');
  report.check('R13-5 seed: three Local quotations with the Technical Office engineer (C has drums that do not hold the cables)', Boolean(a.id && b.id && c.id), a.error || b.error || c.error || `${a.number}, ${b.number}, ${c.number}`);
  if (!a.id || !b.id || !c.id) return;
  ctx.state.urgent = { a, b, c };

  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  for (const [name, row] of [['A', a], ['B', b], ['C', c]]) {
    await openSales(s, row.id);
    const panel = q(s, 'urgent-panel');
    report.check(`R13-5 Sales rep: the Urgent panel is on quotation ${name} (Not requested)`, Boolean(panel) && /Not requested/.test(s.text(panel)), panel ? s.text(panel).slice(0, 100) : mainText(s).slice(0, 150));
    if (!panel) continue;
    await s.click(q(s, 'urgent-request-open'), { settle: 400 });
    const send = q(s, 'urgent-send');
    report.check(`R13-5 Sales rep: Send request stays off until a reason is written (${name})`, Boolean(send) && send.disabled);
    await s.type(q(s, 'urgent-reason'), name === 'A' ? 'The customer closes the tender on Thursday' : name === 'B' ? 'Project start moved forward by two weeks' : 'The customer asked for an answer today');
    await s.click(q(s, 'urgent-send'), { settle: 1500 });
    const after = q(s, 'urgent-panel');
    report.check(`R13-5 Sales rep: the request shows Waiting for approval (${name})`, Boolean(after) && /Waiting for approval/.test(s.text(q(s, 'urgent-status') || after)), after ? s.text(after).slice(0, 160) : 'no panel');
    report.check(`R13-5 Sales rep: no Approve or Reject button for the requester (${name})`, !q(s, 'urgent-approve') && !q(s, 'urgent-reject') && !q(s, 'urgent-request-open'));
  }
  // A second press is not offered; the page reads the state again after a reload.
  await openSales(s, a.id);
  report.check('R13-5 Sales rep: after a reload the request is still Waiting for approval, with the reason', /Waiting for approval/.test(s.text(q(s, 'urgent-status'))) && /closes the tender on Thursday/.test(s.text(q(s, 'urgent-summary') || main(s))));
}

export async function r13UrgentManager(ctx, report) {
  const { a, b, c } = ctx.state.urgent || {};
  if (!a) { report.check('R13-5 manager: seeded quotations are there', false, 'r13UrgentSales did not run'); return; }
  const m = await loginAs('sales.local.manager', '/login', { design: 'default' });
  ctx.sessions.push(m);
  await m.go('/internal');
  const chip = await m.waitFor(() => { const c = q(m, 'pilot-sales-chip-APPROVAL'); return c && /Waiting for my approval/.test(m.text(c)) ? c : null; }, { what: 'Waiting for my approval chip', timeout: 25000 }).catch(() => null);
  report.check('R13-5 Sales manager: the "Waiting for my approval" chip counts the three Urgent requests too', Boolean(chip) && Number((m.text(chip).match(/approval\s*(\d+)/) || [])[1]) >= 3, chip ? m.text(chip) : 'no chip');
  const shown = chip ? Number((m.text(chip).match(/approval\s*(\d+)/) || [])[1]) : NaN;
  const open = q(m, 'pilot-sales-chip-APPROVAL-open');
  if (!open) { report.check('R13-5 Sales manager: the chip opens the list', false, 'no Show button'); return; }
  await m.click(open, { settle: 1500 });
  const panel = await m.waitFor(() => q(m, 'urgent-requests-panel'), { what: 'the Urgent requests panel', timeout: 20000 }).catch(() => null);
  report.check('R13-5 Sales manager: the list shows the Urgent requests waiting for the manager', Boolean(panel) && m.all('[data-testid="urgent-request-row"]').length >= 3, panel ? m.text(panel).slice(0, 200) : mainText(m).slice(0, 200));
  await m.waitFor(() => !/Loading/i.test(m.text(q(m, 'sales-technical-path') || main(m))), { what: 'the list to load', timeout: 15000 }).catch(() => null);
  const listRows = m.all('[data-testid="sales-technical-path"] tbody tr').filter((tr) => !/No quotation|No quotations/.test(m.text(tr)));
  report.check('R13-5 Sales manager: the list rows and the chip count are one number', Number.isFinite(shown) && listRows.length === shown, `chip ${shown}, rows ${listRows.length}`);
  const rowOf = (row) => m.all('[data-testid="urgent-request-row"]').find((r) => m.text(r).includes(row.number));
  report.check('R13-5 Sales manager: both quotations are in the Urgent list', Boolean(rowOf(a)) && Boolean(rowOf(b)) && Boolean(rowOf(c)), m.all('[data-testid="urgent-request-row"]').map((r) => m.text(r).slice(0, 40)).join(' | '));

  // Approve A and C from the list.
  for (const [name, target] of [['A', a], ['C', c]]) {
    const row = rowOf(target);
    if (!row) continue;
    const n0 = m.requests.length;
    await m.click(row.querySelector('[data-testid="urgent-request-approve"]'), { settle: 1800 });
    const post = m.requests.slice(n0).find((r) => r.method === 'POST' && /\/urgent\/[^/]+\/decision$/.test(r.url));
    report.check(`R13-5 Sales manager: Approve Urgent sends the decision (${name})`, Boolean(post) && post.status < 300, post ? String(post.status) : 'no POST');
    report.check(`R13-5 Sales manager: the approved request leaves the list (${name})`, !rowOf(target));
  }
  // Reject B on its quotation page: open it from the list, a reason is required.
  const rowB = rowOf(b);
  if (rowB) {
    await m.click(rowB.querySelector('[data-testid="urgent-request-open-quotation"]'), { settle: 2000 });
    const panelB = await m.waitFor(() => q(m, 'urgent-panel'), { what: 'the Urgent panel on the quotation page', timeout: 20000 }).catch(() => null);
    report.check('R13-5 Sales manager: the number opens the quotation with the Urgent panel and Approve / Reject', Boolean(panelB) && Boolean(q(m, 'urgent-approve')) && Boolean(q(m, 'urgent-reject')), panelB ? m.text(panelB).slice(0, 140) : mainText(m).slice(0, 140));
    if (panelB) {
      await m.click(q(m, 'urgent-reject'), { settle: 400 });
      report.check('R13-5 Sales manager: Reject Urgent stays off until a reason is written', q(m, 'urgent-send').disabled);
      await m.type(q(m, 'urgent-reason'), 'Plant is full for the next two weeks');
      await m.click(q(m, 'urgent-send'), { settle: 1800 });
      report.check('R13-5 Sales manager: the request is Rejected, with who and why', /Rejected/.test(m.text(q(m, 'urgent-status'))) && /Plant is full/.test(m.text(q(m, 'urgent-note') || main(m))), m.text(q(m, 'urgent-panel')).slice(0, 200));
    }
  }
  // Another region's manager is not offered these requests.
  const europe = await loginAs('sales.europe.manager');
  ctx.sessions.push(europe);
  await europe.go('/internal/quotations?approval=1');
  await europe.settle(2500);
  report.check('R13-5 Sales manager (Export Europe): sees no Urgent request of a Local quotation', !q(europe, 'urgent-requests-panel') || !europe.all('[data-testid="urgent-request-row"]').some((r) => [a, b, c].some((x) => europe.text(r).includes(x.number))));
}

export async function r13UrgentTO(ctx, report) {
  const { a, b, c } = ctx.state.urgent || {};
  if (!a) { report.check('R13-5 engineer: seeded quotations are there', false, 'r13UrgentSales did not run'); return; }
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);

  // B: Urgent was rejected. Release without the TDS is refused, naming the cables.
  await openTo(s, b.id);
  report.check('R13-5 engineer: the page shows Urgent Rejected on B', /Rejected/.test(s.text(q(s, 'urgent-status') || main(s))), q(s, 'urgent-panel') ? s.text(q(s, 'urgent-panel')).slice(0, 140) : 'no panel');
  report.check('R13-5 engineer: no Approve, Reject or Request Urgent buttons for the Technical Office', !q(s, 'urgent-approve') && !q(s, 'urgent-reject') && !q(s, 'urgent-request-open'));
  // The screen keeps Release off until every cable has its TDS, and says why (the server refuses the same way: server tests).
  const release = decisionButton(s, 'Release');
  report.check('R13-5 engineer: Release is offered on B but off while a TDS is missing (Urgent rejected)', Boolean(release) && release.disabled, release ? `disabled=${release.disabled}` : 'no button');
  report.check('R13-5 engineer: B says why Release waits (the TDS of every cable first)', /Upload the technical offer \(TDS\) for every cable first: 0 of 2 done\./.test(s.text(q(s, 'techquote-decisions'))), s.text(q(s, 'techquote-decisions') || main(s)).slice(0, 240));
  report.check('R13-5 engineer: no Urgent release note on B', !q(s, 'techquote-urgent-release-note'));

  // B: files with visibility (Attachments tab).
  await s.click(tab(s, 'Attachments'), { settle: 800 });
  const files = await s.waitFor(() => q(s, 'quotation-files-panel'), { what: 'the files panel', timeout: 15000 }).catch(() => null);
  report.check('R13-5 engineer: the Attachments tab has the files panel with a visibility picker', Boolean(files) && Boolean(q(s, 'quotation-file-visibility')), files ? s.text(files).slice(0, 120) : 'no panel');
  if (files) {
    const vis = q(s, 'quotation-file-visibility');
    report.check('R13-5 engineer: the picker starts on Internal (the safe choice)', vis.value === 'INTERNAL', vis.value);
    await s.upload(q(s, 'quotation-file-input'), `internal-note-${ctx.stamp}.txt`, 'internal note', 'text/plain');
    await s.waitFor(() => s.all('[data-testid="quotation-file-row"]').length >= 1, { what: 'the first file row', timeout: 10000 }).catch(() => {});
    await s.select(vis, 'SALES_AND_CUSTOMER');
    await s.upload(q(s, 'quotation-file-input'), `drawing-${ctx.stamp}.txt`, 'shared drawing', 'text/plain');
    await s.waitFor(() => s.all('[data-testid="quotation-file-row"]').length >= 2, { what: 'two file rows', timeout: 10000 }).catch(() => {});
    const rows = s.all('[data-testid="quotation-file-row"]').map((r) => s.text(r));
    report.check('R13-5 engineer: the two files are listed with who sees each', rows.some((r) => /internal-note/.test(r) && /Internal/.test(r)) && rows.some((r) => /drawing-/.test(r) && /Sales and customer/.test(r)), rows.join(' | '));
    const remove = s.all('[data-testid="quotation-file-remove"]').find((x) => /internal-note/.test(s.text(x.closest('[data-testid="quotation-file-row"]'))));
    if (remove) {
      await s.click(remove, { settle: 1500 });
      report.check('R13-5 engineer: Remove takes the file out of the list', !s.all('[data-testid="quotation-file-row"]').some((r) => /internal-note/.test(s.text(r))));
    }
    // One more Internal file stays on B, for the Sales click-through (r13UrgentSalesFiles): Sales must not see it.
    await s.select(vis, 'INTERNAL');
    await s.upload(q(s, 'quotation-file-input'), `internal-keep-${ctx.stamp}.txt`, 'technical path only', 'text/plain');
    await s.waitFor(() => s.all('[data-testid="quotation-file-row"]').some((r) => /internal-keep/.test(s.text(r))), { what: 'the kept internal file', timeout: 10000 }).catch(() => {});
    ctx.state.urgentFiles = { shared: `drawing-${ctx.stamp}.txt`, internal: `internal-keep-${ctx.stamp}.txt`, quotationId: b.id };
  }

  // B: combined technical offer PDF (Cables tab): the page ranges are proposed, Save covers both cables.
  await s.click(tab(s, 'Cables'), { settle: 800 });
  const combined = await s.waitFor(() => q(s, 'combined-offer-panel'), { what: 'the combined offer panel', timeout: 15000 }).catch(() => null);
  report.check('R13-5 engineer: the Cables tab has the combined technical offer panel', Boolean(combined), mainText(s).slice(0, 120));
  if (combined) {
    // A real PDF with four pages (a valid page tree), so the page count is read from the file as it is for a real offer.
    await s.upload(q(s, 'combined-offer-file'), `combined-${ctx.stamp}.pdf`, multiPagePdf(4, 'E2E combined technical offer'), 'application/pdf');
    const plan = await s.waitFor(() => q(s, 'combined-offer-plan'), { what: 'the proposed pages', timeout: 15000 }).catch(() => null);
    report.check('R13-5 engineer: two pages per cable are proposed, one row for each cable', Boolean(plan) && s.all('[data-testid="combined-offer-range"]').length === 2, plan ? s.text(plan).slice(0, 200) : mainText(s).slice(0, 200));
    if (plan) {
      report.check('R13-5 engineer: the page count is read from the real PDF (4 pages), not guessed', /The PDF has 4 pages/.test(s.text(plan)), s.text(plan).slice(0, 160));
      const range = (line) => s.all('[data-testid="combined-offer-range"]')[line - 1];
      const from = (line) => range(line).querySelector(`input[aria-label^="Line ${line} from"]`);
      const to = (line) => range(line).querySelector(`input[aria-label^="Line ${line} to"]`);
      report.check('R13-5 engineer: the proposed ranges are pages 1-2 and 3-4', from(1).value === '1' && to(1).value === '2' && from(2).value === '3' && to(2).value === '4', `${from(1).value}-${to(1).value}, ${from(2).value}-${to(2).value}`);
      // A range past the end of the file is refused with a reason and nothing is stored.
      await s.type(to(2), '9');
      await s.click(q(s, 'combined-offer-save'), { settle: 2000 });
      const refused = await s.waitFor(() => q(s, 'combined-offer-error'), { what: 'the refusal of a range past the end', timeout: 10000 }).catch(() => null);
      report.check('R13-5 engineer: a range past the last page is refused with the reason', Boolean(refused) && /page/i.test(s.text(refused)), refused ? s.text(refused).slice(0, 200) : 'no error shown');
      report.check('R13-5 engineer: after the refusal nothing is stored (no combined summary)', !q(s, 'combined-offer-summary'));
      await s.type(to(2), '4');
      await s.click(q(s, 'combined-offer-save'), { settle: 2500 });
      const sum = await s.waitFor(() => q(s, 'combined-offer-summary'), { what: 'the combined summary', timeout: 15000 }).catch(() => null);
      report.check('R13-5 engineer: Save stores it once and each cable points at its pages', Boolean(sum) && /line 1/.test(s.text(sum)) && /line 2/.test(s.text(sum)), sum ? s.text(sum) : 'no summary');
      report.check('R13-5 engineer: the summary names the pages of each cable (1-2 and 3-4)', Boolean(sum) && /pages 1-2/.test(s.text(sum)) && /pages 3-4/.test(s.text(sum)), sum ? s.text(sum) : 'no summary');
      report.check('R13-5 engineer: the technical offer of both cables is now covered (TDS buttons)', s.all('button').filter((x) => /Download TDS of line/.test(x.getAttribute('aria-label') || '')).length >= 2);
    }
  }

  // A: Urgent approved. Release goes ahead without the TDS.
  await openTo(s, a.id);
  report.check('R13-5 engineer: the page shows Urgent Approved on A, by the manager', /Approved/.test(s.text(q(s, 'urgent-status') || main(s))) && /Approved by/.test(s.text(q(s, 'urgent-note') || main(s))), q(s, 'urgent-panel') ? s.text(q(s, 'urgent-panel')).slice(0, 160) : 'no panel');
  const where = (x) => { const f = q(x, 'techquote-fact-where'); return f ? x.text(f) : ''; };
  const releaseA = decisionButton(s, 'Release');
  report.check('R13-5 engineer: on A Release is pressable without the TDS, and the page says Urgent is approved', Boolean(releaseA) && !releaseA.disabled && Boolean(q(s, 'techquote-urgent-release-note')), releaseA ? `disabled=${releaseA.disabled}` : 'no button');
  if (releaseA) {
    await s.click(releaseA, { settle: 400 });
    const dlg = await s.waitFor(() => lastDialog(s), { what: 'Release dialog', timeout: 5000 }).catch(() => null);
    if (dlg) {
      report.check('R13-5 engineer: the Release dialog says the technical offer may follow from Costing', /Urgent is approved, so the technical offer \(TDS\) may follow from Costing/.test(s.text(dlg)), s.text(dlg).slice(0, 200));
      const comment = dlg.querySelector('textarea');
      if (comment) await s.type(comment, 'Urgent approved: the technical offer follows from Costing');
      await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 2500 });
      await s.waitFor(() => !s.all('[role="dialog"]').length, { what: 'the dialog to close', timeout: 15000 }).catch(() => {});
      await s.settle(1000);
      const dialogLeft = lastDialog(s);
      report.check('R13-5 engineer: with Urgent approved Release goes ahead without the TDS (the dialog closes, the quotation is at Costing)', !dialogLeft && /Costing/.test(where(s)), dialogLeft ? s.text(dialogLeft).slice(0, 300) : `where now: ${where(s)}`);
    } else report.check('R13-5 engineer: the Release dialog opens on A', false, 'no dialog');
  } else report.check('R13-5 engineer: Release is offered on A', false, mainText(s).slice(0, 200));

  // C: Urgent approved, but the drums do not hold the cables: the refusal names both cables and nothing is released.
  await openTo(s, c.id);
  const releaseC = decisionButton(s, 'Release');
  report.check('R13-5 engineer: on C Release is pressable (Urgent approved)', Boolean(releaseC) && !releaseC.disabled, releaseC ? `disabled=${releaseC.disabled}` : 'no button');
  if (releaseC) {
    await s.click(releaseC, { settle: 400 });
    const dlg = await s.waitFor(() => lastDialog(s), { what: 'Release dialog on C', timeout: 5000 }).catch(() => null);
    if (dlg) {
      const comment = dlg.querySelector('textarea');
      if (comment) await s.type(comment, 'Urgent approved: release without the technical offer');
      await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 2500 });
      const refusal = s.text(lastDialog(s) || main(s));
      report.check('R13-5 engineer: a cable that fails the Costing check is named and the release is refused', /Line 1:/.test(refusal) && /Line 2:/.test(refusal) && /drums do not hold the cable/.test(refusal), refusal.slice(0, 400));
      const cancel = lastDialog(s) && s.findClickable('Cancel', { root: lastDialog(s), exact: true });
      if (cancel) await s.click(cancel, { settle: 600 });
      await openTo(s, c.id);
      report.check('R13-5 engineer: C stays with the Technical Office after the refusal', /Technical Office/.test(where(s)) && !/Costing/.test(where(s)), where(s));
    } else report.check('R13-5 engineer: the Release dialog opens on C', false, 'no dialog');
  }
}

export async function r13UrgentSalesFiles(ctx, report) {
  const f = ctx.state.urgentFiles;
  if (!f) { report.check('R13-5 Sales files: the Technical Office added the files first', false, 'r13UrgentTO did not run'); return; }
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await s.go(`/internal/quotations?inquiry=${f.quotationId}&section=technical`);
  await s.waitFor(() => q(s, 'sales-quotation-page'), { what: 'Sales quotation page', timeout: 25000 }).catch(() => {});
  const row = await s.waitFor(() => s.all('[data-testid="sales-file-row"]').find((r) => s.text(r).includes(f.shared)), { what: 'the shared file in the Files list', timeout: 20000 }).catch(() => null);
  report.check('R13-5 Sales: the Files list of the quotation shows the file the Technical Office shared', Boolean(row), mainText(s).slice(0, 200));
  report.check('R13-5 Sales: the shared file says who added it', Boolean(row) && /Added by the Technical Office/.test(s.text(row)), row ? s.text(row) : 'no row');
  report.check('R13-5 Sales: the Internal file is not listed for Sales', !s.all('[data-testid="sales-file-row"]').some((r) => s.text(r).includes(f.internal)) && !mainText(s).includes(f.internal));
  const button = row && row.querySelector('[data-testid="sales-file-download"]');
  report.check('R13-5 Sales: the shared file has a Download button', Boolean(button), row ? s.text(row) : 'no row');
  if (button) {
    const before = s.requests.length;
    await s.click(button, { settle: 1500 });
    const got = s.requests.slice(before).find((r) => r.method === 'GET' && /\/quotations\/[^/]+\/files\/[^/?]+$/.test(r.url.split('?')[0]));
    report.check('R13-5 Sales: pressing Download fetches the file (the server answers 200)', Boolean(got) && got.status === 200, got ? `${got.url} ${got.status}` : 'no request');
  }
}

export async function r13UrgentCosting(ctx, report) {
  const { a } = ctx.state.urgent || {};
  if (!a) { report.check('R13-5 Costing: seeded quotation is there', false, 'r13UrgentSales did not run'); return; }
  const s = await loginAs('costing.flow.1');
  ctx.sessions.push(s);
  const box = await s.waitFor(() => q(s, 'dept-box-costing'), { what: 'the Costing box', timeout: 20000 }).catch(() => null);
  report.check('R13-5 Costing: the Costing box opens', Boolean(box), s.path());
  if (!box) return;
  const group = await s.waitFor(() => s.document.querySelector('[role="group"][aria-label="Which quotations"]'), { what: 'the scope buttons', timeout: 15000 }).catch(() => null);
  const all = group && s.all('button', group).find((x) => s.text(x) === 'All');
  if (all && all.getAttribute('aria-pressed') !== 'true') await s.click(all, { settle: 1200 });
  const row = await s.waitFor(() => s.all('tbody tr', box).find((r) => s.has(a.number, r)), { what: `Costing row ${a.number}`, timeout: 20000 }).catch(() => null);
  report.check('R13-5 Costing: the released Urgent quotation is in the Costing box', Boolean(row), box ? s.text(box).slice(0, 120) : '');
  if (!row) return;
  await s.click(s.findClickable(a.number, { root: row }) || row, { settle: 2000 });
  const urgent = await s.waitFor(() => q(s, 'urgent-panel'), { what: 'the Urgent panel at Costing', timeout: 20000 }).catch(() => null);
  report.check('R13-5 Costing: the Urgent panel shows Approved, with no buttons for Costing', Boolean(urgent) && /Approved/.test(s.text(q(s, 'urgent-status') || urgent)) && !q(s, 'urgent-approve') && !q(s, 'urgent-reject') && !q(s, 'urgent-request-open'), urgent ? s.text(urgent).slice(0, 140) : 'no panel');
  report.check('R13-5 Costing: the combined technical offer panel is offered (the offer is deferred)', Boolean(q(s, 'combined-offer-panel')) && Boolean(q(s, 'combined-offer-file')));
  const inputs = s.all('input[type="file"]').filter((i) => /^Upload TDS of line/.test(i.getAttribute('aria-label') || ''));
  report.check('R13-5 Costing: Upload TDS is offered for each cable', inputs.length >= 2, inputs.map((i) => i.getAttribute('aria-label')).join(' | '));
  const n0 = s.requests.length;
  if (inputs[0]) {
    await s.upload(inputs[0], `TDS-costing-${ctx.stamp}-line-1.pdf`, PDF);
    await s.settle(2000);
    const post = s.requests.slice(n0).find((r) => r.method === 'POST' && /technical-offer$/.test(r.url.split('?')[0]));
    report.check('R13-5 Costing: the TDS of line 1 is uploaded', Boolean(post) && post.status < 300, post ? String(post.status) : 'no POST');
    const replaced = s.all('input[type="file"]').some((i) => /^Replace TDS of line 1/.test(i.getAttribute('aria-label') || ''));
    report.check('R13-5 Costing: line 1 now offers Replace TDS and a download', replaced && s.all('button').some((b) => /Download TDS of line 1/.test(b.getAttribute('aria-label') || '')));
  }
}

export async function r13UrgentAdmin(ctx, report) {
  const s = await loginAs('admin.test');
  ctx.sessions.push(s);
  await s.go('/internal/administration');
  await s.waitFor(() => s.findClickable('Users', { exact: true }), { what: 'Administration', timeout: 20000 }).catch(() => {});
  await s.click(s.findClickable('Users', { exact: true }), { settle: 2000 });
  report.check('R13-5 Admin: no region warning while every region has an active Sales Manager', !q(s, 'region-coverage-warning'), q(s, 'region-coverage-warning') ? s.text(q(s, 'region-coverage-warning')) : '');
  const search = s.all('input').find((i) => /Search name, email, department/.test(i.getAttribute('placeholder') || ''));
  if (!search) { report.check('R13-5 Admin: the Users search is there', false, mainText(s).slice(0, 120)); return; }
  await s.type(search, 'Wael Tawfik', { settle: 1500 });
  const row = await s.waitFor(() => s.all('tr').find((r) => s.has('Wael Tawfik', r)), { what: 'the Export Africa manager row', timeout: 15000 }).catch(() => null);
  report.check('R13-5 Admin: the Export Africa Sales Manager is listed', Boolean(row), mainText(s).slice(0, 120));
  if (!row) return;
  const deactivate = s.findClickable('Deactivate', { root: row, exact: true });
  if (!deactivate) { report.check('R13-5 Admin: Deactivate is offered', false, s.text(row).slice(0, 120)); return; }
  await s.click(deactivate, { settle: 500 });
  const confirm = s.all('button').find((b) => s.text(b) === 'Confirm');
  if (confirm) await s.click(confirm, { settle: 2000 });
  const text = mainText(s);
  report.check('R13-5 Admin: deactivating the only Export Africa Sales Manager is refused with the reason', /last active Sales Manager for Export Africa/.test(text), text.slice(0, 240));
  const still = s.all('tr').find((r) => s.has('Wael Tawfik', r));
  report.check('R13-5 Admin: the manager is still active (nothing changed)', Boolean(still) && Boolean(s.findClickable('Deactivate', { root: still, exact: true })), still ? s.text(still).slice(0, 120) : 'row gone');

  // The same guard through the other buttons. Each refusal names the region, and the manager keeps the role, the team and the account.
  const REASON = /last active Sales Manager for Export Africa/;
  const managerRow = () => s.all('tr').find((r) => s.has('Wael Tawfik', r));
  const closeModal = async () => {
    const cancel = s.all('button').find((b) => s.text(b) === 'Cancel');
    if (cancel) await s.click(cancel, { settle: 400 });
  };
  await closeModal();

  // Lock
  const lock = managerRow() && s.findClickable('Lock', { root: managerRow(), exact: true });
  report.check('R13-5 Admin: Lock is offered on the Export Africa Sales Manager', Boolean(lock), managerRow() ? s.text(managerRow()).slice(0, 120) : 'row gone');
  if (lock) {
    await s.click(lock, { settle: 500 });
    const confirmLock = s.all('button').find((b) => s.text(b) === 'Confirm');
    if (confirmLock) await s.click(confirmLock, { settle: 2000 });
    report.check('R13-5 Admin: Lock of the only Export Africa Sales Manager is refused with the reason', REASON.test(mainText(s)), mainText(s).slice(0, 240));
    await closeModal();
    report.check('R13-5 Admin: the manager is still not locked (the button still says Lock)', Boolean(managerRow()) && Boolean(s.findClickable('Lock', { root: managerRow(), exact: true })) && !s.findClickable('Unlock', { root: managerRow(), exact: true }));
  }

  // Remove role (Edit user)
  const edit = managerRow() && s.findClickable('Edit', { root: managerRow(), exact: true });
  if (edit) {
    await s.click(edit, { settle: 600 });
    const removeRole = await s.waitFor(() => s.document.querySelector('button[aria-label="Remove role SALES_MANAGER"]'), { what: 'the Remove role button of SALES_MANAGER', timeout: 10000 }).catch(() => null);
    report.check('R13-5 Admin: the Edit dialog lists the roles, each with a Remove button', Boolean(removeRole) && s.all('[data-testid="user-role"]').length >= 1, mainText(s).slice(0, 160));
    if (removeRole) {
      const before = s.all('[data-testid="user-role"]').length;
      await s.click(removeRole, { settle: 2000 });
      const error = await s.waitFor(() => q(s, 'user-role-error'), { what: 'the role refusal', timeout: 10000 }).catch(() => null);
      report.check('R13-5 Admin: removing the Sales Manager role of the only Export Africa Sales Manager is refused with the reason', Boolean(error) && REASON.test(s.text(error)), error ? s.text(error) : 'no error shown');
      report.check('R13-5 Admin: the role is still on the list (nothing changed)', s.all('[data-testid="user-role"]').length === before && Boolean(s.document.querySelector('button[aria-label="Remove role SALES_MANAGER"]')));
    }
    const x = s.all('button').find((b) => s.text(b) === '\u2715');
    if (x) await s.click(x, { settle: 400 });
  } else report.check('R13-5 Admin: Edit is offered on the manager row', false, 'no Edit button');

  // Remove from team (Organization tab)
  await s.click(s.findClickable('Organization', { exact: true }), { settle: 2000 });
  const removeFromTeam = await s.waitFor(() => s.document.querySelector('button[aria-label="Remove Wael Tawfik"]'), { what: 'Remove Wael Tawfik in a team', timeout: 15000 }).catch(() => null);
  report.check('R13-5 Admin: the Export Africa Sales team lists the manager with a Remove button', Boolean(removeFromTeam), mainText(s).slice(0, 160));
  if (removeFromTeam) {
    await s.click(removeFromTeam, { settle: 2000 });
    report.check('R13-5 Admin: removing the only Export Africa Sales Manager from the team is refused with the reason', REASON.test(mainText(s)), mainText(s).slice(0, 240));
    report.check('R13-5 Admin: the manager is still a member of the team (nothing changed)', Boolean(s.document.querySelector('button[aria-label="Remove Wael Tawfik"]')));
  }
}
