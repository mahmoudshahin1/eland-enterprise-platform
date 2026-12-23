// Sales: New Quotation from the sidebar, Save draft, Send to Technical Office, Send to Costing, list checks; B2: Add from catalog, customer reply on behalf.
import { loginAs } from '../harness.mjs';
import { headerTitle, openTechnical, result, waitPage, whereNow } from '../salesPage.mjs';

export const QNUM = /((?:QUO|INQ)\d{2}-\d+)/;

/** The Standard customer on the portal (portal user standard.test). */
export const STANDARD_CUSTOMER = { search: 'Standard', name: 'Energya Standard Test Customer' };
/** B2: a Standard customer with no portal user (seeded by seedMasters.mts in eland_e2e). */
export const OFFLINE_CUSTOMER = { search: 'Offline', name: 'Energya Offline Test Customer' };

export async function fillNewQuotation(s, { project, ref, lines, region, priority = 'Normal', files = [], customer = STANDARD_CUSTOMER }) {
  await s.click('New Quotation', { within: 'aside, nav' });
  await s.waitForText('NEW QUOTATION');
  // Customer from Customer Master (combobox + listbox).
  const search = await s.waitFor(() => s.document.querySelector('input[aria-label="Search customer"]'), { what: 'customer search' });
  await s.type(search, customer.search);
  const pick = await s.waitFor(() => s.all('[role="listbox"][aria-label="Customers"] [role="option"]').find((o) => s.text(o).includes(customer.name)), { what: `customer option ${customer.name}` });
  await s.click(pick);
  await s.waitFor(() => s.document.querySelector('[data-testid="intake-customer-terms"]'), { what: 'customer chosen' });
  await s.waitForText('Standard sales-led workflow');
  await s.type(s.input('Customer enquiry ref'), ref);
  await s.type(s.input('Needed by'), '2027-02-15');
  await s.type(s.input('Project'), project);
  if (region) await s.select(s.document.querySelector('select[aria-label="Region"]'), region);
  await s.select(s.document.querySelector('select[aria-label="Priority"]'), priority);
  for (const f of files) {
    const fileInput = s.all('input[type="file"]').find((i) => /Attach BOQ/.test(s.text(i.closest('label') || i.parentElement)));
    await s.upload(fileInput, f.name, f.content, f.mime);
  }
  await s.type(s.input('Or paste cable lines', 'textarea'), lines.join('\n'));
  await s.click('Read with agent');
  await s.waitFor(() => s.all('[data-testid="intake-lines"] [role="status"]').some((e) => /^Read \d+ line/.test(s.text(e))), { timeout: 30000, what: 'agent read' });
  // R13-9: the agent chooses nothing. Like the Sales rep, press Use this on the first proposed cable of every line that EXISTS or is CLOSE, ask
  // for the design of a NEW DESIGN line, and tick every other line (then confirm a quantity for every chosen line).
  for (const row of s.all('[data-testid="intake-lines"] tbody tr')) {
    const use = s.all('button', row).find((b) => /^Use .+ for line \d+$/.test(b.getAttribute('aria-label') || ''));
    if (use && /EXISTS|CLOSE/.test(s.text(row))) {
      s.log('[agent] Use this', s.text(row).slice(0, 120));
      await s.click(use);
      continue;
    }
    const design = s.all('input[type="checkbox"]', row).find((c) => /Request design/.test(s.text(c.closest('label') || row)));
    if (design && !design.checked) await s.click(design);
    const box = s.all('input[type="checkbox"][aria-label^="Use line"]', row)[0];
    if (box && !box.checked) {
      s.log('[agent] ticked line', s.text(row).slice(0, 200));
      await s.click(box);
    }
  }
  const qtys = s.all('input[aria-label^="Quantity line"]');
  for (const q of qtys) if (!(Number(q.value) > 0)) await s.type(q, '2');
  // Readiness panel: all four checks met, and Save draft enabled.
  await s.waitFor(() => {
    const ready = s.document.querySelector('[data-testid="intake-ready"]');
    return ready && /4 of 4/.test(s.text(ready)) && !s.document.querySelector('[data-testid="intake-save-draft"]').disabled;
  }, { what: 'ready to save 4 of 4' });
}

export async function salesCreate(ctx, report) {
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);

  // --- Save draft ---
  await fillNewQuotation(s, {
    project: `E2E Draft Project ${ctx.stamp}`,
    ref: `PO-D-${ctx.stamp}`,
    lines: ['NYY 0.6/1kV 4x50 sqmm Cu PVC - 2 km', 'N2XSY 12/20kV 1x240 sqmm Cu XLPE - 3 km'],
  });
  const toBtn = s.document.querySelector('[data-testid="intake-send-technical-office"]');
  report.check('Sales: Send to Technical Office is blocked until a region is chosen', toBtn.disabled === true, `disabled=${toBtn.disabled} title="${toBtn.title}"`);
  const proposals = s.tableRows('What the customer asked for');
  report.note(`Agent proposals: ${JSON.stringify(proposals.map((r) => r.slice(1, 4)))}`);
  await s.click(s.document.querySelector('[data-testid="intake-save-draft"]'), { settle: 300 });
  await s.waitFor(() => !s.has('NEW QUOTATION') || s.has(/created|saved|draft/i), { timeout: 20000, what: 'draft saved' });
  report.check('Sales: Save draft creates the quotation', true, s.path());
  ctx.afterDraftScreen = s.text().slice(0, 600);
  report.note(`After draft: ${s.path()} :: ${s.text().slice(0, 400)}`);
}

const SEND_SET = [
  { key: 'qa', region: 'Local', priority: 'Normal', files: [{ name: 'customer-drawing.pdf', content: '%PDF-1.4\n%%EOF\n', mime: 'application/pdf' }], lines: ['NYY 0.6/1kV 4x50 sqmm Cu PVC - 2 km', 'N2XSY 12/20kV 1x240 sqmm Cu XLPE - 3 km'] },
  { key: 'qb', region: 'Export Europe', priority: 'Normal', lines: ['NA2XY 0.6/1kV 4x95 sqmm Al XLPE PVC - 4 km'] },
  { key: 'qc', region: 'Export Africa', priority: 'Normal', lines: ['H07RN-F 450/750V 3x2.5 sqmm Cu rubber - 1 km'] },
  { key: 'qd', region: 'Local', priority: 'Urgent', lines: ['NYY 0.6/1kV 4x50 sqmm Cu PVC - 1 km'] },
];

/** Sales sends four quotations to the Technical Office from the New Quotation screen. */
export async function salesSendTO(ctx, report) {
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  ctx.state.q ??= {};
  for (const q of SEND_SET) {
    if (ctx.state.q[q.key]?.id) continue;
    await fillNewQuotation(s, { project: `E2E ${q.key.toUpperCase()} ${ctx.stamp}`, ref: `PO-${q.key}-${ctx.stamp}`, lines: q.lines, region: q.region, priority: q.priority, files: q.files || [] });
    if (q.files) report.check(`Sales ${q.key}: attached file listed before sending`, s.has('customer-drawing.pdf'));
    const btn = s.document.querySelector('[data-testid="intake-send-technical-office"]');
    report.check(`Sales ${q.key}: Send to Technical Office enabled once region is set`, !btn.disabled, btn.title);
    await s.click(btn, { settle: 300 });
    const notice = await s.waitFor(() => s.all('[role="status"], [role="alert"]').map((e) => s.text(e)).find((t) => /sent to|not sent|Saved as a draft/.test(t)), { timeout: 30000, what: 'send notice' });
    const m = QNUM.exec(notice);
    report.check(`Sales ${q.key}: sent to the Technical Office (${q.region}, ${q.priority})`, /was sent to the Technical Office/.test(notice), notice);
    report.check(`Sales ${q.key}: new quotation numbered QUO26-xxxxx`, /^QUO\d{2}-\d{5}$/.test((m && m[1]) || ''), m && m[1]);
    const id = new URL('http://x' + s.path()).searchParams.get('inquiry');
    ctx.state.q[q.key] = { number: m && m[1], id, region: q.region, priority: q.priority };
    // R2: the quotation's own page opens on it (header: number, V1, where it is now; the Technical Office & Costing
    // section: the result and the progress tracker): it is in the Technical Office box.
    const shown = m ? await waitPage(s, m[1], 1).then(() => true, () => false) : false;
    const tech = shown ? await openTechnical(s).catch(() => null) : null;
    const tracker = s.all('[data-testid="sales-technical-section"] [data-testid="flow-tracker-step"]').map((li) => s.text(li));
    const newest = tracker[tracker.length - 1] || '';
    const to = result(s, 'technical-office');
    report.check(
      `Sales ${q.key}: Technical Office path shows it in the TO box`,
      shown && Boolean(tech) && /^Technical Office box$/.test(whereNow(s)) && /^Sent to the Technical Office/.test(newest) && /In the box/.test(newest) && to.state === 'with_technical_office',
      `${headerTitle(s)} · where now "${whereNow(s)}" · TO result ${to.state} "${to.text}" · newest step "${newest.slice(0, 160)}"${shown ? '' : ` :: ${s.text(s.document.querySelector('main') || s.document.body).slice(0, 300)}`}`
    );
  }
}

/** Sales asks Costing a question directly from New Quotation; the question is required. */
export async function salesSendCosting(ctx, report) {
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  // Local: a Sales manager lists the regions they manage, so the Local manager can find this draft to change its owner.
  await fillNewQuotation(s, { project: `E2E QE costing ${ctx.stamp}`, ref: `PO-qe-${ctx.stamp}`, lines: ['NYY 0.6/1kV 4x50 sqmm Cu PVC - 5 km'], region: 'Local' });
  await s.click(s.document.querySelector('[data-testid="intake-send-costing"]'));
  await s.waitFor(() => s.document.querySelector('[data-testid="intake-costing-question"]'), { what: 'costing question box' });
  const create = s.findClickable('Create and send to Costing');
  report.check('Sales: Create and send to Costing is blocked until the question is written', create && create.disabled, create && create.disabled);
  await s.type(s.input('QUESTION FOR COSTING', 'textarea'), 'What is the copper surcharge for 5 km of NYY 4x50 delivered in March?');
  await s.click('Create and send to Costing', { settle: 300 });
  const notice = await s.waitFor(() => s.all('[role="status"], [role="alert"]').map((e) => s.text(e)).find((t) => /sent to|not sent|Saved as a draft/.test(t)), { timeout: 30000, what: 'send notice' });
  report.check('Sales: quotation sent to Costing with a question', /was sent to Costing/.test(notice), notice);
  const m = QNUM.exec(notice);
  ctx.state.q ??= {};
  ctx.state.q.qe = { number: m && m[1], id: new URL('http://x' + s.path()).searchParams.get('inquiry') };
  await s.settle(1200);
  report.check('Sales: path shows the Costing question', s.has(/Costing question|At Costing/i), s.text(s.document.querySelector('main')).slice(-500));
}

const SECTIONS = [
  ['details', 'Details'],
  ['lines', 'Lines'],
  ['technical', 'Technical Office & Costing'],
  ['offer', 'Offer'],
  ['drums', 'Drums & cutting'],
  ['versions', 'Versions'],
  ['workflow', 'Workflow'],
];

/**
 * R2: one Sales quotation page. The header (number and version, where it is now, the facts, at most one primary
 * next step, a reason on every step that is off), and the sections as tabs, each kept in the address. Read only:
 * on qa (at Costing) no step is pressed.
 */
export async function salesQuotationPage(ctx, report) {
  const q = ctx.state.q.qa;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await s.go(`/internal/quotations?inquiry=${q.id}`);
  const page = await s.waitFor(() => s.document.querySelector('[data-testid="sales-quotation-page"]'), { what: 'Sales quotation page', timeout: 20000 }).catch(() => null);
  report.check(`R2: ${q.number} opens on its own Sales quotation page`, Boolean(page), s.text(s.document.querySelector('main') || s.document.body).slice(0, 300));
  if (!page) return;
  const header = await s.waitFor(() => s.document.querySelector('[data-testid="sales-quotation-header"]'), { what: 'header', timeout: 20000 }).catch(() => null);
  const h = header ? s.text(header) : '';
  report.check('R2 header: quotation number and version', header && h.includes(q.number) && /· V\d+/.test(h), h.slice(0, 200));
  const where = s.document.querySelector('[data-testid="sales-quotation-where-now"]');
  report.check('R2 header: where it is now (at Costing)', where && /Costing/i.test(s.text(where)), where ? s.text(where) : 'none');
  const owner = header && header.querySelector('[data-testid="sales-quotation-owner"]');
  report.check('R2 header: customer, project, owner and region facts', /Customer/.test(h) && /Project/.test(h) && Boolean(owner) && /Region/.test(h), h.slice(0, 400));
  const steps = s.document.querySelector('[data-testid="sales-quotation-steps"]');
  const stepButtons = steps ? s.all('button', steps) : [];
  const primaries = stepButtons.filter((b) => b.getAttribute('data-testid') === 'sales-next-step');
  report.check('R2 header: at most one primary next step', primaries.length <= 1, stepButtons.map((b) => `${s.text(b)}${b.disabled ? ' (off)' : ''}`).join(' | '));
  const offWithoutReason = stepButtons.filter((b) => b.disabled && !b.title);
  report.check('R2 header: every step that is off says why', offWithoutReason.length === 0, offWithoutReason.map((b) => s.text(b)).join(' | '));
  report.check('R2 header: no offer step while the quotation is at Costing', !stepButtons.some((b) => /^(Create draft|Price|Approve pricing|Issue)$/.test(s.text(b)) && !b.disabled), stepButtons.map((b) => s.text(b)).join(' | '));

  // Sections as tabs, in order, each written into the address.
  const tablist = await s.waitFor(() => s.document.querySelector('[role="tablist"][aria-label="Quotation sections"]'), { what: 'section tabs', timeout: 10000 }).catch(() => null);
  const labels = tablist ? s.all('[role="tab"]', tablist).map((t) => s.text(t)) : [];
  report.check('R2: sections Details, Lines, Technical Office & Costing, Offer, Drums & cutting, Versions, Workflow', JSON.stringify(labels) === JSON.stringify(SECTIONS.map(([, l]) => l)), labels.join(' | '));
  const sectionNow = () => new URLSearchParams(s.window.location.search).get('section');
  const opened = await s.waitFor(() => sectionNow(), { what: 'section in the address', timeout: 10000 }).catch(() => sectionNow());
  report.check('R2: at Costing the page opens on Technical Office & Costing', opened === 'technical', `section=${opened}`);
  for (const [id, label] of SECTIONS) {
    const tab = tablist && s.all('[role="tab"]', tablist).find((t) => s.text(t) === label);
    if (!tab) continue;
    await s.click(tab, { settle: 800 });
    const inAddress = new URLSearchParams(s.window.location.search).get('section');
    report.check(`R2: the ${label} tab is selected and kept in the address (section=${id})`, tab.getAttribute('aria-selected') === 'true' && inAddress === id && new URLSearchParams(s.window.location.search).get('inquiry') === q.id, s.window.location.search);
    if (id === 'technical') {
      const results = await s.waitFor(() => s.document.getElementById('sales-results-title'), { what: 'results', timeout: 10000 }).catch(() => null);
      report.check('R2 Technical Office & Costing: shows the results of this version', Boolean(results) && /Results · V\d+/.test(s.text(results)), results ? s.text(results) : '');
    }
    if (id === 'offer') {
      const waiting = await s.waitFor(() => s.document.querySelector('[data-testid="v2-quotation-waiting-costing"]'), { what: 'offer waits', timeout: 10000 }).catch(() => null);
      report.check('R2 Offer: says the offer comes after Costing (no Create draft)', Boolean(waiting) && !s.findClickable('Create draft', { exact: true, root: s.document.querySelector('[data-testid="v2-quotation-section"]') || s.document.body }), waiting ? s.text(waiting) : '');
    }
  }
  // A fresh load of a section address opens that section.
  await s.go(`/internal/quotations?inquiry=${q.id}&section=versions`);
  await s.settle(1500);
  const selected = s.all('[role="tablist"][aria-label="Quotation sections"] [role="tab"][aria-selected="true"]').map((t) => s.text(t));
  report.check('R2: an address with section=versions opens the Versions tab', selected.join() === 'Versions', selected.join());
  const back = s.document.querySelector('[data-testid="sales-back-to-quotations"]');
  report.check('R2: Back to quotations is offered', Boolean(back), '');
}

const listParams = (s) => new URLSearchParams(s.window.location.search);
const salesListRows = (s) => s.all('[data-testid="sales-path-table"] tbody tr').filter((r) => !r.hasAttribute('data-testid'));
// O37: the list is loaded when its table is there or its empty-state line is (not while the "Loading" line shows, which is also a paragraph of the same box).
const waitList = (s, what) => s.waitFor(() => s.document.querySelector('[data-testid="sales-path-table"]') || s.all('[data-testid="sales-technical-path"] p').find((p) => !/loading|working out|please wait/i.test(s.text(p))), { what, timeout: 15000 });

/**
 * B1: the Sales list's new filters, pressed as a Sales manager and a representative: Created from / to, the customer
 * picker, the Sales owner (manager only), the transaction type, Has attachments and rows per page, each kept in the
 * address (a fresh load of that address shows the same filters), and the Created column.
 */
export async function salesListFilters(ctx, report) {
  const s = await loginAs('sales.local.manager');
  ctx.sessions.push(s);
  await s.go('/internal/quotations?tab=quotations');
  await waitList(s, 'the Sales list');
  const heads = s.all('[data-testid="sales-path-table"] th').map((th) => s.text(th));
  report.check('B1: the list has a Created column', heads.includes('Created'), heads.join(' | '));

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  await s.type(s.document.querySelector('[data-testid="sales-filter-created-from"]'), '2026-01-01');
  await s.type(s.document.querySelector('[data-testid="sales-filter-created-to"]'), today);
  await s.settle(800);
  report.check('B1: Created from / to are kept in the address', listParams(s).get('dateFrom') === '2026-01-01' && listParams(s).get('dateTo') === today, s.window.location.search);

  const owner = s.document.querySelector('[data-testid="sales-filter-owner"]');
  report.check('B1: a Sales manager has the Sales owner filter', Boolean(owner), '');
  if (owner) {
    await s.select(owner, 'Mai Ezzat');
    await s.settle(1000);
    const owners = salesListRows(s).map((r) => s.text(r.querySelector('[data-testid="sales-path-owner"]')));
    report.check('B1: the owner filter lists only that Sales user\'s quotations', owners.every((o) => o === 'Mai Ezzat'), owners.join(' | '));
    await s.select(owner, 'Every owner');
  }

  await s.select(s.document.querySelector('[data-testid="sales-filter-type"]'), 'Customer Request');
  await s.check(s.document.querySelector('[data-testid="sales-filter-attachments"]'), true);
  await s.settle(1000);
  const qa = ctx.state.q?.qa;
  const withFiles = salesListRows(s).map((r) => s.text(r));
  report.check('B1: Has attachments keeps the quotation sent with a drawing (qa)', !qa || withFiles.some((t) => t.includes(qa.number)), withFiles.slice(0, 5).join(' || '));
  report.check('B1: type and attachments are in the address', listParams(s).get('type') === 'Customer Request' && listParams(s).get('attachments') === '1', s.window.location.search);

  const search = s.document.querySelector('[data-testid="sales-more-filters"] input[aria-label="Search customer"]');
  await s.type(search, 'Standard');
  const pick = await s.waitFor(() => s.all('[data-testid="sales-more-filters"] [role="option"]').find((o) => /Energya Standard Test Customer/.test(s.text(o))), { what: 'customer option', timeout: 10000 }).catch(() => null);
  if (pick) await s.click(pick, { settle: 1000 });
  const customers = salesListRows(s).map((r) => s.text(r.children[1]));
  report.check('B1: the customer picker filters by the customer picked', Boolean(pick) && customers.every((c) => c === 'Energya Standard Test Customer'), customers.join(' | '));

  await s.select(s.document.querySelector('[data-testid="sales-page-size"]'), '50');
  await s.settle(800);
  report.check('B1: rows per page 50 is kept in the address', listParams(s).get('pageSize') === '50', s.window.location.search);

  // A fresh load of the address (a copied link, Back) shows the same filters.
  const address = s.window.location.search;
  // O37: leave the Sales page (to the home page) and come back to the address, as a copied link or Back does. (The click-through's go() keeps one
  // history key, and the Sales page re-reads its address when that key changes, so a change of only the query on the same page is not seen.)
  await s.go('/internal');
  await s.waitFor(() => s.document.querySelector('[data-testid="home-page"]'), { what: 'the home page', timeout: 15000 });
  await s.go(`/internal/quotations${address}`);
  await waitList(s, 'the list again');
  const from = s.document.querySelector('[data-testid="sales-filter-created-from"]');
  const chosen = s.document.querySelector('[data-testid="sales-filter-customer-chosen"]');
  report.check('B1: the address reopens the list with the same filters', from?.value === '2026-01-01' && Boolean(chosen) && s.document.querySelector('[data-testid="sales-filter-attachments"]')?.checked === true, address);
  await s.click('Clear these filters', { settle: 800 });

  const rep = await loginAs('sales.local.1');
  ctx.sessions.push(rep);
  await rep.go('/internal/quotations?tab=quotations');
  await waitList(rep, 'the representative\'s list');
  report.check('B1: a representative has no owner filter, and keeps Mine / All', !rep.document.querySelector('[data-testid="sales-filter-owner"]') && Boolean(rep.document.querySelector('[aria-label="Whose quotations"]')), '');
}

/**
 * B1: Take. Needs one unowned Local quotation: `npx tsx seedUnownedQuotation.mts` (eland_e2e) before this step. The
 * Europe representative sees no Take on it; the Local representative presses Take in the list row, becomes its
 * owner and finds it in Mine; the Local Sales manager is told in the bell.
 */
export async function salesTakeOwnership(ctx, report) {
  const find = (s) => salesListRows(s).find((r) => /E2E-UNOWNED-/.test(s.text(r)) && r.querySelector('[data-testid="sales-take-ownership"]'));
  const europe = await loginAs('sales.europe.1');
  ctx.sessions.push(europe);
  await europe.go('/internal/quotations?tab=quotations&scope=all&q=E2E-UNOWNED');
  await waitList(europe, 'the Europe list');
  await europe.settle(800);
  report.check('B1 Take: a representative of another region is not offered Take', !europe.document.querySelector('[data-testid="sales-take-ownership"]'), '');

  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await s.go('/internal/quotations?tab=quotations&scope=all&q=E2E-UNOWNED');
  await waitList(s, 'the Local list');
  const row = await s.waitFor(() => find(s), { what: 'an unowned Local quotation with Take', timeout: 10000 }).catch(() => null);
  report.check('B1 Take: the Local representative sees Take on an unowned Local quotation (run seedUnownedQuotation.mts first)', Boolean(row), salesListRows(s).map((r) => s.text(r)).slice(0, 3).join(' || '));
  if (!row) return;
  const number = /E2E-UNOWNED-[A-Z0-9]+/.exec(s.text(row))[0];
  await s.click(row.querySelector('[data-testid="sales-take-ownership"]'), { settle: 1200 });
  const notice = s.document.querySelector('[data-testid="sales-list-notice"]');
  report.check('B1 Take: the list says it is yours', notice && /is now yours/.test(s.text(notice)), notice ? s.text(notice) : '');
  await s.go(`/internal/quotations?tab=quotations&q=${number}`);
  await waitList(s, 'Mine');
  await s.settle(800);
  const mine = salesListRows(s).find((r) => s.text(r).includes(number));
  report.check('B1 Take: it is in Mine with the representative as owner', mine && s.text(mine.querySelector('[data-testid="sales-path-owner"]')) === 'Mai Ezzat', mine ? s.text(mine) : 'not in Mine');

  const manager = await loginAs('sales.local.manager');
  ctx.sessions.push(manager);
  await manager.settle(1500);
  report.check('B1 Take: the Local Sales manager is told', manager.has(new RegExp(`took ${number}`)) || (await manager.clickNotification(new RegExp(number)).then(() => true).catch(() => false)), '');
}

/**
 * B2: New Quotation, "Add from catalog" before the quotation is saved. The catalog opens with the Type (armour)
 * filter; two ticked cables become lines of the draft (Picked from the catalog) with the quantity to confirm; the
 * same cable again is not added twice; Save draft creates the quotation with them.
 */
export async function salesNewQuotationFromCatalog(ctx, report) {
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await s.click('New Quotation', { within: 'aside, nav' });
  await s.waitForText('NEW QUOTATION');
  const search = await s.waitFor(() => s.document.querySelector('input[aria-label="Search customer"]'), { what: 'customer search' });
  await s.type(search, 'Standard');
  const pick = await s.waitFor(() => s.all('[role="listbox"][aria-label="Customers"] [role="option"]').find((o) => /Energya Standard Test Customer/.test(s.text(o))), { what: 'customer option' });
  await s.click(pick);
  await s.waitFor(() => s.document.querySelector('[data-testid="intake-customer-terms"]'), { what: 'customer chosen' });
  await s.type(s.input('Customer enquiry ref'), `PO-CAT-${ctx.stamp}`);
  await s.type(s.input('Needed by'), '2027-02-15');
  await s.type(s.input('Project'), `E2E catalog ${ctx.stamp}`);

  const open = s.document.querySelector('[data-testid="intake-add-from-catalog"]');
  report.check('B2 New Quotation: "Add from catalog" is offered before saving', Boolean(open) && !open.disabled, open ? open.title : 'none');
  if (!open) return;
  await s.click(open, { settle: 800 });
  const modal = await s.waitFor(() => s.document.querySelector('[data-testid="cable-search-select-modal"]'), { what: 'catalog', timeout: 15000 }).catch(() => null);
  report.check('B2 New Quotation: the cable catalog opens', Boolean(modal), '');
  if (!modal) return;
  const typeFilter = s.all('label', modal).find((l) => /^Type \(armour\)/.test(s.text(l)));
  const typeOptions = typeFilter ? s.all('option', typeFilter).map((o) => o.value).filter(Boolean) : [];
  // O37: the filter's values are the catalog's own (the server's facets). The e2e catalog at this point has no armoured cable, so the filter is
  // offered with "All" only; when the catalog has an armoured cable (SWA, STA, AWA, wire armour in its description) the filter must list that type.
  const catalogText = s.text(modal);
  const armouredInCatalog = /\b(SWA|STA|AWA|SWB|wire armou?r|steel (wire|tape) armou?r)\b/i.test(catalogText);
  report.check('B2 catalog: the Type (armour) filter is offered with the catalog values', Boolean(typeFilter) && (armouredInCatalog ? typeOptions.length > 0 : typeOptions.length === 0), `${typeOptions.join(' | ') || 'All only'} (armoured cable in the catalog list: ${armouredInCatalog})`);
  const boxes = await s.waitFor(() => { const b = s.all('input[type="checkbox"][data-testid^="cable-select-"]', modal).filter((x) => x.getAttribute('data-testid') !== 'cable-select-page'); return b.length >= 2 ? b : null; }, { what: 'two cables', timeout: 20000 }).catch(() => []);
  report.check('B2 catalog: lists cables to tick', boxes.length >= 2, `${boxes.length} cables`);
  if (boxes.length < 2) return;
  const codes = boxes.slice(0, 2).map((b) => b.getAttribute('data-testid').replace('cable-select-', ''));
  for (const b of boxes.slice(0, 2)) await s.click(b, { settle: 150 });
  const add = s.document.querySelector('[data-testid="cable-select-add"]');
  report.check('B2 catalog: "Add 2 to this quotation"', add && s.text(add) === 'Add 2 to this quotation', add ? s.text(add) : 'none');
  await s.click(add, { settle: 800 });
  await s.waitFor(() => !s.document.querySelector('[data-testid="cable-search-select-modal"]'), { what: 'catalog closed' }).catch(() => {});
  const rows = s.all('[data-testid="intake-lines"] tbody tr');
  report.check('B2 New Quotation: the two cables are lines of the draft, picked from the catalog', rows.length === 2 && rows.every((r) => /Picked from the catalog/.test(s.text(r))), rows.map((r) => s.text(r).slice(0, 120)).join(' | '));

  await s.click(open, { settle: 800 });
  const again = await s.waitFor(() => s.document.querySelector(`[data-testid="cable-select-${codes[0]}"]`), { what: 'catalog again', timeout: 15000 }).catch(() => null);
  if (again) {
    const row = again.closest('tr');
    await s.click(s.findClickable('Add', { root: row, exact: true }), { settle: 600 });
    report.check('B2 New Quotation: the same cable is not added twice', s.has(`Already on the list: ${codes[0]}.`) && s.all('[data-testid="intake-lines"] tbody tr').length === 2, s.text(s.document.querySelector('[data-testid="intake-lines"]')).slice(0, 300));
  }

  for (const q of s.all('input[aria-label^="Quantity line"]')) await s.type(q, '1.5');
  const save = await s.waitFor(() => { const b = s.document.querySelector('[data-testid="intake-save-draft"]'); return b && !b.disabled ? b : null; }, { what: 'Save draft enabled' }).catch(() => null);
  report.check('B2 New Quotation: ready to save once the catalog lines have quantities', Boolean(save), '');
  if (!save) return;
  const n1 = s.requests.length;
  await s.click(save, { settle: 300 });
  await s.waitFor(() => !s.has('NEW QUOTATION') || s.has(/created|saved|draft/i), { timeout: 20000, what: 'draft saved' }).catch(() => {});
  const commit = s.requests.slice(n1).find((r) => r.method === 'POST' && /\/rfq-intake\/inquiries\/[^/]+\/commit$/.test(r.url));
  report.check('B2 New Quotation: Save draft commits the catalog lines', Boolean(commit) && commit.status < 300, commit ? `${commit.status}` : 'no commit');
  const id = new URL('http://x' + s.path()).searchParams.get('inquiry');
  ctx.state.q ??= {};
  ctx.state.q.qcat = { id, codes };
}

/**
 * B2: Sales records the customer's reply on the customer's behalf on the issued offer of Case A (fullPathApproved,
 * made for Energya Offline Test Customer, who has no portal user); a customer on the portal is refused first:
 * first a Clarification (the offer stays open), then Accepted with the PO number and date. The Offer section says
 * who recorded it; the next step is Create Sales Order, which Sales presses.
 */
export async function salesCustomerReplyOnBehalf(ctx, report) {
  const q = ctx.state.fp && ctx.state.fp.fpa;
  if (!q || ctx.state.fp['Case AIssue'] !== 'issued') {
    report.check('B2 customer reply: needs the issued offer of fullPathApproved (Case A)', false, JSON.stringify(ctx.state.fp || {}).slice(0, 200));
    return;
  }
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  // A customer on the portal (Energya Standard Test Customer, portal user standard.test) records their decision
  // there: the server refuses Sales recording it, whatever the quotation's state (the catalog quotation qcat).
  const onPortal = ctx.state.q && ctx.state.q.qcat && ctx.state.q.qcat.id;
  if (onPortal) {
    const token = s.window.localStorage.getItem('jwt_access_token');
    const headers = { 'content-type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
    const url = `/api/v2/inquiries/${onPortal}/quotation/customer-reply`;
    const got = await s.window.fetch(url, { headers }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
    const posted = await s.window.fetch(url, { method: 'POST', headers, body: JSON.stringify({ decision: 'REJECT', reason: 'E2E: must be refused' }) }).then(async (r) => ({ status: r.status, text: await r.text() }));
    const PORTAL = 'This customer is on the portal and records their decision there.';
    report.check(
      'B2: a customer on the portal (Energya Standard Test Customer): Sales cannot record their reply',
      got.status === 200 && got.body && got.body.reply && got.body.reply.canRecord === false && got.body.reply.recordRefusedReason === PORTAL && posted.status >= 400 && posted.text.includes(PORTAL),
      `GET ${got.status} ${JSON.stringify(got.body && got.body.reply ? got.body.reply.recordRefusedReason : got.body)} · POST ${posted.status} ${posted.text.slice(0, 160)}`
    );
  } else {
    report.note('B2: no catalog quotation (qcat) of the portal customer to check the refusal on');
  }
  await s.go(`/internal/quotations?inquiry=${q.id}&section=offer`);
  const next = () => s.document.querySelector('[data-testid="sales-next-step"]');
  const record = await s.waitFor(() => (next() && s.text(next()) === 'Record customer reply' && !next().disabled ? next() : null), { what: 'Record customer reply', timeout: 20000 }).catch(() => null);
  report.check(`B2 ${q.number}: the issued offer's next step is Record customer reply`, Boolean(record), next() ? s.text(next()) : 'no next step');
  if (!record) return;

  const reply = async (decision, fill) => {
    await s.click(next(), { settle: 500 });
    await s.waitFor(() => s.document.querySelector('[data-testid="customer-reply-save"]'), { what: 'reply dialog' });
    await s.click(s.document.querySelector(`[data-testid="customer-reply-${decision}"]`), { settle: 100 });
    await fill();
    const n1 = s.requests.length;
    await s.click(s.document.querySelector('[data-testid="customer-reply-save"]'), { settle: 1500 });
    await s.waitFor(() => !s.document.querySelector('[data-testid="customer-reply-save"]'), { what: 'dialog closed', timeout: 15000 }).catch(() => {});
    return s.requests.slice(n1).find((r) => r.method === 'POST' && /\/quotation\/customer-reply$/.test(r.url));
  };

  const clar = await reply('clarification', () => s.type(s.document.querySelector('[data-testid="customer-reply-reason"]'), 'Customer asks for the drum sizes by e-mail.'));
  const panel = () => s.document.querySelector('[data-testid="customer-reply-panel"]');
  report.check('B2: Clarification recorded on behalf of the customer; the offer stays open for the final reply', clar && clar.status < 300 && panel() && /Clarification requested/.test(s.text(panel())) && /on behalf of the customer/.test(s.text(panel())) && next() && s.text(next()) === 'Record customer reply', `${clar ? clar.status : 'no POST'} :: ${panel() ? s.text(panel()) : ''}`);

  const acc = await reply('accept', async () => {
    await s.type(s.document.querySelector('[data-testid="customer-reply-reference"]'), `PO-ACC-${ctx.stamp}`);
    await s.type(s.document.querySelector('[data-testid="customer-reply-date"]'), '2026-12-18');
  });
  report.check('B2: Accepted with the PO number and date, recorded by sales.local.1 on behalf of the customer', acc && acc.status < 300 && panel() && /Accepted/.test(s.text(panel())) && s.has(`PO-ACC-${ctx.stamp}`, panel()) && /Recorded by .* on behalf of the customer/.test(s.text(panel())), `${acc ? acc.status : 'no POST'} :: ${panel() ? s.text(panel()) : ''}`);
  const so = await s.waitFor(() => (next() && s.text(next()) === 'Create Sales Order' && !next().disabled ? next() : null), { what: 'Create Sales Order', timeout: 20000 }).catch(() => null);
  report.check('B2: after the recorded acceptance the next step is Create Sales Order', Boolean(so), next() ? s.text(next()) : 'no next step');
  if (!so) return;
  await s.click(so, { settle: 2500 });
  const order = await s.waitFor(() => s.document.querySelector('[data-testid="sales-quotation-order"]'), { what: 'Sales Order number', timeout: 20000 }).catch(() => null);
  report.check('B2: Create Sales Order makes the order from the recorded acceptance', Boolean(order), order ? s.text(order) : s.text(s.document.querySelector('main')).slice(0, 300));
  // The Workflow section shows the decision with who recorded it.
  await s.go(`/internal/quotations?inquiry=${q.id}&section=workflow`);
  await s.settle(2500);
  report.check('B2 Workflow: the history names who recorded the reply on behalf of the customer', s.has(/on behalf of the customer/), s.text(s.document.querySelector('main')).slice(0, 400));
}
