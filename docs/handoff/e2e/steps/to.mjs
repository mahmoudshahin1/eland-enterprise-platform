// Technical Office engineer: box tabs, filters, counters, Take, then the quotation page.
import { loginAs } from '../harness.mjs';

export function boxRows(s) {
  const table = s.document.querySelector('[data-testid^="to-"][data-testid$="-table"]');
  if (!table) return [];
  return s.all('tbody tr', table).map((tr) => s.text(tr)).filter((t) => /(QUO|INQ)\d/.test(t));
}

/** The engineer box: the Quotation box tab of the Technical Office page, with its six cards. */
export async function openBox(s) {
  if (!/\/technical-office\/?$/.test(s.window.location.pathname)) await s.click('Technical Office', { within: 'aside, nav' });
  const qb = await s.waitFor(() => s.findClickable('Quotation box', { exact: true }), { what: 'Quotation box tab' });
  if (qb.getAttribute('aria-selected') !== 'true') await s.click(qb);
  await s.waitFor(() => s.document.querySelector('[data-testid="to-box-counters"]') && /\d/.test(cardText(s, 'In the box')), { what: 'box counters' });
  await s.waitFor(() => s.document.querySelector('[data-testid^="to-"][data-testid$="-table"]'), { what: 'box table' });
  await s.settle(400);
}

export function cardEl(s, label) {
  const box = s.document.querySelector('[data-testid="to-box-counters"]');
  return box ? Array.from(box.children).find((c) => s.text(c).startsWith(label)) : null;
}
export function cardText(s, label) {
  const c = cardEl(s, label);
  return c ? s.text(c) : '';
}
/** The number on a card (its value element, the one after the title). */
export function cardCount(s, label) {
  const c = cardEl(s, label);
  const v = c && c.children[1];
  const t = v ? s.text(v) : '';
  return /^\d+$/.test(t) ? Number(t) : null;
}
/** Cards are the filter: press a card's Show and wait for its list. */
export async function pickCard(s, label) {
  const c = cardEl(s, label);
  if (!c) throw new Error(`[${s.name}] no card ${label}`);
  await s.click(s.findClickable('Show', { root: c, exact: true }), { settle: 500 });
  await s.waitFor(() => s.text(s.document.querySelector('[data-testid="to-box-title"]') || s.document.body).length > 0, { what: 'list title' });
  await s.waitFor(() => !s.has('Loading', s.document.querySelector('[data-testid^="to-"][data-testid$="-table"]')), { timeout: 8000 }).catch(() => {});
  await s.settle(300);
}
function filtersForm(s) { return s.document.querySelector('[data-testid="to-filters"]'); }
async function moreFilters(s) {
  if (!s.document.querySelector('[data-testid="to-more-filters"]')) await s.click(s.findClickable(/^More filters/, { root: filtersForm(s) }), { settle: 200 });
  return s.document.querySelector('[data-testid="to-more-filters"]');
}
async function searchBox(s, text) {
  await s.type(s.input('Number, customer, project, reference', 'input', filtersForm(s)), text);
  await s.click(s.findClickable('Search', { root: filtersForm(s), exact: true }), { settle: 400 });
}
async function clearFilters(s) {
  const c = s.findClickable('Clear', { root: filtersForm(s), exact: true });
  if (c) await s.click(c, { settle: 400 });
}

export async function toBox(ctx, report) {
  const q = ctx.state.q;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  // R5 review: the engineer lands on the quotation box again (WP-A); Home in the menu shows the box's cards too.
  report.check('TO engineer lands on the quotation box', /\/internal\/technical-office\?tab=quotations/.test(s.path()) && s.has('Quotation box'), s.path());
  await openBox(s);
  const boxInBox = cardCount(s, 'In the box');
  await s.click('Home', { within: 'aside, nav', exact: true });
  await s.waitFor(() => s.document.querySelector('[data-testid="home-engineer"] [data-testid="to-box-counters"]') && /\d/.test(cardText(s, 'In the box')), { what: 'engineer home', timeout: 20000 }).catch(() => {});
  report.check('TO engineer: Home shows the box cards with the same "In the box"', s.path() === '/internal' && cardCount(s, 'In the box') === boxInBox, `${s.path()} home=${cardCount(s, 'In the box')} box=${boxInBox}`);
  await openBox(s);
  const inBox = cardText(s, 'In the box');
  report.check('TO box: "In the box" card counts the 4 sent quotations and the urgent one', cardCount(s, 'In the box') === 4 && /1 urgent/.test(inBox), inBox);
  const cardsSeen = ['In the box', 'My work', 'On hold', 'Mine close to the limit', 'Late (over', 'Done today (mine)'].filter((l) => cardEl(s, l));
  report.check('TO box: six cards (In the box, My work, On hold, close to the limit, Late, Done today)', cardsSeen.length === 6, cardsSeen.join(' | '));
  ctx.state.doneTodayBefore = cardCount(s, 'Done today (mine)');
  let rows = boxRows(s);
  report.check('TO box: urgent quotation listed first', rows[0] && rows[0].includes(q.qd.number) && rows[0].includes('Urgent'), rows[0]);
  report.check('TO box: all 4 quotations listed with Take buttons', [q.qa, q.qb, q.qc, q.qd].every((x) => rows.some((r) => r.includes(x.number))) && s.all('button[aria-label^="Take "]').length >= 4, rows.length);

  // Sales attachment: paperclip on qa and the Has attachments filter.
  const clip = s.all('[title$="attached"]').map((e) => [e.getAttribute('title'), s.text(e.closest('tr'))]).find(([, t]) => t.includes(q.qa.number));
  report.check('TO box: paperclip count on the quotation with a Sales file', Boolean(clip) && /^1 file attached/.test(clip[0]), clip && clip[0]);
  let more = await moreFilters(s);
  const hasAtt = s.all('label', more).find((l) => /Has attachments/.test(s.text(l)));
  if (hasAtt) {
    await s.click(hasAtt.querySelector('input'), { settle: 300 });
    await s.waitFor(() => boxRows(s).length === 1, { what: 'has attachments', timeout: 8000 }).then(
      () => report.check('TO box: Has attachments filter shows only the quotation with files', boxRows(s)[0].includes(q.qa.number), boxRows(s)[0]),
      () => report.check('TO box: Has attachments filter shows only the quotation with files', false, boxRows(s).join(' || ').slice(0, 300))
    );
    await s.click(hasAtt.querySelector('input'), { settle: 300 });
    await s.waitFor(() => boxRows(s).length === 4, { what: 'cleared attachments', timeout: 8000 }).catch(() => {});
  } else report.check('TO box: Has attachments filter present', false, s.text(more));
  // Region filter
  more = await moreFilters(s);
  await s.select(s.input('Region', 'select', more), 'Export Europe');
  await s.waitFor(() => boxRows(s).length === 1 && boxRows(s)[0].includes(q.qb.number), { what: 'region filter Europe' }).then(
    () => report.check('TO box: region filter Export Europe shows only the Europe quotation', true),
    () => report.check('TO box: region filter Export Europe shows only the Europe quotation', false, boxRows(s).join(' || ').slice(0, 300))
  );
  await clearFilters(s);
  await s.waitFor(() => boxRows(s).length === 4, { what: 'cleared' }).catch(() => {});
  report.check('TO box: Clear brings the 4 quotations back', boxRows(s).length === 4, boxRows(s).length);
  // Priority filter
  more = await moreFilters(s);
  await s.select(s.input('Priority', 'select', more), 'Urgent');
  await s.waitFor(() => boxRows(s).length === 1, { what: 'priority filter' }).then(
    () => report.check('TO box: priority filter Urgent', boxRows(s)[0].includes(q.qd.number), boxRows(s)[0]),
    () => report.check('TO box: priority filter Urgent', false, boxRows(s).join(' || ').slice(0, 300))
  );
  await clearFilters(s);
  // Search box (submit)
  await searchBox(s, q.qc.number);
  await s.waitFor(() => boxRows(s).length === 1, { what: 'search' }).then(
    () => report.check('TO box: search by number', boxRows(s)[0].includes(q.qc.number)),
    () => report.check('TO box: search by number', false, boxRows(s).join(' || ').slice(0, 300))
  );
  await clearFilters(s);
  // Ref No is the quotation number (plan, screen 3); the customer's PO is found by the general search.
  more = await moreFilters(s);
  await s.type(s.input('Ref No', 'input', more), q.qa.number);
  await s.click(s.findClickable('Apply', { root: more, exact: true }), { settle: 400 });
  await s.waitFor(() => boxRows(s).length === 1 && boxRows(s)[0].includes(q.qa.number), { what: 'ref no' }).then(
    () => report.check('TO box: Ref No filter', true),
    () => report.check('TO box: Ref No filter', false, boxRows(s).join(' || ').slice(0, 300))
  );
  await clearFilters(s);
  await searchBox(s, `PO-qb-${ctx.stamp}`);
  await s.waitFor(() => boxRows(s).length === 1 && boxRows(s)[0].includes(q.qb.number), { what: 'search PO' }).then(
    () => report.check('TO box: search finds a quotation by the customer PO reference', true),
    () => report.check('TO box: search finds a quotation by the customer PO reference', false, boxRows(s).join(' || ').slice(0, 300))
  );
  await clearFilters(s);
  await s.waitFor(() => boxRows(s).length === 4, { what: 'all back' }).catch(() => {});

  // Workflow from the row: where it came from, who has it now, the route.
  const wfRow = s.all('tbody tr').find((tr) => s.has(q.qa.number, tr));
  const wfBtn = wfRow && wfRow.querySelector('[data-testid="workflow-button"]');
  if (wfBtn) {
    await s.click(wfBtn, { settle: 300 });
    const panel = await s.waitFor(() => s.document.querySelector('[data-testid="workflow-panel"]'), { what: 'workflow panel', timeout: 10000 }).catch(() => null);
    const origin = panel ? s.text(panel.querySelector('[data-testid="workflow-origin"]')) : '';
    const now = panel ? s.text(panel.querySelector('[data-testid="workflow-now"]')) : '';
    const route = panel ? s.all('[data-testid="workflow-route"] li', panel).map((li) => s.text(li)) : [];
    report.check('Workflow button (TO box row): opens and lists the path (came from Sales, now in the Technical Office box)', Boolean(panel) && /Sales/.test(origin) && /Technical Office/.test(now) && route.length >= 2 && s.all('[data-testid="flow-tracker-step"]', panel).length >= 2, `origin="${origin}" now="${now}" route=${route.join(' > ')}`);
    const dlg = panel && panel.closest('[role="dialog"]');
    if (dlg) await s.click(s.findClickable('Close', { root: dlg.parentElement || dlg }), { settle: 300 });
  } else report.check('Workflow button on the TO box row', false, wfRow ? s.text(wfRow) : 'row not found');

  // Cards are the filter: My work, On hold and Done today are empty before Take.
  for (const label of ['My work', 'On hold', 'Done today (mine)']) {
    await pickCard(s, label);
    const n = boxRows(s).length;
    report.check(`TO box: card ${label} lists nothing before Take`, n === 0, `${n} rows; title=${s.text(s.document.querySelector('[data-testid="to-box-title"]'))}`);
  }
  await pickCard(s, 'In the box');
  report.check('TO box: card In the box lists the 4 quotations', boxRows(s).length === 4, boxRows(s).length);

  // Take qa from the row.
  const takeBtn = s.document.querySelector(`button[aria-label="Take ${q.qa.number} V1"]`);
  if (takeBtn && !takeBtn.disabled) await s.click(takeBtn, { settle: 600 });
  await s.waitFor(() => cardCount(s, 'My work') === 1, { what: 'my work 1' }).then(
    () => report.check('TO box: Take moves the quotation to My work (card 1)', true, cardText(s, 'My work')),
    () => report.check('TO box: Take moves the quotation to My work (card 1)', false, cardText(s, 'My work') + ' / ' + s.all('[role="status"],[role="alert"]').map((e) => s.text(e)).join(' '))
  );
  report.check('TO box: In the box card drops to 3 after Take', cardCount(s, 'In the box') === 3, cardText(s, 'In the box'));
  await pickCard(s, 'My work');
  const qaRow = boxRows(s).find((r) => r.includes(q.qa.number)) || '';
  report.check('TO box: My work card lists the taken quotation, held by the engineer, in progress', qaRow.includes('Eslam Farouk') && /In progress|Working/i.test(qaRow), qaRow);
}

export function gridRows(s) {
  return s.all('[data-testid="techquote-cable-row"]');
}
function dialog(s) {
  const ds = s.all('[role="dialog"]');
  return ds[ds.length - 1] || null;
}
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

/** Open a quotation from the engineer box: look for its row in each card, then press Open. */
export async function openQuotation(s, q, cards = ['My work', 'In the box', 'On hold', 'Done today (mine)']) {
  await openBox(s);
  let open = null;
  for (const c of cards) {
    await pickCard(s, c);
    open = await s.waitFor(() => s.document.querySelector(`button[aria-label^="Open ${q.number} V"]`), { what: `Open ${q.number} in ${c}`, timeout: 3000 }).catch(() => null);
    if (open) break;
  }
  if (!open) throw new Error(`[${s.name}] ${q.number} is in none of the cards ${cards.join(', ')}`);
  await s.click(open, { settle: 600 });
  await waitTechPage(s, q);
}
export async function waitTechPage(s, q) {
  await s.waitFor(() => s.document.querySelector('[data-testid="techquote-decisions"]') && s.document.querySelector('[data-testid="techquote-header"]') && s.has(q.number, s.document.querySelector('main') || s.document.body), { timeout: 20000, what: `TO page of ${q.number}` });
  await s.waitFor(() => gridRows(s).length > 0 || s.document.querySelector('[data-testid="techquote-no-cables"]'), { what: 'grid' });
  await s.settle(300);
}
export function tab(s, label) {
  return s.all('[role="tab"]').find((t) => s.text(t).startsWith(label));
}
/** Blur a field the way leaving it does (React onBlur listens to focusout). */
export async function blur(s, el) {
  el.dispatchEvent(new s.window.FocusEvent('focusout', { bubbles: true }));
  el.dispatchEvent(new s.window.FocusEvent('blur'));
  await s.settle(200);
}
/** R13-6: the inline cutting row of the cable at grid position lineIdx, or null while that cable's row is closed. */
export function cuttingRowOf(s, lineIdx) {
  const id = s.all('[data-testid="techquote-cable-row"]')[lineIdx]?.getAttribute('data-line-id');
  return id ? s.document.querySelector(`[data-testid="techquote-cutting-row"][data-line-id="${id}"]`) : null;
}
function summaryValue(s, root, label) {
  const strip = root.querySelector('[data-testid="drum-schedule-summary-strip"]');
  if (!strip) return '';
  const card = Array.from(strip.children).find((c) => s.text(c).toUpperCase().startsWith(label.toUpperCase()));
  return card ? s.text(card).slice(label.length).trim() : '';
}
/**
 * Cutting & Drums (R13-6, inline row): open the cable's row (the first cable's is open by default), set the length, choose
 * drums automatically, Save, and wait for the row to say Saved. The row stays open after Save; `closed` is kept as an alias of
 * `saved` for the steps that asked whether the save went through.
 */
export async function cutLine(s, report, lineIdx, length, tag) {
  let row = cuttingRowOf(s, lineIdx);
  if (!row) {
    await s.click(s.all('[data-testid="techquote-open-cutting"]')[lineIdx], { settle: 500 });
    row = await s.waitFor(() => cuttingRowOf(s, lineIdx), { what: 'cutting row' });
  }
  const req = row.querySelector('[data-testid="techquote-cutting-required"]');
  if (length != null) {
    await s.type(req, String(length));
    await blur(s, req);
  }
  row = cuttingRowOf(s, lineIdx) || row;
  await s.click(row.querySelector('[data-testid="techquote-suggest"]'), { settle: 800 });
  const drums = await s.waitFor(() => { const v = summaryValue(s, cuttingRowOf(s, lineIdx) || row, 'Total Drums'); return /^\d+$/.test(v) && Number(v) > 0 ? v : null; }, { what: 'drums chosen', timeout: 20000 }).catch(() => null);
  if (report) report.check(`${tag}: Choose drums automatically fills drum lines`, Boolean(drums), s.text(cuttingRowOf(s, lineIdx) || row).slice(0, 500));
  const before = s.text(cuttingRowOf(s, lineIdx) || row).slice(0, 600);
  await s.click((cuttingRowOf(s, lineIdx) || row).querySelector('[data-testid="techquote-save-cutting"]'), { settle: 800 });
  // A length mismatch asks how to settle it: distribute the rest (the default choice) and save.
  const notice = await s.waitFor(() => s.document.querySelector('[data-testid="drum-mismatch"]'), { timeout: 1500 }).catch(() => null);
  if (notice) {
    s.log('[cutting] mismatch dialog', s.text(notice).slice(0, 300));
    const go = s.all('button', notice).find((b) => /fix it and save/i.test(s.text(b)));
    if (go) await s.click(go, { settle: 800 });
  }
  const saved = await s.waitFor(() => (cuttingRowOf(s, lineIdx) || row).querySelector('[data-testid="techquote-cutting-saved"]'), { what: 'the row to say Saved', timeout: 15000 }).then(() => true).catch(() => false);
  const after = cuttingRowOf(s, lineIdx);
  return { drums: drums ? Number(drums) : 0, saved, closed: saved, before, dialogText: after ? s.text(after).slice(0, 500) : 'row closed' };
}

export async function toPage(ctx, report) {
  const q = ctx.state.q.qa;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openQuotation(s, q);
  const main = () => s.document.querySelector('main') || s.document.body;
  // Page header (number, version, customer, project, status) and the key-facts card under it.
  const full = s.text(main());
  const head = full.slice(0, full.indexOf('Cables (') > 0 ? full.indexOf('Cables (') : 1500);
  report.check('TO page: header shows number, version, customer, project, region, engineer, days', head.includes(q.number) && /V1/.test(head) && head.includes('Energya Standard Test Customer') && head.includes(`E2E QA ${ctx.stamp}`) && head.includes('Local') && head.includes('Eslam Farouk') && /Technical Office round/.test(head), head.slice(0, 400));
  const strip = s.text(s.document.querySelector('[data-testid="techquote-stage-strip"]') || s.document.createElement('i'));
  report.check('TO page: stage strip Sales · Technical Office · Costing · Sales', /Sales.*Technical Office.*Costing.*Sales/.test(strip), strip);
  const attCount = s.text(s.document.querySelector('[data-testid="techquote-attachment-count"]') || s.document.createElement('i')) || (/\d+ attachments?/.exec(head) || [''])[0];
  report.check('TO page: header counts the Sales file (1 attachment before any TDS)', /(^|\D)1 attachment(?!s)/.test(attCount), attCount);
  report.check('TO page: header has the Workflow button', Boolean(s.document.querySelector('[data-testid="techquote-header"] [data-testid="workflow-button"]') || s.findClickable('Workflow', { exact: true })));
  const tabs = s.all('[role="tab"]').map((t) => s.text(t));
  report.check('TO page: tabs Cables, Attachments, Quotation chat, Tracker, Activity (no prices)', ['Cables', 'Attachments', 'Quotation chat', 'Tracker', 'Activity'].every((x) => tabs.some((t) => t.startsWith(x))) && !tabs.some((t) => /price|cost|commercial/i.test(t)), tabs.join(' | '));
  report.check('TO page: no price columns in the cable grid', !s.all('[data-testid="techquote-cable-grid"] th').some((th) => /price|value|cost/i.test(s.text(th))), s.all('[data-testid="techquote-cable-grid"] th').map((t) => s.text(t)).join('|'));
  const req = s.all('input[aria-label^="Required length (m) of line"]').map((e) => e.value);
  report.check('TO page: required length of each line comes from the Sales lines (2000 m, 3000 m)', req.join(',') === '2000,3000', JSON.stringify(req));
  ctx.state.requiredLengths = req;

  // Tabs
  for (const t of ['Attachments', 'Quotation chat', 'Tracker', 'Activity']) {
    await s.click(tab(s, t), { settle: 500 });
    await s.settle(500);
    if (t === 'Attachments') {
      const sf = await s.waitFor(() => s.document.querySelector('[data-testid="techquote-sales-files"]'), { timeout: 8000 }).catch(() => null);
      report.check('TO page: Attachments tab lists the Sales file under Files from Sales', sf && s.has('customer-drawing.pdf', sf), sf ? s.text(sf) : 'none');
    }
  }
  // Quotation chat: post a message.
  await s.click(tab(s, 'Quotation chat'), { settle: 500 });
  const chat = await s.waitFor(() => s.document.querySelector('[data-testid="techquote-chat"]'), { timeout: 8000 }).catch(() => null);
  const chatBox = chat && chat.querySelector('textarea');
  if (chatBox) {
    await s.type(chatBox, `E2E question to Sales: confirm the armour for line 2 (${ctx.stamp})`);
    await s.click(chat.querySelector('[data-testid="techquote-chat-send"]') || s.findClickable(/^Send|Post/, { root: chat }), { settle: 800 });
    await s.waitForText(`confirm the armour for line 2 (${ctx.stamp})`, { root: chat }).then(
      () => report.check('TO page: Quotation chat posts a message', true),
      () => report.check('TO page: Quotation chat posts a message', false, s.text(chat).slice(-400))
    );
  } else report.check('TO page: Quotation chat has a message box', false, s.text(main()).slice(-400));
  await s.click(tab(s, 'Tracker'), { settle: 600 });
  const tracker = s.text(s.document.querySelector('[data-testid="flow-tracker"]') || main());
  report.check('TO page: Tracker shows Created, sent to TO and taken steps', /Created/.test(tracker) && /Technical Office/.test(tracker) && /(Taken|took)/i.test(tracker), tracker.slice(0, 600));
  await s.click(tab(s, 'Cables'), { settle: 500 });

  // Add cable: search the Cable Master and add a line.
  const before = gridRows(s).length;
  await s.click(s.document.querySelector('[data-testid="techquote-open-add-cable"]'), { settle: 300 });
  const add = await s.waitFor(() => s.document.querySelector('[data-testid="techquote-add-cable"]'), { what: 'add cable panel' });
  const addTabs = s.all('[role="tab"]', add).map((t) => s.text(t));
  report.check('Add cable: offers All cables (search), Specs & Rematch and Upload files', ['All cables', 'Specs & Rematch', 'Upload files'].every((x) => addTabs.includes(x)), addTabs.join(' | '));
  await s.type(add.querySelector('input[aria-label="Filter cables"]'), 'H07RN');
  const hit = await s.waitFor(() => { const rows = s.all('[data-testid="cable-master-row"]', add); return rows.length === 1 && s.has('E2E-H07RNF-3X2.5', rows[0]) ? rows[0] : null; }, { what: 'search H07RN', timeout: 15000 }).catch(() => null);
  report.check('Add cable: search narrows the Cable Master to the matching cable', Boolean(hit), s.all('[data-testid="cable-master-row"]', add).map((r) => s.text(r).slice(0, 40)).join(' | '));
  if (hit) {
    await s.click(s.findClickable('Choose', { root: hit, exact: true }), { settle: 300 });
    await s.type(add.querySelector('input[aria-label="Required length"]'), '750');
    await s.click(await s.waitFor(() => add.querySelector('[data-testid="techquote-add-cable-confirm"]'), { what: 'add confirm' }), { settle: 800 });
    await s.waitFor(() => gridRows(s).length === before + 1, { what: 'line added' }).then(
      () => report.check('TO page: Add cable from Cable Master adds a line', s.text(gridRows(s)[before]).includes('E2E-H07RNF-3X2.5') && s.all('input[aria-label^="Required length (m) of line"]')[before]?.value === '750', `${before} -> ${gridRows(s).length}: ${s.text(gridRows(s)[before]).slice(0, 120)}`),
      () => report.check('TO page: Add cable from Cable Master adds a line', false, s.text(add).slice(0, 400))
    );
  }
  // Specs & Rematch tab renders its parameter form.
  await s.click(s.all('[role="tab"]', add).find((t) => s.text(t) === 'Specs & Rematch'), { settle: 400 });
  report.check('Add cable: Specs & Rematch tab shows the specs form', Boolean(s.document.querySelector('[data-testid="techquote-custom-cable"]')), '');
  const closeAdd = s.findClickable('Close', { root: add, exact: true });
  if (closeAdd) await s.click(closeAdd, { settle: 300 });

  // Cutting & Drums on line 1: the inline row (open by default), length 2100, automatic drums, Save.
  const dlg = await s.waitFor(() => cuttingRowOf(s, 0), { what: 'cutting row of line 1 (open by default)' });
  const reqIn = dlg.querySelector('[data-testid="techquote-cutting-required"]');
  report.check('Cutting row: line 1\'s row is open by default, with the line\'s required length (2000 m)', reqIn && reqIn.value === '2000', reqIn && reqIn.value);
  report.check('Cutting row: Eland drum panel with its summary strip', Boolean(dlg.querySelector('[data-testid="drum-schedule-summary-strip"]')) && /Cutting Length and Drum Selection/.test(s.text(dlg)), s.text(dlg).slice(0, 200));
  report.check('Cutting row: there is no popup any more', !s.document.querySelector('[data-testid="techquote-cutting-dialog"]'), '');
  const cut = await cutLine(s, report, 0, 2100, 'Cutting row');
  report.check('Cutting row: Save keeps the row open and it says Saved', cut.saved && Boolean(cuttingRowOf(s, 0)), cut.dialogText);
  await s.settle(600);
  const row1 = gridRows(s)[0];
  const drumCount = s.text(row1.querySelector('[data-testid="techquote-drum-count"]'));
  const cutStatus = s.text(row1.querySelector('[data-testid="techquote-cutting-status"]'));
  const drumsOf = (t) => (/^(\d+)\s+drums?$/.exec(String(t).trim()) ? Number(RegExp.$1) : null); // O37: the grid says "1 drum" / "2 drums"
  report.check('Cutting & Drums: saved drums show on line 1 (drum count and cutting status)', drumsOf(drumCount) !== null && drumsOf(drumCount) > 0 && !/Not set/.test(cutStatus), `drums=${drumCount} status=${cutStatus} row=${s.text(row1).slice(0, 200)}`);
  report.check('Cutting & Drums: line 1 required length saved as 2100 m', s.all('input[aria-label^="Required length (m) of line"]')[0]?.value === '2100', s.all('input[aria-label^="Required length (m) of line"]')[0]?.value);
  ctx.state.qaLine1Drums = drumCount; // the grid's own words, e.g. "1 drum"
  // Drum sub-rows
  // The row is open after Save (the chevron says Hide): the drum rows are listed under it.
  const showDrums = s.document.querySelector('button[aria-label="Show drums of line 1"]');
  if (showDrums) await s.click(showDrums, { settle: 400 });
  const sub = s.all('[data-testid="techquote-drum-row"]');
  report.check('TO page: drum sub-rows open under the cable', sub.length > 0, s.text(s.document.querySelector('[data-testid="techquote-drum-rows"]') || s.document.createElement('i')).slice(0, 300));

  // Recalculate drums (whole quotation)
  await s.click(s.document.querySelector('[data-testid="techquote-recalculate-all"]'), { settle: 400 });
  const confirmDlg = await s.waitFor(() => s.all('[role="dialog"], [role="alertdialog"]').find((d) => s.has('Recalculate drums?', d)), { what: 'recalc confirm' });
  await s.click(s.findClickable('Recalculate drums', { root: confirmDlg, exact: true }), { settle: 1500 });
  const recalc = await s.waitFor(() => s.document.querySelector('[data-testid="techquote-recalc-results"]'), { what: 'recalc results', timeout: 20000 }).catch(() => null);
  report.check('TO page: Recalculate drums runs for every line of the quotation', recalc && s.all('li', recalc).length === gridRows(s).length, recalc ? s.text(recalc).slice(0, 400) : s.all('[role="status"], [role="alert"]').map((e) => s.text(e)).join(' | ').slice(0, 300));

  // Release blocked until TDS
  const decisions = () => s.document.querySelector('[data-testid="techquote-decisions"]');
  const rel = s.findClickable(/^Release/, { root: decisions() });
  report.check('TO page: Release is blocked until every cable has a TDS', rel && rel.disabled, rel && s.text(rel));
  const n = gridRows(s).length;
  for (let i = 1; i <= n; i++) {
    const inp = s.document.querySelector(`input[type="file"][aria-label="Upload TDS of line ${i}"]`);
    if (!inp) continue;
    await s.upload(inp, `TDS-line-${i}.pdf`, PDF);
    await s.waitFor(() => s.text(gridRows(s)[i - 1] || main()).includes('Uploaded'), { what: `TDS ${i}`, timeout: 15000 }).catch(() => {});
  }
  const uploaded = gridRows(s).filter((r) => s.text(r).includes('Uploaded')).length;
  report.check('TO page: TDS uploaded for every cable', uploaded === n, `${uploaded}/${n}`);
  report.check('TO page: TDS counter reads all done', new RegExp(`TDS ${n} of ${n}`).test(s.text(s.document.querySelector('[data-testid="techquote-tds-counter"]'))), s.text(s.document.querySelector('[data-testid="techquote-tds-counter"]')));
  const rel2 = s.findClickable(/^Release/, { root: decisions() });
  report.check('TO page: Release enabled once every cable has a TDS', rel2 && !rel2.disabled, rel2 && s.text(rel2));

  // Container study: hidden behind its button; the button shows the study (plan, totals).
  const cont = s.document.querySelector('[data-testid="techquote-container"]');
  const showBtn = s.document.querySelector('[data-testid="techquote-show-container"]');
  report.check('TO page: Local quotation hides the container study behind Show container study', Boolean(showBtn) && !s.document.querySelector('[data-testid="techquote-container-plan"]'), cont ? s.text(cont).slice(0, 200) : 'no container section');
  if (showBtn) {
    await s.click(showBtn, { settle: 800 });
    const plan = await s.waitFor(() => s.document.querySelector('[data-testid="techquote-container-plan"]'), { what: 'container plan', timeout: 10000 }).catch(() => null);
    const totals = plan && plan.querySelector('[data-testid="techquote-container-totals"]');
    report.check('Container study button shows the study (totals and container plan for the drums)', Boolean(totals) && Boolean(plan.querySelector('[data-testid="techquote-container-3d"]')), plan ? s.text(plan).slice(0, 400) : 'not shown');
    await s.settle(1000);
    // O37 (R13-8A): showing the study only CALCULATES the plan; it is recorded when the engineer presses Save plan (after Confirm stacking when the plan stacks).
    const calcText = s.text(s.document.querySelector('[data-testid="techquote-container"]')).slice(0, 300);
    report.check('Container study: showing it calculates the plan (count × type) and does not record it yet', /\d+ × \S+/.test(calcText) && !s.document.querySelector('[data-testid="techquote-container-saved-line"]'), calcText);
    const confirmStack = s.document.querySelector('[data-testid="techquote-container-confirm-stacking"]');
    if (confirmStack && !confirmStack.disabled) await s.click(confirmStack, { settle: 600 });
    const savePlan = s.document.querySelector('[data-testid="techquote-container-save-plan"]');
    if (savePlan && !savePlan.disabled) await s.click(savePlan, { settle: 1500 });
    await s.waitFor(() => s.document.querySelector('[data-testid="techquote-container-saved-line"]'), { what: 'the saved plan line', timeout: 12000 }).catch(() => {});
    const stampText = s.text(s.document.querySelector('[data-testid="techquote-container-saved-line"]') || s.document.createElement('i'));
    report.check('Container study: Save plan records the plan (count × type, time)', /\d+ × \S+ · saved/.test(stampText), stampText || calcText);
    const m = stampText.match(/(\d+) × (\S+)/);
    if (m) ctx.state.qaContainer = { count: Number(m[1]), type: m[2] };
  }
}
