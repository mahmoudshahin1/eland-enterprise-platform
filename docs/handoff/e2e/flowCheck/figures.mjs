// Compares what the screens show with the hand calculation of expected.mjs.
import { main, number } from './lib.mjs';
import { FX } from './data.mjs';
import { chooseDrums, drumWeight, lineCost, packContainers } from './expected.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const words = (drums) => drums.map((d) => `${d.count} × ${d.code} @ ${d.metres.toLocaleString('en-US')} m`).join(' + ');

/** Reads "1 × FC-D24 @ 3,030 m" of one line from the page that lists the lines' drums. */
export async function shownDrums(p, line) {
  const text = await main(p).innerText();
  const plans = text.split(/\n(?=\d+ drums?, [\d,.]+ m)/).slice(1);
  return [...(plans[line - 1] ?? '').split(/Show each drum|chosen/)[0].matchAll(/(\d+) × (\S+) @ ([\d,.]+) m/g)].map((m) => ({ code: m[2], metres: number(m[3]), count: Number(m[1]) }));
}
/** The drums of a line against the ones the engineer typed. */
export async function checkTyped(sc, p, line, typed) {
  const shown = await shownDrums(p, line);
  sc.check(`درامات الكابل ${line} زي ما المهندس كتبها`, same(typed, shown), { expected: words(typed), shown: words(shown) });
  return shown;
}
/** The drums of a line against the hand choice; returns the shown ones (they are what is costed). */
export async function checkDrums(sc, p, line, cable, metres) {
  const expected = chooseDrums(cable, metres);
  const shown = await shownDrums(p, line);
  sc.check(`درامات الكابل ${line}`, same(expected, shown), { expected: words(expected), shown: words(shown), hand: true });
  return shown;
}
/** The container study's totals against the hand packing of the same drums. lines: [{ cable, drums }]. */
export async function checkContainers(sc, plan, lines) {
  const units = lines.flatMap(({ cable, drums }) => drums.flatMap((d) => Array.from({ length: d.count }, () => ({ code: d.code, kg: drumWeight(cable, d) }))));
  const boxes = packContainers(units);
  const count = new Map();
  for (const b of boxes) count.set(b.type, (count.get(b.type) ?? 0) + 1);
  const mix = [...count].map(([t, n]) => `${n} × ${t}`).sort().join(' + ');
  const text = (await plan.innerText()).replace(/\s+/g, ' ');
  const shownMix = /CONTAINERS (.+?) DRUMS/i.exec(text)?.[1] ?? '';
  sc.check('عدد ونوع الـ containers', mix === shownMix.split(/\s*[+,]\s*/).sort().join(' + '), { expected: mix, shown: shownMix, hand: true });
  sc.figure('عدد الدرامات', units.length, number(/DRUMS\s*(\d+)/i.exec(text)?.[1]), 0);
  sc.figure('الوزن الإجمالي (كجم)', units.reduce((a, u) => a + u.kg, 0), number(/GROSS WEIGHT\s*([\d,]+)/i.exec(text)?.[1]), 0);
  const first = boxes[0];
  sc.figure('وزن أول container (كجم)', first.kg, number(/([\d,]+) \/ [\d,]+ kg/.exec(text)?.[1]), 0);
  sc.figure('الطول المستخدم في أول container (مم)', first.usedMm, number(/([\d,]+) \/ [\d,]+ mm/.exec(text)?.[1]), 0);
  return { mix, boxes, units };
}
const HEADS = { metal: 'COPPER / ALUMINIUM', other: 'OTHER MATERIALS', scrap: 'SCRAP', drums: 'DRUMS', overheads: 'OVERHEADS', perKm: 'COST PER KM', total: 'LINE TOTAL' };
const NAMES = { metal: 'المعدن', other: 'باقي الخامات', scrap: 'الهالك', drums: 'الدرامات', overheads: 'المصاريف', perKm: 'تكلفة الكيلومتر', total: 'إجمالي السطر' };
/** The cost preview's row of a line, by column. */
export async function shownCost(p, line) {
  const table = p.getByTestId('cost-preview-table');
  const heads = (await table.locator('thead').first().locator('th').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').toUpperCase());
  const cells = await table.getByTestId(`cost-preview-line-${line}`).locator('td').allInnerTexts();
  return Object.fromEntries(Object.entries(HEADS).map(([k, h]) => [k, number(cells[heads.findIndex((t) => t.startsWith(h))])]));
}
/** Every cost column of a line against the hand calculation. Returns { expected, shown }. */
export async function checkCost(sc, p, line, cable, drums, { currency = 'LE', ...options } = {}) {
  const inCurrency = (cost) => Object.fromEntries(Object.entries(cost).map(([k, v]) => [k, currency === 'LE' || k === 'metres' ? v : v / FX[currency]]));
  const expected = inCurrency(lineCost(cable, drums, options));
  const shown = await shownCost(p, line);
  // Finding F3: the application counts one cut for the whole line. Only a difference that is exactly that is "known".
  const oneCut = inCurrency(lineCost(cable, drums, { ...options, cutsAsOne: true }));
  for (const k of Object.keys(HEADS)) {
    const tolerance = k === 'total' || k === 'perKm' ? 0.02 : 0.011;
    sc.figure(`الكابل ${line}: ${NAMES[k]} (${currency === 'LE' ? 'جنيه' : 'يورو'})`, expected[k], shown[k], tolerance, Math.abs(oneCut[k] - shown[k]) <= tolerance ? 'F3' : null);
  }
  // What the offer is built on: the hand cost, or the hand cost with one cut while finding F3 stands.
  const hand = Math.abs(expected.total - shown.total) <= 0.02 || Math.abs(oneCut.total - shown.total) > 0.02 ? expected.total : oneCut.total;
  return { expected, shown, hand };
}

/** The "Freight & insurance" column of a line. */
export async function shownFreight(p, line) {
  const table = p.getByTestId('cost-preview-table');
  const heads = (await table.locator('thead').first().locator('th').allInnerTexts()).map((t) => t.toUpperCase());
  return number((await table.getByTestId(`cost-preview-line-${line}`).locator('td').allInnerTexts())[heads.findIndex((t) => t.startsWith('FREIGHT'))]);
}
