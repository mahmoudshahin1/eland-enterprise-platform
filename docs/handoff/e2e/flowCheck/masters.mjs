// Enters the invented data through the application's screens, by the person who does it in real work, with a picture of
// each. What has no screen is done with one call of the same server route and is listed as a finding ("no screen").
import { as, api, go, main, opened, put, start, stop, Scenario } from './lib.mjs';
import { BOM_CONFLICT, CABLES, DRUMS, FREIGHT, FX, LME, MATERIALS, PARAMETERS, PRICING_RULE, SCRAP, SETTINGS, TODAY } from './data.mjs';
import { FINDINGS } from './findings.mjs';
import { bulkImport } from './flow.mjs';
import { bomFile, cableFile, rawMaterialsFile } from './workbooks.mjs';

const only = process.argv.slice(2);
const parts = {};

parts.materials = async (sc) => {
  const p = await as('costing.flow.manager');
  await bulkImport(p, 'Raw Materials', rawMaterialsFile(MATERIALS));
  await sc.step('التسعير', 'رفع ملف الخامات (10 خامات) من Bulk Import', p);
  await go(p, '/internal/costing?tab=raw_materials');
  await p.getByText('FC-CU').first().waitFor().catch(() => {});
  const listed = Number(/of (\d+) entries/.exec(await main(p).innerText())?.[1]);
  sc.check('كل الخامات ظهرت', listed === MATERIALS.length, { expected: MATERIALS.length, shown: listed });
};

parts.prices = async (sc) => {
  const p = await as('costing.flow.manager');
  await go(p, '/internal/costing?tab=raw_material_prices');
  for (const m of MATERIALS.filter((x) => x.price != null)) {
    await p.getByRole('button', { name: 'Add Price' }).click();
    await put(p, 'Raw Material Code', m.code);
    await put(p, 'Unit Price', m.price);
    await put(p, 'Currency', m.currency);
    await put(p, 'UOM', 'kg');
    await put(p, 'Effective From', TODAY);
    if (m.code === 'FC-SWA') await sc.step('التسعير', 'سعر خامة بالكيلو من Add Price (الوحدة kg)', p);
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    await p.waitForTimeout(900);
  }
  for (const m of MATERIALS.filter((x) => x.price != null)) {
    await p.getByPlaceholder(/Search by material/).fill(m.code);
    const row = p.locator('tbody tr', { hasText: m.code }).first();
    await row.getByRole('button', { name: 'Actions' }).click();
    await p.getByText('Submit / Approve').first().click();
    await p.waitForTimeout(1200);
  }
  await p.waitForTimeout(800);
  await p.getByPlaceholder(/Search by material/).fill('');
  await p.locator('label', { hasText: 'Approval Status' }).locator('select').selectOption('APPROVED');
  await p.waitForTimeout(500);
  await sc.step('مدير التسعير', 'كل الأسعار معتمدة وبالكيلو', p);
  const priced = MATERIALS.filter((m) => m.price != null).length;
  const shown = Number(/of (\d+) entries/.exec(await main(p).innerText())?.[1]);
  sc.check('كل الأسعار اعتمدت', shown === priced, { expected: priced, shown });
};

parts.cables = async (sc) => {
  const e = await as('to.local.1');
  await go(e, '/internal/technical-office?tab=cable-import');
  await e.getByLabel('Template file').setInputFiles(cableFile('FC cables.xlsx', CABLES, DRUMS));
  await e.getByTestId('cable-import-upload').click();
  await e.getByTestId('cable-import-notice').waitFor();
  await sc.step('مهندس المكتب الفني', 'رفع ملف الكابلات: 5 كابلات والـ BOM و4 درامات', e);
  const m = await as('to.aya');
  await go(m, '/internal/technical-office?tab=cable-import');
  await sc.step('مدير المكتب الفني', 'مراجعة الملف: كل كابل بمواصفاته والـ BOM', m, { full: true });
  await m.getByTestId('cable-import-approve').first().click();
  await m.getByTestId('cable-import-notice').waitFor({ timeout: 40000 });
  const notice = await m.getByTestId('cable-import-notice').innerText();
  await sc.step('مدير المكتب الفني', 'اعتماد الملف', m);
  sc.check('5 كابلات و4 درامات اتضافوا', /5 new cables created/.test(notice) && /4 drums added/.test(notice), { expected: '5 + 4', shown: notice });
};

parts.conflict = async (sc) => {
  const p = await as('costing.flow.manager');
  await bulkImport(p, 'Cable BOM', bomFile('FC second weight.xlsx', BOM_CONFLICT.weights.map((kg) => [BOM_CONFLICT.material, BOM_CONFLICT.raw, kg])));
  await sc.step('التسعير', 'ملف BOM فيه وزنين لنفس الخامة على كابل الجهد المتوسط', p);
};

parts.drumPrices = async (sc) => {
  const p = await as('costing.flow.1');
  await go(p, '/internal/costing?tab=costsheet_parameters');
  await p.getByRole('tab', { name: /Drum prices/ }).click();
  await p.waitForTimeout(900);
  for (const d of DRUMS.filter((x) => x.price != null)) {
    await p.getByLabel(`Price of drum ${d.code}`).fill(String(d.price));
    const cur = p.getByLabel(`Currency of drum ${d.code}`);
    await cur.selectOption('LE').catch(() => cur.fill('LE'));
    await p.locator('tr', { has: p.getByLabel(`Price of drum ${d.code}`) }).getByRole('button', { name: 'Save' }).click();
    await p.waitForTimeout(700);
  }
  await sc.step('التسعير', 'أسعار الدرامات الفاضية (FC-D12 من غير سعر عن قصد)', p);
};

parts.settings = async (sc) => {
  const p = await as('costing.flow.manager');
  await go(p, '/internal/costing?tab=costsheet_parameters');
  const tab = async (name) => { await p.getByRole('tab', { name }).click(); await p.waitForTimeout(900); };
  await tab(/Estimate settings/);
  await put(p, 'Manufacturing overhead (%)', String(SETTINGS.moh));
  await put(p, 'Finance cost (%)', String(SETTINGS.fin));
  await put(p, 'G&A and marketing (%)', String(SETTINGS.ga));
  await put(p, 'Insurance rate (%)', String(SETTINGS.insurance));
  await put(p, 'Exchange rate basis', 'SELL');
  await put(p, 'Margin mode', 'MARGIN_ON_PRICE');
  await p.getByRole('button', { name: 'Save settings' }).click();
  await p.waitForTimeout(1200);
  await sc.step('التسعير', 'نسب المصاريف: تصنيع 5% وتمويل 2% وإدارة 3%', p);
  await tab(/Raw-material cost parameters/);
  for (const x of PARAMETERS) {
    const row = p.locator('tr', { has: p.getByRole('button', { name: 'Add', exact: true }) });
    await row.getByLabel('Raw material code').fill(x.code);
    await row.getByLabel('Add-on per tonne').fill(String(x.addon));
    await row.getByLabel('Clearance percent').fill(String(x.clearancePct));
    await p.getByRole('button', { name: 'Add', exact: true }).click();
    await p.waitForTimeout(900);
  }
  await sc.step('التسعير', 'زيادات المعدن على سعر البورصة (Add-on والتخليص)', p);
  await tab(/Scrap rules/);
  for (const r of SCRAP) {
    const wanted = [['PERCENT', r.percent], ...(r.fixedM ? [['FIXED_LENGTH_M', r.fixedM]] : []), ...(r.perCutM ? [['PER_CUT_M', r.perCutM]] : [])];
    const form = p.getByRole('button', { name: 'Add rule' }).locator('xpath=ancestor::*[.//button[normalize-space()="Add part"]][1]');
    await form.getByPlaceholder('CONDUCTOR').fill(r.name);
    await form.locator('label', { hasText: 'Description' }).locator('input').fill(`Flow check ${r.name}`);
    while ((await form.getByLabel('Scrap kind').count()) < wanted.length) await form.getByRole('button', { name: 'Add part' }).click();
    for (const [i, [kind, value]] of wanted.entries()) {
      await form.getByLabel('Scrap kind').nth(i).selectOption(kind);
      await form.getByLabel(/Scrap (percent|value)/).nth(i).fill(String(value));
    }
    await form.getByRole('button', { name: 'Add rule' }).click();
    await p.waitForTimeout(900);
  }
  await sc.step('التسعير', 'قواعد الهالك (scrap) لكل نوع خامة', p, { full: true });
};

parts.rates = async (sc) => {
  const p = await as('costing.flow.manager');
  await go(p, '/internal/costing?tab=exchange_rates');
  for (const [cur, rate] of Object.entries(FX)) {
    await p.getByRole('button', { name: 'Add Rate' }).click();
    await put(p, 'From Currency', cur).catch(() => p.getByLabel('From Currency').last().fill(cur));
    await put(p, 'Rate to Base (LE)', String(rate));
    await put(p, 'Effective From', TODAY).catch(() => {});
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    await p.waitForTimeout(1000);
  }
  await sc.step('التسعير', 'أسعار العملات: الدولار 50 واليورو 55، مسودة', p);
  const menu = p.locator('tbody tr').first().getByRole('button', { name: 'Actions' });
  if (await menu.count()) { await menu.click(); await p.waitForTimeout(500); }
  const buttons = (await p.locator('button, [role=menuitem]').allInnerTexts()).join(' | ');
  await p.keyboard.press('Escape');
  const list = await api(p, 'GET', '/api/admin/costing/exchange-rates');
  const rows = (list.body?.rates || list.body?.exchangeRates || list.body?.items || (Array.isArray(list.body) ? list.body : [])).filter((r) => r.workflowStatus === 'DRAFT');
  const submitted = [];
  for (const r of rows) submitted.push((await api(p, 'POST', `/api/admin/costing/exchange-rates/${r.id}/submit`, {})).status);
  sc.check('زرار إرسال سعر العملة للاعتماد موجود', /\bSubmit\b/.test(buttons), { expected: 'Submit', shown: /\bEdit\b/.test(buttons) ? 'Edit only' : buttons, known: /\bEdit\b/.test(buttons) ? 'F5' : null });
  await go(p, '/internal/costing?tab=exchange_rates');
  await p.getByRole('button', { name: /^Approve all/ }).click();
  await p.waitForTimeout(1800);
  await sc.step('مدير التسعير', 'اعتماد أسعار العملات', p);
  const rows2 = (await p.locator('tbody tr').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  for (const [cur, rate] of Object.entries(FX)) sc.check(`سعر ${cur} معتمد`, rows2.some((t) => t.includes(cur) && /\bapproved\b/i.test(t) && new RegExp(`\\b${rate}(\\.0+)?\\b`).test(t)), { expected: `${cur} ${rate} approved`, shown: `${rows2.join(' / ')} (${submitted.join(',')})` });
};

parts.metals = async (sc) => {
  const p = await as('costing.flow.manager');
  await go(p, '/internal/master-data?tab=metals');
  const d = new Date();
  const day = `${String(d.getUTCDate()).padStart(2, '0')} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${String(d.getUTCFullYear()).slice(2)}`;
  await p.getByPlaceholder(/Optional extracted table text/).fill(`LME Official Prices\n${day} | Cash Ask | 3M Ask\nCopper (${day}) | ${LME.CU}.00 | ${LME.CU + 50}.00\nAluminium (${day}) | ${LME.AL}.00 | ${LME.AL + 20}.00`);
  await p.getByRole('button', { name: 'Start review' }).click();
  await p.waitForTimeout(2500);
  for (const name of ['Approve', 'Publish']) { await p.getByRole('button', { name, exact: true }).last().click(); await p.waitForTimeout(2000); }
  await sc.step('التسعير', 'أسعار البورصة: نحاس 9,800 وألومنيوم 2,600 دولار للطن', p, { full: true });
};

parts.pricingRules = async (sc) => {
  const p = await as('costing.flow.manager');
  await go(p, '/internal/costing?tab=pricing_rules');
  for (const cur of ['LE', 'EUR']) {
    await p.getByRole('button', { name: 'New Pricing Rule' }).click();
    await p.waitForTimeout(600);
    await p.getByLabel('Scope', { exact: true }).last().selectOption('GLOBAL');
    await put(p, 'Rule Method', 'GROSS_MARGIN');
    await put(p, 'Rule Percentage', String(PRICING_RULE.marginPct));
    const c = p.getByLabel('Rule Currency').last();
    await c.selectOption(cur).catch(() => c.fill(cur));
    await put(p, 'Rule Effective From', TODAY).catch(() => {});
    if (cur === 'LE') await sc.step('مدير التسعير', 'قاعدة التسعير: مارجن 20%', p);
    await p.getByRole('button', { name: 'Create', exact: true }).click();
    await p.waitForTimeout(1500);
  }
  for (const action of ['Submit', 'Approve']) {
    for (const cur of ['LE', 'EUR']) {
      await p.locator('tbody tr', { has: p.locator('td').filter({ hasText: new RegExp(`^${cur}$`) }) }).first().getByRole('button', { name: 'Actions' }).click();
      await p.getByText(action, { exact: true }).last().click();
      await p.waitForTimeout(1300);
    }
  }
  await sc.step('مدير التسعير', 'قاعدتين التسعير معتمدين', p);
  sc.check('القاعدتين معتمدين', (await p.locator('tbody tr').allInnerTexts()).filter((t) => /APPROVED|Approved/.test(t)).length >= 2);
};

parts.shipping = async (sc) => {
  const p = await as('admin.test');
  await go(p, '/internal/master-data?tab=shipping', 3500);
  const card = p.getByRole('heading', { name: 'Shipping Cost Master' }).locator('xpath=..');
  const at = (label) => card.locator('label', { hasText: new RegExp(`^\\s*${label}`) }).locator('select, input').first();
  const pick = async (label, wanted) => {
    const s = at(label);
    const option = (await s.locator('option').allInnerTexts()).find((t) => wanted.test(t));
    if (!option) throw new Error(`Shipping Cost: no ${label} like ${wanted}`);
    await s.selectOption({ label: option });
  };
  for (const [type, amount] of FREIGHT.rates) {
    await pick('Customer', new RegExp(FREIGHT.customer));
    await pick('Delivery Point', new RegExp(`^${FREIGHT.point}$`));
    await pick('Incoterm', new RegExp(`^${FREIGHT.incoterm}`));
    await pick('Container Type', new RegExp(`^${type}$`));
    await at('Shipping Cost').fill(String(amount));
    await at('Currency').fill('USD');
    await p.getByRole('button', { name: 'Save New Rate' }).click();
    await p.waitForTimeout(1500);
  }
  await sc.step('مدير النظام', 'أسعار الشحن الوهمية لعميل التصدير، لكل نوع container', card);
  const saved = await p.locator('tbody tr', { hasText: FREIGHT.name }).count();
  sc.check('أسعار الشحن اتسجلت', saved === FREIGHT.rates.length, { expected: FREIGHT.rates.length, shown: saved });
};

await start();
const all = new Scenario('00-data', 'تجهيز الداتا الوهمية من شاشات السيستم');
if (only.length) all.key = `00-data-${only.join('-')}`;
try {
  for (const [name, fn] of Object.entries(parts)) if (!only.length || only.includes(name)) { console.log(`-- ${name}`); await fn(all); }
} catch (e) { all.crash(e); }
for (const [user, p] of opened()) all.answers(user, p);
if (!only.length && !all.error) {
  const met = new Set(all.steps.flatMap((s) => s.checks.map((c) => c.known)));
  const gone = Object.entries(FINDINGS).filter(([id, f]) => f.in === 'data' && !met.has(id)).map(([id]) => id);
  if (gone.length) console.log(`\nNo longer seen, take out of findings.mjs: ${gone.join(', ')}`);
}
await stop();
process.exit(all.failed ? 1 : 0);
