// Costing (box with From / Days here, read-only technical view, Reply to Sales) and Planning.
import { loginAs } from '../harness.mjs';

function lastDialog(s) { const d = s.all('[role="dialog"]'); return d[d.length - 1] || null; }
function boxTable(s, dept) {
  const box = s.document.querySelector(`[data-testid="dept-box-${dept}"]`);
  return box ? s.all('table', box)[0] : null;
}

async function costingScope(s, label) {
  const g = await s.waitFor(() => s.document.querySelector('[role="group"][aria-label="Which quotations"]'), { what: 'scope buttons' });
  const b = s.all('button', g).find((x) => s.text(x) === label);
  if (b.getAttribute('aria-pressed') !== 'true') await s.click(b, { settle: 800 });
}

export async function costingBox(ctx, report) {
  const q = ctx.state.q;
  const s = await loginAs('costing.flow.1');
  ctx.sessions.push(s);
  // R5 review: Costing lands on the Costing box again (WP-A); Home in the menu shows the Costing counts, and its
  // "To price" opens the box on the Technical Office releases, then All.
  report.check('Costing lands on the Costing box', /\/internal\/costing\?tab=quotation_box/.test(s.path()), s.path());
  await s.click('Home', { within: 'aside, nav', exact: true });
  await s.waitFor(() => s.document.querySelector('[data-testid="home-page"][data-work="costing"] [data-testid="home-cards"]'), { what: 'Costing home', timeout: 20000 }).catch(() => {});
  report.check('Costing: Home shows the Costing counts', s.path() === '/internal' && Boolean(s.document.querySelector('[data-testid="home-cards"]')), s.path());
  const toPrice = Array.from(s.document.querySelectorAll('[data-testid="home-cards"] > *')).find((c) => s.text(c).startsWith('To price'));
  const openList = toPrice && s.findClickable('Open list', { root: toPrice, exact: true });
  if (openList) await s.click(openList, { settle: 1500 });
  report.check('Costing home: "To price" opens the Costing box on its releases', /\/internal\/costing\?tab=quotation_box&scope=released/.test(s.path()), s.path());
  const box = await s.waitFor(() => s.document.querySelector('[data-testid="dept-box-costing"]'), { what: 'costing box' });
  await costingScope(s, 'All');
  await s.waitFor(() => s.has(q.qa.number, box) && s.has(q.qe.number, box), { what: 'rows', timeout: 15000 }).catch(() => {});
  const t = boxTable(s, 'costing');
  const heads = t ? s.all('th', t).map((h) => s.text(h)) : [];
  report.check('Costing box: From and Days here columns', heads.some((h) => /^From/.test(h)) && heads.some((h) => /Days here/.test(h)), heads.join(' | '));
  const rows = t ? s.all('tbody tr', t).map((tr) => s.text(tr)) : [];
  const relRow = rows.find((r) => r.includes(q.qa.number)) || '';
  const qRow = rows.find((r) => r.includes(q.qe.number)) || '';
  report.check('Costing box: released quotation listed as from the Technical Office', /Technical Office/i.test(relRow), relRow);
  report.check('Costing box: Sales question listed as from Sales', /Sales/i.test(qRow) && !/Technical Office release/.test(qRow), qRow);
  // Scope buttons filter the list.
  await costingScope(s, 'Released');
  const relOnly = s.all('tbody tr', boxTable(s, 'costing')).map((tr) => s.text(tr)).filter((r) => /(QUO|INQ)\d/.test(r));
  report.check('Costing box: Released shows only the released quotation', relOnly.length === 1 && relOnly[0].includes(q.qa.number), relOnly.join(' || ').slice(0, 300));
  await costingScope(s, 'Questions from Sales');
  const qOnly = s.all('tbody tr', boxTable(s, 'costing')).map((tr) => s.text(tr)).filter((r) => /(QUO|INQ)\d/.test(r));
  report.check('Costing box: Questions from Sales shows only the Sales question', qOnly.length === 1 && qOnly[0].includes(q.qe.number), qOnly.join(' || ').slice(0, 300));
  await costingScope(s, 'All');
  // Workflow from the Costing row.
  const wfRow = s.all('tbody tr', boxTable(s, 'costing')).find((tr) => s.has(q.qa.number, tr));
  const wf = wfRow && wfRow.querySelector('[data-testid="workflow-button"]');
  if (wf) {
    await s.click(wf, { settle: 300 });
    const panel = await s.waitFor(() => s.document.querySelector('[data-testid="workflow-panel"]'), { what: 'workflow panel', timeout: 10000 }).catch(() => null);
    const route = panel ? s.all('[data-testid="workflow-route"] li', panel).map((li) => s.text(li).replace('→', '')) : [];
    report.check('Workflow button (Costing row): lists the path Sales → Technical Office → Procurement → Technical Office → Costing, now at Costing', Boolean(panel) && route.join('>').includes('Procurement') && /Costing/.test(route[route.length - 1] || '') && /Costing/.test(s.text(panel.querySelector('[data-testid="workflow-now"]'))), route.join(' > ') + ' / now ' + (panel ? s.text(panel.querySelector('[data-testid="workflow-now"]')) : ''));
    const dlg = panel && panel.closest('[role="dialog"]');
    if (dlg) await s.click(s.findClickable('Close', { root: dlg.parentElement || dlg }), { settle: 300 });
  } else report.check('Workflow button on the Costing row', false, wfRow ? s.text(wfRow) : 'row not found');
  // Open the released quotation: read-only technical view.
  const relTr = s.all('tbody tr', boxTable(s, 'costing')).find((tr) => s.has(q.qa.number, tr));
  await s.click(s.findClickable(q.qa.number, { root: relTr }) || relTr, { settle: 1200 });
  await s.waitFor(() => s.document.querySelector('[data-testid="costing-technical-view"]') && s.has('E2E-NYY-4X50', s.document.querySelector('[data-testid="costing-technical-view"]')), { what: 'technical view' });
  const view = s.document.querySelector('[data-testid="costing-technical-view"]');
  const page = s.text(view);
  const sum = view.querySelector('[data-testid="costing-technical-summary"]');
  const tiles = sum ? s.all(':scope > div', sum).map((d) => s.text(d)) : [];
  // Each tile: a label, then the value (count, and for containers the type in its own span).
  const tileEls = sum ? s.all(':scope > div', sum) : [];
  const tileOf = (label) => tileEls.find((d) => s.text(d.children[0]).toUpperCase() === label.toUpperCase());
  const num = (label) => { const v = tileOf(label)?.children[1]; const t = v ? [...v.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() : ''; return /^\d+$/.test(t) ? Number(t) : null; };
  report.check('Costing: read-only technical view lists the cables (NYY, N2XSY, H07RN-F added by the engineer)', /E2E-NYY-4X50/.test(page) && /E2E-N2XSY-1X240/.test(page) && /E2E-H07RNF-3X2\.5/.test(page), page.slice(0, 400));
  report.check('Costing: technical summary gives 3 cables and the drums handed over', num('Cables') === 3 && num('Drums') > 0, tiles.join(' | '));
  const ct = ctx.state.qaContainer;
  // O37: the Containers tile reads "N × TYPE" (the recorded plan; "Preliminary: not verified" and the recommended type follow it).
  const containerTile = tileOf('Containers') ? s.text(tileOf('Containers').children[1] || tileOf('Containers')) : '';
  const tileMatch = /^(\d+) × (\S+?)(?=Preliminary|Final|Recommended|$|\s)/.exec(containerTile.trim());
  report.check('Costing: technical summary shows the container plan the engineer recorded', ct ? Boolean(tileMatch) && Number(tileMatch[1]) === ct.count && tileMatch[2] === ct.type : Boolean(tileMatch) || /—/.test(containerTile), `${tiles.join(' | ')} / recorded ${ct ? ct.count + ' × ' + ct.type : 'none'}`);
  const ec = view.querySelector('[data-testid="costing-engineer-comment"]');
  report.check('Costing: technical view shows the engineer release comment', Boolean(ec) && /Technical offer ready/.test(s.text(ec)) && /Eslam Farouk/.test(s.text(ec)), ec ? s.text(ec) : 'no engineer comment');
  const files = view.querySelector('[data-testid="costing-files"]');
  report.check('Costing: technical view lists the files from Sales', Boolean(files) && s.has('customer-drawing.pdf', files), files ? s.text(files) : 'no files list');
  const tdsBtns = s.all('button[aria-label^="Download TDS of line"]', view);
  report.check('Costing: each cable offers its TDS for download', tdsBtns.length === 3, tdsBtns.map((b) => b.getAttribute('aria-label')).join('|'));
  const editBtns = s.all('button, input[type=file]', view).filter((b) => /Add cable|Recalculate drums|Upload TDS|Replace TDS|Remove TDS|Rematch|Choose drums|Delete/.test(s.text(b) + ' ' + (b.getAttribute('aria-label') || '')) && !b.disabled);
  const editInputs = s.all('input[aria-label^="Required length"]', view).filter((i) => !i.disabled && !i.readOnly);
  report.check('Costing: technical view is read-only (no edit buttons or editable lengths)', editBtns.length === 0 && editInputs.length === 0, editBtns.map((b) => s.text(b) || b.getAttribute('aria-label')).join('|') + ` / editable lengths ${editInputs.length}`);
  report.check('Costing: no Reply to Sales on a released quotation (it is not a question)', !s.findClickable('Reply to Sales'));
  ctx.state.costingTechView = page.slice(0, 300);

  // Answer the Sales question.
  const qTr = s.all('tbody tr', boxTable(s, 'costing')).find((tr) => s.has(q.qe.number, tr));
  await s.click(s.findClickable(q.qe.number, { root: qTr }) || qTr, { settle: 1200 });
  const qEl = await s.waitFor(() => { const e = s.document.querySelector('[data-testid="costing-question"]'); return e && /Question from Sales/.test(s.text(e)) ? e : null; }, { what: 'Sales question', timeout: 15000 }).catch(() => null);
  report.check('Costing: the Sales question shows on top of the technical view', Boolean(qEl) && /copper surcharge/.test(s.text(qEl)) && s.has(q.qe.number, s.document.querySelector('[data-testid="costing-technical-view"]')), qEl ? s.text(qEl) : s.text(s.document.querySelector('main')).slice(0, 400));
  const reply = await s.waitClickable('Reply to Sales');
  await s.click(reply, { settle: 300 });
  const dlg = await s.waitFor(() => lastDialog(s), { what: 'reply dialog' });
  report.check('Costing: Reply to Sales needs a comment', dlg.querySelector('[data-testid="flow-action-confirm"]').disabled);
  await s.type(dlg.querySelector('textarea'), 'Copper surcharge is 4.2 USD/kg for March deliveries.');
  await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1200 });
  await s.waitFor(() => !s.document.contains(dlg), { what: 'reply done' }).catch(() => {});
  const after = s.all('[role="status"]').map((e) => s.text(e)).join(' ');
  report.check('Costing: reply sent back to Sales', /Sales/.test(after), after);
}

export async function planningView(ctx, report) {
  const q = ctx.state.q;
  const s = await loginAs('planning.flow.1');
  ctx.sessions.push(s);
  report.note(`Planning lands on ${s.path()}`);
  const panel = await s.openNotifications();
  const nt = s.text(panel);
  report.check('Planning: told of the Release by an in-app notification', nt.includes(q.qa.number), nt.slice(0, 400));
  if (nt.includes(q.qa.number)) {
    await s.clickNotification(q.qa.number);
    await s.settle(1200);
    report.check('Planning: the notification opens the exact released quotation (link carries its id)', s.path().includes(q.qa.id) && s.has(q.qa.number, s.document.querySelector('main')), s.path());
    report.note(`Planning screen: ${s.text(s.document.querySelector('main')).slice(0, 700)}`);
    report.check('Planning: release notice gives drums and containers', /drum/i.test(nt), nt.slice(0, 300));
  }
  const box = s.document.querySelector('[data-testid="dept-box-planning"]');
  report.check('Planning: Planning list shows the released quotation', box && s.has(q.qa.number, box), box ? s.text(box).slice(0, 300) : 'no planning box');
  const acting = s.all('button', box || s.document).filter((b) => /Release|Reply|Take|Assign/.test(s.text(b)));
  report.check('Planning: read only (no decision buttons)', acting.length === 0, acting.map((b) => s.text(b)).join('|'));
}

/** Opens qa (released, at Costing) in the Costing box as costing.flow.1 and returns the session and the preview panel. */
async function openPreview(ctx, q) {
  const s = await loginAs('costing.flow.1');
  ctx.sessions.push(s);
  const box = await s.waitFor(() => s.document.querySelector('[data-testid="dept-box-costing"]'), { what: 'costing box' });
  await costingScope(s, 'All');
  const tr = await s.waitFor(() => s.all('tbody tr', box).find((r) => s.has(q.number, r)), { what: `costing row ${q.number}`, timeout: 15000 }).catch(() => null);
  if (tr) await s.click(s.findClickable(q.number, { root: tr }) || tr, { settle: 1200 });
  const panel = await s.waitFor(() => s.document.querySelector('[data-testid="cost-preview"]'), { what: 'cost preview', timeout: 15000 }).catch(() => null);
  return { s, panel };
}

/** Presses Calculate (or waits for the rerun after a save) and returns once the preview shows a result. */
async function previewDone(s, since) {
  await s.waitFor(
    () => s.requests.slice(since).some((r) => r.method === 'GET' && /\/cost-preview$/.test(r.url) && r.status > 0) &&
      (s.document.querySelector('[data-testid="cost-preview-table"]') || s.document.querySelector('[data-testid="cost-preview-error"]') || s.document.querySelector('[data-testid="cost-preview-missing"]')),
    { what: 'cost preview result', timeout: 30000 }
  ).catch(() => {});
  await s.settle(400);
}

/**
 * Read only, for diagnosis (P3): each cable of the quotation as the cost preview sees it, its material number, how
 * many BOM lines the engine costed and what stops Costing done on it. A GET of the same preview the panel shows; it
 * saves nothing and checks nothing.
 */
async function previewLinesNote(s, q) {
  try {
    const token = s.window.localStorage.getItem('jwt_access_token');
    const res = await s.window.fetch(`/api/quotation-flow/quotations/${encodeURIComponent(q.id)}/cost-preview`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) return `cost preview GET ${res.status}`;
    const p = await res.json();
    const lines = (p.lines || []).map((l) => `line ${l.lineNumber} ${l.materialNumber ?? '(no cable)'}: ${(l.bom || []).length} BOM lines${l.blocker ? `, stopped by: ${l.blocker}` : ''}`);
    return [...lines, p.quotationBlocker ? `quotation: ${p.quotationBlocker}` : ''].filter(Boolean).join(' | ') || '(no lines)';
  } catch (e) {
    return `cost preview not read: ${e instanceof Error ? e.message : e}`;
  }
}

/** R4 and R13-14.4: Costing opens the quotation already calculated; Calculate works it out again, nothing saved. */
export async function costingPreview(ctx, report) {
  const q = ctx.state.q.qa;
  const { s, panel } = await openPreview(ctx, q);
  report.check('R4: the Costing box shows the cost preview above Costing done', Boolean(panel) && Boolean(s.document.querySelector('[data-testid="costing-done-bar"]')), panel ? s.text(panel).slice(0, 200) : 'no preview panel');
  if (!panel) return;
  await previewDone(s, 0);
  report.check('R13-14.4: the quotation opens already calculated, with no press', Boolean(s.document.querySelector('[data-testid="cost-preview-table"]')), s.text(panel).slice(0, 200));
  report.check('R13-14.4: both metals are on top, with a figure or the words that there is none', ['Copper', 'Aluminium'].every((m) => /USD per tonne|No published price|Cannot convert/.test(s.text(s.document.querySelector(`[data-testid="cost-preview-metal-${m}"]`) || panel))), '');
  report.check('R13-14.4: a BOM shows the price and state of its materials', Boolean(s.document.querySelector('[data-testid^="cost-preview-price-state-"]')), await previewLinesNote(s, q));
  const n1 = s.requests.length;
  await s.click(s.document.querySelector('[data-testid="cost-preview-run"]'), { settle: 300 });
  await previewDone(s, n1);
  const posts = s.requests.slice(n1).filter((r) => r.method !== 'GET');
  const table = s.document.querySelector('[data-testid="cost-preview-table"]');
  const missing = s.document.querySelector('[data-testid="cost-preview-missing"]');
  const error = s.document.querySelector('[data-testid="cost-preview-error"]');
  report.check('R4: Calculate shows each cable and the total, or what stops Costing done', Boolean(table || missing) && !error, error ? s.text(error) : s.text(panel).slice(0, 400));
  if (table) report.check('R4: the preview lists the quotation total and the rates used', Boolean(s.document.querySelector('[data-testid="cost-preview-total"]')) && Boolean(s.document.querySelector('[data-testid="cost-preview-rates"]')), '');
  report.check('R4: Calculate saves nothing (no write request)', posts.length === 0, posts.map((r) => `${r.method} ${r.url} ${r.status}`).join(', '));
  const note = s.document.querySelector('[data-testid="costing-done-note"]');
  report.note(`R4 Costing done note: ${note ? s.text(note) : '(none)'}`);
  report.note(`R4 cables of ${q.number}: ${await previewLinesNote(s, q)}`);
}

/**
 * C1 (OneFlow alignment): in the cost preview, per BOM line the scrap rule list and the "Scrap from drums" tick
 * (off, with the reason, until a drum has a standard production length), and per drum row the standard production
 * length with Save. Puts everything back as it was at the end (the rule it had, no standard length when it had none).
 */
export async function costingScrap(ctx, report) {
  const q = ctx.state.q.qa;
  const { s, panel } = await openPreview(ctx, q);
  if (!panel) return report.check('C1: cost preview opens', false, 'no preview panel');
  let n1 = s.requests.length;
  await s.click(s.document.querySelector('[data-testid="cost-preview-run"]'), { settle: 300 });
  await previewDone(s, n1);
  const toggle = s.document.querySelector('[data-testid^="cost-preview-bom-toggle-"]');
  report.check('C1: a costed cable offers its BOM', Boolean(toggle), s.text(panel).slice(0, 300));
  if (!toggle) return report.note(`C1 cables of ${q.number}: ${await previewLinesNote(s, q)}`);
  const lineNo = toggle.getAttribute('data-testid').replace('cost-preview-bom-toggle-', '');
  if (!s.document.querySelector(`[data-testid="cost-preview-bom-${lineNo}"]`)) await s.click(toggle, { settle: 400 });
  const bom = await s.waitFor(() => s.document.querySelector(`[data-testid="cost-preview-bom-${lineNo}"]`), { what: 'BOM and scrap', timeout: 10000 }).catch(() => null);
  report.check(`C1: line ${lineNo} shows its BOM lines with a scrap rule list and a "Scrap from drums" tick`, Boolean(bom) && Boolean(bom.querySelector('select[aria-label^="Scrap rule for "]')) && Boolean(bom.querySelector('input[type="checkbox"][aria-label^="Scrap from drums for "]')), bom ? s.text(bom).slice(0, 300) : 'no BOM');
  if (!bom) return;
  const rule = bom.querySelector('select[aria-label^="Scrap rule for "]');
  const material = rule.getAttribute('aria-label').replace('Scrap rule for ', '');
  const tickOf = () => s.document.querySelector(`input[type="checkbox"][aria-label="Scrap from drums for ${material}"]`);
  const lengthInput = () => s.document.querySelector(`[data-testid="cost-preview-drums-${lineNo}"] input[aria-label^="Standard production length for drum"]`);

  // The drum tick before any standard production length: off, with the reason next to it.
  const tick = tickOf();
  const why = tick && tick.getAttribute('aria-describedby') ? s.document.getElementById(tick.getAttribute('aria-describedby')) : null;
  const hadLength = Boolean(lengthInput() && lengthInput().value.trim());
  if (!hadLength) {
    report.check('C1: "Scrap from drums" is off before a drum has a standard production length, and says why', tick && tick.disabled && why && /Enter a standard production length on a drum below first/.test(s.text(why)), tick ? `disabled=${tick.disabled} :: ${why ? s.text(why) : 'no reason'}` : 'no tick');
  } else report.note('C1: a standard production length was already set on this line; the "off" check is skipped');

  // A scrap rule from the list: saved by the server, the preview runs again, the line says "(set by Costing)".
  // The rule as it was, put back at the end. Another rule when there is one, else "No scrap rule" (value ''), as long
  // as it differs from the current choice; with no other choice the save check is skipped with a note.
  const originalRule = rule.value;
  const options = Array.from(rule.options).map((o) => o.value).filter((v) => !/^__/.test(v) && v !== originalRule);
  const pick = options.find((v) => v) ?? options.find((v) => v === '');
  if (pick === undefined) {
    report.note(`C1: ${material} has no other scrap rule to choose (current "${originalRule || 'none'}"); the save check is skipped`);
  } else {
    n1 = s.requests.length;
    await s.select(rule, pick);
    await previewDone(s, n1);
    const put = s.requests.slice(n1).find((r) => r.method === 'PUT' && /\/bom-scrap$/.test(r.url));
    const row = s.document.querySelector(`[data-testid="cost-preview-bom-row-${material}"]`);
    report.check(`C1: choosing scrap rule "${pick || 'No scrap rule'}" for ${material} is saved and the preview runs again`, put && put.status < 300 && row && /set by Costing/.test(s.text(row)), `${put ? put.status : 'no PUT'} :: ${row ? s.text(row).slice(0, 200) : ''}`);
  }

  // A drum's standard production length: Save, then the drum tick is on offer.
  const input = lengthInput();
  report.check(`C1: line ${lineNo} lists its drums with a standard production length box and Save`, Boolean(input), s.text(bom).slice(-300));
  if (input) {
    const drumLength = Number(/\(([\d.]+) m\)/.exec(input.getAttribute('aria-label'))?.[1] || 0);
    const standard = String(Math.round(drumLength + 100));
    await s.type(input, standard);
    const save = s.findClickable('Save', { root: input.parentElement, exact: true });
    n1 = s.requests.length;
    await s.click(save, { settle: 300 });
    await previewDone(s, n1);
    const putLen = s.requests.slice(n1).find((r) => r.method === 'PUT' && /\/drum-standard-length$/.test(r.url));
    const after = tickOf();
    report.check(`C1: Save of a ${standard} m standard production length is kept and "Scrap from drums" can now be ticked`, putLen && putLen.status < 300 && lengthInput()?.value === standard && after && !after.disabled, `${putLen ? putLen.status : 'no PUT'} :: value ${lengthInput()?.value} :: tick disabled=${after ? after.disabled : 'none'}`);
    // Put it back: no standard production length.
    if (!hadLength) {
      await s.type(lengthInput(), '');
      n1 = s.requests.length;
      await s.click(s.findClickable('Save', { root: lengthInput().parentElement, exact: true }), { settle: 300 });
      await previewDone(s, n1);
    }
  }
  // Put the rule back as it was before this step.
  const ruleNow = s.document.querySelector(`select[aria-label="Scrap rule for ${material}"]`);
  if (ruleNow && ruleNow.value !== originalRule && Array.from(ruleNow.options).some((o) => o.value === originalRule)) {
    n1 = s.requests.length;
    await s.select(ruleNow, originalRule);
    await previewDone(s, n1);
    report.check(`C1: the scrap rule for ${material} is put back as it was`, s.document.querySelector(`select[aria-label="Scrap rule for ${material}"]`)?.value === originalRule, originalRule || 'none');
  }
}
