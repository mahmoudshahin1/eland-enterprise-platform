import fs from 'node:fs';
import { as, go, main, mainText, MAILS, number, state } from './lib.mjs';
import * as F from './flow.mjs';
import { checkContainers, checkCost, checkDrums, checkTyped, shownFreight } from './figures.mjs';
import { cableOf, linePrice, round2 } from './expected.mjs';
import { LATE_BOM, NEW_CABLE, PRICING_RULE } from './data.mjs';
import { bomFile, cableFile } from './workbooks.mjs';

const LV = cableOf('99000001');
const ARMOURED = cableOf('99000002');
const MV = cableOf('99000003');
const CONTROL = cableOf('99000004');
const LSHF = cableOf('99000005');
const has = async (sc, p, name, pattern, known) => { const t = await mainText(p); sc.check(name, pattern.test(t), { expected: pattern.source, shown: (pattern.exec(t) ?? [t.slice(0, 200)])[0], known }); };
/** From a new quotation to Costing, for scenarios whose subject comes later. */
async function toCosting(project, lines) {
  const q = await F.newQuotation({ project, lines: lines.map(([c, m]) => [c.designation, m]) });
  await F.assign(q);
  const e = await F.openTechnical(q);
  await F.useProposals(e, lines.length);
  for (let i = 1; i <= lines.length; i += 1) await F.drums(e, i);
  return { q, e };
}

/** The offer total the page shows. */
const offerTotal = async (p) => number(await p.getByTestId('sales-quotation-offer-total').innerText());

/** Σ of the lines' prices from the hand costs, at one margin and discount or at each line's own ([[margin, discount], ...]). */
const priceOf = (costs, margin, discount) => round2(costs.reduce((a, c, i) => a + (Array.isArray(margin) ? linePrice(c.hand, ...margin[i]) : linePrice(c.hand, margin, discount)), 0));
const money = (x) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const notIssuable = async (sc, p, name) => { const can = await F.canIssue(p); sc.check(name, !can, { expected: 'no Issue', shown: can ? 'Issue' : 'no Issue' }); };
/** Sales: the PDF the customer gets, against the total and the drums of each line ([{ cable, drums }], in the order Sales asked). */
async function checkPdf(sc, p, total, lines) {
  const pdf = await F.offerPdf(p, `${sc.key}-offer`);
  await sc.stepFile('السيلز', 'العرض اللي بيتبعت للعميل (PDF)', pdf.image);
  sc.check('نفس الإجمالي في الـ PDF', pdf.text.includes(money(total)), { expected: money(total), shown: /Grand Total.{0,60}/.exec(pdf.text)?.[0] });
  const codes = [...pdf.text.matchAll(/Code: (\d+)/g)].map((m) => m[1]);
  for (const [i, { cable, drums }] of lines.entries()) {
    const shown = new RegExp(`Code: ${cable.materialNumber} · ((?:[\\d,]+ Drums? x [\\d,.]+ m[\\s,+&]*)+)`).exec(pdf.text)?.[1].trim() ?? 'none';
    const stated = [...shown.matchAll(/([\d,]+) Drums? x ([\d,.]+) m/g)].reduce((a, m) => a + number(m[1]) * number(m[2]), 0);
    const metres = drums.reduce((a, d) => a + d.count * d.metres, 0);
    const count = drums.reduce((a, d) => a + d.count, 0);
    // Finding F11: every drum is written with the length of the first one.
    sc.check(`أمتار الكابل ${i + 1} على الدرامات في الـ PDF`, stated === metres, { expected: `${metres.toLocaleString('en-US')} m`, shown: `${shown} = ${stated.toLocaleString('en-US')} m`, known: shown === `${count} Drums x ${drums[0].metres} m` ? 'F11' : null });
  }
  if (lines.length > 1) sc.check('ترتيب الكابلات في الـ PDF زي الطلب', codes.join() === lines.map((l) => l.cable.materialNumber).join(), { expected: lines.map((l) => l.cable.materialNumber).join(' , '), shown: codes.join(' , '), known: codes.join() === lines.map((l) => l.cable.materialNumber).reverse().join() ? 'F12' : null });
  return pdf;
}
/** Sales, after Costing done: draft, margin and discount, the total against the hand calculation, Issue. */
async function offerAndIssue(sc, q, costs, { user = F.SALES, margin = 20, discount = 0, currency = 'جنيه' } = {}) {
  const p = await F.openOffer(q, user);
  await F.createDraft(p);
  await F.price(p, { margin, discount });
  sc.figure(`إجمالي العرض (${currency})`, priceOf(costs, margin, discount), await offerTotal(p), 0.03);
  await F.issue(p);
  await sc.step('السيلز', `العرض اتصدر بمارجن ${margin}%${discount ? ` وخصم ${discount}%` : ''}`, main(p));
  await has(sc, p, 'العرض صدر', /Issued on|Quotation issued/);
  return p;
}

async function s1(sc) {
  const q = await F.newQuotation({ project: 'Flow check 1', lines: [[LV.designation, 2400], [ARMOURED.designation, 2900]], beforeSend: (p) => sc.step('السيلز', 'New Quotation: بيانات العميل والملف بس، من غير اختيار كابل', main(p)) });
  state.set({ s1: { id: q.id, number: q.number } });
  await sc.step('السيلز', `اتبعت للمكتب الفني برقم ${q.number}`, main(q.page));
  const m = await F.assign(q);
  await sc.step('مدير المكتب الفني', 'وزّعه على مهندس', main(m));
  const e = await F.openTechnical(q);
  await sc.step('مهندس المكتب الفني', 'السيستم قرا الملف واقترح كابل لكل بند', main(e));
  await F.useProposals(e, 2);
  await F.drums(e, 1, { picture: (row) => sc.step('مهندس المكتب الفني', 'اختيار الدرامات للكابل الأول', row) });
  await F.drums(e, 2, { picture: (row) => sc.step('مهندس المكتب الفني', 'الكابل التاني 2,900 متر: محتاج درامين', row) });
  const d1 = await checkDrums(sc, e, 1, LV, 2400);
  const d2 = await checkDrums(sc, e, 2, ARMOURED, 2900);
  const plan = await F.containerStudy(e);
  await sc.step('مهندس المكتب الفني', 'الـ container study', plan);
  await checkContainers(sc, plan, [{ cable: LV, drums: d1 }, { cable: ARMOURED, drums: d2 }]);
  await F.saveContainerPlan(e);
  await F.openCablesTab(e);
  const broke = e.failures.filter((f) => /^page error: .*removeChild/.test(f));
  e.failures = e.failures.filter((f) => !broke.includes(f));
  sc.check('مفيش غلطة في المتصفح بعد قفل الـ 3D', !broke.length, { expected: 'none', shown: broke[0] ?? 'none', known: 'F7' });
  await F.release(e);
  await sc.step('مهندس المكتب الفني', 'بعته للكوستنج، والـ TDS مش إجباري', main(e));

  const c = await F.openCosting(q);
  await sc.step('التسعير', 'اللي الكوستنج بيشوفه: الكابلات والدرامات وعدد الـ containers', c.getByTestId('costing-technical-view'));
  await sc.step('التسعير', 'التكلفة: كل كابل بالـ BOM وسعر الكيلو والهالك والدرامات والمصاريف', c.getByTestId('cost-preview'), { wide: true });
  const alarm = /Overlapping ACTIVE scrap rules/.test(await mainText(c));
  sc.check('مفيش تنبيه غلط عن الهالك', !alarm, { expected: 'none', shown: alarm ? 'Overlapping ACTIVE scrap rules' : 'none', known: 'F4' });
  const c1 = await checkCost(sc, c, 1, LV, d1);
  const c2 = await checkCost(sc, c, 2, ARMOURED, d2);
  await F.costingDone(c);
  await sc.step('التسعير', 'Costing done: اتقفلت التكلفة ورجع للسيلز', main(c));

  const p = await F.openOffer(q);
  await p.getByRole('tab', { name: 'Files & cables' }).click();
  await p.waitForTimeout(2000);
  await sc.step('السيلز', 'صفحة الكابلات عند السيلز بعد التسعير', main(p), { wide: true });
  const costText = money(c1.shown.total);
  sc.check('السيلز مش شايف إجمالي التكلفة في صفحة الكابلات', !(await mainText(p)).includes(costText), { expected: 'hidden', shown: (await mainText(p)).includes(costText) ? costText : 'hidden', known: 'F8' });
  await p.getByRole('tab', { name: 'Offer' }).click();
  await p.waitForTimeout(1500);
  await F.createDraft(p);
  await F.price(p, { discount: 5 });
  const byRule = priceOf([c1, c2], PRICING_RULE.marginPct, 5);
  await sc.step('السيلز', 'التسعير بمارجن القاعدة (20%) وخصم 5%', F.offerPanel(p));
  const atZero = priceOf([c1, c2], 0, 5);
  const firstTotal = await offerTotal(p);
  sc.figure('إجمالي العرض بمارجن القاعدة (جنيه)', byRule, firstTotal, 0.03, Math.abs(atZero - firstTotal) < 0.03 ? 'F1' : null);
  await F.price(p, { margin: 20, discount: 5 });
  await sc.step('السيلز', 'السيلز كتب المارجن 20% والخصم 5% بنفسه: جوه الحد، من غير مدير', F.offerPanel(p));
  const total = byRule;
  sc.figure('إجمالي العرض (جنيه)', total, await offerTotal(p), 0.03);
  sc.check('السيلز مش شايف التكلفة في شاشة العرض', !(await mainText(p)).includes(costText), { expected: 'hidden' });
  sc.check('مش مستني مدير السيلز', !/waiting for/i.test(await F.offerStatus(p)), { expected: 'no manager', shown: await F.offerStatus(p) });
  await F.issue(p);
  await sc.step('السيلز', 'العرض اتصدر', main(p));
  const pdf = await checkPdf(sc, p, total, [{ cable: LV, drums: d1 }, { cable: ARMOURED, drums: d2 }]);
  sc.check('التكلفة مش في الـ PDF', !pdf.text.includes(costText) && !/margin/i.test(pdf.text), { expected: 'hidden' });
  const reply = await F.customerReply(p, 'ACCEPT', { po: 'PO-FC-1' });
  await sc.step('السيلز', 'العميل وافق وبعت PO', reply.dialog);
  await reply.send();
  await F.salesOrder(p);
  await sc.step('السيلز', 'اتعمل الـ Sales Order', main(p));
  const so = /SO\d\d-\d{5}/.exec(await mainText(p))?.[0];
  sc.check('رقم الأوردر ظهر', Boolean(so), { expected: 'SO..', shown: so });
  await go(p, '/internal/sales-orders?view=orders', 3500);
  await sc.step('السيلز', 'My Orders', main(p));
  sc.check('نفس الإجمالي في My Orders', (await mainText(p)).includes(money(total)), { expected: money(total), shown: (await mainText(p)).match(/[\d,]+\.\d\d/)?.[0] });
  const plan2 = await as('planning.flow.1');
  await go(plan2, '/internal/sales-orders?view=orders', 4000);
  await sc.step('البلاننج', 'البلاننج شايف الأوردر', main(plan2));
  await has(sc, plan2, 'الأوردر عند البلاننج', new RegExp(so));
  await checkMails(sc, q.number, so);
}

/** One mail of each step reached the department it is for (the worker sends once a minute). */
async function checkMails(sc, number, so) {
  const wanted = [
    ['المكتب الفني: كوتيشن جديد', /^to\./, `New quotation in the Technical Office box: ${number}`],
    ['المهندس: اتوزّع عليك', /^to\.local\.1/, `${number} V1 is assigned to you`],
    ['الكوستنج: اتبعت للكوستنج', /^costing/, `${number} V1 was released to Costing`],
    ['السيلز: الكوستنج خلص', /^sales\.local\.1/, `Costing finished ${number}`],
    ['البلاننج: Sales Order', /^planning/, so],
    ['المكتب الفني: Sales Order', /^to\./, `Sales Order ${so} created`],
  ];
  const arrived = () => (fs.existsSync(MAILS) ? fs.readFileSync(MAILS, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const got = ([, who, subject]) => arrived().some((m) => m.subject.includes(subject) && m.to.some((t) => who.test(t)));
  for (let i = 0; i < 36 && !wanted.every(got); i += 1) await new Promise((r) => setTimeout(r, 5000));
  await sc.step('السيستم', 'الإيميلات اللي وصلت (سيرفر إيميلات محلي، مفيش إيميل خرج برا)', null);
  for (const w of wanted) sc.check(`إيميل ${w[0]}`, got(w));
}

async function s2(sc) {
  const { q, e } = await toCosting('Flow check 2', [[MV, 1000], [CONTROL, 500], [LSHF, 600]]);
  await sc.step('مهندس المكتب الفني', '3 كابلات: واحد بوزنين في الـ BOM، وواحد من غير BOM، وواحد خامته من غير سعر', main(e));
  const d = [await checkDrums(sc, e, 1, MV, 1000), await checkDrums(sc, e, 2, CONTROL, 500), await checkDrums(sc, e, 3, LSHF, 600)];
  await F.release(e);
  let c = await F.openCosting(q);
  await sc.step('التسعير', 'الكوستنج شايف الناقص متعلّم عليه، ومفيش حاجة بتقف', c.getByTestId('cost-preview'), { wide: true });
  await has(sc, c, 'الكابل من غير BOM متعلّم عليه', /cable 99000004 has no BOM/i);
  await has(sc, c, 'الخامة من غير سعر متعلّم عليها', /Missing price: FC-LSHF/);
  await has(sc, c, 'الوزنين متعلّم عليهم', /two weights for the same material/);
  await has(sc, c, 'الدرام من غير سعر متعلّم عليه', /Drum FC-D12 has no price/);
  await checkCost(sc, c, 1, MV, d[0]);
  await F.costingDone(c);

  let p = await F.openOffer(q);
  await F.createDraft(p);
  await F.price(p, { margin: 20 });
  await sc.step('السيلز', 'السيلز شايف الناقص في العرض ومايقدرش يصدره', F.offerPanel(p));
  const m = await F.openOffer(q, F.SALES_MANAGER);
  await F.approvePricing(m, 'Trying to approve with a missing BOM.');
  await sc.step('مدير السيلز', 'المدير حاول يوافق: السيستم رفض عشان الكابل اللي من غير BOM', F.offerPanel(m));
  sc.check('الاعتماد اترفض', !/^Pricing approved/.test(await F.offerStatus(m)) && /material cost must be greater than zero/.test(await mainText(m)), { expected: 'refused: material cost must be greater than zero', shown: await F.offerStatus(m) });

  await F.bulkImport(await as(F.COSTING_MANAGER), 'Cable BOM', bomFile('FC late BOM.xlsx', LATE_BOM.bom.map(([code, kg]) => [LATE_BOM.material, code, kg])));
  p = await F.openOffer(q);
  await p.getByRole('button', { name: 'Send back to Costing' }).click();
  await F.confirm(p, 'The BOM of the control cable is in now. Please cost it again.');
  await sc.step('السيلز', 'السيلز رجّعه للكوستنج بعد ما الـ BOM وصل', main(p));

  c = await F.openCosting(q);
  await c.getByTestId('missing-prices').waitFor();
  const row = c.getByTestId('missing-price-FC-LSHF');
  await row.locator('input').first().fill('2.4');
  for (const [i, v] of ['USD', 'kg'].entries()) await row.locator('select').nth(i).selectOption(v);
  const drum = c.getByTestId('missing-drum-FC-D12');
  await sc.step('التسعير', 'الكوستنج بيكتب السعر الناقص بالكيلو من نفس الشاشة', c.getByTestId('missing-prices'));
  await c.getByTestId('missing-prices-save').click();
  await c.waitForTimeout(4000);
  await drum.locator('input').first().fill('2800');
  await drum.locator('select').first().selectOption('LE');
  await drum.getByRole('button', { name: 'Save' }).click();
  await c.waitForTimeout(4000);
  await has(sc, c, 'السعر المكتوب مستني اعتماد', /FC-LSHF.{0,80}not approved yet/);
  const cm = await F.openCosting(q, F.COSTING_MANAGER);
  const openBom = cm.getByTestId('cost-preview-bom-toggle-3');
  if (/Show/.test(await openBom.innerText().catch(() => ''))) await openBom.click();
  await cm.getByTestId('price-approve-FC-LSHF').first().click();
  await cm.waitForTimeout(4500);
  await sc.step('مدير التسعير', 'مدير التسعير اعتمد السعر، والتكلفة كملت', cm.getByTestId('cost-preview'), { wide: true });
  const now = { prices: { 'FC-LSHF': 2.4 }, drumPrices: { 'FC-D12': 2800 } };
  const costs = [
    await checkCost(sc, cm, 1, MV, d[0], now),
    await checkCost(sc, cm, 2, { ...CONTROL, bom: LATE_BOM.bom }, d[1], now),
    await checkCost(sc, cm, 3, LSHF, d[2], now),
  ];
  c = await F.openCosting(q);
  await F.costingDone(c);

  p = await F.openOffer(q);
  if (await p.getByRole('button', { name: 'Create draft' }).count()) await F.createDraft(p);
  await F.price(p, { margin: 20 });
  sc.figure('إجمالي العرض (جنيه)', priceOf(costs, 20, 0), await offerTotal(p), 0.03);
  const m2 = await F.openOffer(q, F.SALES_MANAGER);
  await sc.step('مدير السيلز', 'فاضل تنبيه الوزنين بس: المدير يوافق بسبب مكتوب', F.offerPanel(m2));
  await F.approvePricing(m2, 'The current weight of the sheath is the right one.');
  sc.check('المدير وافق', /approved/i.test(await F.offerStatus(m2)), { shown: await F.offerStatus(m2) });
  p = await F.openOffer(q);
  await F.issue(p);
  await sc.step('السيلز', 'العرض اتصدر بعد ما كل الناقص كمل', main(p));
  await has(sc, p, 'العرض صدر', /Issued on|Quotation issued/);
}

async function s3(sc) {
  const { q, e } = await toCosting('Flow check 3', [[LV, 1000]]);
  const drums = await checkDrums(sc, e, 1, LV, 1000);
  await F.release(e);
  const c = await F.openCosting(q);
  const cost = await checkCost(sc, c, 1, LV, drums);
  await F.costingDone(c);
  const p = await F.openOffer(q);
  await F.createDraft(p);
  await F.price(p, { margin: 5, discount: 10 });
  await sc.step('السيلز', 'مارجن 5% وخصم 10%: السعر تحت التكلفة', F.offerPanel(p));
  sc.figure('السعر تحت التكلفة (جنيه)', priceOf([cost], 5, 10), await offerTotal(p), 0.02);
  await has(sc, p, 'تنبيه السعر تحت التكلفة', /The price is below the cost/);
  await notIssuable(sc, p, 'السيلز مايقدرش يصدر سعر تحت التكلفة لوحده');
  sc.check('تحت التكلفة مستني المدير', /waiting for approval/i.test(await F.offerStatus(p)), { expected: 'waiting', shown: await F.offerStatus(p) });
  await F.price(p, { margin: 20, discount: 100 });
  await sc.step('السيلز', 'خصم 100%: السعر صفر، ومايتبعتش', F.offerPanel(p));
  await has(sc, p, 'تنبيه السعر الصفر', /Selling price is zero/);
  await notIssuable(sc, p, 'السعر الصفر مايتصدرش');
  await F.price(p, { margin: 20, discount: 18 });
  await sc.step('السيلز', 'خصم 18%: فوق حد الـ 15%، مستني المدير', F.offerPanel(p));
  sc.figure('السعر بخصم 18% (جنيه)', priceOf([cost], 20, 18), await offerTotal(p), 0.02);
  await has(sc, p, 'تنبيه الخصم', /discount is above the allowed limit/);
  await notIssuable(sc, p, 'السيلز مايقدرش يصدر خصم 18% لوحده');
  const eu = await F.openOffer(q, 'sales.europe.manager');
  await sc.step('مدير سيلز أوروبا', 'مدير منطقة تانية مايقدرش يوافق على كوتيشن محلي', main(eu));
  const euButton = eu.getByRole('button', { name: /^Approve pricing$/i });
  const offered = await euButton.count();
  const old = await eu.getByTestId('approve-pricing-button').count(); // the old button of finding F9, not the one of the price step
  sc.check('مفيش زرار موافقة لمدير منطقة تانية', offered === 0, { expected: 'no button', shown: offered ? 'Approve Pricing' : 'no button', known: offered === 1 && old === 1 ? 'F9' : null });
  if (offered) { await euButton.last().click(); await eu.waitForTimeout(3000); sc.check('السيرفر قال لأ', eu.failures.some((f) => /^POST 403 .*\/approve-pricing /.test(f)), { expected: '403', shown: eu.failures.filter((f) => /approve/.test(f)).at(-1)?.slice(0, 90) }); }
  const still = await F.offerStatus(await F.openOffer(q));
  await sc.step('السيلز', `${offered ? 'بعد ما مدير المنطقة التانية ضغط الزرار: ' : ''}العرض لسه مستني مدير المنطقة`, F.offerPanel(p));
  sc.check('العرض ماتغيرش بعد محاولة مدير منطقة تانية', /waiting for approval/.test(still), { expected: 'waiting', shown: still });
  let m = await as(F.SALES_MANAGER);
  await go(m, '/internal/quotations?tab=technical_path&approval=1&scope=all', 4500);
  await sc.step('مدير السيلز', 'قايمة اللي مستني موافقته', main(m));
  sc.check('الكوتيشن في قايمة المدير', (await mainText(m)).includes(q.number), { shown: q.number });
  m = await F.openOffer(q, F.SALES_MANAGER);
  await F.approvePricing(m, 'Agreed with the customer for the first order.');
  await sc.step('مدير السيلز', 'وافق بسبب مكتوب', F.offerPanel(m));
  await F.openOffer(q);
  await F.issue(p);
  const reply = await F.customerReply(p, 'REJECT', { reason: 'The price is higher than another offer.' });
  await sc.step('السيلز', 'العميل رفض: السبب بيتكتب', reply.dialog);
  await reply.send();
  await p.getByRole('button', { name: 'Copy to new version' }).first().click();
  await p.waitForTimeout(1500);
  if (await p.getByRole('dialog').count()) await F.confirm(p, 'A new version with a better price.').catch(async () => { await F.lastDialog(p).getByRole('button').last().click(); });
  await p.waitForTimeout(4000);
  const id2 = new URL(p.url()).searchParams.get('inquiry');
  await sc.step('السيلز', 'نسخة جديدة V2 من نفس الكوتيشن', main(p));
  state.set({ s3: { id: q.id, id2, number: q.number } });
  sc.check('النسخة التانية اتعملت', Boolean(id2) && id2 !== q.id && (await mainText(p)).includes(`${q.number} · V2`), { expected: `${q.number} · V2` });
  const q2 = { id: id2, number: q.number };
  await p.getByRole('button', { name: 'Send to Technical Office' }).click();
  if (await p.getByRole('dialog').count()) await F.confirm(p, 'Same cable, a new price for the customer.');
  await p.waitForTimeout(2500);
  await F.release(await F.openTechnical(q2), 'No technical change.');
  const c2 = await F.openCosting(q2);
  await F.costingDone(c2);
  await F.openOffer(q2);
  await F.createDraft(p);
  await F.price(p, { margin: 20, discount: 15 });
  await sc.step('السيلز', 'V2 بخصم 15%: جوه الحد، السيلز بيصدره لوحده', F.offerPanel(p));
  sc.figure('سعر V2 (جنيه)', priceOf([cost], 20, 15), await offerTotal(p), 0.02);
  await F.issue(p);
  const yes = await F.customerReply(p, 'ACCEPT', { po: 'PO-FC-3' });
  await yes.send();
  await sc.step('السيلز', 'العميل وافق على V2', main(p));
  await has(sc, p, 'موافقة العميل اتسجلت', /Create Sales Order/);
}

async function s4(sc) {
  const EUROPE = 'sales.europe.1';
  const q = await F.newQuotation({ sales: EUROPE, customer: 'TC-EUR-001', project: 'Flow check 4', lines: [[ARMOURED.designation, 12000], [LV.designation, 7200]] });
  await F.assign(q, 'Youssef Abdelaziz');
  const e = await F.openTechnical(q, 'to.europe.1');
  await F.useProposals(e, 2);
  await F.drums(e, 1, { picture: (row) => sc.step('مهندس المكتب الفني', 'تصدير 12 كيلومتر: السيستم قسّمهم على درامات', row) });
  await F.drums(e, 2, { schedule: [['FC-D24', 3, 2400]] });
  const d1 = await checkDrums(sc, e, 1, ARMOURED, 12000);
  const d2 = await checkTyped(sc, e, 2, [{ code: 'FC-D24', metres: 2400, count: 3 }]);
  const plan = await F.containerStudy(e);
  await sc.step('مهندس المكتب الفني', 'الـ container study: أكتر من container', plan);
  const study = await checkContainers(sc, plan, [{ cable: ARMOURED, drums: d1 }, { cable: LV, drums: d2 }]);
  sc.check('أكتر من container', study.boxes.length > 1, { shown: study.boxes.length });
  await F.saveContainerPlan(e);
  await F.release(e);
  const c = await F.openCosting(q);
  await sc.step('التسعير', 'تكلفة طلب التصدير باليورو، وفيها خانة الشحن والتأمين', c.getByTestId('cost-preview'), { wide: true });
  const c1 = await checkCost(sc, c, 1, ARMOURED, d1, { currency: 'EUR' });
  const c2 = await checkCost(sc, c, 2, LV, d2, { currency: 'EUR' });
  const freight = await shownFreight(c, 1);
  await F.costingDone(c);
  const p = await F.openOffer(q, EUROPE);
  await F.createDraft(p);
  await F.price(p, { discount: 5 });
  await sc.step('السيلز', 'عرض التصدير باليورو: مارجن القاعدة 20% اتطبق لوحده، وخصم 5%', F.offerPanel(p));
  sc.figure('إجمالي عرض التصدير (يورو)', priceOf([c1, c2], PRICING_RULE.marginPct, 5), await offerTotal(p), 0.03);
  await F.issue(p);
  await sc.step('السيلز', 'عرض التصدير اتصدر', main(p));
  await has(sc, p, 'العرض صدر', /Issued on|Quotation issued/);
  const pdf = await checkPdf(sc, p, priceOf([c1, c2], PRICING_RULE.marginPct, 5), [{ cable: ARMOURED, drums: d1 }, { cable: LV, drums: d2 }]);
  // The customer's term is DAP: Energya pays the freight, so it has to be in the cables' cost or a figure of its own on the offer.
  const line = /Shipping \(DAP[^)]*\)\s+\S+\s+([\d,]+\.\d\d)/.exec(pdf.text);
  const onOffer = number(line?.[1]) || 0;
  sc.check('الشحن داخل في التكلفة أو مكتوب في العرض (العميل DAP)', freight > 0 || onOffer > 0, { expected: 'freight', shown: `cost ${freight}, PDF ${line?.[0] ?? 'none'}`, known: freight === 0 && line && onOffer === 0 ? 'F10' : null });
}

async function s5(sc) {
  const q = await F.newQuotation({ project: 'Flow check 5', lines: [[NEW_CABLE.description, 1000]] });
  await F.assign(q);
  const e = await F.openTechnical(q);
  await sc.step('مهندس المكتب الفني', 'العميل طلب كابل مش موجود في الـ Cable Master', main(e));
  const box = await F.buildByParameters(e, NEW_CABLE.parameters, 1000);
  await sc.step('مهندس المكتب الفني', 'بنى الكابل من Build via Parameters', e);
  await F.addBuiltCable(e, box);
  const form = await F.saveNewCable(e, 1, NEW_CABLE);
  await sc.step('مهندس المكتب الفني', 'سجّل الكابل الجديد بالـ BOM بتاعه', form);
  await form.getByRole('button', { name: 'Save cable & BOM' }).click();
  await e.waitForTimeout(3500);
  await has(sc, e, 'مستني اعتماد مدير المكتب الفني', /Waiting for the Technical Office manager's approval/i);
  await F.openTechnical(q);
  await F.drums(e, 1);
  sc.check('مايتبعتش للكوستنج قبل الاعتماد', await e.getByRole('button', { name: /^Release/ }).isDisabled(), { expected: 'disabled' });
  const m = await F.openTechnical(q, F.TO_MANAGER);
  await F.openDrums(m, 1);
  await sc.step('مدير المكتب الفني', 'يعتمد الكابل الجديد', main(m));
  await m.getByTestId('techquote-new-cable-approve').click();
  await m.waitForTimeout(3500);
  const cable = { materialNumber: NEW_CABLE.material, ...NEW_CABLE };
  await F.openTechnical(q);
  const d = await checkDrums(sc, e, 1, cable, 1000);
  await F.release(e);
  const c = await F.openCosting(q);
  await sc.step('التسعير', 'الكابل الجديد بيتسعر من الـ BOM بتاعه', c.getByTestId('cost-preview'), { wide: true });
  const cost = await checkCost(sc, c, 1, cable, d);
  await F.costingDone(c);
  const p = await F.openOffer(q);
  await F.createDraft(p);
  await F.price(p, { margin: 5, discount: 10 });
  sc.figure('السعر تحت التكلفة (جنيه)', priceOf([cost], 5, 10), await offerTotal(p), 0.02);
  await notIssuable(sc, p, 'السيلز مايقدرش يصدره لوحده');
  const boss = await F.openOffer(q, F.SALES_MANAGER);
  await F.approvePricing(boss, 'The first order of a new cable: agreed below cost.');
  await sc.step('مدير السيلز', 'وافق على سعر تحت التكلفة بسبب مكتوب', F.offerPanel(boss));
  await F.openOffer(q);
  await F.issue(p);
  await sc.step('السيلز', 'العرض اتصدر بعد موافقة المدير', main(p));
  await has(sc, p, 'العرض صدر', /Issued on|Quotation issued/);
}

async function s6(sc) {
  const { q, e } = await toCosting('Flow check 6', [[LSHF, 600]]);
  await F.uploadTds(e, 1);
  await sc.step('مهندس المكتب الفني', 'رفع الـ TDS للكابل، نسخة 1', main(e));
  const v2 = { ...LSHF, bom: LSHF.bom.map(([code, kg, stage]) => [code, code === 'FC-LSHF' ? 330 : kg, stage]), weight: 1440 };
  await go(e, '/internal/technical-office?tab=cable-import');
  await e.getByLabel('Template file').setInputFiles(cableFile('FC version 2.xlsx', [v2]));
  await e.getByTestId('cable-import-upload').click();
  await e.getByTestId('cable-import-notice').waitFor();
  const m = await as('to.aya');
  await go(m, '/internal/technical-office?tab=cable-import');
  await sc.step('مدير المكتب الفني', 'الكابل اتغيّر بعد الـ TDS: وزن الشيث بقى 330 بدل 310', m.getByTestId('cable-import-batch').first());
  await m.getByTestId('cable-import-approve').first().click();
  await m.getByTestId('cable-import-notice').waitFor({ timeout: 40000 });
  await F.openTechnical(q);
  await sc.step('مهندس المكتب الفني', 'الكوتيشن لسه على النسخة القديمة، والسيستم بيقول إن في نسخة أحدث', main(e));
  await has(sc, e, 'تنبيه النسخة الجديدة', /Version 2 is available/);
  await e.getByRole('button', { name: /Use latest/ }).first().click();
  await e.waitForTimeout(1500);
  await sc.step('مهندس المكتب الفني', 'بيشوف إيه اللي اتغيّر قبل ما يختار', main(e));
  await e.getByRole('button', { name: 'Use version 2' }).click();
  await e.waitForTimeout(3500);
  await sc.step('مهندس المكتب الفني', 'بعد اختيار النسخة 2', main(e));
  await has(sc, e, 'الكوتيشن بقى على النسخة 2', /Cable version 2|\(99000005\) Version 2/);
  await F.drums(e, 1);
  const d = await checkDrums(sc, e, 1, v2, 600);
  await F.release(e);
  const c = await F.openCosting(q);
  await sc.step('التسعير', 'التكلفة على الـ BOM الجديد', c.getByTestId('cost-preview'), { wide: true });
  const cost = await checkCost(sc, c, 1, v2, d, { prices: { 'FC-LSHF': 2.4 }, drumPrices: { 'FC-D12': 2800 } });
  await F.costingDone(c);
  await offerAndIssue(sc, q, [cost], { discount: 3 });
}

async function s7(sc) {
  const { q, e } = await toCosting('Flow check 7', [[LV, 5000], [ARMOURED, 3000]]);
  const drums = [await checkDrums(sc, e, 1, LV, 5000), await checkDrums(sc, e, 2, ARMOURED, 3000)];
  await sc.step('مهندس المكتب الفني', `الاختيار التلقائي قطّع الكابلات: ${drums.flat().map((d) => `${d.count} × ${d.metres.toLocaleString('en-US')} متر`).join('، ')}`, main(e));
  await F.release(e); // once F2 is fixed the drums screen should refuse the long cut before this
  let c = await F.openCosting(q);
  const refusal = /(\d+) m exceeds maximum continuous run (\d+) m/.exec(await mainText(c));
  await sc.step('التسعير', refusal ? `الكوستنج رفض قطعة ${refusal[1]} متر: الحد ${refusal[2]}` : 'الكوستنج قبل الأطوال', c.getByTestId('cost-preview'), { wide: true });
  sc.check('المكتب الفني يعرف حد الطول قبل ما يبعت', !refusal, { expected: 'no refusal', shown: refusal?.[0], known: refusal?.[1] === '3030' && refusal[2] === '2500' ? 'F2' : null });
  await c.getByRole('button', { name: 'Return to Technical Office' }).click();
  await F.confirm(c, 'Please split the long cuts.');
  await sc.step('التسعير', 'رجّعه للمكتب الفني بالسبب', main(c));
  await F.assign(q);
  await F.openTechnical(q);
  await F.drums(e, 1, { schedule: [['FC-D24', 2, 2500]] });
  await F.drums(e, 2, { schedule: [['FC-D24', 3, 1000]], picture: (row) => sc.step('مهندس المكتب الفني', 'المهندس قسّم الأطوال بإيده', row) });
  const typed = [await checkTyped(sc, e, 1, [{ code: 'FC-D24', metres: 2500, count: 2 }]), await checkTyped(sc, e, 2, [{ code: 'FC-D24', metres: 1000, count: 3 }])];
  await F.release(e, 'Split into shorter lengths.');
  c = await F.openCosting(q);
  const costs = [await checkCost(sc, c, 1, LV, typed[0]), await checkCost(sc, c, 2, ARMOURED, typed[1])];
  await F.costingDone(c);
  await sc.step('التسعير', 'اتقبل بعد التقسيم', main(c));
  const p = await F.openOffer(q);
  await F.createDraft(p);
  await F.price(p, { margin: 20, lines: { 1: { margin: 25, discount: 5 }, 2: { margin: 15, discount: 10 } } });
  await sc.step('السيلز', 'مارجن وخصم مختلف لكل كابل: 25% وخصم 5%، و15% وخصم 10%', F.offerPanel(p));
  sc.figure('إجمالي العرض بمارجن وخصم لكل كابل (جنيه)', priceOf(costs, [[25, 5], [15, 10]]), await offerTotal(p), 0.03);
  await F.issue(p);
  await sc.step('السيلز', 'العرض اتصدر', main(p));
  await has(sc, p, 'العرض صدر', /Issued on|Quotation issued/);
}

async function s8(sc) {
  const p = await as(F.SALES);
  await go(p, '/internal/new-inquiry', 1500);
  await p.getByPlaceholder('Search name or code').fill('TC-LOC-002');
  await p.waitForTimeout(1200);
  await p.getByRole('option').first().click();
  await p.locator('input[type=date]').first().fill('2027-01-20');
  await sc.step('السيلز', 'من غير مرفق: زرار الإرسال مقفول', main(p));
  sc.check('مايتبعتش من غير مرفق', await p.getByTestId('intake-send-technical-office').isDisabled(), { expected: 'disabled' });
  const { q, e } = await toCosting('Flow check 8', [[LV, 1000]]);
  await e.getByRole('button', { name: 'Return to Sales' }).click();
  await F.confirm(e, 'Please confirm the voltage with the customer.');
  await sc.step('مهندس المكتب الفني', 'رجّعه للسيلز بسؤال', main(e));
  await go(p, `/internal/quotations?inquiry=${q.id}`, 3500);
  await sc.step('السيلز', 'السيلز شايف السبب ويقدر يبعته تاني', main(p));
  await has(sc, p, 'سبب الرجوع ظاهر للسيلز', /confirm the voltage/);
  await p.getByRole('button', { name: 'Send to Technical Office' }).first().click();
  if (await p.getByRole('dialog').count()) await F.confirm(p, 'The voltage is confirmed.');
  await p.waitForTimeout(2500);
  const m = await F.openTechnical(q, F.TO_MANAGER);
  await m.getByRole('button', { name: /^Reject/ }).first().click();
  await F.confirm(m, 'We do not make this cable.');
  await sc.step('مدير المكتب الفني', 'المدير رفض الطلب بسبب', main(m));
  await go(p, `/internal/quotations?inquiry=${q.id}`, 3500);
  await sc.step('السيلز', 'الرفض وسببه ظاهرين للسيلز', main(p));
  await has(sc, p, 'سبب الرفض ظاهر للسيلز', /do not make this cable/);
}

/** `end`: how far the scenario goes. `refused`: the refusals of the server it provokes on purpose. */
export const SCENARIOS = {
  s1: { title: 'الطلب الكامل من السيلز للسيلز', end: 'لحد الـ Sales Order', run: s1 },
  s2: { title: 'كابلات ناقصة: من غير BOM، وخامة من غير سعر، وBOM بوزنين، ودرام من غير سعر', end: 'لحد إصدار العرض', run: s2, refused: [/^POST 409 .*\/quotation\/approve .*material cost must be greater than zero/] },
  s3: { title: 'الخصم والموافقات: تحت التكلفة، وفوق الحد، وعرض مرفوض ونسخة جديدة', end: 'لحد موافقة العميل على V2', run: s3, refused: [/^POST 403 .*\/approve-pricing /, /^GET 403 \/api\/quotation-flow\/quotations\/[^/]+\/urgent .*belongs to another Sales owner/] },
  s4: { title: 'تصدير كمية كبيرة: أكتر من container', end: 'لحد إصدار العرض', run: s4 },
  s5: { title: 'كابل جديد مش موجود في الـ Cable Master، وسعر تحت التكلفة بموافقة المدير', end: 'لحد إصدار العرض', run: s5 },
  s6: { title: 'كابل اتغيّر بعد الـ TDS', end: 'لحد إصدار العرض', run: s6 },
  s7: { title: 'أطوال أكبر من حد الإنتاج، والرجوع للمكتب الفني، ومارجن لكل كابل', end: 'لحد إصدار العرض', run: s7 },
  s8: { title: 'من غير مرفق، والرجوع للسيلز، والرفض', end: 'لحد رفض الطلب', run: s8 },
};
