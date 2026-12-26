// The steps of the ordinary quotation flow, pressed in the real screens by each department's account.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { as, go, main, mainText, number, OUT } from './lib.mjs';
import { boqFile, pdfFile } from './workbooks.mjs';

export const SALES = 'sales.local.1';
export const SALES_MANAGER = 'sales.local.manager';
export const ENGINEER = 'to.local.1';
export const TO_MANAGER = 'to.mohamed.abdelsattar';
export const COSTING = 'costing.flow.1';
export const COSTING_MANAGER = 'costing.flow.manager';
const settle = (p, ms = 1500) => p.waitForTimeout(ms);
export const lastDialog = (p) => p.getByRole('dialog').last();
/** Confirms the question a decision opens, with a comment when it asks for one. */
export async function confirm(p, comment = 'Flow check.') {
  const d = lastDialog(p);
  await d.waitFor({ timeout: 8000 });
  const reason = d.locator('select');
  if ((await reason.count()) && !(await reason.first().inputValue())) await reason.first().selectOption({ index: 1 });
  const t = d.locator('textarea');
  if (await t.count()) await t.first().fill(comment);
  await d.getByTestId('flow-action-confirm').click();
  await d.waitFor({ state: 'detached', timeout: 40000 });
  await settle(p);
}

/** Sales: New Quotation with the customer's data and the attachment only. `lines`: [[description, metres]]. */
export async function newQuotation({ sales = SALES, customer = 'TC-LOC-001', region = null, lines, project, beforeSend }) {
  const p = await as(sales);
  await go(p, '/internal/new-inquiry', 1500);
  await p.getByPlaceholder('Search name or code').fill(customer);
  await settle(p, 1200);
  await p.getByRole('option').first().click();
  await p.locator('input[type=date]').first().fill('2027-01-20');
  await p.locator('label', { hasText: 'Project' }).locator('input').fill(project);
  if (region) await p.locator('label', { hasText: 'Region' }).locator('select').selectOption({ label: region });
  if (lines) await p.locator('input[type=file]').first().setInputFiles(boqFile(`${project}.xlsx`, lines));
  await settle(p, 800);
  if (beforeSend) await beforeSend(p);
  await p.getByTestId('intake-send-technical-office').click();
  await p.waitForURL(/inquiry=/, { timeout: 40000 });
  await settle(p, 2500);
  const id = new URL(p.url()).searchParams.get('inquiry');
  const text = await mainText(p);
  if (!text.includes(project)) throw new Error('the quotation does not show the project Sales typed');
  const number = /QUO\d\d-\d{5}/.exec(text)?.[0];
  return { id, number, page: p };
}

/** Technical Office manager: Assign the quotation to an engineer. */
export async function assign(q, engineer = 'Eslam Farouk') {
  const m = await as(TO_MANAGER);
  await go(m, '/internal/technical-office?tab=incoming');
  await m.locator('tbody tr', { hasText: q.number }).first().getByRole('button', { name: /^Assign/ }).click();
  const d = lastDialog(m);
  await d.waitFor();
  const select = d.locator('select');
  if (await select.count()) await select.first().selectOption({ label: await d.locator('option', { hasText: engineer }).first().innerText() });
  else await d.getByText(engineer).first().click();
  const ok = d.getByTestId('flow-action-confirm');
  await ((await ok.count()) ? ok : d.getByRole('button', { name: /^Assign/ }).last()).click();
  await settle(m, 2000);
  return m;
}
export async function openTechnical(q, user = ENGINEER) {
  const e = await as(user);
  await go(e, `/internal/technical-office/quotations/${q.id}`, 3500);
  return e;
}
/** Technical Office engineer: Use this on every proposal the agent read from the attachment. */
export async function useProposals(e, count) {
  for (let i = 1; i <= count; i += 1) {
    const n = e.getByText(new RegExp(`^${i}\\. `)).first();
    await n.waitFor({ timeout: 40000 });
    await n.locator('xpath=following::button[normalize-space()="Use this"][1]').click();
    await settle(e, 3000);
  }
}
const cuttingRow = (e) => e.getByTestId('techquote-cutting-row').last();
export async function openDrums(e, line) {
  const show = e.locator(`button[aria-label="Show drums of line ${line}"]`);
  if (await show.count()) { await show.click(); await settle(e, 1500); }
  return cuttingRow(e);
}
/** Technical Office engineer: Cutting & Drums of a line, chosen automatically or as `schedule` [[drum, count, metres]], then Save. */
export async function drums(e, line, { picture, schedule } = {}) {
  const row = await openDrums(e, line);
  if (schedule) {
    const counts = row.getByLabel(/^Number of drums for row/);
    while ((await counts.count()) > schedule.length) { await row.getByLabel(/^Delete drum line/).last().click(); await settle(e, 400); }
    while ((await counts.count()) < schedule.length) { await row.getByRole('button', { name: 'Add Drum Line' }).click(); await settle(e, 400); }
    for (const [i, [code, count, metres]] of schedule.entries()) {
      const tr = row.locator('tr', { has: e.getByLabel(`Number of drums for row ${i + 1}`) }).first();
      const select = tr.locator('select').first();
      await select.selectOption({ label: (await select.locator('option').allInnerTexts()).find((t) => t.startsWith(code)) });
      await tr.getByLabel(/^Number of drums/).fill(String(count));
      await tr.locator('input[type=number]').nth(1).fill(String(metres));
      await settle(e, 500);
    }
  } else {
    await e.getByRole('button', { name: 'Choose drums automatically' }).last().click();
    await settle(e, 1500);
  }
  if (picture) await picture(row);
  const save = e.getByRole('button', { name: 'Save', exact: true });
  if ((await save.count()) && !(await save.last().isDisabled())) { await save.last().click(); await settle(e, 2000); }
  const text = await row.innerText().catch(() => '');
  const hide = e.locator(`button[aria-label="Hide drums of line ${line}"]`);
  if (await hide.count()) { await hide.click(); await settle(e, 400); }
  return text;
}
const tabOf = (e, name) => e.getByRole('tab', { name }).or(e.getByRole('button', { name })).first();
export async function openCablesTab(e) { await tabOf(e, /^Cables/).click(); await settle(e, 1200); }
export async function openContainerTab(e) { await tabOf(e, /^Container/).click(); await settle(e, 1200); return e.getByTestId('techquote-container-plan'); }
/** Technical Office engineer: the container study of the chosen drums (worked out by the application). */
export async function containerStudy(e) {
  const plan = await openContainerTab(e);
  const show = e.getByTestId('techquote-show-container');
  if (await show.count()) await show.click();
  await e.getByTestId('techquote-container-totals').waitFor({ timeout: 90000 });
  await settle(e, 2000);
  return plan;
}
export async function saveContainerPlan(e) {
  await e.getByTestId('techquote-container-save-plan').click();
  await e.getByTestId('techquote-container-saved').waitFor({ timeout: 40000 });
}
export async function release(e, comment = 'The cables and their drums are ready.') {
  await e.getByRole('button', { name: /^Release/ }).click();
  await confirm(e, comment);
}

/** The reason beside a Release that cannot be pressed ('' when it can). */
export async function releaseRefused(e) {
  const button = e.getByRole('button', { name: /^Release/ }).first();
  return (await button.isDisabled()) ? /Before you release:[^\n]*/.exec(await main(e).innerText())?.[0] ?? 'disabled, no reason' : '';
}

export async function openCosting(q, user = COSTING) {
  const p = await as(user);
  await go(p, `/internal/costing?tab=quotation_box&inquiry=${q.id}`, 1500);
  await p.getByTestId('cost-preview').filter({ hasNotText: 'Working out the cost' }).waitFor({ timeout: 90000 });
  await settle(p);
  return p;
}
/** Costing: the rate of each container type ({ '40HQ': 2545.45 }), then Save freight. Returns the freight and the quotation's total as the page shows them. */
export async function enterFreight(p, rates) {
  const line = p.getByTestId('cost-preview-freight');
  for (const [type, rate] of Object.entries(rates)) await line.getByLabel(`Rate of one ${type}`).fill(String(rate));
  await line.getByTestId('freight-save').click();
  await line.getByText('Entered by').waitFor({ timeout: 40000 });
  await settle(p, 1500);
  return { freight: number(await line.getByTestId('freight-total').innerText()), total: number(await line.getByTestId('quotation-total').innerText()) };
}
export async function costingDone(p, comment = 'Costing is ready.') {
  await p.getByRole('button', { name: 'Costing done' }).click();
  await confirm(p, comment);
  await settle(p, 2500);
}

export async function openOffer(q, user = SALES) {
  const p = await as(user);
  await go(p, `/internal/quotations?inquiry=${q.id}&section=offer`, 4000);
  return p;
}
export async function createDraft(p) {
  await p.getByRole('button', { name: 'Create draft' }).first().click();
  await p.getByLabel('Margin % for all cables').waitFor({ timeout: 40000 });
  await settle(p, 1000);
}
/** Sales: margin and discount for the quotation and for single lines ({ 2: { margin, discount } }), then Apply and price. */
export async function price(p, { margin, discount, lines = {} } = {}) {
  if (margin != null) await p.getByLabel('Margin % for all cables').fill(String(margin));
  if (discount != null) await p.getByLabel('Discount % for all cables').fill(String(discount));
  for (const [n, v] of Object.entries(lines)) {
    if (v.margin != null) await p.getByLabel(`Margin % of line ${n}`).fill(String(v.margin));
    if (v.discount != null) await p.getByLabel(`Discount % of line ${n}`).fill(String(v.discount));
  }
  await p.getByRole('button', { name: 'Apply and price' }).click();
  await settle(p, 4500);
}
/** The offer's own panel: lines, margin and discount, alarms and buttons. */
export const offerPanel = (p) => p.getByTestId('v2-quotation-status').locator('xpath=ancestor::*[.//*[normalize-space()="V2 Quotation"]][1]');
export const offerStatus = (p) => p.getByTestId('v2-quotation-status').first().innerText();
/** Whether the signed-in person can press Issue now. */
export async function canIssue(p) {
  const b = p.getByRole('button', { name: 'Issue', exact: true });
  for (let i = 0; i < (await b.count()); i += 1) if ((await b.nth(i).isVisible()) && !(await b.nth(i).isDisabled())) return true;
  return false;
}
/** Sales: Export Final Commercial Offer PDF. Returns its text and, where pdftoppm is installed, a picture of its first page. */
export async function offerPdf(p, name) {
  const [download] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.getByRole('button', { name: 'Export Final Commercial Offer PDF' }).first().click()]);
  const file = path.join(OUT, `${name}.pdf`);
  await download.saveAs(file);
  const { getDocument } = await import(createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.mjs'));
  const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i += 1) text += ` ${(await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ')}`;
  fs.rmSync(file.replace(/\.pdf$/, '.jpg'), { force: true });
  try { execFileSync('pdftoppm', ['-jpeg', '-r', '80', '-f', '1', '-l', '1', '-singlefile', file, file.replace(/\.pdf$/, '')], { stdio: 'ignore' }); } catch { /* no picture without it */ }
  const image = file.replace(/\.pdf$/, '.jpg');
  return { text: text.replace(/\s+/g, ' '), image: fs.existsSync(image) ? image : null, pages: doc.numPages };
}
export async function approvePricing(m, reason) {
  const box = m.getByTestId('v2-quotation-alarm-reason');
  if (reason && (await box.count())) await box.fill(reason);
  await m.getByRole('button', { name: /Approve pricing/ }).last().click();
  await settle(m, 3500);
}
export async function issue(p) {
  await p.getByRole('button', { name: 'Issue', exact: true }).first().click();
  await settle(p, 1500);
  const d = p.getByRole('dialog');
  if (await d.count()) await d.last().getByRole('button', { name: /Issue/ }).last().click();
  await settle(p, 5500);
}
/** Sales: records what the customer answered. reply: ACCEPT | REJECT | CLARIFY (the values of the choices on the screen). */
export async function customerReply(p, reply, { po, reason } = {}) {
  await p.getByRole('button', { name: /^(Record customer reply|Approve offer)$/ }).first().click();
  await settle(p, 1000);
  const d = lastDialog(p);
  await d.locator(`input[value^=${reply}]`).check();
  if (po) await d.getByLabel(/PO \/ reference/).fill(po);
  const t = d.locator('textarea');
  if (reason && (await t.count())) await t.first().fill(reason);
  return { dialog: d, send: async () => { await d.getByRole('button', { name: 'Record reply' }).click(); await settle(p, 4000); } };
}
export async function salesOrder(p) {
  await p.getByRole('button', { name: /Create Sales Order/i }).first().click();
  await settle(p, 3500);
}
/** Costing > Bulk import: choose the kind, the file, then Next until Apply. */
export async function bulkImport(p, kind, upload) {
  await go(p, '/internal/costing?tab=bulk_import');
  await p.locator('input[name="bulk-kind"]').locator('xpath=..').filter({ hasText: kind }).first().click();
  const next = p.getByRole('button', { name: 'Next', exact: true });
  await next.click();
  await next.click();
  await p.locator('input[type=file]').first().setInputFiles(upload);
  await p.waitForTimeout(2500);
  const apply = p.getByRole('button', { name: 'Apply Import' });
  for (let i = 0; i < 5 && !(await apply.count()); i += 1) { await next.click(); await p.waitForTimeout(400); }
  await apply.click();
  await p.getByText(/import applied successfully/i).waitFor({ timeout: 40000 });
}


/** Technical Office engineer: Add cable > Build via Parameters, for a cable the Cable Master does not have. */
export async function buildByParameters(e, values, metres) {
  await e.getByTestId('techquote-open-add-cable').click();
  const box = e.getByTestId('techquote-add-cable');
  await box.getByLabel('Required length').fill(String(metres));
  await e.getByRole('button', { name: 'Build via Parameters' }).click();
  await settle(e, 1500);
  for (const [label, wanted] of values) {
    const index = await box.locator('select').evaluateAll((all, l) => all.findIndex((x) => (x.parentElement.innerText || '').split('\n')[0].replace(/^\d+\.\s*/, '').startsWith(l)), label);
    const target = box.locator('select').nth(index);
    const option = (await target.locator('option').allInnerTexts()).find((t) => (wanted instanceof RegExp ? wanted.test(t) : t === wanted));
    await target.selectOption({ label: option });
    await settle(e, 250);
  }
  return box;
}
/** Technical Office engineer: a custom line's Save as a new cable, with its BOM. */
export async function saveNewCable(e, line, cable) {
  const show = e.locator(`button[aria-label="Show drums of line ${line}"]`);
  if (await show.count()) { await show.click(); await settle(e, 1200); }
  await e.getByTestId('techquote-new-cable-open').click();
  const box = e.getByTestId('techquote-new-cable');
  await box.getByRole('button', { name: 'Save cable & BOM' }).waitFor();
  const put = (label, v) => box.locator('label', { hasText: label }).locator('input').first().fill(String(v));
  await put('Material number (cable)', cable.material);
  await put('Cable description', cable.description);
  await put('Outer diameter (mm)', cable.diameter);
  await put('Weight (kg/km)', cable.weight);
  for (const [i, [code, kg, stage]] of cable.bom.entries()) {
    if (i) await box.getByRole('button', { name: 'Add material' }).click();
    const raw = box.getByLabel(`BOM line ${i + 1} raw material`);
    await raw.fill(code);
    await box.getByRole('option').filter({ hasText: new RegExp(`^${code} `) }).first().click();
    await box.getByLabel(`BOM line ${i + 1} quantity`).fill(String(kg));
    await box.getByLabel(`BOM line ${i + 1} process stage`).selectOption(stage);
  }
  return box;
}
export async function addBuiltCable(e, box) {
  await box.getByRole('button', { name: 'Use as custom cable' }).click();
  await settle(e);
  await box.getByRole('button', { name: 'Keep as new cable' }).click();
  await settle(e, 3500);
}
export async function uploadTds(e, line) {
  await e.locator(`input[type=file][aria-label="Upload TDS of line ${line}"]`).setInputFiles(pdfFile(`TDS line ${line}.pdf`));
  await e.getByText('Uploaded').first().waitFor({ timeout: 30000 });
  await settle(e);
}
