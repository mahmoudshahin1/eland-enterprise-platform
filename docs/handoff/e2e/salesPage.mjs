// The Sales list and the one Sales quotation page (R2, src/components/sales-quotation/SalesQuotationPage.tsx), as the
// steps drive them: a list row opens the quotation's own page; its header has the number and version, where it is now,
// the facts and the steps (the one next step is `sales-next-step`, the others `sales-step-<key>`); the sections are
// tabs ("Quotation sections"), each kept in the address. Helpers only (not steps): this file is outside steps/.

const LIST = '/internal/quotations?tab=quotations';

// ---------- the list ----------
export const pathTable = (s) => s.document.querySelector('[data-testid="sales-path-table"]');
export function pathRows(s) {
  const t = pathTable(s);
  return t ? s.all('tbody tr', t).filter((tr) => tr.getAttribute('data-testid') !== 'sales-path-version-row') : [];
}
export const pathRow = (s, number) => pathRows(s).find((tr) => s.has(number, tr)) || null;
/** The list's column headings, in order. */
export const pathHeads = (s) => (pathTable(s) ? s.all('thead th', pathTable(s)).map((th) => s.text(th)) : []);
/** One cell of a list row by its column heading (columns found by name, so a new column does not shift the checks). */
export function pathCell(s, row, heading) {
  const i = pathHeads(s).indexOf(heading);
  const cells = row ? s.all(':scope > td', row) : [];
  return i >= 0 && cells[i] ? s.text(cells[i]) : '';
}

/** The Quotations list with everybody's quotations (a Sales manager owns none, so "Mine" would be empty). */
export async function openList(s, { search } = {}) {
  const back = s.document.querySelector('[data-testid="sales-back-to-quotations"]');
  if (back) await s.click(back, { settle: 800 });
  if (search) await s.go(`${LIST}&scope=all&q=${encodeURIComponent(search)}`);
  else {
    const tab = s.all('[role="tablist"][aria-label="Sales workspace"] button[role="tab"]').find((b) => s.text(b) === 'Quotations');
    if (tab && tab.getAttribute('aria-selected') !== 'true') await s.click(tab, { settle: 800 });
    else if (!tab) await s.go(LIST);
  }
  const all = await s.waitFor(() => s.all('[role="radiogroup"][aria-label="Whose quotations"] [role="radio"]').find((b) => s.text(b) === 'All'), { what: 'Whose quotations', timeout: 20000 });
  if (all.getAttribute('aria-checked') !== 'true') await s.click(all, { settle: 800 });
  await s.waitFor(() => pathTable(s), { what: 'Sales quotations list', timeout: 20000 });
}

// ---------- the page ----------
export const page = (s) => s.document.querySelector('[data-testid="sales-quotation-page"]');
export const header = (s) => s.document.querySelector('[data-testid="sales-quotation-header"]');
/** "Quotation QUO26-00012 · V2" */
export function headerTitle(s) {
  const h = header(s);
  const t = h && h.querySelector('h1');
  return t ? s.text(t) : '';
}
export const whereNow = (s) => s.text(s.document.querySelector('[data-testid="sales-quotation-where-now"]') || s.document.createElement('i'));
export function stepButtons(s) {
  const st = s.document.querySelector('[data-testid="sales-quotation-steps"]');
  return st ? s.all('button', st) : [];
}
export const stepLabels = (s) => stepButtons(s).map((b) => `${s.text(b)}${b.disabled ? ' (off)' : ''}`);
export const stepButton = (s, label) => stepButtons(s).find((b) => s.text(b) === label) || null;
export const nextStep = (s) => s.document.querySelector('[data-testid="sales-next-step"]');
export const nextStepText = (s) => (nextStep(s) ? s.text(nextStep(s)) : '');

/** Waits for the page of this quotation (and version, when given) with its flow loaded. */
export function waitPage(s, number, version) {
  const want = version ? `Quotation ${number} · V${version}` : `Quotation ${number} ·`;
  return s.waitFor(() => (page(s) && headerTitle(s).startsWith(want) ? page(s) : null), { what: `Sales quotation page ${want}`, timeout: 20000 });
}

/** Opens a quotation from the list by pressing its row (the list must be on screen). */
export async function openFromList(s, number, version) {
  const row = await s.waitFor(() => pathRow(s, number), { what: `list row ${number}`, timeout: 15000 });
  await s.click(row, { settle: 800 });
  return waitPage(s, number, version);
}

const sectionTabs = (s) => s.all('[role="tablist"][aria-label="Quotation sections"] [role="tab"]');
/** Presses a section tab (Details, Lines, Technical Office & Costing, Offer, Drums & cutting, Versions, Workflow). */
export async function openSection(s, label) {
  const tab = await s.waitFor(() => sectionTabs(s).find((t) => s.text(t) === label), { what: `section ${label}`, timeout: 15000 });
  if (tab.getAttribute('aria-selected') !== 'true') await s.click(tab, { settle: 800 });
  await s.waitFor(() => tab.getAttribute('aria-selected') === 'true', { what: `section ${label} selected`, timeout: 10000 });
}

/** Technical Office & Costing, with its progress tracker loaded. */
export async function openTechnical(s) {
  await openSection(s, 'Technical Office & Costing');
  await s.waitFor(() => s.document.querySelector('[data-testid="sales-technical-section"] [data-testid="flow-tracker"]'), { what: 'Technical Office & Costing section', timeout: 15000 });
  return s.document.querySelector('[data-testid="sales-technical-section"]');
}

/** The result line (Technical Office or Costing) of the Technical Office & Costing section: its state and text. */
export function result(s, which) {
  const el = s.document.querySelector(`[data-testid="sales-result-${which}"]`);
  return { state: el ? el.getAttribute('data-state') : null, text: el ? s.text(el) : '' };
}

// ---------- the offer (Offer section panel; its steps are pressed in the page header) ----------
export const offerPanel = (s) => s.document.querySelector('[data-testid="v2-quotation-section"]');
export const offerText = (s) => (offerPanel(s) ? s.text(offerPanel(s)) : '');
/** "Not priced yet", "Priced, waiting for approval", "Pricing approved", "Issued on ...". */
export const offerStatus = (s) => s.text(s.document.querySelector('[data-testid="v2-quotation-status"]') || s.document.createElement('i'));
const offerMessage = (s) => s.text((offerPanel(s) && offerPanel(s).querySelector('[role="status"]')) || s.document.createElement('i'));

const STEP_POST = { 'Create draft': '', Price: '/price', 'Approve pricing': '/approve', Issue: '/issue' };
const STEP_DONE = { 'Create draft': 'Draft created.', Price: 'Priced.', 'Approve pricing': 'Pricing approved.', Issue: 'Quotation issued.' };

/**
 * Presses an offer step (Create draft, Price, Approve pricing, Issue) in the page header, where the page offers it,
 * and waits for the server's answer and the panel's done line. Returns what was pressed and what came back.
 */
export async function pressOfferStep(s, q, label) {
  const btn = stepButton(s, label);
  if (!btn || btn.disabled) return { pressed: false, offered: Boolean(btn), title: btn ? btn.title : '', statuses: [], text: offerText(s), status: offerStatus(s), steps: stepLabels(s) };
  const n1 = s.requests.length;
  const path = `/api/v2/inquiries/${q.id}/quotation${STEP_POST[label]}`;
  await s.click(btn, { settle: 800 });
  await s.waitFor(() => s.requests.slice(n1).some((r) => r.method === 'POST' && r.url.split('?')[0] === path), { what: `${label} posted`, timeout: 20000 }).catch(() => {});
  await s.waitFor(() => offerMessage(s) === STEP_DONE[label] || (offerPanel(s) && offerPanel(s).querySelector('.border-red-200')), { what: `${label} done`, timeout: 20000 }).catch(() => {});
  await s.settle(1000);
  const statuses = s.requests.slice(n1).filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.url.split('?')[0]} ${r.status}`);
  return { pressed: true, statuses, posted: statuses.some((x) => x.startsWith(`POST ${path} 2`)), message: offerMessage(s), text: offerText(s), status: offerStatus(s), steps: stepLabels(s) };
}

/** Opens a quotation's page from the list (searched by its number) on its Offer section, with the offer panel loaded. */
export async function openOffer(s, q) {
  await openList(s, { search: q.number });
  await openFromList(s, q.number);
  await openSection(s, 'Offer');
  await s.waitFor(() => offerPanel(s), { what: 'the offer panel', timeout: 20000 }).catch(() => {});
}

/** Waits until the page header offers this step (enabled); null when it does not within the time. */
export function waitStep(s, label, timeout = 20000) {
  return s.waitFor(() => { const b = stepButton(s, label); return b && !b.disabled ? b : null; }, { what: `the ${label} step`, timeout }).catch(() => null);
}
/** The offer's line in the header in place of a step (at Approve pricing: "waiting for a Sales manager ..."). */
export const offerNote = (s) => s.text(s.document.querySelector('[data-testid="sales-offer-note"]') || s.document.createElement('i'));
