// R13 step 8A (the container study: calculated stacking, PRELIMINARY and FINAL plans, the engineer's confirmation, the server's checks),
// "screens and buttons": through the real buttons in the built app, one step per role, on an _e2e database only. The quotation is made
// by seedContainerQuotation.mts: 6 drums E2E-D1000 (flange 1000 mm, can stand two high) and 3 drums E2E-D1400 (flange 1400 mm, cannot).
//   r13ContainersEngineer       Technical Office engineer: Show container study; the plan is labelled "Preliminary: not verified" with the
//                               door and floor data listed as missing; each drum shows CAN STACK or CANNOT STACK; stacked two high,
//                               Save plan waits for Confirm stacking; the plan is saved; a plan that is not the recommended one asks
//                               for a reason before it can be saved.
//   r13ContainersOther          Another engineer (not holding the quotation): reads the study, has no Save plan and no Confirm stacking.
//   r13ContainersManager        Technical Office manager: Master Data > Container Safety Data: a full verified version for the 40HQ
//                               (door, floor, method).
//   r13ContainersEngineerFinal  The engineer again: the 40HQ plan is now "Final: verified"; Save plan saves it as FINAL.
//   r13ContainersDrumChange     Technical Office manager changes the empty weight of drum E2E-D1000 in Master Data > Drum Master; the engineer
//                               opens the quotation: the saved plan says "Out of date" (the drums it was worked out from changed); the
//                               manager puts the weight back and the plan is current again.
// They run after r13Lagging* (fresh.sh). Each step reads ctx.state.containers made by r13ContainersEngineer.
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const qa = (s, id) => s.all(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));
const field = (s, label) => s.input(label, 'input');

function seed() {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedContainerQuotation.mts')], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 240000 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}

async function openStudy(s, id) {
  await s.go(`/internal/technical-office/quotations/${id}`);
  await s.waitFor(() => q(s, 'techquote-show-container') || /could not be opened/.test(mainText(s)), { what: 'the container study button', timeout: 30000 }).catch(() => {});
  await s.settle(500);
  if (!q(s, 'techquote-show-container')) return false;
  await s.click(q(s, 'techquote-show-container'), { settle: 600 });
  await s.waitFor(() => q(s, 'techquote-container-totals') || q(s, 'techquote-container-error'), { what: 'the study', timeout: 45000 }).catch(() => {});
  return Boolean(q(s, 'techquote-container-totals'));
}

export async function r13ContainersEngineer(ctx, report) {
  const made = seed();
  report.check('R13-8A seed: a quotation with the engineer, 6 drums E2E-D1000 and 3 drums E2E-D1400', Boolean(made?.id), JSON.stringify(made).slice(0, 200));
  if (!made?.id) return;
  ctx.state.containers = made;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  const ok = await openStudy(s, made.id);
  report.check('R13-8A engineer: Show container study works the study out (a read: nothing is saved yet)', ok && !q(s, 'techquote-container-saved'), mainText(s).slice(0, 160));
  if (!ok) return;
  const plan = q(s, 'techquote-container-plan');
  report.check('R13-8A engineer: the plan is labelled "Preliminary: not verified"', /Preliminary: not verified/.test(s.text(q(s, 'techquote-container-state'))), s.text(q(s, 'techquote-container-state') || plan).slice(0, 120));
  report.check('R13-8A engineer: the study offers the mixed plan and the 20STD, 40STD and 40HQ plans, one of them recommended', ['MIXED', '20STD', '40STD', '40HQ'].every((t) => q(s, `techquote-container-type-${t}`)) && /Recommended/.test(s.text(plan)), '');
  const ot = q(s, 'techquote-container-type-40OT');
  const otNote = q(s, 'techquote-container-unavailable');
  report.check('R13-8A engineer: 40OT is planned with its own values, or listed as not planned with the reason when its specification is incomplete', Boolean(ot) || (Boolean(otNote) && /40OT is not planned/.test(s.text(otNote))), otNote ? s.text(otNote) : 'card present');
  const missing = q(s, 'techquote-container-missing');
  report.check('R13-8A engineer (O32): the door size of a published specification is used as a limit and listed as not verified, so the plan stays preliminary', /Door width \(container [0-9A-Z]+\): 2340 mm from a published specification is used as a limit; it is not verified/.test(s.text(missing || main(s))), missing ? s.text(missing).slice(0, 220) : '');
  report.check('R13-8A engineer: the door and floor data are listed as missing (they are not in the code)', Boolean(missing) && /Door width/.test(s.text(missing)) && /Floor uniform load rating/.test(s.text(missing)), missing ? s.text(missing).slice(0, 200) : 'no list');
  const answers = qa(s, 'techquote-container-unit-stacking').map((c) => s.text(c));
  report.check('R13-8A engineer: each drum shows its stacking answer: the 1000 mm drums CAN STACK, the 1400 mm drums CANNOT STACK', answers.some((a) => /CAN STACK/.test(a)) && answers.some((a) => /CANNOT STACK/.test(a)) && answers.length === 9, answers.join(' | ').slice(0, 300));
  report.check('R13-8A engineer: the screen says "Calculated from size and weight; no manufacturer load rating"', /Calculated from size and weight; no manufacturer load rating/.test(s.text(q(s, 'techquote-container-stacking-note') || plan)), '');
  report.check('R13-8A engineer: no price on the container study', !/freight|USD|EGP|price/i.test(s.text(plan)), '');

  // Stacked two high: the plan is saved only after Confirm stacking.
  await s.click(q(s, 'techquote-container-stack-toggle'), { settle: 600 });
  report.check('R13-8A engineer: stacked, the pairs are listed (CAN STACK) and Save plan waits for Confirm stacking', Boolean(q(s, 'techquote-container-pairs')) && /CAN STACK/.test(s.text(q(s, 'techquote-container-pairs'))) && q(s, 'techquote-container-save-plan').disabled === true, '');
  await s.click(q(s, 'techquote-container-confirm-stacking'), { settle: 500 });
  report.check('R13-8A engineer: Confirm stacking turns Save plan on', q(s, 'techquote-container-save-plan').disabled === false && /Stacking confirmed by you/.test(s.text(q(s, 'techquote-container-confirm-stacking'))), '');
  await s.click(q(s, 'techquote-container-save-plan'), { settle: 1500 });
  await s.waitFor(() => q(s, 'techquote-container-saved') || q(s, 'techquote-container-save-error'), { what: 'the saved notice', timeout: 30000 }).catch(() => {});
  report.check('R13-8A engineer: Save plan saves the stacked plan (the server checked it again)', Boolean(q(s, 'techquote-container-saved')) && !q(s, 'techquote-container-save-error'), q(s, 'techquote-container-save-error') ? s.text(q(s, 'techquote-container-save-error')) : s.text(q(s, 'techquote-container-saved') || plan).slice(0, 160));
  const savedLine = await s.waitFor(() => q(s, 'techquote-container-saved-line'), { what: 'the saved plan line', timeout: 15000 }).catch(() => null);
  report.check('R13-8A engineer: the page shows the saved plan with its state and who saved it', Boolean(savedLine) && /Preliminary: not verified/.test(s.text(savedLine)) && /×/.test(s.text(savedLine)), savedLine ? s.text(savedLine) : '');
  report.check('R13-8A engineer: the history lists the save (kept, never changed)', Boolean(q(s, 'techquote-container-history')) && /stacked/.test(s.text(q(s, 'techquote-container-history'))), q(s, 'techquote-container-history') ? s.text(q(s, 'techquote-container-history')).slice(0, 160) : 'no history');

  // A plan that is not the recommended one asks for the reason.
  const rec = qa(s, 'techquote-container-plan')[0] ? s.all('[role="radio"]', q(s, 'techquote-container-plan')).find((b) => /Recommended/.test(s.text(b))) : null;
  const other = s.all('[role="radio"]', q(s, 'techquote-container-plan')).find((b) => b !== rec && !/Recommended/.test(s.text(b)) && s.text(b).split('Containers')[1]?.slice(0, 20) !== (rec ? s.text(rec).split('Containers')[1]?.slice(0, 20) : ''));
  if (other) {
    await s.click(other, { settle: 600 });
    report.check('R13-8A engineer: a plan that is not the recommended one asks for the reason, and Save plan waits for it', Boolean(q(s, 'techquote-container-rationale')) && q(s, 'techquote-container-save-plan').disabled === true, '');
    await s.type(q(s, 'techquote-container-rationale'), 'E2E: the customer asked for this container type.');
    await s.click(q(s, 'techquote-container-save-plan'), { settle: 1500 });
    await s.waitFor(() => /Plan saved/.test(s.text(q(s, 'techquote-container-saved') || main(s))), { what: 'the second save', timeout: 30000 }).catch(() => {});
    report.check('R13-8A engineer: with the reason, the other plan is saved (the history now has two entries)', /Plan saved/.test(mainText(s)) && /Saved plans \(2/.test(s.text(q(s, 'techquote-container-history') || main(s))), s.text(q(s, 'techquote-container-history') || main(s)).slice(0, 120));
  } else {
    report.check('R13-8A engineer: a plan other than the recommended one exists to choose', false, 'only one plan offered');
  }
}

export async function r13ContainersOther(ctx, report) {
  const made = ctx.state.containers;
  if (!made) { report.check('R13-8A other engineer: the quotation was made by r13ContainersEngineer', false, 'no state'); return; }
  const s = await loginAs('to.local.2');
  ctx.sessions.push(s);
  const ok = await openStudy(s, made.id);
  report.check('R13-8A other engineer: reads the container study of a quotation another engineer holds', ok, mainText(s).slice(0, 160));
  if (!ok) return;
  report.check('R13-8A other engineer: sees no Save plan and no Confirm stacking, and is told who saves', !q(s, 'techquote-container-save-plan') && !q(s, 'techquote-container-confirm-stacking') && Boolean(q(s, 'techquote-container-readonly')), '');
}

export async function r13ContainersManager(ctx, report) {
  if (!ctx.state.containers) { report.check('R13-8A manager: the quotation was made by r13ContainersEngineer', false, 'no state'); return; }
  const s = await loginAs('to.mohamed.abdelsattar');
  ctx.sessions.push(s);
  await s.go('/internal/master-data?tab=container-safety');
  await s.waitFor(() => q(s, 'container-safety-panel'), { what: 'Container Safety Data', timeout: 25000 }).catch(() => {});
  await s.settle(500);
  const hq = qa(s, 'container-safety-type').find((b) => /^40HQ/.test(s.text(b)));
  await s.click(hq, { settle: 400 });
  const seeded = qa(s, 'container-safety-version');
  report.check('R13-8A manager (O32): the 40HQ shows its verified size (version 1) and the published door opening as a draft (version 2, not verified, 2340 x 2597 mm)', seeded.length === 2 && seeded.some((v) => /Verified/.test(s.text(v))) && seeded.some((v) => /Draft/i.test(s.text(v))) && /2597/.test(mainText(s)), seeded.map((v) => s.text(v).slice(0, 80)).join(' | '));
  await s.click(q(s, 'container-safety-add'), { settle: 400 });
  const values = { 'Payload (kg)': '26000', 'Internal length (mm)': '12000', 'Internal width (mm)': '2350', 'Internal height (mm)': '2700', 'Door width (mm)': '2340', 'Door height (mm)': '2580', 'Loading clearance (mm)': '50', 'Floor uniform load rating (kg per m2)': '5000', 'Floor concentrated load rating': '20000', 'Test basis the source states': 'E2E test basis', 'Method for the concentrated floor load (reference)': 'E2E-METHOD-1', 'Source (document and revision)': 'E2E-FULL rev 1' };
  for (const [label, value] of Object.entries(values)) await s.type(field(s, label), value);
  const unit = s.all('select', q(s, 'container-safety-form')).find((e) => /Unit of the concentrated floor rating/.test(e.getAttribute('aria-label') || ''));
  await s.select(unit, 'kg per contact patch');
  await s.click(q(s, 'container-safety-save'), { settle: 1200 });
  await s.waitFor(() => qa(s, 'container-safety-version').length >= 3, { what: 'the new draft version', timeout: 15000 }).catch(() => {});
  const versionNo = qa(s, 'container-safety-version').length;
  await s.click(s.findClickable(new RegExp(`^Verify version ${versionNo} of container 40HQ`)), { settle: 1200 });
  await s.waitFor(() => /Verified/.test(s.text(qa(s, 'container-safety-version')[0] || main(s))), { what: 'verified', timeout: 15000 }).catch(() => {});
  report.check('R13-8A manager: a full verified specification for the 40HQ (size, door, floor, method) is saved and verified', /Verified/.test(s.text(qa(s, 'container-safety-version')[0] || main(s))), s.text(qa(s, 'container-safety-version')[0] || main(s)).slice(0, 200));
}

export async function r13ContainersEngineerFinal(ctx, report) {
  const made = ctx.state.containers;
  if (!made) { report.check('R13-8A engineer (final): the quotation was made by r13ContainersEngineer', false, 'no state'); return; }
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  const ok = await openStudy(s, made.id);
  report.check('R13-8A engineer (final): opens the container study again', ok, mainText(s).slice(0, 160));
  if (!ok) return;
  const card = q(s, 'techquote-container-type-40HQ');
  report.check('R13-8A engineer (final): the 40HQ plan is now "Final: verified" (every value and check is there); the other types stay preliminary', Boolean(card) && /Final: verified/.test(s.text(card)) && !/Final: verified/.test(s.text(q(s, 'techquote-container-type-40STD') || main(s))), card ? s.text(card).slice(0, 160) : 'no 40HQ card');
  if (!card) return;
  await s.click(card, { settle: 600 });
  report.check('R13-8A engineer (final): the screen labels the chosen plan "Final: verified"', /Final: verified/.test(s.text(q(s, 'techquote-container-state'))), s.text(q(s, 'techquote-container-state') || main(s)));
  report.check('R13-8A engineer (final): nothing is listed as missing for it', !q(s, 'techquote-container-missing'), q(s, 'techquote-container-missing') ? s.text(q(s, 'techquote-container-missing')).slice(0, 200) : '');
  if (q(s, 'techquote-container-rationale')) await s.type(q(s, 'techquote-container-rationale'), 'E2E: all 40HQ for this order, as the customer asked.');
  await s.click(q(s, 'techquote-container-save-plan'), { settle: 1500 });
  await s.waitFor(() => q(s, 'techquote-container-saved') || q(s, 'techquote-container-save-error'), { what: 'the final save', timeout: 30000 }).catch(() => {});
  report.check('R13-8A engineer (final): Save plan saves it as FINAL (the server agreed)', /\(final\)/.test(s.text(q(s, 'techquote-container-saved') || main(s))) && !q(s, 'techquote-container-save-error'), q(s, 'techquote-container-save-error') ? s.text(q(s, 'techquote-container-save-error')) : s.text(q(s, 'techquote-container-saved') || main(s)).slice(0, 160));
  const savedLine = q(s, 'techquote-container-saved-line');
  report.check('R13-8A engineer (final): the page shows "Final: verified" for the saved plan', Boolean(savedLine) && /Final: verified/.test(s.text(savedLine)), savedLine ? s.text(savedLine) : '');
}

export async function r13ContainersDrumChange(ctx, report) {
  const made = ctx.state.containers;
  if (!made) { report.check('R13-8A drum change: the quotation was made by r13ContainersEngineer', false, 'no state'); return; }
  const weightOfE2eD1000 = async (m, set) => {
    await m.go('/internal/master-data?tab=drums');
    await m.waitFor(() => m.all('tbody tr').some((r) => m.has('E2E-D1000', r)), { what: 'the Drum Master list', timeout: 25000 }).catch(() => {});
    await m.settle(500);
    const row = m.all('tbody tr').find((r) => m.has('E2E-D1000', r));
    if (!row) return null;
    await m.click(m.findClickable('Edit', { root: row }), { settle: 500 });
    const input = m.input('Empty Drum Net Weight Kg', 'input');
    const was = Number(input.value);
    await m.type(input, String(set(was)));
    await m.click(m.findClickable(/^Update Drum$/), { settle: 1500 });
    return was;
  };
  const manager = await loginAs('to.manager');
  ctx.sessions.push(manager);
  const was = await weightOfE2eD1000(manager, (w) => w + 2);
  report.check('R13-8A drum change: the manager changes the empty weight of E2E-D1000 in the Drum Master', was !== null && Number.isFinite(was), `was ${was}`);
  if (was === null || !Number.isFinite(was)) return;
  const engineer = await loginAs('to.local.1');
  ctx.sessions.push(engineer);
  await engineer.go(`/internal/technical-office/quotations/${made.id}`);
  await engineer.waitFor(() => q(engineer, 'techquote-show-container') || /could not be opened/.test(mainText(engineer)), { what: 'the quotation page', timeout: 30000 }).catch(() => {});
  await engineer.settle(500);
  report.check('R13-8A drum change: the saved plan reads "Out of date" now that a drum it uses weighs differently', Boolean(q(engineer, 'techquote-container-stale')) && !q(engineer, 'techquote-container-saved-line'), q(engineer, 'techquote-container-stale') ? '' : mainText(engineer).slice(0, 160));
  const back = await weightOfE2eD1000(manager, () => was);
  report.check('R13-8A drum change: the manager puts the weight back', back === was + 2, `read ${back}`);
  // Leave the page and come back: the same address would keep the page that is already open (the live refresh brings changes of the
  // quotation itself, not of the Drum Master).
  await engineer.go('/internal/technical-office');
  await engineer.settle(800);
  await engineer.go(`/internal/technical-office/quotations/${made.id}`);
  await engineer.waitFor(() => q(engineer, 'techquote-show-container'), { what: 'the quotation page again', timeout: 30000 }).catch(() => {});
  await engineer.settle(500);
  report.check('R13-8A drum change: with the weight back, the saved plan is current again', !q(engineer, 'techquote-container-stale') && Boolean(q(engineer, 'techquote-container-saved-line')), q(engineer, 'techquote-container-stale') ? 'still out of date' : mainText(engineer).slice(0, 120));
}

