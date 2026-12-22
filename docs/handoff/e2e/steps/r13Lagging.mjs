// R13 step 7B (drum lagging), "screens and buttons": through the real buttons in the built app, one step per role, on an _e2e
// database only. The quotation is made by seedLaggingQuotation.mts: cable 1 on E2E-D1400 (its lagged weight and size are in the
// Drum Master), cable 2 on E2E-D1000 (none yet).
//   r13LaggingEngineer   Technical Office engineer holding it: the Lagging switch in the header and on each cable and drum is off;
//                        pressing the header switch lags everything and raises the alarms for the drum without lagged values;
//                        a cable off inside it is "changed here" and its alarm goes; a drum on again brings it back; reset.
//   r13LaggingOther      Another Technical Office engineer: the quotation is read-only for them, the switches are disabled.
//   r13LaggingManager    Technical Office manager: enters the lagged weight and size of E2E-D1000 in Master Data > Drum Master, and
//                        the quotation then has no missing-value alarm.
//   r13LaggingSales      Sales: no Lagging switch on the Sales quotation page.
// They run after r13Packing* (fresh.sh). Each step reads ctx.state.lagging made by r13LaggingEngineer.
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const qa = (s, id) => s.all(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));

function seed() {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedLaggingQuotation.mts')], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 240000 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}

async function openQuotation(s, id) {
  await s.go(`/internal/technical-office/quotations/${id}`);
  await s.waitFor(() => qa(s, 'techquote-lagging-line').length === 2 || /could not be opened/.test(mainText(s)), { what: 'the cables with their Lagging switches', timeout: 25000 }).catch(() => {});
  await s.settle(500);
}

const header = (s) => q(s, 'techquote-lagging-quotation');
const lines = (s) => qa(s, 'techquote-lagging-line');
const drums = (s) => qa(s, 'techquote-lagging-drum');
const alarmText = (s) => s.text(q(s, 'techquote-lagging-alarms') || main(s).ownerDocument.createElement('div'));

export async function r13LaggingEngineer(ctx, report) {
  const made = seed();
  report.check('R13-7B seed: a quotation with the engineer, two cables on two drums (one with lagged values in the Drum Master, one without)', Boolean(made?.id), JSON.stringify(made).slice(0, 200));
  if (!made?.id) return;
  ctx.state.lagging = made;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openQuotation(s, made.id);

  report.check('R13-7B engineer: the Lagging switch is in the header, on each cable and on each drum, all off at the start', Boolean(header(s)) && !header(s).checked && lines(s).length === 2 && lines(s).every((b) => !b.checked) && drums(s).length === 2 && drums(s).every((b) => !b.checked), `${lines(s).length} cable switches, ${drums(s).length} drum switches`);
  report.check('R13-7B engineer: nothing is lagged, so no lagging alarm is shown', !q(s, 'techquote-lagging-alarms'), '');

  await s.click(header(s), { settle: 1200 });
  await s.waitFor(() => q(s, 'techquote-lagging-alarms'), { what: 'the lagging alarm strip', timeout: 15000 }).catch(() => {});
  report.check('R13-7B engineer: the header switch lags every cable and drum', header(s).checked && lines(s).every((b) => b.checked) && drums(s).every((b) => b.checked), '');
  const text = alarmText(s);
  report.check('R13-7B engineer: the drum without lagged values is an alarm naming it ("Lagging weight missing for drum E2E-D1000") and "Lagging size missing"', /Alarm: Lagging weight missing for drum E2E-D1000/.test(text) && /Alarm: Lagging size missing/.test(text), text.slice(0, 240));
  report.check('R13-7B engineer: the drum that has its lagged values raises none ("E2E-D1400" is not named)', !/E2E-D1400/.test(text), text.slice(0, 160));
  report.check('R13-7B engineer: the totals say they are understated, and that lagging is not priced', /understated/.test(text) && /Lagging is not priced/.test(text), text.slice(0, 300));

  // Cable 1's open row: its drum is lagged and weighs the lagged weight (300 m of the NYY plus the 200 kg lagged drum).
  const lagged = qa(s, 'techquote-drum-lagged');
  report.check('R13-7B engineer: the open cable\'s drum row says "lagged"', lagged.length >= 1, `${lagged.length} lagged tags`);

  // Cable 2 off inside the lagged quotation: marked "changed here", and its alarm goes.
  await s.click(lines(s)[1], { settle: 1200 });
  await s.waitFor(() => !lines(s)[1].checked, { what: 'cable 2 off', timeout: 15000 }).catch(() => {});
  report.check('R13-7B engineer: cable 2 off is marked "changed here" and its alarm goes', !lines(s)[1].checked && qa(s, 'techquote-lagging-line-changed').length === 1 && !/E2E-D1000/.test(alarmText(s)), alarmText(s).slice(0, 160));
  // A drum on inside it: the alarm is back.
  await s.click(drums(s)[1], { settle: 1200 });
  await s.waitFor(() => drums(s)[1].checked, { what: 'the drum on', timeout: 15000 }).catch(() => {});
  report.check('R13-7B engineer: a drum switched on inside the cable that is off is "changed here" too, and its alarm is back', drums(s)[1].checked && qa(s, 'techquote-lagging-drum-changed').length === 1 && /Lagging weight missing for drum E2E-D1000/.test(alarmText(s)), alarmText(s).slice(0, 200));
  // Reset both.
  await s.click(q(s, 'techquote-lagging-drum-reset'), { settle: 1200 });
  await s.click(q(s, 'techquote-lagging-line-reset'), { settle: 1200 });
  await s.waitFor(() => lines(s)[1].checked, { what: 'back to inheriting', timeout: 15000 }).catch(() => {});
  report.check('R13-7B engineer: reset puts the cable and the drum back to what they inherit (lagged, as the quotation)', lines(s)[1].checked && drums(s)[1].checked && qa(s, 'techquote-lagging-line-changed').length === 0 && qa(s, 'techquote-lagging-drum-changed').length === 0, '');

  // The quotation stays lagged for the next steps. Reload: the state is saved on the server.
  await openQuotation(s, made.id);
  report.check('R13-7B engineer: the lagging is saved: after reloading the page the quotation is still lagged', header(s)?.checked === true && /Lagging weight missing for drum E2E-D1000/.test(alarmText(s)), alarmText(s).slice(0, 120));
}

export async function r13LaggingOther(ctx, report) {
  const made = ctx.state.lagging;
  if (!made) { report.check('R13-7B other engineer: the quotation was made by r13LaggingEngineer', false, 'no state'); return; }
  const s = await loginAs('to.local.2');
  ctx.sessions.push(s);
  await openQuotation(s, made.id);
  report.check('R13-7B other engineer: the lagging is shown (on) but every switch is disabled, as the quotation is not theirs', Boolean(header(s)) && header(s).checked && header(s).disabled && lines(s).every((b) => b.disabled) && drums(s).every((b) => b.disabled), `header disabled=${header(s)?.disabled}`);
  report.check('R13-7B other engineer: the alarms are still shown to a reader', /Lagging weight missing for drum E2E-D1000/.test(alarmText(s)), '');
}

export async function r13LaggingManager(ctx, report) {
  const made = ctx.state.lagging;
  if (!made) { report.check('R13-7B manager: the quotation was made by r13LaggingEngineer', false, 'no state'); return; }
  const s = await loginAs('to.manager');
  ctx.sessions.push(s);
  await s.go('/internal/master-data?tab=drums');
  await s.waitFor(() => s.all('tbody tr').some((r) => s.has('E2E-D1000', r)), { what: 'the Drum Master list', timeout: 25000 }).catch(() => {});
  await s.settle(600);
  const row = s.all('tbody tr').find((r) => s.has('E2E-D1000', r));
  report.check('R13-7B manager: the Drum Master shows E2E-D1000 with no lagged values (dashes)', Boolean(row) && /— \/ — \/ —/.test(s.text(row)), row ? s.text(row).slice(0, 200) : mainText(s).slice(0, 120));
  await s.click(s.findClickable('Edit', { root: row }), { settle: 500 });
  await s.type(s.input('Lagged Empty Drum Net Weight Kg', 'input'), '95');
  await s.type(s.input('Lagged Outer Diameter Mm', 'input'), '1080');
  await s.type(s.input('Lagged Outer Width Mm', 'input'), '660');
  await s.click(s.findClickable(/^Update Drum$/), { settle: 1500 });
  await s.waitFor(() => { const r = s.all('tbody tr').find((x) => s.has('E2E-D1000', x)); return r && /95 \/ 1080 \/ 660/.test(s.text(r)); }, { what: 'the lagged values in the list', timeout: 15000 }).catch(() => {});
  const after = s.all('tbody tr').find((r) => s.has('E2E-D1000', r));
  report.check('R13-7B manager: the lagged weight, diameter and width of E2E-D1000 are saved and shown (95 / 1080 / 660)', Boolean(after) && /95 \/ 1080 \/ 660/.test(s.text(after)), after ? s.text(after).slice(0, 200) : '');
  // Refused: a lagged weight of zero.
  await s.click(s.findClickable('Edit', { root: after }), { settle: 500 });
  await s.type(s.input('Lagged Empty Drum Net Weight Kg', 'input'), '0');
  await s.click(s.findClickable(/^Update Drum$/), { settle: 600 });
  report.check('R13-7B manager: a lagged weight of 0 is refused in words, nothing saved', /Lagged empty weight must be a number above zero, or left empty/.test(mainText(s)), mainText(s).slice(0, 120));
  await s.click(s.findClickable('Cancel'), { settle: 300 });

  // The quotation now has what it was missing: no alarm for E2E-D1000.
  await openQuotation(s, made.id);
  report.check('R13-7B manager: on the quotation the missing-value alarm is gone now that the drum has its lagged values', /Lagging is on for some drums/.test(alarmText(s)) && !/Lagging weight missing/.test(alarmText(s)) && !/Lagging size missing/.test(alarmText(s)) && !/understated/.test(alarmText(s)), alarmText(s).slice(0, 200));
  report.check('R13-7B manager: the notice that lagging is not priced stays (Costing computes without it)', /Lagging is not priced/.test(alarmText(s)), '');
}

export async function r13LaggingSales(ctx, report) {
  const made = ctx.state.lagging;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  if (made?.id) {
    await s.go(`/internal/quotations?inquiry=${made.id}`);
    await s.settle(2500);
    report.check('R13-7B Sales: the Sales quotation page has no Lagging switch', !header(s) && !lines(s).length && !drums(s).length, mainText(s).slice(0, 100));
  }
}
