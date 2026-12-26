// Full path from the real buttons, start to end, on quotations of their own (independent of qa..qe):
//   fullPathApproved  — Sales -> TO (an approved Cable Master cable, 8-digit number + BOM) -> Costing -> Sales offer
//                       on the quotation's own page: Create draft, Price, a Sales manager approves the pricing (D2), Issue.
//   fullPathNewCable  — Sales -> TO engineer builds a new cable (number, construction, BOM) -> TO manager approves
//                       -> Costing -> Sales offer; and before the approval Sales cannot make the offer, with a clear reason.
// Each check row is one step of the table in the report (who, what was pressed, what happened).
import { loginAs } from '../harness.mjs';
import { fillNewQuotation, OFFLINE_CUSTOMER, QNUM } from './sales.mjs';
import { openQuotation, gridRows, PDF, cutLine, waitTechPage, blur } from './to.mjs';
import { decide } from './to2.mjs';
import { headerTitle, nextStepText, offerNote, offerPanel, offerStatus, offerText, openOffer, pressOfferStep, stepButton, stepLabels, waitStep } from '../salesPage.mjs';

export const APPROVED_CABLE = '91000070';

function lastDialog(s) { const d = s.all('[role="dialog"]'); return d[d.length - 1] || null; }
function where(s) {
  const f = s.document.querySelector('[data-testid="techquote-fact-where"]');
  return f ? s.text(f).replace(/^Where now/, '') : '';
}
const main = (s) => s.document.querySelector('main') || s.document.body;
function decisionButton(s, label) {
  const panel = s.document.querySelector('[data-testid="techquote-decisions"]');
  return panel ? s.findClickable(label, { root: panel, exact: true }) || s.findClickable(new RegExp('^' + label), { root: panel }) : null;
}

/** Sales: New Quotation, one cable line, Local, Send to Technical Office. */
export async function salesSendOne(ctx, report, key, line, tag, customer) {
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await fillNewQuotation(s, { project: `E2E ${key.toUpperCase()} ${ctx.stamp}`, ref: `PO-${key}-${ctx.stamp}`, lines: [line], region: 'Local', ...(customer ? { customer } : {}) });
  await s.click(s.document.querySelector('[data-testid="intake-send-technical-office"]'), { settle: 300 });
  const notice = await s.waitFor(() => s.all('[role="status"], [role="alert"]').map((e) => s.text(e)).find((t) => /sent to|not sent|Saved as a draft/.test(t)), { timeout: 30000, what: 'send notice' });
  const m = QNUM.exec(notice);
  const id = new URL('http://x' + s.path()).searchParams.get('inquiry');
  ctx.state.fp ??= {};
  ctx.state.fp[key] = { number: m && m[1], id };
  report.check(`${tag} 1. Sales (sales.local.1) opens New Quotation, pastes the request "${line}", Send to Technical Office: quotation sent`, /was sent to the Technical Office/.test(notice) && Boolean(id), notice);
  return ctx.state.fp[key];
}

/** TO engineer: open from In the box, Take on the page. */
async function takeOnPage(s, q) {
  await openQuotation(s, q, ['In the box']);
  const take = await s.waitFor(() => decisionButton(s, 'Take'), { what: 'Take on the page' });
  await s.click(take, { settle: 300 });
  const dlg = lastDialog(s);
  if (dlg && dlg.querySelector('[data-testid="flow-action-confirm"]')) await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1000 });
  return s.waitFor(() => s.document.querySelector('[data-testid="techquote-open-add-cable"]'), { what: 'editable after take', timeout: 15000 }).then(() => true, () => false);
}

function lineMaterial(s, idx) {
  const row = gridRows(s)[idx];
  return row ? s.text(row) : '';
}

async function openLinePanel(s, lineNumber) {
  const btn = s.document.querySelector(`button[aria-label="Show drums of line ${lineNumber}"]`);
  if (btn) await s.click(btn, { settle: 400 });
  return s.waitFor(() => s.all('[data-testid="techquote-line-cable-panel"]')[0], { what: `cable panel of line ${lineNumber}`, timeout: 8000 }).catch(() => null);
}

/** Technical Office: opens "Add or build a cable" on the tab, with the required length. */
async function openAddCable(s, tabName, metres) {
  if (!s.document.querySelector('[data-testid="techquote-add-cable"]')) await s.click(s.document.querySelector('[data-testid="techquote-open-add-cable"]'), { settle: 800 });
  const box = await s.waitFor(() => s.document.querySelector('[data-testid="techquote-add-cable"]'), { what: 'add cable panel' });
  await s.click(s.all('[role="tab"]', box).find((t) => s.text(t) === tabName), { settle: 800 });
  await s.type(await s.waitFor(() => box.querySelector('input[aria-label="Required length"]'), { what: 'required length' }), String(metres));
  return box;
}
/** The Technical Office adds a Cable Master cable as a line. */
async function addMasterCable(s, material, metres) {
  const box = await openAddCable(s, 'All cables', metres);
  await s.type(box.querySelector('input[aria-label="Filter cables"]'), material, { settle: 800 });
  const pick = await s.waitFor(() => s.all('button[aria-pressed]', box).find((b) => s.has(material, b.closest('tr') || b.closest('li') || b.parentElement)), { what: `cable ${material}`, timeout: 15000 });
  await s.click(pick, { settle: 300 });
  await s.click(box.querySelector('[data-testid="techquote-add-cable-confirm"]'), { settle: 1500 });
  await s.waitFor(() => lineMaterial(s, 0).includes(material), { what: 'line added', timeout: 15000 });
}
/** The Technical Office keeps a cable that is not in the Cable Master as a custom line. */
async function addCustomCable(s, description, metres) {
  const box = await openAddCable(s, 'Specs & Rematch', metres);
  await s.type(box.querySelector('input[aria-label="Custom cable description"]'), description);
  await s.click(s.findClickable('Keep as new cable', { root: box }), { settle: 1500 });
  await s.waitFor(() => gridRows(s).length > 0, { what: 'custom line added', timeout: 15000 });
}

/** Cutting & Drums, TDS for every line, then Release with a comment. lengths[i], when given, is typed as line i's required length. */
async function cutTdsRelease(s, report, tag, n0, lengths = []) {
  let n = n0;
  const lines = gridRows(s).length;
  for (let i = 0; i < lines; i++) {
    const length = lengths[i] ?? null;
    const cut = await cutLine(s, null, i, length, `${tag} cut ${i + 1}`);
    await s.settle(500);
    const drums = s.text(gridRows(s)[i].querySelector('[data-testid="techquote-drum-count"]'));
    const typed = length != null ? `types ${length} m as the required length, ` : '';
    const minDrums = length != null ? 2 : 1;
    report.check(`${tag} ${n++}. TO engineer presses Cutting & Drums on line ${i + 1}, ${typed}Choose drums automatically, Save: ${minDrums > 1 ? 'two or more drums' : 'drums'} saved`, cut.closed && /^\d+\s+drums?$/.test(drums.trim()) && Number(drums.trim().split(/\s+/)[0]) >= minDrums, `drums=${drums} ${cut.dialogText}`); // O37: the grid says "2 drums"
  }
  for (let i = 1; i <= lines; i++) {
    const inp = s.document.querySelector(`input[type="file"][aria-label="Upload TDS of line ${i}"]`);
    if (inp) await s.upload(inp, `TDS-${tag}-line-${i}.pdf`, PDF);
    await s.waitFor(() => s.text(gridRows(s)[i - 1] || main(s)).includes('Uploaded'), { what: `TDS ${i}`, timeout: 15000 }).catch(() => {});
  }
  const uploaded = gridRows(s).filter((r) => s.text(r).includes('Uploaded')).length;
  report.check(`${tag} ${n++}. TO engineer uploads a TDS on every line: all uploaded`, uploaded === lines, `${uploaded}/${lines}`);
  const rel = decisionButton(s, 'Release');
  report.check(`${tag} ${n++}. Release is enabled`, rel && !rel.disabled, rel ? `${s.text(rel)} disabled=${rel.disabled} title=${rel.title || ''}` : 'no Release button');
  if (rel && !rel.disabled) {
    await decide(s, report, 'Release', { comment: `Technical offer ready (${tag}).` });
    report.check(`${tag} ${n++}. TO engineer presses Release, writes a comment, confirms: released to Costing`, /Released|Costing/.test(where(s)), where(s));
  }
  return n;
}

/** Costing: open the released quotation from the Costing box and press Costing done. */
/** Metres of line 1 as the TO grid shows them ("2,200 m cut"). */
function lineCutMetres(s, idx) {
  const m = /([\d,]+(?:\.\d+)?) m cut/.exec(lineMaterial(s, idx));
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

/**
 * The costing Costing done locked for the line, read back as Costing sees it: the cable's metres are costed once
 * (quantity 1, the drum plan's total length), not once per drum.
 */
async function checkCostedMetres(s, report, tag, n, material, metres, since) {
  const token = s.window.localStorage.getItem('jwt_access_token');
  const res = await s.window.fetch(`/api/costing?materialNumber=${encodeURIComponent(material)}&isCurrent=true`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const body = res.ok ? await res.json() : null;
  const run = (body?.costingRuns || []).find((r) => new Date(r.createdAt).getTime() >= since);
  const ok = Boolean(run) && run.quantity === 1 && Math.abs(run.lengthMeters - metres) < 0.5 && run.materialCost > 0;
  report.check(
    `${tag} ${n++}. The costing Costing done locked costs the ${metres} m on the drums once (quantity 1, ${metres} m), not once per drum`,
    ok,
    run ? `run ${run.costingRunNumber}: quantity ${run.quantity}, length ${run.lengthMeters} m, material cost ${run.materialCost}` : `HTTP ${res.status}, no run since the press`
  );
  return n;
}

async function costingDone(ctx, report, q, tag, n, after = null) {
  const s = await loginAs('costing.flow.1');
  ctx.sessions.push(s);
  const box = await s.waitFor(() => s.document.querySelector('[data-testid="dept-box-costing"]'), { what: 'costing box' });
  const g = await s.waitFor(() => s.document.querySelector('[role="group"][aria-label="Which quotations"]'), { what: 'scope buttons' });
  const all = s.all('button', g).find((x) => s.text(x) === 'All');
  if (all && all.getAttribute('aria-pressed') !== 'true') await s.click(all, { settle: 800 });
  const tr = await s.waitFor(() => s.all('tbody tr', box).find((r) => s.has(q.number, r)), { what: `costing row ${q.number}`, timeout: 15000 }).catch(() => null);
  report.check(`${tag} ${n++}. Costing (costing.flow.1) finds the released quotation in the Costing box`, Boolean(tr), tr ? s.text(tr).slice(0, 200) : s.text(box).slice(0, 300));
  if (!tr) return n;
  await s.click(s.findClickable(q.number, { root: tr }) || tr, { settle: 1200 });
  const btn = await s.waitFor(() => s.findClickable('Costing done', { exact: true }), { what: 'Costing done button', timeout: 15000 }).catch(() => null);
  const offered = s.all('aside button').map((b) => s.text(b)).filter(Boolean);
  report.check(`${tag} ${n++}. Costing opens it: technical view (read only) and a Costing done button`, Boolean(btn) && Boolean(s.document.querySelector('[data-testid="costing-technical-view"]')), offered.join(' | '));
  if (!btn) return n;
  const pressedAt = Date.now() - 5000;
  await s.click(btn, { settle: 300 });
  const dlg = await s.waitFor(() => lastDialog(s), { what: 'costing done dialog', timeout: 5000 }).catch(() => null);
  if (dlg) {
    const ta = dlg.querySelector('textarea');
    if (ta) await s.type(ta, `Costing done for ${q.number} (${tag}).`);
    await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1200 });
    await s.waitFor(() => !s.document.contains(dlg), { what: 'costing done closed', timeout: 15000 }).catch(() => {});
  }
  const notice = s.all('[role="status"], [role="alert"]').map((e) => s.text(e)).join(' ');
  report.check(`${tag} ${n++}. Costing presses Costing done and confirms: the costing is locked and it goes back to Sales`, /Sales/.test(notice) && !/could not|failed|not sent|not saved/i.test(notice), notice.slice(0, 300));
  if (after) n = await after(s, n, pressedAt);
  return n;
}

const OFFER_STEPS = /^(Create draft|Price|Approve pricing|Issue)( \(off\))?$/;

/**
 * Sales makes the offer on the quotation's own page (R2), every step pressed in its header: the owner
 * (sales.local.1) presses Create draft and Price; a Sales manager (sales.local.manager) approves the pricing (D2: never
 * the owner or whoever priced it); the owner presses Issue.
 */
async function salesOffer(ctx, report, q, tag, n) {
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await openOffer(s, q);
  const create = await waitStep(s, 'Create draft');
  const before = offerText(s);
  report.note(`${tag}: Offer section before Create draft: ${before.slice(0, 600)}`);
  // The panel's status line is the Issue-stage readiness (cutting/drum/costing), shown even when a draft can be made.
  if (/BLOCKED/.test(before)) report.note(`${tag}: UI clarity: before Create draft the panel already shows BLOCKED with the Issue-stage reasons, although Create draft works.`);
  report.check(`${tag} ${n++}. Sales opens the quotation's page, Offer: no draft yet, and the next step in the header is Create draft`, Boolean(create) && nextStepText(s) === 'Create draft' && /No quotation draft yet/.test(before), `${headerTitle(s)} · steps ${stepLabels(s).join('|')} :: ${before.slice(0, 300)}`);
  if (!create) return n;
  const r1 = await pressOfferStep(s, q, 'Create draft');
  const drafted = r1.pressed && r1.posted && r1.message === 'Draft created.' && !stepButton(s, 'Create draft');
  report.check(`${tag} ${n++}. Sales presses Create draft: the offer draft is created`, drafted, `${(r1.statuses || []).join(', ')} :: ${r1.status} :: ${r1.text.slice(0, 500)}`);
  ctx.state.fp[tag + 'Draft'] = drafted;
  if (!drafted) return n;
  // Costing done locked a V2 costing for every cable, so Price, Approve pricing and Issue all go through.
  await waitStep(s, 'Price');
  const r2 = await pressOfferStep(s, q, 'Price');
  const total = s.text(s.document.querySelector('[data-testid="sales-quotation-offer-total"]') || s.document.createElement('i'));
  const priced = r2.pressed && r2.posted && r2.message === 'Priced.' && /^Priced, waiting for approval/.test(r2.status) && Boolean(total);
  report.check(`${tag} ${n++}. Sales presses Price: the offer is priced from the locked costing (the header shows its total)`, priced, `${(r2.statuses || []).join(', ')} :: ${r2.status} · total "${total}" :: ${r2.text.slice(0, 500)}`);
  ctx.state.fp[tag + 'Price'] = { ok: priced, text: r2.text.slice(0, 900), statuses: r2.statuses, total };
  if (!priced) return n;
  // D2: the owner, who priced it, is not offered Approve pricing; the header says a Sales manager approves.
  const waiting = offerNote(s);
  report.check(`${tag} ${n++}. The owner who priced it is not offered Approve pricing: the header says a Sales manager approves it`, !s.findClickable('Approve pricing', { exact: true }) && /Sales manager/.test(waiting), `note "${waiting}" · steps ${stepLabels(s).join('|')}`);

  const m = await loginAs('sales.local.manager');
  ctx.sessions.push(m);
  await openOffer(m, q);
  const approve = await waitStep(m, 'Approve pricing');
  report.check(`${tag} ${n++}. A Sales manager (sales.local.manager) opens it: priced, waiting for approval, at the same total, and Approve pricing is the next step`, Boolean(approve) && nextStepText(m) === 'Approve pricing' && /^Priced, waiting for approval/.test(offerStatus(m)) && m.text(m.document.querySelector('[data-testid="sales-quotation-offer-total"]') || m.document.createElement('i')) === total, `${offerStatus(m)} · steps ${stepLabels(m).join('|')} :: ${offerText(m).slice(0, 300)}`);
  if (!approve) return n;
  const r3 = await pressOfferStep(m, q, 'Approve pricing');
  const approved = r3.pressed && r3.posted && r3.message === 'Pricing approved.' && /^Pricing approved/.test(r3.status);
  report.check(`${tag} ${n++}. The Sales manager presses Approve pricing: the pricing is approved`, approved, `${(r3.statuses || []).join(', ')} :: ${r3.status} :: ${r3.text.slice(0, 500)}`);
  ctx.state.fp[tag + 'Approve'] = { ok: approved, text: r3.text.slice(0, 900), statuses: r3.statuses };
  if (!approved) return n;

  // The owner opens it again (a fresh load): Issue is the next step once it is ready.
  await openOffer(s, q);
  const issue = await waitStep(s, 'Issue');
  report.check(`${tag} ${n++}. After approval the owner's next step is Issue, enabled`, Boolean(issue) && nextStepText(s) === 'Issue', `${offerStatus(s)} · steps ${stepLabels(s).join('|')} :: ${offerText(s).slice(0, 500)}`);
  if (!issue) return n;
  const r4 = await pressOfferStep(s, q, 'Issue');
  // No offer step is left anywhere on the page, not only in the header (the Offer panel's own buttons included).
  const leftOnPage = ['Price', 'Approve pricing'].filter((label) => s.findClickable(label, { exact: true }));
  const issued = r4.pressed && r4.posted && r4.message === 'Quotation issued.' && /^Issued on/.test(r4.status) && !r4.steps.some((t) => OFFER_STEPS.test(t)) && leftOnPage.length === 0;
  report.check(`${tag} ${n++}. Sales presses Issue: the quotation is issued (no more Price, Approve pricing or Issue)`, issued, `${(r4.statuses || []).join(', ')} :: ${r4.status} · steps ${(r4.steps || []).join('|')} · still on the page: ${leftOnPage.join('|') || 'none'} :: ${r4.text.slice(0, 500)}`);
  ctx.state.fp[tag + 'Issue'] = issued ? 'issued' : 'not issued';
  return n;
}

export async function fullPathApproved(ctx, report) {
  const tag = 'Case A';
  // B2: Case A is for a customer not on the portal, so Sales records the customer's reply (salesCustomerReplyOnBehalf).
  const q = await salesSendOne(ctx, report, 'fpa', 'NYY 0.6/1kV 4x70 sqmm Cu PVC PVC - 1 km', tag, OFFLINE_CUSTOMER);
  let n = 2;
  // TO engineer
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  const took = await takeOnPage(s, q);
  report.check(`${tag} ${n++}. TO engineer (to.local.1) opens it from In the box and presses Take: the page becomes editable`, took, where(s));
  await addMasterCable(s, APPROVED_CABLE, 1000);
  report.check(`${tag} ${n++}. Line 1 now uses the approved cable ${APPROVED_CABLE}`, lineMaterial(s, 0).includes(APPROVED_CABLE), lineMaterial(s, 0).slice(0, 200));
  // 2200 m is more than the largest E2E drum holds of this cable (2050 m), so the drums are two or more: Costing
  // done must cost the 2200 m once, not once per drum. The line keeps its default tolerance: the automatic choice
  // holds each length plus the line's + tolerance, so no drum is filled past what Costing done accepts.
  const tolBoxes = ['plus', 'minus'].map((side) => s.document.querySelector(`input[aria-label="Tolerance ${side} percent for line 1"]`));
  const tolValues = tolBoxes.map((b) => (b ? Number(b.value) : NaN));
  report.check(`${tag} ${n++}. Line 1 keeps its default tolerance (+1 % / -1 %) for the automatic drum choice`, tolValues[0] === 1 && tolValues[1] === 1, tolValues.join(' / '));
  n = await cutTdsRelease(s, report, tag, n, [2200]);
  const metres = lineCutMetres(s, 0);
  report.check(`${tag} ${n++}. The TO grid shows line 1 cut to 2200 m`, metres === 2200, lineMaterial(s, 0).slice(0, 200));
  n = await costingDone(ctx, report, q, tag, n, (cs, k, since) => checkCostedMetres(cs, report, tag, k, APPROVED_CABLE, metres ?? 2200, since));
  n = await salesOffer(ctx, report, q, tag, n);
}

/** TO engineer: open the custom line's panel, Save as a new cable, fill the cable and its BOM, Save cable & BOM. */
async function buildNewCable(s, report, tag, n, material) {
  const panel = await openLinePanel(s, 1);
  const open = panel && panel.querySelector('[data-testid="techquote-new-cable-open"]');
  report.check(`${tag} ${n++}. TO engineer opens line 1 (custom cable): the panel offers Save as a new cable`, Boolean(open), panel ? s.text(panel).slice(0, 300) : 'no panel');
  if (!open) return n;
  await s.click(open, { settle: 800 });
  const box = s.document.querySelector('[data-testid="techquote-new-cable"]');
  await s.waitFor(() => s.findClickable('Save cable & BOM', { root: box }), { what: 'cable form' });
  await s.type(s.input('Material number (cable)', 'input', box), material);
  await s.type(s.input('Cable description', 'input', box), 'E2E special Cu/EPR/CSP 0.6/1kV 3x35 sqmm');
  await s.type(s.input('Outer diameter (mm)', 'input', box), '24');
  await s.type(s.input('Weight (kg/km)', 'input', box), '1450');
  const rows = [['E2E-RM-CU', '1.02', 'CONDUCTOR'], ['E2E-RM-PVC-INS', '0.25', 'INSULATION'], ['E2E-RM-PVC-SH', '0.38', 'SHEATH']];
  for (let i = 0; i < rows.length; i++) {
    if (i > 0) await s.click(s.findClickable('Add material', { root: box }), { settle: 200 });
    const combo = await s.waitFor(() => box.querySelector(`input[aria-label="BOM line ${i + 1} raw material"]`), { what: `BOM ${i + 1}` });
    await s.click(combo, { settle: 100 });
    await s.type(combo, rows[i][0], { settle: 200 });
    const opt = await s.waitFor(() => s.all('[role="option"]', combo.parentElement).find((o) => s.has(rows[i][0], o) && s.text(o).startsWith(rows[i][0] + ' ')), { what: `option ${rows[i][0]}`, timeout: 8000 });
    await s.click(opt, { settle: 150 });
    await s.type(box.querySelector(`input[aria-label="BOM line ${i + 1} quantity"]`), rows[i][1]);
    await s.select(box.querySelector(`select[aria-label="BOM line ${i + 1} process stage"]`), rows[i][2]);
  }
  const n1 = s.requests.length;
  await s.click(s.findClickable('Save cable & BOM', { root: box }), { settle: 1500 });
  await s.waitFor(() => s.requests.slice(n1).some((r) => r.method === 'POST' && /new-cable$/.test(r.url)), { what: 'save posted', timeout: 15000 }).catch(() => {});
  await s.settle(1200);
  const post = s.requests.slice(n1).find((r) => r.method === 'POST' && /new-cable$/.test(r.url));
  const status = s.document.querySelector('[data-testid="techquote-new-cable-status"]');
  const msg = s.all('[role="status"], [role="alert"]').map((e) => s.text(e)).join(' ');
  report.check(`${tag} ${n++}. TO engineer fills material number ${material}, description, diameter 24, weight 1450 and 3 BOM lines, presses Save cable & BOM: saved, waiting for the manager`,
    post && post.status < 300 && status && /Waiting for the Technical Office manager's approval/.test(s.text(status)), `${post ? post.status : 'no POST'} :: ${status ? s.text(status) : ''} :: ${msg.slice(0, 200)}`);
  return n;
}

export async function fullPathNewCable(ctx, report) {
  const tag = 'Case B';
  const material = `E2E-NC-${ctx.stamp}`;
  const q = await salesSendOne(ctx, report, 'fpb', 'Special marine cable Cu/EPR/CSP 0.6/1kV 3x35 sqmm - 500 m', tag);
  let n = 2;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  const took = await takeOnPage(s, q);
  report.check(`${tag} ${n++}. TO engineer (to.local.1) opens it from In the box and presses Take: the page becomes editable`, took, where(s));
  await addCustomCable(s, 'Special marine cable Cu/EPR/CSP 0.6/1kV 3x35 sqmm', 500);
  const pagePath = s.path();
  report.check(`${tag} ${n++}. Line 1 has no Cable Master cable (a custom line)`, !/\b\d{8}\b/.test(lineMaterial(s, 0)), lineMaterial(s, 0).slice(0, 200));
  n = await buildNewCable(s, report, tag, n, material);

  // Cutting & Drums and TDS, then Release must wait for the manager.
  const cut = await cutLine(s, null, 0, null, `${tag} cut 1`);
  await s.settle(500);
  report.check(`${tag} ${n++}. TO engineer presses Cutting & Drums on line 1, Choose drums automatically, Save: drums saved`, cut.closed, cut.dialogText ? cut.dialogText.slice(0, 200) : '');
  const inp = s.document.querySelector('input[type="file"][aria-label="Upload TDS of line 1"]');
  if (inp) await s.upload(inp, `TDS-${tag}-line-1.pdf`, PDF);
  await s.waitFor(() => s.text(gridRows(s)[0]).includes('Uploaded'), { what: 'TDS 1', timeout: 15000 }).catch(() => {});
  report.check(`${tag} ${n++}. TO engineer uploads the TDS of line 1`, s.text(gridRows(s)[0]).includes('Uploaded'), '');
  const rel = decisionButton(s, 'Release');
  report.check(`${tag} ${n++}. Release is disabled while the new cable waits, with a clear reason`, rel && rel.disabled && /approve the new cable on line 1/.test(`${rel.title || ''} ${s.text(s.document.querySelector('[data-testid="techquote-decisions"]'))}`), rel ? `disabled=${rel.disabled} title=${rel.title || ''} :: ${s.text(s.document.querySelector('[data-testid="techquote-decisions"]')).slice(0, 300)}` : 'no Release');

  // Sales tries before the approval: the quotation's page, Offer.
  {
    const ss = await loginAs('sales.local.1');
    ctx.sessions.push(ss);
    await openOffer(ss, q);
    const steps = stepLabels(ss);
    const panel = offerPanel(ss);
    const shown = offerText(ss);
    // The reason is read from the Offer panel only (QuotationSectionV2's WAITING_FOR_COSTING_TEXT, or the server's
    // reasons in src/domain/quotationFlow.ts / cableLibrary/lineNewCable.ts), never from the page's other text.
    const reason = /after Costing finishes|waiting for the Technical Office manager's approval|not been released yet/.test(shown);
    // No draft: the panel waits for Costing (v2-quotation-waiting-costing) or says it has none; it never says one was made.
    const noDraft = Boolean(panel) && Boolean(panel.querySelector('[data-testid="v2-quotation-waiting-costing"]') || /No quotation draft yet/.test(shown)) && !/Draft created/.test(shown);
    report.note(`${tag}: Sales before approval: steps ${steps.join('|')} :: ${shown.slice(0, 700)}`);
    report.check(`${tag} ${n++}. Before the manager approves, Sales (sales.local.1) opens the quotation's page, Offer: no Create draft step, no draft, and the Offer panel says why`,
      Boolean(panel) && !steps.includes('Create draft') && noDraft && reason,
      `${panel ? 'panel' : 'NO offer panel'} · steps ${steps.join('|')} :: ${shown.slice(0, 500)}`);
  }

  // The TO manager approves.
  {
    const m = await loginAs('to.mohamed.abdelsattar');
    ctx.sessions.push(m);
    await m.go(pagePath);
    await waitTechPage(m, q);
    const panel = await openLinePanel(m, 1);
    const approve = panel && await m.waitFor(() => m.document.querySelector('[data-testid="techquote-new-cable-approve"]'), { what: 'Approve new cable', timeout: 10000 }).catch(() => null);
    report.check(`${tag} ${n++}. TO manager (to.mohamed.abdelsattar) opens the quotation and line 1: Approve new cable is offered`, Boolean(approve), panel ? m.text(panel).slice(0, 300) : 'no panel');
    if (approve) {
      await m.click(approve, { settle: 1500 });
      await m.waitFor(() => /approved/.test(m.text(m.document.querySelector('[data-testid="techquote-new-cable-status"]') || m.document.body)), { what: 'approved', timeout: 15000 }).catch(() => {});
      const st = m.document.querySelector('[data-testid="techquote-new-cable-status"]');
      report.check(`${tag} ${n++}. TO manager presses Approve new cable: approved, line 1 now uses ${material}`, st && /approved/.test(m.text(st)) && lineMaterial(m, 0).includes(material), `${st ? m.text(st) : ''} :: ${lineMaterial(m, 0).slice(0, 160)}`);
    }
  }

  // Engineer: Release now enabled.
  // The engineer goes back to the box and opens the quotation again (a fresh load of the page).
  await openQuotation(s, q, ['My work']);
  const rel2 = decisionButton(s, 'Release');
  report.check(`${tag} ${n++}. After the approval the engineer opens it again from My work: Release is enabled`, rel2 && !rel2.disabled, rel2 ? `disabled=${rel2.disabled} :: ${s.text(s.document.querySelector('[data-testid="techquote-decisions"]')).slice(0, 300)}` : 'no Release');
  if (rel2 && !rel2.disabled) {
    await decide(s, report, 'Release', { comment: `Technical offer ready (${tag}).` });
    report.check(`${tag} ${n++}. TO engineer presses Release, writes a comment, confirms: released to Costing`, /Released|Costing/.test(where(s)), where(s));
  }
  n = await costingDone(ctx, report, q, tag, n);
  n = await salesOffer(ctx, report, q, tag, n);
}
