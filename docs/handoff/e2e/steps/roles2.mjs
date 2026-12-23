// Roles not covered well by the main run: Sales manager, Finance, System administrator, Costing / Procurement
// managers, TO manager extras, customer portal (Eland VIP) and notifications. Read results with run.mjs.
import { elandPassword, loginAs, Session } from '../harness.mjs';
import { chooseNewDesign } from './newDesignChoice.mjs';
import { headerTitle, nextStepText, offerNote, offerStatus, offerText, openFromList, openList, openOffer, openSection, pathRow, pathRows, pathTable, pressOfferStep, stepButton, stepLabels, waitPage, waitStep } from '../salesPage.mjs';

const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));
const lastDialog = (s) => { const d = s.all('[role="dialog"]'); return d[d.length - 1] || null; };
const notices = (s) => s.all('[role="status"], [role="alert"]').map((e) => s.text(e)).filter(Boolean).join(' | ');
function badRequests(s, from = 0) {
  return s.requests.slice(from).filter((r) => r.status >= 400).map((r) => `${r.method} ${r.url.split('?')[0]} ${r.status}`);
}
function statCard(s, rootSel, label) {
  const root = s.document.querySelector(rootSel);
  return root ? Array.from(root.children).find((c) => s.text(c).startsWith(label)) : null;
}
function statValue(s, rootSel, label) {
  const c = statCard(s, rootSel, label);
  const m = c && /^\D*?(\d+)/.exec(s.text(c).slice(label.length));
  return m ? Number(m[1]) : null;
}
/** Visit a page; report a check that it rendered with no app error and no 5xx. */
async function visit(s, report, label, path, { wait, timeout = 20000, settle = 2000 } = {}) {
  const n0 = s.requests.length;
  s.takeErrors();
  await s.go(path);
  if (wait) await s.waitForText(wait, { timeout }).catch(() => {});
  await s.settle(settle);
  const errs = s.takeErrors();
  const bad = badRequests(s, n0);
  const t = mainText(s);
  const ok = t.length > 80 && !/Something went wrong|Unexpected Application Error|Page not found|404/.test(t) && errs.length === 0 && !bad.some((b) => / 5\d\d$/.test(b)) && (!wait || (wait instanceof RegExp ? wait.test(t) : t.includes(wait)));
  report.check(`${label} opens (${path})`, ok, `${s.path()} :: ${t.slice(0, 220)}${errs.length ? ' :: ERR ' + errs.map((e) => e.msg).join(';').slice(0, 300) : ''}${bad.length ? ' :: HTTP ' + bad.join(', ') : ''}`);
  return { ok, text: t, errs, bad };
}

// ---------- Sales list helpers (same DOM the main run uses; R2: a row opens the quotation's own page) ----------
async function scope(s, which) {
  const b = await s.waitFor(() => s.all('[role="radiogroup"][aria-label="Whose quotations"] [role="radio"]').find((x) => s.text(x) === which), { what: `scope ${which}`, timeout: 20000 });
  if (b.getAttribute('aria-checked') !== 'true') await s.click(b, { settle: 1200 });
  await s.settle(800);
}
/** Opens the quotation's page from the list (the list must be on screen). */
const selectRow = (s, number) => openFromList(s, number);

/** The Sales list as the server answers it for this session (the scope the manager's regions give). */
async function salesListApi(s, query = '') {
  const token = s.window.localStorage.getItem('jwt_access_token');
  const res = await s.window.fetch(`/api/quotation-flow/sales/quotations?scope=all&pageSize=100${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, rows: Array.isArray(body.rows) ? body.rows : [] };
}

export async function r2SalesManager(ctx, report) {
  const q = ctx.state.q;
  const m = await loginAs('sales.local.manager');
  ctx.sessions.push(m);
  // This step checks the classic Sales dashboard; the new design (the default) is checked by r13ManagerPilots.
  await chooseNewDesign(m, 'off');
  await m.go('/internal');
  // R5: one home page per user (/internal); the Sales dashboard is its first part.
  report.check('SM1. Sales manager lands on the home page, the Sales dashboard first', m.path() === '/internal' && Boolean(m.document.querySelector('[data-testid="home-page"][data-work="sales"]')), m.path());
  await m.waitFor(() => m.document.querySelector('[data-testid="sales-cards"]'), { what: 'sales cards', timeout: 20000 });
  await m.settle(800);
  const card = (l) => statValue(m, '[data-testid="sales-cards"]', l);
  const cards = { open: card('Open quotations'), to: card('At the Technical Office'), costing: card('At Costing'), waiting: card('Waiting on Sales'), priced: card('Priced, ready to send'), drafts: card('Drafts not sent'), sent: card('Sent this month') };
  report.note(`SM dashboard cards: ${JSON.stringify(cards)}`);
  report.check('SM2. Dashboard says "Your team’s quotations" and shows numbers on every card', /Your team’s quotations/.test(mainText(m)) && Object.values(cards).every((v) => typeof v === 'number'), JSON.stringify(cards));
  const trend = m.text(m.document.querySelector('[data-testid="sales-trend"]') || m.document.createElement('i'));
  const todaySent = /(\d+)\s*$/.exec(trend.replace(/Show table/g, ''));
  report.note(`SM trend tail: ${trend.slice(-120)}`);

  // Each card's Show opens the list filtered; compare the row count with the card.
  for (const [label, key] of [['At the Technical Office', 'to'], ['At Costing', 'costing'], ['Drafts not sent', 'drafts'], ['Open quotations', 'open'], ['Sent this month', 'sent']]) {
    await m.go('/internal');
    await m.waitFor(() => statCard(m, '[data-testid="sales-cards"]', label), { what: `card ${label}`, timeout: 20000 });
    await m.settle(600);
    const show = m.findClickable('Show', { root: statCard(m, '[data-testid="sales-cards"]', label), exact: true });
    await m.click(show, { settle: 2500 });
    await m.waitFor(() => pathTable(m) || /No quotations/.test(mainText(m)), { what: 'list', timeout: 15000 }).catch(() => {});
    await m.settle(800);
    const rows = pathRows(m).map((r) => m.text(r).slice(0, 60));
    const scopeAll = m.all('[role="radiogroup"][aria-label="Whose quotations"] [role="radio"]').find((x) => m.text(x) === 'All');
    report.check(`SM3. Card "${label}" (${cards[key]}) → Show opens the team list with ${cards[key]} rows`, rows.length === cards[key] && scopeAll && scopeAll.getAttribute('aria-checked') === 'true', `${m.path()} rows=${rows.length} :: ${rows.join(' | ').slice(0, 300)}`);
  }

  // Quotations from the menu: default scope and the whole team.
  await m.go('/internal/quotations?tab=quotations');
  await m.waitFor(() => m.all('[role="radiogroup"][aria-label="Whose quotations"] [role="radio"]').length, { what: 'scope', timeout: 20000 });
  await m.settle(1500);
  const checked = m.all('[role="radiogroup"][aria-label="Whose quotations"] [role="radio"]').find((x) => x.getAttribute('aria-checked') === 'true');
  const mineRows = pathRows(m).length;
  report.check('SM4. Quotations from the menu: a Sales manager (who owns none) sees the team, not an empty "Mine" list', !(checked && m.text(checked) === 'Mine' && mineRows === 0), `default scope=${checked ? m.text(checked) : '?'} rows=${mineRows} :: ${mainText(m).match(/No quotations[^.]*\.?/)?.[0] || ''}`);
  await scope(m, 'All');
  await m.waitFor(() => pathTable(m), { what: 'table', timeout: 15000 });
  const all = pathRows(m).map((r) => m.text(r));
  const owners = new Set(all.map((r) => (/(Mai Ezzat|Ahmed Samir|Heba Lotfy|Khaled Mansour|Mahmoud Zaki|Nadia Wagdy|Sara Galal|Wael Tawfik)/.exec(r) || [])[1]).filter(Boolean));
  // Owner answer (23 Dec): a Sales manager lists the regions they manage (the dashboard's scope), enforced on the server. This manager manages Local.
  const mine = await salesListApi(m);
  const numbersOf = (rows) => rows.map((r) => r.inquiryNumber);
  report.check('SM5. All: the Local manager’s team list shows the Local quotations (qa, qd), screen and server', mine.status === 200 && [q.qa.number, q.qd.number].every((n) => numbersOf(mine.rows).includes(n)) && [q.qa.number, q.qd.number].every((n) => all.some((r) => r.includes(n))), `${all.length} rows; api ${mine.status} ${numbersOf(mine.rows).join(',')}`);
  report.check('SM5c. The Local manager’s list holds no quotation of another region (qb Europe, qc Africa), screen and server', mine.rows.every((r) => r.marketRegion === 'LOCAL') && [q.qb.number, q.qc.number].every((n) => !numbersOf(mine.rows).includes(n) && !all.some((r) => r.includes(n))), `regions ${[...new Set(mine.rows.map((r) => r.marketRegion))].join(',')}`);
  const adminSession = await loginAs('admin.test');
  ctx.sessions.push(adminSession);
  const adminAll = await salesListApi(adminSession);
  report.check('SM5d. The administrator lists every region (qa Local, qb Europe, qc Africa)', adminAll.status === 200 && [q.qa.number, q.qb.number, q.qc.number].every((n) => numbersOf(adminAll.rows).includes(n)), `${adminAll.status} ${adminAll.rows.length} rows`);
  const heads = m.all('thead th', pathTable(m)).map((th) => m.text(th));
  report.check('SM5b. The team list says whose quotation each row is (owner / Sales rep column)', heads.some((h) => /Owner|Sales/i.test(h)) || owners.size > 0, heads.join(' | '));

  // Change owner of qd (urgent, Local, at the TO): its page, Details (the owner panel).
  await selectRow(m, q.qd.number);
  await openSection(m, 'Details');
  const panel = await m.waitFor(() => m.document.querySelector('[data-testid="sales-owner-panel"]'), { what: 'owner panel', timeout: 10000 }).catch(() => null);
  const change = panel && m.findClickable('Change owner', { exact: true, root: panel });
  report.check('SM6. Change owner offered on a rep’s quotation (qd)', Boolean(change), panel ? m.text(panel) : 'no owner panel');
  if (change) {
    const before = m.text(panel.querySelector('[data-testid="sales-owner-name"]'));
    await m.click(change, { settle: 400 });
    const sel = await m.waitFor(() => { const x = panel.querySelector('#sales-owner-choice'); return x && !x.disabled && x.options.length > 1 ? x : null; }, { what: 'owner choice', timeout: 10000 }).catch(() => null);
    const options = sel ? [...sel.options].map((o) => m.text(o)) : [];
    report.note(`SM owner choices: ${options.join(' | ')}`);
    const opt = sel && [...sel.options].find((o) => /Sara Galal|Ahmed Samir/.test(m.text(o)) && !before.includes(m.text(o)));
    if (opt) {
      const newName = m.text(opt);
      await m.select(sel, opt.value);
      await m.click(m.findClickable('Save owner', { exact: true, root: panel }), { settle: 1500 });
      const after = await m.waitFor(() => { const t = m.text(m.document.querySelector('[data-testid="sales-owner-name"]') || m.document.createElement('i')); return t.includes(newName) ? t : null; }, { what: 'new owner', timeout: 10000 }).catch(() => '');
      report.check(`SM7. Save owner: qd owner ${before} → ${newName}`, Boolean(after), `${after} :: ${notices(m)}`);
      ctx.state.r2 = { ...(ctx.state.r2 || {}), qdOwner: newName };
      // Back to quotations: the list row shows the new owner.
      await openList(m);
      await m.waitFor(() => m.text(pathRow(m, q.qd.number) || m.document.createElement('i')).includes(newName), { what: 'qd row with the new owner', timeout: 10000 }).catch(() => {});
      const rowText = m.text(pathRow(m, q.qd.number) || m.document.createElement('i'));
      report.check('SM8. The list row shows the new owner after the change', rowText.includes(newName), rowText.slice(0, 200));
    } else report.check('SM7. Owner list offers another Sales rep', false, options.join(' | '));
  }

  // Copy to new version on a rep’s quotation: qc (Export Africa, rejected by the TO). A Sales manager lists the regions they manage, so the Africa manager opens it.
  const ma = await loginAs('sales.africa.manager');
  ctx.sessions.push(ma);
  const africa = await salesListApi(ma);
  report.check('SM8b. The Africa manager lists qc (Export Africa) and no Local quotation', africa.status === 200 && africa.rows.some((r) => r.inquiryNumber === q.qc.number) && africa.rows.every((r) => r.marketRegion === 'EXPORT_AFRICA'), `${africa.status} ${africa.rows.map((r) => `${r.inquiryNumber}:${r.marketRegion}`).join(',')}`);
  await ma.go('/internal/quotations?tab=technical_path&scope=all');
  await ma.waitFor(() => pathTable(ma), { what: 'table', timeout: 15000 });
  await selectRow(ma, q.qc.number);
  const copy = await ma.waitFor(() => stepButton(ma, 'Copy to new version'), { what: 'Copy to new version', timeout: 20000 }).catch(() => null);
  report.check('SM9. On a rep’s rejected quotation (qc) the Sales manager of its region sees Copy to new version, enabled', Boolean(copy) && !copy.disabled, copy ? `disabled=${copy.disabled} title=${copy.title}` : `${headerTitle(ma)} steps ${stepLabels(ma).join('|')} :: ${mainText(ma).slice(0, 300)}`);
  if (copy && !copy.disabled) {
    await ma.click(copy, { settle: 400 });
    const box = await ma.waitFor(() => ma.document.querySelector('[data-testid="copy-version-dialog"]'), { what: 'copy dialog', timeout: 8000 }).catch(() => null);
    const reason = box && box.querySelector('textarea[placeholder="Reason"]');
    if (reason) {
      await ma.type(reason, 'Manager copy: customer accepted the alternative construction.');
      const n0 = ma.requests.length;
      await ma.click(ma.all('button', box).find((b) => ma.text(b) === 'Copy to new version'), { settle: 2500 });
      const note = await ma.waitFor(() => ma.all('[role="status"], [role="alert"], .fixed').map((e) => ma.text(e)).find((t) => /V2|Copied|could not|not allowed/i.test(t)), { what: 'copy notice', timeout: 10000 }).catch(() => '');
      const post = ma.requests.slice(n0).filter((r) => r.method === 'POST').map((r) => `${r.url.split('?')[0]} ${r.status}`);
      const onV2 = await waitPage(ma, q.qc.number, 2).then(() => true, () => false);
      report.check('SM10. Manager copies qc to V2 (POST new-version 201, the page header on V2)', post.some((p) => /new-version 201/.test(p)) && onV2, `notice="${note}" header="${headerTitle(ma)}" :: ${post.join(', ')}`);
      report.check('SM10b. A notice confirms the copy', /V2|Copied|new version/i.test(note) || /V2|Copied|new version/i.test(notices(ma)), notices(ma).slice(0, 200));
    } else report.check('SM10. Copy dialog opens with a reason box', false, mainText(ma).slice(0, 300));
  }
}

// ---------- Sales manager approves pricing of a rep's quotation (full path to Price, then the manager) ----------
import { salesSendOne, APPROVED_CABLE } from './fullPath.mjs';
import { openQuotation, gridRows, PDF, cutLine } from './to.mjs';
import { decide } from './to2.mjs';

function decisionButton(s, label) {
  const panel = s.document.querySelector('[data-testid="techquote-decisions"]');
  return panel ? s.findClickable(label, { root: panel, exact: true }) || s.findClickable(new RegExp('^' + label), { root: panel }) : null;
}
function where(s) { const f = s.document.querySelector('[data-testid="techquote-fact-where"]'); return f ? s.text(f).replace(/^Where now/, '') : ''; }
async function takeOnPage(s, q) {
  await openQuotation(s, q, ['In the box']);
  const take = await s.waitFor(() => decisionButton(s, 'Take'), { what: 'Take on the page' });
  await s.click(take, { settle: 300 });
  const dlg = lastDialog(s);
  if (dlg && dlg.querySelector('[data-testid="flow-action-confirm"]')) await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1000 });
  return s.waitFor(() => s.document.querySelector('[data-testid="techquote-open-add-cable"]'), { what: 'editable after take', timeout: 15000 }).then(() => true, () => false);
}
export async function r2ManagerApprovePricing(ctx, report) {
  const tag = 'MP';
  const q = await salesSendOne(ctx, report, 'r2mp', 'NYY 0.6/1kV 4x70 sqmm Cu PVC PVC - 1 km', tag);
  ctx.state.r2 = { ...(ctx.state.r2 || {}), mp: q };
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  report.check(`${tag} 2. TO engineer takes it`, await takeOnPage(s, q), where(s));
  const line = () => (gridRows(s)[0] ? s.text(gridRows(s)[0]) : '');
  if (!line().includes(APPROVED_CABLE)) {
    const btn = s.document.querySelector('button[aria-label="Show drums of line 1"]');
    if (btn) await s.click(btn, { settle: 400 });
    const panel = await s.waitFor(() => s.all('[data-testid="techquote-line-cable-panel"]')[0], { what: 'panel', timeout: 8000 }).catch(() => null);
    if (panel) {
      await s.click(panel.querySelector('[data-testid="techquote-rematch-line"]'), { settle: 1500 });
      const cand = await s.waitFor(() => s.all('[data-testid="rematch-candidate"]').find((c) => s.has(APPROVED_CABLE, c)), { what: 'candidate', timeout: 15000 }).catch(() => null);
      if (cand) { await s.click(s.findClickable('Use this', { root: cand, exact: true }), { settle: 1500 }); await s.waitFor(() => line().includes(APPROVED_CABLE), { timeout: 15000 }).catch(() => {}); }
    }
  }
  report.check(`${tag} 3. Line 1 uses ${APPROVED_CABLE}`, line().includes(APPROVED_CABLE), line().slice(0, 150));
  const cut = await cutLine(s, null, 0, null, `${tag} cut`);
  report.check(`${tag} 4. Cutting & Drums saved`, cut.closed, cut.dialogText);
  const inp = s.document.querySelector('input[type="file"][aria-label="Upload TDS of line 1"]');
  if (inp) await s.upload(inp, `TDS-${tag}.pdf`, PDF);
  await s.waitFor(() => line().includes('Uploaded'), { timeout: 15000 }).catch(() => {});
  const rel = decisionButton(s, 'Release');
  if (rel && !rel.disabled) await decide(s, report, 'Release', { comment: 'Technical offer ready (MP).' });
  report.check(`${tag} 5. Released to Costing`, /Released|Costing/.test(where(s)), where(s));

  const c = await loginAs('costing.flow.1');
  ctx.sessions.push(c);
  const box = await c.waitFor(() => c.document.querySelector('[data-testid="dept-box-costing"]'), { what: 'costing box' });
  const g = await c.waitFor(() => c.document.querySelector('[role="group"][aria-label="Which quotations"]'), { what: 'scope' });
  const allB = c.all('button', g).find((x) => c.text(x) === 'All');
  if (allB && allB.getAttribute('aria-pressed') !== 'true') await c.click(allB, { settle: 800 });
  const tr = await c.waitFor(() => c.all('tbody tr', box).find((r) => c.has(q.number, r)), { what: 'costing row', timeout: 15000 }).catch(() => null);
  if (tr) {
    await c.click(c.findClickable(q.number, { root: tr }) || tr, { settle: 1200 });
    const btn = await c.waitFor(() => c.findClickable('Costing done', { exact: true }), { what: 'Costing done', timeout: 15000 }).catch(() => null);
    if (btn) {
      await c.click(btn, { settle: 300 });
      const dlg = await c.waitFor(() => lastDialog(c), { timeout: 5000 }).catch(() => null);
      if (dlg) { const ta = dlg.querySelector('textarea'); if (ta) await c.type(ta, 'Costing done (MP).'); await c.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1500 }); await c.waitFor(() => !c.document.contains(dlg), { timeout: 15000 }).catch(() => {}); }
    }
  }
  report.check(`${tag} 6. Costing done, back to Sales`, /Sales/.test(notices(c)), notices(c).slice(0, 200));

  // The rep makes the draft and prices it on the quotation's page (header steps), and is not offered Approve pricing.
  const r = await loginAs('sales.local.1');
  ctx.sessions.push(r);
  await openOffer(r, q);
  await waitStep(r, 'Create draft');
  const d1 = await pressOfferStep(r, q, 'Create draft');
  await waitStep(r, 'Price');
  const p1 = await pressOfferStep(r, q, 'Price');
  report.check(`${tag} 7. Rep (sales.local.1) presses Create draft and Price: priced`, d1.posted && p1.posted && p1.message === 'Priced.' && /^Priced, waiting for approval/.test(p1.status), `${(d1.statuses || []).join(',')} | ${(p1.statuses || []).join(',')} :: ${p1.status} :: ${p1.text.slice(0, 300)}`);
  const repWaiting = offerNote(r);
  report.check(`${tag} 7b. The rep (owner, who priced it) is not offered Approve pricing; the header says a Sales manager approves`, !r.findClickable('Approve pricing', { exact: true }) && /Sales manager/.test(repWaiting), `note "${repWaiting}" · steps ${stepLabels(r).join('|')}`);

  // The Sales manager approves the pricing.
  const m = await loginAs('sales.local.manager');
  ctx.sessions.push(m);
  await openOffer(m, q);
  const approve = await waitStep(m, 'Approve pricing');
  const before = offerText(m);
  report.check(`${tag} 8. Sales manager opens the rep’s quotation, Offer: priced, Approve pricing offered`, /^Priced, waiting for approval/.test(offerStatus(m)) && Boolean(approve) && nextStepText(m) === 'Approve pricing', `${offerStatus(m)} · steps ${stepLabels(m).join('|')} :: ${before.slice(0, 400)}`);
  const a = approve ? await pressOfferStep(m, q, 'Approve pricing') : { posted: false, message: '', status: offerStatus(m), statuses: [], text: before };
  const mpApproved = a.posted && a.message === 'Pricing approved.' && /^Pricing approved/.test(a.status);
  report.check(`${tag} 9. Sales manager presses Approve pricing: PRICING_APPROVED`, mpApproved, `${(a.statuses || []).join(',')} :: ${a.status} :: ${a.text.slice(0, 400)}`);
  ctx.state.r2.mpApproved = mpApproved;
}

// ---------- Finance ----------
async function apiCall(s, method, url, body) {
  const token = s.window.localStorage.getItem('jwt_access_token');
  const res = await s.window.fetch(url, { method, headers: { 'content-type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let text = '';
  try { text = await res.text(); } catch {}
  return { status: res.status, text: text.slice(0, 200) };
}

export async function r2Finance(ctx, report) {
  const q = ctx.state.q;
  for (const who of ['finance.user', 'finance.manager']) {
    const s = await loginAs(who);
    ctx.sessions.push(s);
    await s.settle(2500);
    // R5 review: Finance lands on its stage of Order Release again (WP-A); Home stays in its menu (FI6 below).
    report.check(`FI1 (${who}). Lands on Order Release, Finance release stage`, /\/internal\/order-release\?stage=FINANCIAL_RELEASE/.test(s.path()), s.path());
    report.check(`FI1b (${who}). Home is in the menu`, s.all('aside a, nav a').some((a) => s.text(a) === 'Home'), s.path());
    const menu = s.all('aside a, nav a').map((a) => s.text(a)).filter(Boolean);
    report.note(`${who} menu: ${menu.join(' | ')}`);
    report.check(`FI2 (${who}). Menu has no Sales, Technical Office, Costing or Master Data`, !menu.some((t) => /Quotations|Technical Office|Costing|Master Data|New Quotation/.test(t)), menu.join(' | '));
    const t = mainText(s);
    const fin403 = s.requests.filter((r) => /\/api\/crm\/finance/.test(r.url) && r.status === 403);
    report.check(`FI3 (${who}). Customer finance data panel loads (no 403, no "not authorized" message)`, !fin403.length && !/not authorized/i.test(t), `${fin403.map((r) => r.url + ' ' + r.status).join(',')} :: ${(t.match(/Your role is not authorized[^.]*\./) || [''])[0]}`);
    const enter = s.findClickable('+ Enter figures', { exact: true });
    if (enter) {
      await s.click(enter, { settle: 1200 });
      const dlg = lastDialog(s);
      report.note(`${who} + Enter figures opens: ${dlg ? s.text(dlg).slice(0, 300) : mainText(s).slice(0, 200)}`);
      const close = dlg && (s.findClickable('Cancel', { root: dlg, exact: true }) || s.findClickable('Close', { root: dlg }));
      if (close) await s.click(close, { settle: 300 });
    }
    // Direct links to other departments' pages.
    for (const [label, p] of [['Sales quotations', '/internal/quotations?tab=quotations'], ['A quotation', `/internal/quotations?inquiry=${q.qa.id}`], ['Technical Office', '/internal/technical-office'], ['Costing', '/internal/costing'], ['Master Data', '/internal/master-data'], ['Administration', '/internal/administration']]) {
      await s.go(p);
      await s.settle(2500);
      const tt = mainText(s);
      const shown = /Sales quotations|Technical Office Workspace|Costing workspace|Cable, BOM, Raw Material|PLATFORM CONTROL PLANE|Quotations & Inquiries/.test(tt);
      report.check(`FI4 (${who}). Typing the address of ${label} does not open it (redirect or refusal)`, !shown, `${s.path()} :: ${tt.slice(0, 160)}`);
    }
    // Server refuses writes on quotations.
    const w1 = await apiCall(s, 'POST', `/api/inquiries/${q.qc.id}/new-version`, { reason: 'finance write test' });
    report.check(`FI5 (${who}). Server refuses a write on a quotation (copy to new version) with 403`, w1.status === 403, `${w1.status} ${w1.text}`);
    const r1 = await apiCall(s, 'GET', `/api/quotation-flow/inquiries/${q.qa.id}`);
    report.note(`${who} GET quotation-flow qa: ${r1.status}`);
    // Overview: open a list from the Orders cards.
    // R5: Finance's home page: its Orders cards first (each opens its stage of Order Release).
    await s.go('/internal');
    await s.waitFor(() => s.document.querySelector('[data-testid="home-page"][data-work="finance"]'), { what: 'Finance home', timeout: 15000 }).catch(() => {});
    await s.settle(1500);
    const openLists = s.all('button', main(s)).filter((b) => s.text(b) === 'Open list');
    report.note(`${who} overview Open list buttons: ${openLists.length}`);
    if (openLists[0]) {
      await s.click(openLists[0], { settle: 2500 });
      report.check(`FI6 (${who}). An overview "Open list" opens a page this role may see`, !/Access denied|Page not found/i.test(mainText(s)) && s.takeErrors().length === 0, `${s.path()} :: ${mainText(s).slice(0, 160)}`);
    }
  }
}

// ---------- System administrator ----------
async function clickTabs(s, report, prefix, labels, { root, settle = 2500 } = {}) {
  for (const label of labels) {
    const b = s.findClickable(label, { exact: true, root: root ? root() : undefined });
    if (!b) { report.check(`${prefix}: tab "${label}" exists`, false, s.all('main button').map((x) => s.text(x)).slice(0, 40).join(' | ')); continue; }
    const n0 = s.requests.length;
    s.takeErrors();
    await s.click(b, { settle });
    const errs = s.takeErrors();
    const bad = badRequests(s, n0);
    const t = mainText(s);
    const ok = errs.length === 0 && !bad.some((x) => / 5\d\d$/.test(x)) && !/Something went wrong|Unexpected Application Error/.test(t);
    report.check(`${prefix}: "${label}" opens with no error`, ok && !bad.length, `${errs.map((e) => e.msg).join(';').slice(0, 300)} ${bad.join(', ')}`.trim() || t.slice(0, 120));
  }
}

export async function r2Admin(ctx, report) {
  const s = await loginAs('admin.test');
  ctx.sessions.push(s);
  await s.settle(2000);
  await s.waitFor(() => s.document.querySelector('[data-testid="company-overview"]'), { what: 'company overview', timeout: 15000 }).catch(() => {});
  report.check('AD1. Administrator lands on the home page: the company overview is the page (/internal)', s.path() === '/internal' && Boolean(s.document.querySelector('[data-testid="home-page"][data-work="overview"] [data-testid="company-overview"]')), s.path());
  const menu = s.all('aside a, nav a').map((a) => s.text(a)).filter(Boolean);
  report.check('AD2. Administrator menu holds Administration, Master Data, Costing, Audit Trail and V2 Platform', ['Administration', 'Master Data', 'Costing Configuration', 'Audit Trail', 'V2 Platform'].every((x) => menu.includes(x)), menu.join(' | '));

  // Administration: every section, then create a test user and sign in with it.
  await visit(s, report, 'AD3. Administration', '/internal/administration', { wait: 'Administration' });
  await clickTabs(s, report, 'AD4. Administration', ['Overview', 'Users', 'Customers', 'Customer users', 'Organization', 'Roles & Permissions', 'Security summary', 'Platform settings', 'Workflow governance']);
  await s.click(s.findClickable('Users', { exact: true }), { settle: 2000 });
  const create = s.findClickable(/^\s*Create\s*$/);
  report.check('AD5. Users: a Create button', Boolean(create));
  if (create) {
    await s.click(create, { settle: 600 });
    const modal = await s.waitFor(() => s.all('h3, h2').find((h) => s.text(h) === 'Create user'), { what: 'Create user modal', timeout: 5000 }).catch(() => null);
    const box = modal && (modal.closest('[role="dialog"]') || modal.parentElement.parentElement);
    const labels = box ? s.all('label', box).map((l) => s.text(l).split(/\s{2,}/)[0]) : [];
    report.note(`Create user fields: ${labels.join(' | ')}`);
    report.check('AD6. Create user form labels are readable words (not field keys like fullName / jobTitle)', !labels.some((l) => /^(fullName|jobTitle|employeeNumber|customerId|username|email)$/.test(l)), labels.join(' | '));
    if (box) {
      const stamp = ctx.stamp.toLowerCase();
      const field = (k) => s.all('label', box).find((l) => s.text(l).startsWith(k))?.querySelector('input, select');
      // O37: the form's labels are readable words now (AD6), not the field keys.
      await s.type(field('Full name'), `E2E Viewer ${stamp}`);
      await s.type(field('Email'), `e2e.viewer.${stamp}@energya.local`);
      await s.type(field('Username'), `e2e.viewer.${stamp}`);
      await s.type(field('Initial password'), process.env.TEST_ACCOUNTS_PASSWORD);
      await s.type(field('Department'), 'Management');
      await s.select(field('Role'), 'REPORT_VIEWER');
      const n0 = s.requests.length;
      await s.click(s.findClickable('Create user', { exact: true, root: box }), { settle: 2000 });
      const post = s.requests.slice(n0).find((r) => r.method === 'POST' && /\/api\/admin\/users$/.test(r.url.split('?')[0]));
      report.check('AD7. Create user posts and the modal closes', post && post.status < 300 && !s.all('h3, h2').some((h) => s.text(h) === 'Create user'), `${post ? post.status : 'no POST'} :: ${notices(s)}`);
      await s.settle(1500);
      const listed = s.has(`e2e.viewer.${stamp}@energya.local`);
      report.check('AD8. The new user is in the Users list', listed, mainText(s).slice(0, 200));
      if (post && post.status < 300) {
        const nu = await loginAs(`e2e.viewer.${stamp}`).catch((e) => ({ err: e.message }));
        if (nu.err) report.check('AD9. The new user signs in with the initial password', false, nu.err);
        else { ctx.sessions.push(nu); await nu.settle(1500); await nu.waitFor(() => nu.document.querySelector('[data-testid="home-page"]'), { what: 'home page', timeout: 15000 }).catch(() => {}); report.check('AD9. The new user signs in and lands on the home page', nu.path() === '/internal' && Boolean(nu.document.querySelector('[data-testid="home-page"]')), nu.path()); }
      }
    }
  }

  // Master data screens.
  await visit(s, report, 'AD10. Master Data', '/internal/master-data', { wait: 'Master' });
  await clickTabs(s, report, 'AD11. Master Data', ['Data Quality', 'Readiness', 'Customers', 'Cable Master', 'Cable BOM', 'Raw Materials', 'Drum Master', 'LME Prices', 'Shipping Cost', 'Engineering Mapping', 'BOM Governance', 'Master Parameters', 'Import Center'], { settle: 3500 });
  report.note(`Import Center: ${mainText(s).slice(0, 500)}`);
  // Costing configuration and its sections.
  await visit(s, report, 'AD12. Costing Configuration', '/internal/costing', { wait: 'Costing' });
  const costingBtns = s.all('main button').map((b) => s.text(b)).filter((t) => t && t.length < 40);
  report.note(`Costing page buttons: ${[...new Set(costingBtns)].join(' | ')}`);
  // O37: today's Costing page tabs are Costing workspace, Costing box, Dashboard, Costing readiness, Production readiness and Validation. The audit trail
  // opens its own page (so it is last), and the metal components are the "Market Metals (LME) & FX" item of the Costing Configuration menu.
  await clickTabs(s, report, 'AD13. Costing', ['Costing box', 'Costing workspace', 'Costing readiness', 'Production readiness', 'Validation', 'Dashboard'], { settle: 3000, root: () => main(s) });
  const ct = mainText(s);
  const calcToday = /Costing Calculations \(Today\)(\d+)/.exec(ct);
  if (calcToday) report.check('AD13b. Costing dashboard: "Costing Calculations (Today)" agrees with "Recent Costing Calculations"', !(Number(calcToday[1]) > 0 && /No costing calculations recorded/.test(ct)), `today=${calcToday[1]} :: ${(ct.match(/Recent Costing Calculations.{0,80}/) || [''])[0]}`);
  await clickTabs(s, report, 'AD13. Costing', ['Costing audit trail'], { settle: 3000, root: () => main(s) });
  await s.go('/internal/costing');
  await s.settle(1500);
  await clickTabs(s, report, 'AD13. Costing Configuration menu', ['Market Metals (LME) & FX'], { settle: 3000 });
  for (const [label, p] of [['AD14. Logistics', '/internal/logistics'], ['AD15. Planning', '/internal/planning'], ['AD16. Procurement', '/internal/procurement'], ['AD17. Audit trail', '/internal/audit'], ['AD18. V2 Platform', '/v2'], ['AD19. Technical Office', '/internal/technical-office'], ['AD20. CRM', '/internal/crm'], ['AD21. Order release', '/internal/order-release']]) {
    await visit(s, report, label, p, { settle: 3000 });
  }
  // Retired pages redirect.
  for (const p of ['/internal/analytics', '/internal/departments', '/internal/production', '/internal/finance', '/internal/reports']) {
    await s.go(p);
    await s.settle(1500);
    report.check(`AD22. Retired page ${p} redirects somewhere useful (no blank page)`, mainText(s).length > 80 && s.takeErrors().length === 0, `${s.path()} :: ${mainText(s).slice(0, 100)}`);
  }
}

// ---------- Procurement manager, Costing manager, and notifications between them ----------
async function bellRows(s) {
  const panel = await s.openNotifications();
  const rows = s.all('[data-testid="notification-row"]', panel).map((r) => s.text(r));
  return { panel, rows };
}
async function closeBell(s) {
  const bell = s.all('button[aria-label^="Notifications"]')[0];
  if (bell && s.document.querySelector('[role="dialog"][aria-label="Notification center"]')) await s.click(bell, { settle: 300 });
}

export async function r2CostProc(ctx, report) {
  const q = ctx.state.q;
  const holder = { 'Eslam Farouk': 'to.local.1', 'Mona Ragab': 'to.local.2' }[ctx.state.qdHolder] || 'to.local.1';
  // 1. TO engineer sends qd to Procurement.
  const e = await loginAs(holder);
  ctx.sessions.push(e);
  await openQuotation(e, q.qd, ['My work', 'In the box', 'On hold']);
  await decide(e, report, 'Send to Procurement', { comment: 'Please confirm XLPE compound stock for 3 km (r2).' });
  report.check(`PM1. TO engineer (${holder}) sends qd to Procurement`, /Procurement/.test(where(e)), where(e));

  // 2. Procurement manager: landing, notification, box, reply.
  const p = await loginAs('procurement.flow.manager');
  ctx.sessions.push(p);
  // R5 review: the Procurement manager lands on the Procurement box again (WP-A); Home lists what waits for
  // Procurement, and its Open the Procurement box button returns to the box.
  report.check('PM2. Procurement manager lands on the Procurement box', /\/internal\/procurement/.test(p.path()), p.path());
  await p.click('Home', { within: 'aside, nav', exact: true });
  await p.waitFor(() => p.document.querySelector('[data-testid="home-waiting"]'), { what: 'Procurement home', timeout: 20000 }).catch(() => {});
  report.check('PM2b. Home lists qd waiting for Procurement', p.path() === '/internal' && p.has(q.qd.number, p.document.querySelector('[data-testid="home-waiting"]') || p.document.createElement('i')), `${p.path()} :: ${p.text(p.document.querySelector('[data-testid="home-waiting"]') || p.document.createElement('i')).slice(0, 200)}`);
  if (p.document.querySelector('[data-testid="home-open-work"]')) await p.click(p.document.querySelector('[data-testid="home-open-work"]'), { settle: 2000 });
  report.check('PM2c. Open the Procurement box opens the box', /\/internal\/procurement/.test(p.path()), p.path());
  await p.waitFor(() => p.has(q.qd.number), { timeout: 15000 }).catch(() => {});
  const rowsBox = p.all('tbody tr').map((tr) => p.text(tr));
  report.check('PM3. qd is in the Procurement box with the engineer and the question', rowsBox.some((r) => r.includes(q.qd.number) && /XLPE compound/.test(r)), rowsBox.join(' || ').slice(0, 400));
  const { rows: pn } = await bellRows(p);
  const pnRow = pn.find((r) => r.includes(q.qd.number));
  report.check('PM4. Procurement manager’s bell has a notification for qd', Boolean(pnRow), pn.slice(0, 5).join(' || ').slice(0, 400));
  if (pnRow) {
    await p.clickNotification(q.qd.number);
    const ok = await p.waitForText(/Reply to Technical Office/, { timeout: 15000 }).then(() => true, () => false);
    report.check('PM5. Clicking it opens qd with Reply to Technical Office', ok && p.has(q.qd.number), `${p.path()} :: ${mainText(p).slice(0, 200)}`);
  } else {
    await closeBell(p);
    const tr = p.all('tbody tr').find((r) => p.has(q.qd.number, r));
    if (tr) await p.click(p.findClickable(q.qd.number, { root: tr }) || tr, { settle: 1000 });
  }
  const reply = await p.waitFor(() => p.findClickable(/Reply to Technical Office/), { timeout: 10000 }).catch(() => null);
  if (reply) {
    await p.click(reply, { settle: 300 });
    const dlg = await p.waitFor(() => lastDialog(p), { what: 'reply dialog' });
    await p.click(p.all('label', dlg).find((l) => p.text(l) === 'Not available').querySelector('input'));
    await p.type(dlg.querySelector('textarea'), 'XLPE compound not in stock; 6 weeks lead time.');
    await p.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1500 });
    await p.waitFor(() => !p.document.contains(dlg), { timeout: 15000 }).catch(() => {});
    await p.settle(1000);
    report.check('PM6. Procurement manager replies Not available: qd leaves the box', !p.all('tbody tr').some((tr) => p.has(q.qd.number, tr)) || /answered|Technical Office/i.test(notices(p)), `${notices(p)} :: ${p.all('tbody tr').map((tr) => p.text(tr).slice(0, 60)).join(' | ')}`);
  } else report.check('PM6. Reply to Technical Office button', false, mainText(p).slice(0, 300));
  report.note(`Procurement box empty state: ${(mainText(p).match(/No quotation[^.]*\./) || [''])[0]}`);

  // 3. The engineer is told and the notification opens the quotation.
  const e2 = await loginAs(holder);
  ctx.sessions.push(e2);
  const { rows: en } = await bellRows(e2);
  const enRow = en.find((r) => r.includes(q.qd.number) && /Procurement|answer|Not available/i.test(r));
  report.check('NT1. TO engineer’s bell shows Procurement’s answer on qd', Boolean(enRow), en.slice(0, 5).join(' || ').slice(0, 400));
  if (enRow) {
    await e2.clickNotification(q.qd.number);
    const opened = await e2.waitFor(() => e2.document.querySelector('[data-testid="techquote-decisions"]') && e2.has(q.qd.number), { timeout: 15000 }).then(() => true, () => false);
    report.check('NT2. Clicking it opens qd’s Technical Office page', opened, `${e2.path()} :: ${where(e2)}`);
    // O37: the Procurement answer ("Procurement replied · Not available") is a step of the Tracker tab of the page, which opens on the cables.
    const trackerTab = e2.all('[role="tab"]').find((t) => e2.text(t) === 'Tracker') || e2.document.querySelector('[data-testid="techquote-pilot-tab-history"]');
    if (trackerTab) await e2.click(trackerTab, { settle: 1500 });
    report.check('NT3. qd is back with the TO engineer, answer visible (Not available)', /Not available/.test(mainText(e2)), (mainText(e2).match(/.{0,80}Not available.{0,80}/) || [mainText(e2).slice(0, 200)])[0]);
  }

  // 4. Costing manager.
  const c = await loginAs('costing.flow.manager');
  ctx.sessions.push(c);
  // R5 review: the Costing manager lands on the Costing box again (WP-A); Home shows the Costing counts, and its
  // Open the Costing box button returns to the box.
  report.check('CM1. Costing manager lands on the Costing box', /\/internal\/costing\?tab=quotation_box/.test(c.path()), c.path());
  await c.click('Home', { within: 'aside, nav', exact: true });
  await c.waitFor(() => c.document.querySelector('[data-testid="home-page"][data-work="costing"]'), { what: 'Costing home', timeout: 20000 }).catch(() => {});
  await c.waitFor(() => c.document.querySelector('[data-testid="home-cards"]'), { what: 'Costing home cards', timeout: 20000 }).catch(() => {});
  report.check('CM1b. Home shows the Costing counts', c.path() === '/internal' && Boolean(c.document.querySelector('[data-testid="home-cards"]')), c.path());
  if (c.document.querySelector('[data-testid="home-open-work"]')) await c.click(c.document.querySelector('[data-testid="home-open-work"]'), { settle: 2000 });
  report.check('CM1c. Open the Costing box opens the box', /\/internal\/costing\?tab=quotation_box/.test(c.path()), c.path());
  const box = await c.waitFor(() => c.document.querySelector('[data-testid="dept-box-costing"]'), { what: 'costing box', timeout: 20000 });
  await c.settle(1000);
  const scopeBtns = c.all('button', c.document.querySelector('[role="group"][aria-label="Which quotations"]') || c.document.createElement('i')).map((b) => `${c.text(b)}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`);
  report.note(`Costing box filter: ${scopeBtns.join(' | ')}`);
  const rowsC = c.all('tbody tr', box).map((r) => c.text(r));
  report.check('CM2. Costing box lists qa (released, waiting for costing)', rowsC.some((r) => r.includes(q.qa.number)), rowsC.join(' || ').slice(0, 300));
  for (const f of ['Questions from Sales', 'Released', 'All']) {
    const b = c.findClickable(f, { exact: true, root: box.closest('main') || main(c) });
    if (b) { await c.click(b, { settle: 1500 }); report.note(`Costing filter ${f}: ${c.all('tbody tr', box).map((r) => c.text(r).slice(0, 40)).join(' | ') || mainText(c).match(/Nothing[^.]*\.|No quotation[^.]*\./)?.[0]}`); }
  }
  const regionSel = c.all('select', main(c)).find((x) => Array.from(x.options).some((o) => o.textContent === 'Export Europe'));
  if (regionSel) { await c.select(regionSel, 'Export Europe'); await c.settle(1500); report.check('CM3. Region filter Export Europe hides the Local qa', !c.all('tbody tr', box).some((r) => c.has(q.qa.number, r)), c.all('tbody tr', box).map((r) => c.text(r).slice(0, 40)).join(' | ')); await c.select(regionSel, 'All regions'); await c.settle(1500); }
  const tr = c.all('tbody tr', box).find((r) => c.has(q.qa.number, r));
  if (tr) {
    await c.click(c.findClickable(q.qa.number, { root: tr }) || tr, { settle: 2000 });
    const done = await c.waitFor(() => c.findClickable('Costing done', { exact: true }), { timeout: 15000 }).catch(() => null);
    report.check('CM4. Costing manager opens qa: technical view and Costing done', Boolean(done) && Boolean(c.document.querySelector('[data-testid="costing-technical-view"]')), mainText(c).slice(0, 200));
    const wf = c.findClickable('Workflow', { exact: true, root: main(c) });
    if (wf) { await c.click(wf, { settle: 1500 }); const d = lastDialog(c); report.check('CM5. Workflow opens the quotation’s progress', Boolean(d) && /Created|Technical Office/.test(c.text(d)), d ? c.text(d).slice(0, 200) : mainText(c).slice(0, 200)); if (d) { const x = c.findClickable(/Close/, { root: d }); if (x) await c.click(x); } }
  }
  const { rows: cn } = await bellRows(c);
  report.note(`Costing manager bell: ${cn.slice(0, 4).join(' || ').slice(0, 400)}`);
  report.check('CM6. Costing manager’s bell has the release of qa', cn.some((r) => r.includes(q.qa.number)), cn.slice(0, 4).join(' || ').slice(0, 300));
}

// ---------- Customer portal (Eland VIP): inquiry and Custom Cable Request; internal pick-up ----------
async function customerLogin(ctx) {
  const s = new Session('eland.cables');
  await s.open('/login');
  await s.login('eland.cables', elandPassword());
  ctx.sessions.push(s);
  return s;
}
async function dismissTour(s) {
  for (const d of s.all('[role="dialog"]')) {
    const x = s.findClickable('×', { root: d, exact: true }) || s.findClickable(/^(Close|Skip|Got it|Done)/i, { root: d });
    if (x && !/Select cable/.test(s.text(d))) await s.click(x, { settle: 300 });
  }
}

export async function r2Customer(ctx, report) {
  const s = await customerLogin(ctx);
  await s.waitForText('Welcome back', { timeout: 15000 }).catch(() => {});
  report.check('CU1. Customer (eland.cables) lands on the customer portal home', /^\/customer/.test(s.path()) && /Welcome back/.test(mainText(s)), s.path());
  const r0 = s.requests.length;
  // New inquiry from Inquiry / Quotation.
  await s.go('/customer/price-estimation');
  await s.waitForText('Inquiry / Quotation', { timeout: 15000 }).catch(() => {});
  await s.settle(1500);
  const listBefore = s.all('main tbody tr').map((r) => s.text(r));
  const firstRow = s.all('main tbody tr')[0];
  if (firstRow) {
    const link = firstRow.querySelector('button[title^="Open "]') || firstRow;
    await s.click(link, { settle: 2500 });
    report.check('CU2. Clicking an inquiry row in Inquiry / Quotation opens it', /\/customer\/inquiries\//.test(s.path()), `${s.path()} (clicked ${link.tagName} "${s.text(link).slice(0, 40)}")`);
    await s.go('/customer/price-estimation');
    await s.settle(1500);
  }
  await s.click(s.findClickable('New Inquiry', { exact: true, root: main(s) }), { settle: 3500 });
  const inqPath = s.path();
  const inqId = (/\/customer\/inquiries\/([^/?]+)/.exec(inqPath) || [])[1];
  const inqNo = (/INQ\d{2}-\d{5}/.exec(mainText(s)) || [''])[0];
  report.check('CU3. New Inquiry opens a new draft inquiry (number given at once)', Boolean(inqId) && Boolean(inqNo), `${inqPath} ${inqNo}`);
  ctx.state.r2 = { ...(ctx.state.r2 || {}), custInq: { id: inqId, number: inqNo } };
  await dismissTour(s);
  // Header fields.
  const proj = s.input('Project Name');
  if (proj) await s.type(proj, `E2E Eland ${ctx.stamp}`);
  const reqDate = s.input('Required Quotation Date');
  if (reqDate) await s.type(reqDate, '2027-01-20');
  const trDate = s.input('Transaction Date');
  if (trDate && !trDate.value) await s.type(trDate, '2026-12-17');
  // Add the approved cable from the catalog.
  await s.click(s.findClickable('Add Cable', { exact: true }), { settle: 2000 });
  const dlg = await s.waitFor(() => s.all('[role="dialog"]').find((d) => /Select cable for inquiry line/.test(s.text(d))), { what: 'select cable dialog', timeout: 10000 }).catch(() => null);
  report.check('CU4. Add Cable opens the catalog picker with the approved cable 91000070', Boolean(dlg) && s.has('91000070', dlg), dlg ? s.text(dlg).slice(0, 200) : 'no dialog');
  if (dlg) {
    const tr = s.all('tbody tr', dlg).find((r) => s.has('91000070', r));
    await s.click(s.findClickable('Add', { exact: true, root: tr }), { settle: 2500 });
    await s.settle(1500);
    const after = s.all('[role="dialog"]').map((d) => s.text(d).slice(0, 300));
    report.note(`after Add: dialogs ${after.join(' ### ')}`);
    // A follow-up dialog may ask for lengths.
    const qd = s.all('[role="dialog"]').find((d) => /length|Length|metre|Drum/i.test(s.text(d)));
    if (qd) {
      const lenInput = s.all('input', qd).find((i) => /length|total/i.test(i.getAttribute('aria-label') || i.placeholder || '')) || s.all('input[type="number"], input[inputmode="decimal"]', qd)[0];
      if (lenInput) await s.type(lenInput, '1000');
      const ok = s.findClickable(/^(Add|Save|Confirm|Add line|Add to inquiry)/, { root: qd });
      if (ok) await s.click(ok, { settle: 2000 });
    }
  }
  await s.waitFor(() => s.has('91000070'), { timeout: 8000 }).catch(() => {});
  const lineRows = s.all('main tbody tr').filter((r) => s.has('91000070', r)).map((r) => s.text(r));
  report.check('CU5. The cable line is on the inquiry', lineRows.length > 0, lineRows.join(' | ').slice(0, 300) || mainText(s).slice(0, 300));
  const save = s.findClickable('Save', { exact: true, root: main(s) });
  if (save && !save.disabled) {
    const n0 = s.requests.length;
    await s.click(save, { settle: 2500 });
    const st = s.requests.slice(n0).filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.url.split('?')[0]} ${r.status}`);
    report.check('CU6. Save the inquiry', st.length > 0 && st.every((x) => / 2\d\d$/.test(x)), `${st.join(', ')} :: ${notices(s)}`);
  } else report.note(`Save button: ${save ? 'disabled' : 'missing'}`);
  const calc = s.findClickable('Calculate', { exact: true, root: main(s) });
  report.note(`Calculate: ${calc ? (calc.disabled ? 'disabled title=' + (calc.title || '') : 'enabled') : 'missing'}`);
  if (calc && !calc.disabled) {
    const n0 = s.requests.length;
    await s.click(calc, { settle: 6000 });
    const st = s.requests.slice(n0).filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.url.split('?')[0]} ${r.status}`);
    const t = mainText(s);
    report.check('CU7. Calculate prices the inquiry (or says clearly what is missing)', st.some((x) => / 2\d\d$/.test(x)) || /missing|required|cannot/i.test(notices(s)), `${st.join(', ')} :: ${notices(s).slice(0, 300)} :: ${(t.match(/Estimated Value.{0,60}/) || [''])[0]}`);
  } else report.check('CU7. Calculate is available after adding a line', false, calc ? `disabled, title="${calc.title || ''}"` : 'no Calculate');
  const step = s.all('main button').map((b) => s.text(b)).filter((t) => /^\dNow|Now/.test(t));
  report.note(`Customer inquiry step now: ${step.join(' | ')}`);

  // Custom Cable Request: Build via parameters with a design no released cable matches.
  await s.go('/customer/build-cable');
  await s.waitForText('Build via parameters', { timeout: 15000 }).catch(() => {});
  await s.settle(2000);
  const sec = () => s.document.querySelector('section[aria-label="Cable parameters"]');
  for (const t of s.all('button', sec()).filter((b) => /^\d\./.test(s.text(b)) && /\+$/.test(s.text(b)))) await s.click(t, { settle: 150 });
  const want = { 'Conductor Size': '35 (new)' };
  for (let round = 0; round < 3; round++) {
    for (const lab of s.all('label', sec())) {
      const sel = lab.querySelector('select') || (lab.htmlFor && s.document.getElementById(lab.htmlFor));
      if (!sel || sel.tagName !== 'SELECT' || sel.disabled) continue;
      const name = s.text(lab).split(/Any|Choose/)[0].trim();
      if (!/\*/.test(name) || (sel.value && sel.value !== '')) continue;
      const opts = Array.from(sel.options).filter((o) => o.value && !/^Any$|^Choose/.test(o.textContent.trim()));
      const pick = Object.entries(want).find(([k]) => name.startsWith(k));
      const o = (pick && opts.find((x) => x.textContent.trim() === pick[1])) || opts[0];
      if (o) await s.select(sel, o.value);
    }
    await s.settle(500);
  }
  const res = s.document.querySelector('[data-testid="build-result"]');
  report.note(`Build result: ${res ? s.text(res).slice(0, 300) : 'none'}`);
  const add = s.document.querySelector('[data-testid="add-design"]');
  report.check('CU8. Filling the required parameters gives a result with "Add to new-design request"', Boolean(add), res ? s.text(res).slice(0, 300) : mainText(s).slice(0, 300));
  if (!add) return;
  await s.click(add, { settle: 800 });
  const total = s.all('input', s.document.querySelector('[data-testid="my-selection"]')).find((i) => /^Total \(m\)/.test(i.getAttribute('aria-label') || ''));
  if (total) await s.type(total, '1500');
  await s.click(s.document.querySelector('[data-testid="send-designs"]'), { settle: 800 });
  const sd = await s.waitFor(() => s.all('[role="dialog"]').find((d) => /Requester name/.test(s.text(d))), { what: 'send dialog', timeout: 8000 }).catch(() => null);
  report.check('CU9. Send 1 design opens the request form (requester, company, notes)', Boolean(sd), sd ? s.text(sd).slice(0, 200) : mainText(s).slice(0, 200));
  if (!sd) return;
  const fld = (l) => s.all('label', sd).find((x) => s.text(x).startsWith(l))?.querySelector('input, textarea');
  report.note(`Request form prefilled: name="${fld('Requester name')?.value}" email="${fld('Requester email')?.value}" company="${fld('Client / company name')?.value}"`);
  if (!fld('Requester name').value) await s.type(fld('Requester name'), 'David Smith');
  if (!fld('Requester email').value) await s.type(fld('Requester email'), 'david.smith@elandcables.com');
  if (!fld('Client / company name').value) await s.type(fld('Client / company name'), 'ELAND Cables');
  await s.type(fld('Project & engineering notes'), `E2E r2 ${ctx.stamp}: direct buried, IEC tests.`);
  const sendBtn = s.findClickable(/^Send request with/, { root: sd });
  report.note(`Send button disabled=${sendBtn && sendBtn.disabled} title=${sendBtn && sendBtn.title}`);
  const n1 = s.requests.length;
  await s.click(sendBtn, { settle: 4000 });
  const done = await s.waitFor(() => s.document.querySelector('[data-testid="send-to-technical-office-done"]'), { timeout: 15000 }).catch(() => null);
  const posts = s.requests.slice(n1).filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.url.split('?')[0]} ${r.status}`);
  const tcr = done ? (/TCR-\d{4}-\d+/.exec(s.text(done)) || [''])[0] : '';
  report.check('CU10. Send request: done, a TCR number is given', Boolean(done) && Boolean(tcr), `${done ? s.text(done).slice(0, 300) : ''} :: ${posts.join(', ')}`);
  ctx.state.r2.tcr = tcr;
  ctx.state.r2.tcrInq = done ? (/INQ\d{2}-\d{5}|QUO\d{2}-\d{5}/.exec(s.text(done)) || [''])[0] : '';
  const closeDone = s.findClickable('Close', { root: lastDialog(s) || s.document.body });
  if (closeDone) await s.click(closeDone, { settle: 500 });
  await s.go('/customer/cable-requests');
  await s.waitFor(() => s.has(tcr), { timeout: 15000 }).catch(() => {});
  report.check('CU11. Custom Cable Requests lists the new TCR, In Technical Office', s.has(tcr) && /In Technical Office\s*1|In Technical Office1/.test(mainText(s)), mainText(s).slice(0, 400));
  const bad = badRequests(s, r0).filter((x) => / 5\d\d$/.test(x));
  report.check('CU12. No server errors on the customer pages used', bad.length === 0, bad.join(', '));
}

export async function r2VipInternal(ctx, report) {
  const tcr = ctx.state.r2?.tcr;
  // TO manager sees it on Incoming (VIP requests) and assigns it.
  const m = await loginAs('to.mohamed.abdelsattar');
  ctx.sessions.push(m);
  // O37: the manager lands on Home (R13 home pages); Incoming is a tab of the Technical Office workspace, opened by its address.
  await m.go('/internal/technical-office?tab=incoming');
  await m.waitFor(() => m.document.querySelector('[data-testid="assign-table"]'), { timeout: 20000 }).catch(() => {});
  const vipOnly = m.findClickable('VIP requests', { root: m.document.querySelector('[data-testid="to-incoming-page"]') || m.document.body, exact: true });
  if (vipOnly) await m.click(vipOnly, { settle: 1500 });
  await m.waitFor(() => m.all('[data-testid="assign-row"]').some((r) => tcr && m.text(r).includes(tcr)), { timeout: 15000 }).catch(() => {});
  const rows = m.all('[data-testid="assign-row"]').map((r) => m.text(r));
  report.note(`Incoming VIP rows: ${rows.map((r) => r.slice(0, 70)).join(' | ')}`);
  const row = rows.find((r) => tcr && r.includes(tcr));
  report.check(`VIP1. TO manager’s Incoming page lists the customer request ${tcr}`, Boolean(row), rows.map((r) => r.slice(0, 60)).join(' | '));
  const inqNo = ctx.state.r2?.tcrInq;
  const btn = m.document.querySelector(`button[aria-label="Assign ${inqNo}"]`) || (tcr && m.document.querySelector(`button[aria-label="Assign ${tcr}"]`));
  if (btn) {
    await m.click(btn, { settle: 500 });
    const dlg = await m.waitFor(() => lastDialog(m), { timeout: 5000 }).catch(() => null);
    const choices = dlg ? m.all('[data-testid="assign-engineer-choice"]', dlg) : [];
    report.note(`VIP assign choices: ${choices.map((c) => m.text(c).slice(0, 40)).join(' | ')}`);
    const target = choices.find((c) => /Eslam Farouk/.test(m.text(c))) || choices[0];
    if (target) {
      await m.click(target.querySelector('input'), { settle: 100 });
      const ta = dlg.querySelector('textarea');
      if (ta) await m.type(ta, 'VIP: please build this cable.');
      await m.click(dlg.querySelector('[data-testid="assign-confirm"]'), { settle: 2000 });
      await m.waitFor(() => !m.document.contains(dlg), { timeout: 10000 }).catch(() => {});
      report.check('VIP2. TO manager assigns the request to Eslam Farouk', !m.document.contains(dlg), `${notices(m)}`);
    }
  } else report.check('VIP2. Assign button on the request row', false, row || 'no row');

  // Engineer: VIP Custom Cables tab, the request, the build page.
  const e = await loginAs('to.local.1');
  ctx.sessions.push(e);
  const vt = e.all('[role="tab"]').find((x) => e.text(x) === 'VIP Custom Cables');
  report.check('VIP3. TO engineer has a VIP Custom Cables tab', Boolean(vt), e.all('[role="tab"]').map((x) => e.text(x)).join(' | '));
  if (!vt) return;
  await e.click(vt, { settle: 3000 });
  await e.waitFor(() => tcr && e.has(tcr), { timeout: 15000 }).catch(() => {});
  const vtext = mainText(e);
  report.note(`VIP Custom Cables page: ${vtext.slice(0, 700)}`);
  report.check(`VIP4. The request ${tcr} is listed for the engineer`, Boolean(tcr) && e.has(tcr), vtext.slice(0, 300));
  const errs = e.takeErrors();
  report.check('VIP5. VIP Custom Cables page has no app error', errs.length === 0, errs.map((x) => x.msg).join(';').slice(0, 300));
  const vrow = e.all('[data-testid="vip-group-row"]').find((r) => tcr && e.has(tcr, r));
  if (vrow) {
    await e.click(vrow, { settle: 3500 });
    const bt = mainText(e);
    report.check('VIP6. Clicking the inquiry row opens its build page (one page per inquiry, the TCR line, Build new / Rematch)', /\/vip-cables\//.test(e.path()) && bt.includes(tcr) && Boolean(e.findClickable('Build new', { exact: true })), `${e.path()} :: ${bt.slice(0, 300)}`);
    const asked = (bt.match(/Voltage ([^ ]+ k?V)/) || [])[1];
    report.check('VIP7. The build page shows the customer’s voltage with the right unit (customer chose 300/500 V)', !/300\/500 kV/.test(bt), `build page says "Voltage ${asked}"; construction: ${(bt.match(/Cu \/ [^C]{0,60}/) || [''])[0]}`);
    await e.click(e.findClickable('Build new', { exact: true }), { settle: 2000 });
    const form = mainText(e);
    report.check('VIP8. Build new opens a cable + BOM form prefilled from the request', /Material number|BOM|Save cable/i.test(form) && e.takeErrors().length === 0, form.slice(form.indexOf('Build new'), form.indexOf('Build new') + 400));
    report.note(`VIP build form buttons: ${e.all('main button').map((b) => e.text(b).slice(0, 30) + (b.disabled ? '[x]' : '')).filter(Boolean).slice(0, 40).join(' | ')}`);
  } else report.check('VIP6. The inquiry row on VIP Custom Cables', false, vtext.slice(0, 300));

  // O37 (owner decision of 18 Dec): the customer is never told when an engineer is assigned; they follow the request's stage under Custom cable requests.
  const c = await customerLogin(ctx);
  const bell = c.all('button[aria-label^="Notifications"]')[0];
  if (!bell) { report.check('VIP9. Customer portal has a notification bell', false, c.all('header button').map((b) => b.getAttribute('aria-label') || c.text(b)).join(' | ')); return; }
  const { panel } = await bellRows(c);
  const tabsAll = c.all('button', panel).find((b) => /^All/.test(c.text(b)));
  if (tabsAll) await c.click(tabsAll, { settle: 600 });
  const crow = c.all('[data-testid="notification-row"]', panel).map((r) => c.text(r));
  const told = crow.find((r) => (r.includes(tcr) || /custom cable/i.test(r)) && /engineer|assigned/i.test(r));
  report.check('VIP9. Customer’s bell does not tell them an engineer was assigned (owner decision 18 Dec: the customer follows the stage in the app)', !told, crow.slice(0, 5).join(' || ').slice(0, 400));
  await c.go('/customer/cable-requests');
  await c.waitFor(() => c.has(tcr), { timeout: 15000 }).catch(() => {});
  report.check('VIP10. The customer follows the request under Custom cable requests (the TCR is listed with its stage)', c.has(tcr) && /In Technical Office|Technical Office|Engineer|In progress/i.test(mainText(c)), `${c.path()} :: ${mainText(c).slice(0, 300)}`);
}

export async function r2TOManager(ctx, report) {
  const q = ctx.state.q;
  const m = await loginAs('to.mohamed.abdelsattar');
  ctx.sessions.push(m);
  const tabs = m.all('[role="tab"]').map((t) => m.text(t));
  report.note(`TO manager tabs: ${tabs.join(' | ')}`);
  const tab = async (label) => { const t = m.all('[role="tab"]').find((x) => m.text(x) === label); if (t) { m.takeErrors(); await m.click(t, { settle: 3000 }); } return t; };
  const follow = () => new URLSearchParams(m.window.location.search).get('follow');
  const back = async () => { const b = m.findClickable('Back', { root: m.document.querySelector('[data-testid="team-follow-up"]'), exact: true }); if (b) await m.click(b, { settle: 2500 }); };
  await m.waitFor(() => m.document.querySelector('[data-testid="manager-cards"]'), { timeout: 20000 }).catch(() => {});
  // Follow-up pages from the Dashboard: Whole office, then an engineer from its load.
  const tf = m.findClickable('Whole office', { exact: true });
  report.check('TM1. The Dashboard has a Whole office (follow-up) link', Boolean(tf));
  if (tf) {
    await m.click(tf, { settle: 3500 });
    const t = mainText(m);
    report.check('TM2. The office follow-up page opens with teams and engineers, no error', follow() === 'office' && /Local|Export Europe|Export Africa/.test(t) && /Eslam Farouk|Mona Ragab/.test(t) && m.takeErrors().length === 0, `${m.path()} :: ${t.slice(0, 400)}`);
    const tm = m.all('main button, main a').map((b) => m.text(b)).filter((x) => x && x.length < 40);
    report.note(`Team follow-up clickables: ${[...new Set(tm)].slice(0, 40).join(' | ')}`);
    const eng = m.all('[data-testid="follow-engineer-row"] button').find((b) => /Eslam Farouk/.test(m.text(b)));
    if (eng) { await m.click(eng, { settle: 2500 }); report.check('TM3. Clicking an engineer opens their follow-up page', m.text(m.document.querySelector('[data-testid="follow-title"]')) === 'Eslam Farouk' && m.takeErrors().length === 0, `${m.path()} :: ${mainText(m).slice(0, 200)}`); }
    await back();
    await back();
  }
  // R5: the Dashboard is on the home page; its button opens Incoming, whose tabs are Home and Incoming.
  const openIncoming = m.document.querySelector('[data-testid="home-open-work"]');
  report.check('TM3b. The home page has an Open Incoming button', Boolean(openIncoming) && m.text(openIncoming) === 'Open Incoming', openIncoming ? m.text(openIncoming) : 'none');
  if (openIncoming) await m.click(openIncoming, { settle: 3000 });
  // O37: Home leaves the workspace (it opens the home page), so Incoming is opened first and Home last.
  for (const label of ['Incoming', 'Home']) {
    const t = await tab(label);
    const errs = m.takeErrors();
    report.check(`TM4. Tab "${label}" opens with no error`, Boolean(t) && errs.length === 0 && mainText(m).length > 150, `${m.path()} :: ${mainText(m).slice(0, 250)} ${errs.map((e) => e.msg).join(';').slice(0, 200)}`);
  }
  // Incoming: reassign the Europe quotation qb to another Europe engineer. (O37: the Home tab above left the workspace: open Incoming again by its address.)
  await m.go('/internal/technical-office?tab=incoming');
  await m.waitFor(() => m.document.querySelector('[data-testid="to-incoming-page"]'), { timeout: 20000 }).catch(() => {});
  await m.select(m.document.querySelector('[data-testid="incoming-status"]'), 'In progress');
  await m.settle(2000);
  const rows = m.all('[data-testid="assign-row"]').map((r) => m.text(r));
  report.note(`Incoming In progress rows: ${rows.map((r) => r.slice(0, 90)).join(' | ')}`);
  const target = q.qb.number;
  const re = m.document.querySelector(`button[aria-label="Assign ${target}"]`);
  report.check(`TM5. In progress lists ${target} with a Reassign button`, Boolean(re) && /Reassign/.test(m.text(re)), re ? m.text(re) : rows.join(' | ').slice(0, 300));
  if (re) {
    const before = rows.find((r) => r.includes(target)) || '';
    await m.click(re, { settle: 500 });
    const dlg = await m.waitFor(() => lastDialog(m), { timeout: 5000 }).catch(() => null);
    const choices = dlg ? m.all('[data-testid="assign-engineer-choice"]', dlg) : [];
    report.note(`Reassign choices for ${target}: ${choices.map((c) => m.text(c).slice(0, 50)).join(' | ')}`);
    const pick = choices.find((c) => /Youssef Abdelaziz|Nouran Essam/.test(m.text(c)) && !before.includes((m.text(c).match(/^(Youssef Abdelaziz|Nouran Essam)/) || [])[1]));
    if (pick) {
      const name = m.text(pick).match(/^(Youssef Abdelaziz|Nouran Essam)/)[1];
      await m.click(pick.querySelector('input'), { settle: 100 });
      const ta = dlg.querySelector('textarea'); if (ta) await m.type(ta, 'Reassigned for workload (r2).');
      await m.click(dlg.querySelector('[data-testid="assign-confirm"]'), { settle: 2000 });
      await m.waitFor(() => !m.document.contains(dlg), { timeout: 10000 }).catch(() => {});
      await m.settle(1500);
      const after = m.all('[data-testid="assign-row"]').map((r) => m.text(r)).find((r) => r.includes(target)) || '';
      report.check(`TM6. Reassign ${target} to ${name}: the row shows ${name}`, after.includes(name), `${notices(m)} :: ${after.slice(0, 200)}`);
      ctx.state.r2 = { ...(ctx.state.r2 || {}), qbHolder: name };
    } else report.check('TM6. Reassign offers another Export Europe engineer', false, choices.map((c) => m.text(c).slice(0, 40)).join(' | '));
  }
  // Dashboard cards open Incoming on exactly what they count.
  for (const label of ['In the box', 'Late', 'Done today']) {
    await tab('Home');
    await m.waitFor(() => statValue(m, '[data-testid="manager-cards"]', label) !== null, { timeout: 15000 }).catch(() => {});
    const n = statValue(m, '[data-testid="manager-cards"]', label);
    const c = statCard(m, '[data-testid="manager-cards"]', label);
    const show = c && m.findClickable('Show', { root: c, exact: true });
    if (!show) continue;
    await m.click(show, { settle: 2500 });
    await m.waitFor(() => m.document.querySelector('[data-testid="incoming-title"]'), { timeout: 15000 }).catch(() => {});
    const total = Number((m.text(m.document.querySelector('[data-testid="incoming-title"]')).match(/\((\d+)\)/) || [])[1]);
    report.check(`TM7. Dashboard card "${label}" (${n}) opens Incoming with ${n} rows`, total === n, `${m.path()} :: ${m.text(m.document.querySelector('[data-testid="incoming-title"]'))}`);
  }
}
