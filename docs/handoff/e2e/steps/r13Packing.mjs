// R13 step 7A (packing rules, building wire packing, pallet, drum and container safety data), "screens and buttons": through the
// real buttons in the built app, one step per role, on an _e2e database only. The quotation is made by seedPackingQuotation.mts:
// cable 1 is a plain single core 1x2.5 (5000 m cut at 500 m: the sheet says plywood spool PWD02), cable 2 is the NYY 4x50 (no rule).
//   r13PackingEngineer       Technical Office engineer: each cable has a Packing button, Off at the start; pressing it on cable 1
//                            shows 10 plywood spools PWD02 on 1 pallet with the alarms; on cable 2 the alarm "No packing rule for
//                            this cable size" and choosing by hand; Off again leaves the drums as they were.
//   r13PackingManager        Technical Office manager: Master Data > Packing Options (the pallet, the spools and coils, the 45 sheet
//                            rules; he enters the pallet height and weight and approves the footprint, enters a spool's weight,
//                            adds and closes a rule), Drum Safety Data (draft, refused without the document, verify, no edit of a
//                            verified version), Container Safety Data (a 40OT of its own).
//   r13PackingEngineerAfter  The engineer again: the cable's packing now carries the weights the manager entered and is final; the
//                            Technical Office "Packing data" tab shows the packing list and the drum and container safety data
//                            to read, with no change button (review item 10).
//   r13PackingCostingScreen  The quotation is released; Costing opens it in the Costing box and presses Run preview: cable 1 (on
//                            spools) carries the warning "The chosen packing (spool or coil) has no price." and Costing done stays
//                            on; cable 2 (Packing off) has none (review items 2 to 4).
//   r13PackingCosting        Costing manager (O41): reads the packing rules, the spools and the safety data; no box or button to change any of it.
//   r13PackingSales          Sales rep: no Master Data, no packing on the Sales quotation page.
// They run after r13Late* (fresh.sh). Each step reads ctx.state.packing made by r13PackingEngineer.
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const qa = (s, id) => s.all(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));

function seed() {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedPackingQuotation.mts')], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 240000 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}

async function openQuotation(s, id) {
  await s.go(`/internal/technical-office/quotations/${id}`);
  await s.waitFor(() => qa(s, 'techquote-packing-toggle').length === 2 || /could not be opened/.test(mainText(s)), { what: 'the cables with their Packing buttons', timeout: 25000 }).catch(() => {});
  await s.settle(500);
}

const toggles = (s) => qa(s, 'techquote-packing-toggle');
const field = (s, label) => s.input(label, 'input');
const panelOf = (s, id) => q(s, id);

export async function r13PackingEngineer(ctx, report) {
  const made = seed();
  report.check('R13-7A seed: a quotation with the engineer, a plain 1x2.5 cable (5000 m cut at 500 m) and the NYY 4x50', Boolean(made?.id), JSON.stringify(made).slice(0, 200));
  if (!made?.id) return;
  ctx.state.packing = made;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openQuotation(s, made.id);

  report.check('R13-7A engineer: every cable has a Packing button, Off at the start', toggles(s).length === 2 && toggles(s).every((b) => /Packing: Off/.test(s.text(b)) && b.getAttribute('aria-pressed') === 'false'), toggles(s).map((b) => s.text(b)).join(' | '));
  report.check('R13-7A engineer: the open cable says it uses its drums as before while Packing is off', /Packing is off/.test(s.text(q(s, 'techquote-packing-off') || main(s))), '');

  await s.click(toggles(s)[0], { settle: 800 });
  await s.waitFor(() => qa(s, 'techquote-packing-row').length === 1, { what: 'the packing row', timeout: 15000 }).catch(() => {});
  const row = q(s, 'techquote-packing-row');
  report.check('R13-7A engineer: Packing on cable 1 shows 10 plywood spools PWD02 on 1 pallet', Boolean(row) && /PWD02/.test(s.text(row)) && /Plywood spool/.test(s.text(row)) && /500/.test(s.text(row)) && /\b10\b/.test(s.text(row)) && /1 \(last pallet 10 pieces\)/.test(s.text(row)), row ? s.text(row) : mainText(s).slice(0, 200));
  report.check('R13-7A engineer: the button says On', /Packing: On/.test(s.text(toggles(s)[0])) && toggles(s)[0].getAttribute('aria-pressed') === 'true', s.text(toggles(s)[0]));
  const totals = q(s, 'techquote-packing-totals');
  report.check('R13-7A engineer: the totals show the pieces, the pallets and the cable weight, and say they are incomplete and provisional', Boolean(totals) && /10 pieces, 1 pallet/.test(s.text(totals)) && /cable 150 kg/.test(s.text(totals)) && /incomplete/.test(s.text(totals)) && /Provisional/.test(s.text(totals)), totals ? s.text(totals) : '');
  const alarms = q(s, 'techquote-packing-alarms');
  report.check('R13-7A engineer: a missing empty weight and pallet figures are alarms, not a stop', Boolean(alarms) && /empty weight is not set/.test(s.text(alarms)) && /pallet's empty weight is not set/.test(s.text(alarms)), alarms ? s.text(alarms).slice(0, 200) : 'no alarm list');
  report.check('R13-7A engineer: the footprint waiting for approval is a notice', /footprint is waiting for approval/.test(s.text(q(s, 'techquote-packing-notices') || main(s))), '');
  report.check('R13-7A engineer: no price on the packing panel', !/price|cost/i.test(s.text(q(s, 'techquote-packing-panel') || main(s))), '');
  report.check('R13-7A engineer: the drums of the cable are still there (cutting row)', qa(s, 'techquote-cutting-row').length >= 1, '');

  // Cable 2: no rule on the sheet. Press Packing, open its row, read the alarm, choose by hand, go back to automatic.
  await s.click(toggles(s)[1], { settle: 800 });
  const opens = qa(s, 'techquote-open-cutting');
  await s.click(opens[1], { settle: 800 });
  await s.waitFor(() => qa(s, 'techquote-packing-panel').length === 2, { what: 'the second cable\'s packing panel', timeout: 15000 }).catch(() => {});
  const second = qa(s, 'techquote-packing-panel')[1];
  report.check('R13-7A engineer: a cable with no rule is still usable: the alarm "No packing rule for this cable size"', Boolean(second) && /No packing rule for this cable size/.test(s.text(second)), second ? s.text(second).slice(0, 200) : 'no panel');
  const choose = second?.querySelector('[data-testid="techquote-packing-choose"]');
  report.check('R13-7A engineer: Choose by hand is offered on it', Boolean(choose), '');
  if (choose) {
    await s.click(choose, { settle: 600 });
    await s.waitFor(() => s.all('select', second).some((e) => e.options.length > 3), { what: 'the list of drums and packings', timeout: 15000 }).catch(() => {});
    const select = s.all('select', second)[0];
    const groups = select ? Array.from(select.querySelectorAll('optgroup')).map((g) => g.label) : [];
    report.check('R13-7A engineer: the list holds the drums and the packings, grouped', JSON.stringify(groups) === JSON.stringify(['Drums', 'Air coil', 'Plastic spool', 'Carton spool', 'Plywood spool']), groups.join(' | '));
    await s.select(select, 'PWD02');
    await s.type(field(s, 'Pieces of packing 1 of line 2'), '2');
    await s.click(second.querySelector('[data-testid="techquote-packing-save-manual"]'), { settle: 1000 });
    await s.waitFor(() => /PWD02/.test(s.text(qa(s, 'techquote-packing-panel')[1] || main(s))) && !qa(s, 'techquote-packing-manual').length, { what: 'the manual packing saved', timeout: 15000 }).catch(() => {});
    const saved = qa(s, 'techquote-packing-row').find((r) => /PWD02/.test(s.text(r)) && qa(s, 'techquote-packing-panel')[1]?.contains(r));
    report.check('R13-7A engineer: the packing chosen by hand is saved and shown', Boolean(saved), saved ? s.text(saved) : mainText(s).slice(0, 200));
    await s.click(qa(s, 'techquote-packing-choose')[qa(s, 'techquote-packing-choose').length - 1], { settle: 600 });
    await s.click(q(s, 'techquote-packing-auto'), { settle: 1000 });
    await s.waitFor(() => /No packing rule for this cable size/.test(s.text(qa(s, 'techquote-packing-panel')[1] || main(s))), { what: 'back to automatic', timeout: 15000 }).catch(() => {});
    report.check('R13-7A engineer: Back to automatic returns to the rule result (the alarm again)', /No packing rule for this cable size/.test(s.text(qa(s, 'techquote-packing-panel')[1] || main(s))), '');
  }

  // Off again on cable 2: the drums stay, nothing of the packing is left.
  await s.click(toggles(s)[1], { settle: 800 });
  await s.waitFor(() => /Packing: Off/.test(s.text(toggles(s)[1])), { what: 'Packing off on cable 2', timeout: 15000 }).catch(() => {});
  report.check('R13-7A engineer: Packing off on cable 2 puts it back on its drums', /Packing: Off/.test(s.text(toggles(s)[1])) && qa(s, 'techquote-packing-panel').length === 2, s.text(toggles(s)[1]));
  report.check('R13-7A engineer: cable 1 stays on (for the later steps)', /Packing: On/.test(s.text(toggles(s)[0])), '');
}

export async function r13PackingManager(ctx, report) {
  if (!ctx.state.packing) { report.check('R13-7A manager: the quotation was made by r13PackingEngineer', false, 'no state'); return; }
  const s = await loginAs('to.manager');
  ctx.sessions.push(s);
  await s.go('/internal/master-data?tab=packing');
  await s.waitFor(() => q(s, 'packing-options-panel'), { what: 'Packing Options', timeout: 25000 }).catch(() => {});
  await s.settle(600);
  const tabs = s.all('[role="tab"], button', main(s)).map((b) => s.text(b));
  report.check('R13-7A manager: Master Data has the tabs Packing Options, Drum Safety Data and Container Safety Data', ['Packing Options', 'Drum Safety Data', 'Container Safety Data'].every((t) => tabs.some((x) => x.includes(t))), tabs.join(' | ').slice(0, 200));
  const pallet = q(s, 'packing-pallet');
  report.check('R13-7A manager: the pallet shows 1200 x 800 mm waiting for approval, and no height or weight', Boolean(pallet) && /1200 x 800 mm/.test(s.text(pallet)) && /Waiting for approval/.test(s.text(pallet)) && /Pallet height\s*not set/.test(s.text(pallet)), pallet ? s.text(pallet).slice(0, 220) : '');
  const rules = qa(s, 'packing-rule-row');
  report.check('R13-7A manager: the 45 rows of the building wire sheet are in the rules, with the 26 spools and coils they use', rules.length >= 45 && qa(s, 'packing-item-row').length >= 26, `${rules.length} rules, ${qa(s, 'packing-item-row').length} items`);
  const cells = (r) => s.all('td', r).map((c) => s.text(c));
  report.check('R13-7A manager: the 1x10 / 50 m row names CSP05', rules.some((r) => { const c = cells(r); return c[1] === '1x10' && c[3] === 'CSP05' && c[5] === '50'; }), '');

  // The pallet: height, weight, approve the footprint.
  await s.click(q(s, 'packing-pallet-edit'), { settle: 400 });
  await s.type(field(s, 'Pallet height (mm)'), '144');
  await s.type(field(s, 'Pallet empty weight (kg)'), '25');
  await s.check(q(s, 'packing-pallet-approve'));
  await s.click(q(s, 'packing-pallet-save'), { settle: 1200 });
  await s.waitFor(() => /Approved/.test(s.text(q(s, 'packing-pallet') || main(s))), { what: 'the footprint approved', timeout: 15000 }).catch(() => {});
  report.check('R13-7A manager: the pallet is saved: height 144 mm, weight 25 kg, footprint Approved', /144 mm/.test(s.text(q(s, 'packing-pallet'))) && /25 kg/.test(s.text(q(s, 'packing-pallet'))) && /Approved/.test(s.text(q(s, 'packing-pallet'))), s.text(q(s, 'packing-pallet') || main(s)).slice(0, 240));

  // A spool's empty weight.
  await s.type(field(s, 'Empty weight of PWD02'), '2.4');
  await s.click(s.findClickable(/Save weight of PWD02/), { settle: 1000 });
  await s.go('/internal/master-data?tab=packing');
  await s.waitFor(() => q(s, 'packing-options-panel'), { what: 'Packing Options again', timeout: 25000 }).catch(() => {});
  await s.settle(600);
  report.check('R13-7A manager: the weight of PWD02 is kept after reloading (2.4 kg)', field(s, 'Empty weight of PWD02')?.value === '2.4', String(field(s, 'Empty weight of PWD02')?.value));

  // A rule: add, then close.
  const before = qa(s, 'packing-rule-row').length;
  await s.click(q(s, 'packing-rule-add'), { settle: 400 });
  const form = q(s, 'packing-rule-form');
  await s.select(s.input('Spool or coil', 'select', form), 'PWD02');
  await s.type(field(s, 'Size (cores x conductor size)'), '1x35');
  await s.type(field(s, 'Piece length (m)'), '250');
  await s.type(field(s, 'Pieces per pallet'), '20');
  await s.click(q(s, 'packing-rule-save'), { settle: 1200 });
  await s.waitFor(() => qa(s, 'packing-rule-row').length === before + 1, { what: 'the new rule', timeout: 15000 }).catch(() => {});
  report.check('R13-7A manager: a rule is added (1x35, PWD02, 250 m, 20 a pallet) after the sheet rows', qa(s, 'packing-rule-row').length === before + 1 && /1x35/.test(s.text(qa(s, 'packing-rule-row').slice(-1)[0])), `${qa(s, 'packing-rule-row').length} rules`);
  await s.click(s.findClickable(/Close rule 1x35/), { settle: 1200 });
  await s.waitFor(() => qa(s, 'packing-rule-row').length === before, { what: 'the rule closed', timeout: 15000 }).catch(() => {});
  report.check('R13-7A manager: closing the rule removes it from the open list (it is kept, not deleted)', qa(s, 'packing-rule-row').length === before, `${qa(s, 'packing-rule-row').length} rules`);

  // Drum safety.
  await s.go('/internal/master-data?tab=drum-safety');
  await s.waitFor(() => q(s, 'drum-safety-panel'), { what: 'Drum Safety Data', timeout: 25000 }).catch(() => {});
  await s.settle(500);
  report.check('R13-7A manager: Drum Safety Data starts with no verified data for any drum', /no verified data/.test(s.text(q(s, 'drum-safety-list') || main(s))) && !/\d+ verified/.test(s.text(q(s, 'drum-safety-list') || main(s))), '');
  await s.click(s.findClickable(/^Drum E2E-D1400/), { settle: 500 });
  await s.click(q(s, 'drum-safety-add'), { settle: 400 });
  await s.type(field(s, 'Manufacturer'), 'E2E Maker');
  await s.click(q(s, 'drum-safety-save'), { settle: 1200 });
  await s.waitFor(() => qa(s, 'drum-safety-version').length === 1, { what: 'the draft version', timeout: 15000 }).catch(() => {});
  report.check('R13-7A manager: a draft version is saved', /Draft/.test(s.text(qa(s, 'drum-safety-version')[0] || main(s))), '');
  await s.click(s.findClickable(/^Verify version 1/), { settle: 1000 });
  await s.waitFor(() => /stacking instruction reference is required/.test(mainText(s)), { what: 'the refusal', timeout: 10000 }).catch(() => {});
  report.check('R13-7A manager: verifying without the manufacturer\'s document is refused in the server\'s words', /stacking instruction reference is required/.test(mainText(s)), mainText(s).slice(0, 160));
  await s.click(s.findClickable(/^Edit draft version 1/), { settle: 400 });
  await s.type(field(s, 'Stacking instruction (document and revision)'), 'E2E-DOC-1 rev A');
  await s.click(q(s, 'drum-safety-save'), { settle: 1200 });
  await s.click(s.findClickable(/^Verify version 1/), { settle: 1200 });
  await s.waitFor(() => /Verified/.test(s.text(qa(s, 'drum-safety-version')[0] || main(s))), { what: 'verified', timeout: 15000 }).catch(() => {});
  const version = qa(s, 'drum-safety-version')[0];
  report.check('R13-7A manager: with the document it is verified, with who and when', Boolean(version) && /Verified/.test(s.text(version)) && /by /.test(s.text(version)), version ? s.text(version).slice(0, 200) : '');
  report.check('R13-7A manager: a verified version has no Edit draft button (a change is a new version)', !s.findClickable(/^Edit draft version 1/), '');

  // Container safety: a 40OT of its own.
  await s.go('/internal/master-data?tab=container-safety');
  await s.waitFor(() => q(s, 'container-safety-panel'), { what: 'Container Safety Data', timeout: 25000 }).catch(() => {});
  await s.settle(500);
  const types = qa(s, 'container-safety-type').map((b) => s.text(b).split(' ')[0]);
  report.check('R13-7A manager: the four container types are listed, each with its one verified version from the code values (R13-8A) and, beside it, the published door opening as a draft (O32)', JSON.stringify(types) === JSON.stringify(['20STD', '40STD', '40HQ', '40OT']) && /20STD\s*1 verified/.test(s.text(main(s))) && /40OT\s*1 verified/.test(s.text(main(s))), types.join(' | '));
  await s.click(qa(s, 'container-safety-type')[3], { settle: 400 });
  await s.click(q(s, 'container-safety-add'), { settle: 400 });
  await s.type(field(s, 'Payload (kg)'), '25000');
  await s.type(field(s, 'Source (document and revision)'), 'E2E-SPEC rev 1');
  await s.click(q(s, 'container-safety-save'), { settle: 1200 });
  await s.waitFor(() => qa(s, 'container-safety-version').length === 3, { what: 'the container version (after the seeded verified version 1 and the door draft, version 2)', timeout: 15000 }).catch(() => {});
  await s.click(s.findClickable(/^Verify version 3 of container 40OT/), { settle: 1200 });
  await s.waitFor(() => /Verified/.test(s.text(qa(s, 'container-safety-version')[0] || main(s))), { what: 'verified', timeout: 15000 }).catch(() => {});
  report.check('R13-7A manager: the 40OT version (payload 25000 kg) is verified on its own', /Verified/.test(s.text(qa(s, 'container-safety-version')[0] || main(s))) && /payload 25000 kg/.test(s.text(qa(s, 'container-safety-version')[0] || main(s))), '');
  report.check('R13-7A manager: the 40STD still holds only its one seeded version (40OT borrowed nothing)', /40STD\s*1 verified/.test(s.text(main(s))), '');
}

export async function r13PackingEngineerAfter(ctx, report) {
  const made = ctx.state.packing;
  if (!made) { report.check('R13-7A engineer (after): the quotation was made by r13PackingEngineer', false, 'no state'); return; }
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openQuotation(s, made.id);
  await s.waitFor(() => q(s, 'techquote-packing-totals'), { what: 'the packing totals', timeout: 15000 }).catch(() => {});
  const totals = q(s, 'techquote-packing-totals');
  report.check('R13-7A engineer (after): the weights the manager entered are in: packing 24 kg, pallets 25 kg, total 199 kg, complete and final', Boolean(totals) && /packing 24 kg/.test(s.text(totals)) && /pallets 25 kg/.test(s.text(totals)) && /total 199 kg/.test(s.text(totals)) && !/incomplete/.test(s.text(totals)) && /Final\./.test(s.text(totals)), totals ? s.text(totals) : '');
  report.check('R13-7A engineer (after): no alarm is left on the cable', !q(s, 'techquote-packing-alarms'), q(s, 'techquote-packing-alarms') ? s.text(q(s, 'techquote-packing-alarms')) : '');
  const row = q(s, 'techquote-packing-row');
  report.check('R13-7A engineer (after): the pallet height counts the pallet (2 layers of 150 mm and the 144 mm pallet = 444 mm)', Boolean(row) && /444/.test(s.text(row)), row ? s.text(row) : '');

  // Review item 10: the engineer's own screen for the packing list and the safety data (read only).
  await s.go('/internal/technical-office?tab=packing-data');
  await s.waitFor(() => q(s, 'packing-options-panel'), { what: 'Technical Office > Packing data', timeout: 25000 }).catch(() => {});
  await s.settle(600);
  const tabs = s.all('button', s.document.querySelector('[aria-label="Technical Office sections"]') || s.document.body).map((b) => s.text(b));
  report.check('R13-7A engineer: the Technical Office tab bar has "Packing data"', tabs.some((t) => /^Packing data$/.test(t)), tabs.join(' | '));
  report.check('R13-7A engineer: the packing list shows the 45 sheet rules, the spools and the pallet, to read', qa(s, 'packing-rule-row').length >= 45 && qa(s, 'packing-item-row').length >= 26 && Boolean(q(s, 'packing-pallet')), `${qa(s, 'packing-rule-row').length} rules`);
  report.check('R13-7A engineer: no change button on the packing list (no pallet edit, no add item, no add rule)', !q(s, 'packing-pallet-edit') && !q(s, 'packing-item-add') && !q(s, 'packing-rule-add') && /You can read the packing rules/.test(mainText(s)), mainText(s).slice(0, 160));
  await s.click(s.findClickable(/^Drum safety data$/), { settle: 800 });
  await s.waitFor(() => q(s, 'drum-safety-panel'), { what: 'Drum safety data', timeout: 15000 }).catch(() => {});
  report.check('R13-7A engineer: Drum safety data opens, read only (no add button)', Boolean(q(s, 'drum-safety-panel')) && !q(s, 'drum-safety-add'), '');
  await s.click(s.findClickable(/^Container safety data$/), { settle: 800 });
  await s.waitFor(() => q(s, 'container-safety-panel'), { what: 'Container safety data', timeout: 15000 }).catch(() => {});
  const types = qa(s, 'container-safety-type').map((b) => s.text(b).split(' ')[0]);
  report.check('R13-7A engineer: Container safety data lists the four types, read only (no add button)', JSON.stringify(types) === JSON.stringify(['20STD', '40STD', '40HQ', '40OT']) && !q(s, 'container-safety-add'), types.join(','));
}

export async function r13PackingCostingScreen(ctx, report) {
  const made = ctx.state.packing;
  if (!made) { report.check('R13-7A Costing screen: the quotation was made by r13PackingEngineer', false, 'no state'); return; }
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'releasePackingQuotation.mts'), made.id], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 240000 });
  let released = null;
  try { released = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { released = { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
  report.check('R13-7A Costing screen: the engineer releases the packing quotation to Costing', released?.ok === true && released.stage === 'COSTING', JSON.stringify(released).slice(0, 300));
  if (released?.ok !== true) return;
  const s = await loginAs('costing.manager');
  ctx.sessions.push(s);
  await s.go('/internal/costing?tab=quotation_box');
  const box = await s.waitFor(() => s.document.querySelector('[data-testid="dept-box-costing"]'), { what: 'the Costing box', timeout: 25000 }).catch(() => null);
  const scope = s.document.querySelector('[role="group"][aria-label="Which quotations"]');
  const all = scope ? s.all('button', scope).find((x) => s.text(x) === 'All') : null;
  if (all && all.getAttribute('aria-pressed') !== 'true') await s.click(all, { settle: 800 });
  const row = await s.waitFor(() => box && s.all('tbody tr', box).find((x) => s.has(made.number, x)), { what: `the row of ${made.number}`, timeout: 20000 }).catch(() => null);
  report.check('R13-7A Costing screen: the released quotation is in the Costing box', Boolean(row), box ? s.text(box).slice(0, 200) : 'no box');
  if (!row) return;
  await s.click(s.findClickable(made.number, { root: row }) || row, { settle: 1200 });
  const run = await s.waitFor(() => q(s, 'cost-preview-run'), { what: 'Run preview', timeout: 20000 }).catch(() => null);
  report.check('R13-7A Costing screen: the Costing box offers Run preview above Costing done', Boolean(run) && Boolean(q(s, 'costing-done-bar')), '');
  if (!run) return;
  await s.click(run, { settle: 300 });
  await s.waitFor(() => q(s, 'cost-preview-table') || q(s, 'cost-preview-error') || q(s, 'cost-preview-missing'), { what: 'the preview', timeout: 45000 }).catch(() => {});
  const warnings = q(s, 'cost-preview-warnings');
  const words = warnings ? s.text(warnings) : '';
  report.check('R13-7A Costing screen: cable 1 (on spools) shows "The chosen packing (spool or coil) has no price."', /Line 1[^:]*: The chosen packing \(spool or coil\) has no price\./.test(words), words.slice(0, 300) || s.text(q(s, 'cost-preview') || main(s)).slice(0, 300));
  report.check('R13-7A Costing screen: cable 2 (Packing off) has no packing warning', !/Line 2[^:]*: The chosen packing/.test(words), words.slice(0, 300));
  const done = q(s, 'costing-done-bar') ? s.all('button', q(s, 'costing-done-bar')).find((b) => /^Costing done$/.test(s.text(b))) : null;
  report.check('R13-7A Costing screen: Costing done stays on (the alarm is only recorded)', Boolean(done) && !done.disabled, done ? `disabled=${done.disabled}` : 'no button');
}

export async function r13PackingCosting(ctx, report) {
  const s = await loginAs('costing.manager');
  ctx.sessions.push(s);
  await s.go('/internal/master-data?tab=packing');
  await s.waitFor(() => q(s, 'packing-options-panel'), { what: 'Packing Options', timeout: 25000 }).catch(() => {});
  await s.settle(600);
  report.check('R13-7A Costing manager (O41): reads the packing rules and the spools', qa(s, 'packing-rule-row').length >= 45 && qa(s, 'packing-item-row').length >= 26, `${qa(s, 'packing-rule-row').length} rules`);
  report.check('R13-7A Costing manager (O41): has no box or button to enter a spool weight, change a rule or edit the pallet; the screen says who changes it', !field(s, 'Empty weight of AIR-230x40') && !s.findClickable(/Save weight of AIR-230x40/) && !q(s, 'packing-pallet-edit') && /Technical Office managers \(the Section Heads included\) and the administrator change them/.test(s.text(q(s, 'packing-options-panel'))), s.text(q(s, 'packing-options-panel') || main(s)).slice(0, 200));
  await s.go('/internal/master-data?tab=drum-safety');
  await s.waitFor(() => q(s, 'drum-safety-panel'), { what: 'Drum Safety Data', timeout: 25000 }).catch(() => {});
  await s.settle(500);
  report.check('R13-7A Costing manager (O41): Drum Safety Data opens to read, with no add button and the same sentence about who changes it', Boolean(q(s, 'drum-safety-panel')) && !q(s, 'drum-safety-add') && /Technical Office managers \(the Section Heads included\) and the administrator change it/.test(s.text(q(s, 'drum-safety-panel'))), '');
  await s.go('/internal/master-data?tab=container-safety');
  await s.waitFor(() => q(s, 'container-safety-panel'), { what: 'Container Safety Data', timeout: 25000 }).catch(() => {});
  await s.settle(500);
  report.check('R13-7A Costing manager (O41): Container Safety Data opens to read, with no add button', Boolean(q(s, 'container-safety-panel')) && !q(s, 'container-safety-add'), '');
}

export async function r13PackingSales(ctx, report) {
  const made = ctx.state.packing;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await s.go('/internal/master-data?tab=packing');
  await s.settle(1200);
  report.check('R13-7A Sales: no Packing Options (Master Data is not for Sales)', !q(s, 'packing-options-panel') && !/Packing Options/.test(mainText(s)), mainText(s).slice(0, 160));
  if (made?.id) {
    await s.go(`/internal/quotations?inquiry=${made.id}`);
    await s.settle(2500);
    report.check('R13-7A Sales: the Sales quotation page shows no packing controls', !qa(s, 'techquote-packing-toggle').length && !qa(s, 'techquote-packing-panel').length, mainText(s).slice(0, 120));
  }
}
