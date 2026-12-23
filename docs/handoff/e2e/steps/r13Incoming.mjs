// R13-6 (inline cutting row) and R13-11 (pilot Technical Office quotation screen), "screens and buttons": through the real
// buttons in the built app, one step per role.
//   r13CuttingRow       Technical Office engineer (classic screen): the first cable's row is open by default, a required length
//                       and automatic drums are saved in the row, an unsaved edit is flagged and asked about before the row closes
//                       or the page is left, a length that does not fit the drums asks the existing question and sends nothing,
//                       and another engineer who does not hold the quotation sees the row read-only.
//   r13ToPilotEngineer  Technical Office engineer (pilot screen on): header, one action bar, five tabs, a cut length edited in the
//                       row of the Cables tab; then Off in My profile gives the classic page with the same action buttons.
//   r13ToPilotManager   Technical Office manager (pilot screen on): the same quotation held by an engineer, the manager's own
//                       action bar, the row read-only; then the classic page offers the very same buttons.
// They run on the isolated _e2e database only (fresh.sh / run.mjs refuse anything else), after r13UrgentAdmin. Each step seeds
// its own quotation (seedUrgentQuotation.mts: two cables, 300 m each on one drum, held by to.local.1).
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';
import { cuttingRowOf, cutLine, tab } from './to.mjs';
import { chooseNewDesign } from './newDesignChoice.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));

function seed() {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedUrgentQuotation.mts')], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 180000 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}

async function openTo(s, id, ready = 'techquote-decisions') {
  await s.go(`/internal/technical-office/quotations/${id}`);
  await s.waitFor(() => q(s, ready) || /could not be opened/.test(mainText(s)), { what: 'Technical Office quotation page', timeout: 25000 }).catch(() => {});
  await s.settle(800);
}
const patches = (s) => s.requests.filter((r) => r.method === 'PATCH' && /\/technical\/lines\//.test(r.url));
const actionIds = (s) => s.all('[data-testid^="techquote-action-"]').map((b) => b.getAttribute('data-testid')).filter((id) => id !== 'techquote-action-bar').sort();

export async function r13CuttingRow(ctx, report) {
  const a = seed();
  report.check('R13-6 seed: a Local quotation with the Technical Office engineer, two cables with saved drums', Boolean(a.id), a.error || a.number);
  if (!a.id) return;
  ctx.state.cutting = a;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openTo(s, a.id);

  // The first cable's row is open by default; there is no popup.
  const row1 = await s.waitFor(() => cuttingRowOf(s, 0), { what: 'the first cable\'s cutting row', timeout: 15000 }).catch(() => null);
  report.check('R13-6 engineer: the first cable\'s cutting row is open by default (no popup)', Boolean(row1) && !q(s, 'techquote-cutting-dialog'), row1 ? 'row open' : mainText(s).slice(0, 150));
  report.check('R13-6 engineer: the second cable\'s row is closed', !cuttingRowOf(s, 1));
  report.check('R13-6 engineer: the row shows the required length (300 m) and the Eland drum panel', Boolean(row1) && q(s, 'techquote-cutting-required')?.value === '300' && /Cutting Length and Drum Selection/.test(s.text(row1)), row1 ? s.text(row1).slice(0, 160) : '');
  report.check('R13-6 engineer: nothing is flagged unsaved on opening', !q(s, 'techquote-cutting-unsaved'));

  // A new required length and automatic drums, saved in the row; the row stays open.
  const cut = await cutLine(s, report, 0, 450, 'R13-6 row');
  report.check('R13-6 engineer: Save keeps the row open and it says Saved', cut.saved && Boolean(cuttingRowOf(s, 0)), cut.dialogText.slice(0, 160));
  await s.settle(500);
  report.check('R13-6 engineer: the grid shows the saved required length (450 m)', s.all('input[aria-label^="Required length (m) of line"]')[0]?.value === '450', s.all('input[aria-label^="Required length (m) of line"]')[0]?.value);
  const savedDrums = s.text(s.all('[data-testid="techquote-cable-row"]')[0].querySelector('[data-testid="techquote-drum-count"]'));
  report.check('R13-6 engineer: the cable\'s drum count shows the saved drums', /^\d+/.test(savedDrums) && Number(savedDrums.match(/^\d+/)[0]) > 0, savedDrums);

  // An unsaved edit is flagged; closing the row asks first; Keep editing leaves it; Cancel then Discard closes it and nothing was saved.
  const patchesBefore = patches(s).length;
  const count = s.document.querySelector('input[aria-label="Number of drums for row 1"]');
  await s.type(count, String(Number(count.value || 1) + 1));
  report.check('R13-6 engineer: an edited row is flagged unsaved', Boolean(q(s, 'techquote-cutting-unsaved')));
  await s.click(s.document.querySelector('button[aria-label="Hide drums of line 1"]'), { settle: 400 });
  const ask = await s.waitFor(() => q(s, 'techquote-discard-message'), { what: 'the discard question', timeout: 5000 }).catch(() => null);
  report.check('R13-6 engineer: closing a row with unsaved changes asks first', Boolean(ask), ask ? s.text(ask) : 'no question');
  if (ask) await s.click(q(s, 'techquote-discard-keep'), { settle: 300 });
  report.check('R13-6 engineer: Keep editing leaves the row open and still unsaved', Boolean(cuttingRowOf(s, 0)) && Boolean(q(s, 'techquote-cutting-unsaved')));

  // Leaving the page asks too: the in-app link is held back while the answer is No.
  const answers = [];
  const confirmBefore = s.window.confirm;
  s.window.confirm = (m) => { answers.push(String(m)); return false; };
  const link = s.all('a[href]').find((el) => /^\/internal\/?(\?|$)/.test(el.getAttribute('href') || '') || /\/internal\/technical-office\/?(\?|$)/.test(el.getAttribute('href') || ''));
  const here = s.path();
  if (link) await s.click(link, { settle: 500 });
  s.window.confirm = confirmBefore;
  report.check('R13-6 engineer: leaving the page with unsaved changes asks, and No keeps the engineer here', Boolean(link) && answers.length === 1 && /unsaved/i.test(answers[0]) && s.path() === here, `${link ? 'link' : 'no link'}; asked=${answers.length}; path=${s.path()}`);

  // Another tab asks the same question (review of step 6): No stays on Cables with the edit; Yes leaves, and Cables shows what is saved.
  const tabAnswers = [];
  s.window.confirm = (m) => { tabAnswers.push(String(m)); return false; };
  const otherTab = s.all('[role="tab"]').find((t) => !/^Cables/.test(s.text(t)));
  if (otherTab) await s.click(otherTab, { settle: 500 });
  report.check('R13-6 engineer: another tab with unsaved changes asks, and No keeps the Cables tab, the row and its edit', Boolean(otherTab) && tabAnswers.length === 1 && /Discard the unsaved cutting changes/.test(tabAnswers[0]) && Boolean(cuttingRowOf(s, 0)) && Boolean(q(s, 'techquote-cutting-unsaved')), `asked=${tabAnswers.length} ${tabAnswers[0] || ''}`);
  s.window.confirm = confirmBefore;
  if (otherTab) await s.click(otherTab, { settle: 600 });
  report.check('R13-6 engineer: with Yes the other tab opens and the Cables row is gone', !cuttingRowOf(s, 0), mainText(s).slice(0, 100));
  const cablesTab = s.all('[role="tab"]').find((t) => /^Cables/.test(s.text(t)));
  if (cablesTab) await s.click(cablesTab, { settle: 600 });
  const backRow = await s.waitFor(() => cuttingRowOf(s, 0), { what: 'the cutting row after coming back', timeout: 8000 }).catch(() => null);
  report.check('R13-6 engineer: coming back to Cables shows what is saved, nothing flagged unsaved', Boolean(backRow) && !q(s, 'techquote-cutting-unsaved') && q(s, 'techquote-cutting-required')?.value === '450', q(s, 'techquote-cutting-required')?.value);

  // The drums no longer match the required length: the existing question, and nothing is sent.
  await s.type(s.document.querySelector('input[aria-label="Number of drums for row 1"]'), '9');
  await s.click(q(s, 'techquote-save-cutting'), { settle: 600 });
  const mismatch = await s.waitFor(() => q(s, 'drum-mismatch'), { what: 'the length question', timeout: 5000 }).catch(() => null);
  report.check('R13-6 engineer: drums that do not match the required length ask the existing question', Boolean(mismatch) && /Choose how to fix it/.test(s.text(mismatch)), mismatch ? s.text(mismatch).slice(0, 160) : 'no question');
  report.check('R13-6 engineer: nothing was sent while the drums do not match', patches(s).length === patchesBefore, `${patches(s).length} vs ${patchesBefore}`);
  if (mismatch) await s.click(s.findClickable('Keep editing', { root: mismatch, exact: true }), { settle: 300 });
  await s.click(q(s, 'techquote-cutting-cancel'), { settle: 400 });
  const confirmCancel = await s.waitFor(() => q(s, 'techquote-discard-confirm'), { what: 'the discard confirmation', timeout: 5000 }).catch(() => null);
  if (confirmCancel) await s.click(confirmCancel, { settle: 500 });
  report.check('R13-6 engineer: Cancel then Discard closes the row; the unsaved edit is gone and nothing was saved', !cuttingRowOf(s, 0) && patches(s).length === patchesBefore);
  await s.click(s.document.querySelector('button[aria-label="Show drums of line 1"]'), { settle: 600 });
  const reopened = await s.waitFor(() => cuttingRowOf(s, 0), { what: 'the row again', timeout: 8000 }).catch(() => null);
  report.check('R13-6 engineer: the row opens again showing what is saved', Boolean(reopened) && !q(s, 'techquote-cutting-unsaved') && q(s, 'techquote-cutting-required')?.value === '450', q(s, 'techquote-cutting-required')?.value);

  // Another engineer, who does not hold the quotation: the row is read-only with the reason, and has no Save.
  const other = await loginAs('to.local.2');
  ctx.sessions.push(other);
  await openTo(other, a.id);
  const orow = await other.waitFor(() => cuttingRowOf(other, 0), { what: 'the cutting row (other engineer)', timeout: 15000 }).catch(() => null);
  report.check('R13-6 other engineer: the row is read-only and says why', Boolean(orow) && Boolean(q(other, 'techquote-cutting-readonly')), q(other, 'techquote-cutting-readonly') ? other.text(q(other, 'techquote-cutting-readonly')).slice(0, 140) : 'no banner');
  report.check('R13-6 other engineer: no Save, Choose drums automatically or Cancel in the row', !q(other, 'techquote-save-cutting') && !q(other, 'techquote-suggest'), '');
}

export async function r13ToPilotEngineer(ctx, report) {
  const a = seed();
  report.check('R13-11 seed: a Local quotation with the Technical Office engineer', Boolean(a.id), a.error || a.number);
  if (!a.id) return;
  ctx.state.pilotTo = a;
  const s = await loginAs('to.local.1', '/login', { design: 'default' });
  ctx.sessions.push(s);
  await openTo(s, a.id, 'techquote-pilot-title');

  const title = q(s, 'techquote-pilot-title');
  report.check('R13-11 engineer: the pilot screen opens (New design on by default)', Boolean(title) && Boolean(s.document.querySelector('[data-ui-pilot]')), title ? s.text(title) : mainText(s).slice(0, 150));
  if (!title) return;
  report.check('R13-11 engineer: the header names the quotation number and version', new RegExp(`${a.number}\\s*· V\\d+`).test(s.text(title)), s.text(title));
  report.check('R13-11 engineer: classification Local, status In progress, the engineer and the time in stage are shown', /^Local$/.test(s.text(q(s, 'techquote-pilot-classification'))) && /In progress/.test(s.text(q(s, 'techquote-pilot-status'))) && !/Not taken/.test(s.text(q(s, 'techquote-pilot-engineer'))) && q(s, 'techquote-pilot-time-in-stage') && !/^—$/.test(s.text(q(s, 'techquote-pilot-time-in-stage'))), `${s.text(q(s, 'techquote-pilot-classification'))} | ${s.text(q(s, 'techquote-pilot-status'))} | ${s.text(q(s, 'techquote-pilot-engineer'))} | ${s.text(q(s, 'techquote-pilot-time-in-stage'))}`);
  report.check('R13-11 engineer: no owner banner for the owner', !q(s, 'flow-readonly-banner'));
  const bar = q(s, 'techquote-action-bar');
  const barButtons = bar ? s.all('button', bar) : [];
  const primary = barButtons.filter((b) => b.getAttribute('data-kind') === 'primary');
  report.check('R13-11 engineer: one action bar with one primary button (Release, the next step)', Boolean(bar) && primary.length === 1 && /^Release/.test(s.text(primary[0])), barButtons.map((b) => s.text(b)).join(' | '));
  report.check('R13-11 engineer: the other allowed steps are secondary (Return to box, Hold) and there is no Decisions side panel', barButtons.some((b) => /Return to box/.test(s.text(b))) && barButtons.some((b) => /^Hold/.test(s.text(b))) && s.all('aside', main(s)).length === 0, barButtons.map((b) => s.text(b)).join(' | '));
  const pilotActions = actionIds(s);
  report.check('R13-11 engineer: Release is offered but off while a technical offer (TDS) is missing, and the bar says why', Boolean(q(s, 'techquote-action-release')?.disabled) && /Upload the technical offer \(TDS\) for every cable first/.test(s.text(q(s, 'techquote-decisions'))), s.text(q(s, 'techquote-decisions')).slice(0, 200));
  report.check('R13-11 engineer: the old header buttons are there (back to the box, attachment count, Workflow)', Boolean(q(s, 'techquote-pilot-back')) && Boolean(q(s, 'techquote-attachment-count')) && Boolean(s.findClickable(/Workflow/)), '');

  // Cables tab: the cutting row of the first cable is open, and a cut length is edited and saved through it.
  report.check('R13-11 engineer: five tabs: Cables, Files, Container, Chat, History', JSON.stringify(s.all('[role="tab"]').map((t) => s.text(t).replace(/\s*\(\d+\)$/, ''))) === JSON.stringify(['Cables', 'Files', 'Container', 'Chat', 'History']), s.all('[role="tab"]').map((t) => s.text(t)).join(' | '));
  const row = await s.waitFor(() => cuttingRowOf(s, 0), { what: 'the cutting row on the pilot screen', timeout: 15000 }).catch(() => null);
  report.check('R13-11 engineer: the Cables tab has the inline cutting row of the first cable open', Boolean(row));
  const cut = await cutLine(s, report, 0, 420, 'R13-11 pilot row');
  report.check('R13-11 engineer: a new required length and drums are saved through the row, which says Saved', cut.saved, cut.dialogText.slice(0, 160));
  report.check('R13-11 engineer: the pilot screen shows the saved length in the grid (420 m)', s.all('input[aria-label^="Required length (m) of line"]')[0]?.value === '420', s.all('input[aria-label^="Required length (m) of line"]')[0]?.value);
  // The other tabs.
  await s.click(q(s, 'techquote-pilot-tab-files'), { settle: 700 });
  report.check('R13-11 engineer: Files shows the files panel', Boolean(await s.waitFor(() => q(s, 'quotation-files-panel'), { what: 'files panel', timeout: 10000 }).catch(() => null)));
  await s.click(q(s, 'techquote-pilot-tab-container'), { settle: 800 });
  report.check('R13-11 engineer: Container shows the container study', Boolean(q(s, 'techquote-pilot-panel-container')) && /Container/i.test(s.text(q(s, 'techquote-pilot-panel-container'))), s.text(q(s, 'techquote-pilot-panel-container') || main(s)).slice(0, 120));
  await s.click(q(s, 'techquote-pilot-tab-chat'), { settle: 800 });
  report.check('R13-11 engineer: Chat shows the quotation comments', Boolean(await s.waitFor(() => q(s, 'techquote-chat'), { what: 'chat panel', timeout: 10000 }).catch(() => null)));
  await s.click(q(s, 'techquote-pilot-tab-history'), { settle: 800 });
  report.check('R13-11 engineer: History shows the tracker, the history and the activity', /History/.test(s.text(q(s, 'techquote-pilot-panel-history'))) && Boolean(q(s, 'techquote-stage-strip')), s.text(q(s, 'techquote-pilot-panel-history') || main(s)).slice(0, 120));
  await s.click(q(s, 'techquote-attachment-count'), { settle: 600 });
  report.check('R13-11 engineer: the attachment count button opens Files', Boolean(q(s, 'techquote-pilot-panel-files')));

  // Off in My profile: the classic page, with the same buttons.
  await chooseNewDesign(s, 'off');
  await openTo(s, a.id);
  report.check('R13-11 engineer: with New design Off the classic page opens (Decisions panel, no pilot style)', Boolean(q(s, 'techquote-decisions')) && /Decisions/.test(s.text(q(s, 'techquote-decisions'))) && !s.document.querySelector('[data-ui-pilot]') && !q(s, 'techquote-pilot-title'), mainText(s).slice(0, 120));
  report.check('R13-11 engineer: the classic page offers the same action buttons as the pilot bar', JSON.stringify(actionIds(s)) === JSON.stringify(pilotActions), `${actionIds(s).join(',')} vs ${pilotActions.join(',')}`);
  report.check('R13-11 engineer: the classic page still has its tabs (Cables, Attachments, Quotation chat, Tracker, Activity)', Boolean(tab(s, 'Cables')) && Boolean(tab(s, 'Attachments')) && Boolean(tab(s, 'Tracker')) && Boolean(tab(s, 'Activity')), s.all('[role="tab"]').map((t) => s.text(t)).join(' | '));
  await chooseNewDesign(s, 'default');
}

export async function r13ToPilotManager(ctx, report) {
  const a = ctx.state.pilotTo;
  if (!a?.id) { report.check('R13-11 manager: the seeded quotation is there', false, 'r13ToPilotEngineer did not run'); return; }
  const s = await loginAs('to.manager', '/login', { design: 'default' });
  ctx.sessions.push(s);
  await openTo(s, a.id, 'techquote-pilot-title');
  const title = q(s, 'techquote-pilot-title');
  report.check('R13-11 manager: the pilot screen opens for the Technical Office manager', Boolean(title) && Boolean(s.document.querySelector('[data-ui-pilot]')), title ? s.text(title) : mainText(s).slice(0, 150));
  if (!title) return;
  report.check('R13-11 manager: the header shows the engineer who holds the quotation and the classification', !/Not taken/.test(s.text(q(s, 'techquote-pilot-engineer'))) && /^Local$/.test(s.text(q(s, 'techquote-pilot-classification'))), `${s.text(q(s, 'techquote-pilot-engineer'))} | ${s.text(q(s, 'techquote-pilot-classification'))}`);
  const bar = q(s, 'techquote-action-bar');
  const buttons = bar ? s.all('button', bar).map((b) => s.text(b)) : [];
  report.check('R13-11 manager: the action bar offers the manager\'s own steps and has one primary button', Boolean(bar) && s.all('button[data-kind="primary"]', bar).length === 1, buttons.join(' | '));
  report.check('R13-11 manager: the bar does not offer Take (the quotation is already held) and has no Decisions side panel', !q(s, 'techquote-action-take') && s.all('aside', main(s)).length === 0, buttons.join(' | '));
  const pilotActions = actionIds(s);
  const row = await s.waitFor(() => cuttingRowOf(s, 0), { what: 'the cutting row (manager)', timeout: 15000 }).catch(() => null);
  // A Technical Office manager may edit a quotation an engineer holds (the ownership rule of R13-3): Save is offered and the row has no read-only text.
  report.check('R13-11 manager: a TO manager may edit the cutting row of a quotation the engineer holds (Save offered, no read-only text)', Boolean(row) && Boolean(q(s, 'techquote-save-cutting')) && !q(s, 'techquote-cutting-readonly'), `readonly=${Boolean(q(s, 'techquote-cutting-readonly'))} save=${Boolean(q(s, 'techquote-save-cutting'))}`);
  await chooseNewDesign(s, 'off');
  await openTo(s, a.id);
  report.check('R13-11 manager: with Off the classic page offers the same action buttons', Boolean(q(s, 'techquote-decisions')) && !s.document.querySelector('[data-ui-pilot]') && JSON.stringify(actionIds(s)) === JSON.stringify(pilotActions), `${actionIds(s).join(',')} vs ${pilotActions.join(',')}`);
  await chooseNewDesign(s, 'default');
}
