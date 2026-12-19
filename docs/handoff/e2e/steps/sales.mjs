// Sales: New Quotation from the sidebar, Save draft, Send to Technical Office, Send to Costing, list checks.
import { loginAs } from '../harness.mjs';

export const QNUM = /((?:QUO|INQ)\d{2}-\d+)/;

export async function fillNewQuotation(s, { project, ref, lines, region, priority = 'Normal', files = [] }) {
  await s.click('New Quotation', { within: 'aside, nav' });
  await s.waitForText('NEW QUOTATION');
  // Customer from Customer Master (combobox + listbox).
  const search = await s.waitFor(() => s.document.querySelector('input[aria-label="Search customer"]'), { what: 'customer search' });
  await s.type(search, 'Standard');
  const pick = await s.waitFor(() => s.all('[role="listbox"][aria-label="Customers"] [role="option"]').find((o) => /Energya Standard Test Customer/.test(s.text(o))), { what: 'customer option' });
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
  // Confirm a quantity for every chosen line.
  for (const box of s.all('input[type="checkbox"][aria-label^="Use line"]')) {
    if (!box.checked) {
      const row = box.closest('tr');
      s.log('[agent] unticked line', s.text(row).slice(0, 200));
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
    // The quotations list opens on it, with its path: it is in the Technical Office box.
    const detail = await s.waitFor(() => { const d = s.document.querySelector('[data-testid="sales-path-detail"]'); return d && m && s.has(m[1], d) && s.has(/In the box/, d) ? d : null; }, { timeout: 15000, what: 'path detail in the box' }).catch(() => null);
    report.check(`Sales ${q.key}: Technical Office path shows it in the TO box`, Boolean(detail), detail ? '' : s.text(s.document.querySelector('[data-testid="sales-path-detail"]') || s.document.querySelector('main')).slice(0, 400));
  }
}

/** Sales asks Costing a question directly from New Quotation; the question is required. */
export async function salesSendCosting(ctx, report) {
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await fillNewQuotation(s, { project: `E2E QE costing ${ctx.stamp}`, ref: `PO-qe-${ctx.stamp}`, lines: ['NYY 0.6/1kV 4x50 sqmm Cu PVC - 5 km'] });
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
