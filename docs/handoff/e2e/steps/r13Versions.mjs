// R13 step 10A (cable versions with Valid From / Valid To), "screens and buttons": through the real buttons in the built app, one step per
// role, on an _e2e database only. seedCableVersions.mts makes a cable with two versions (a weight change after a quotation was made with it)
// and a Technical Office quotation, held by to.local.1, whose line 2 uses the cable at version 1.
//   r13VersionsReader   Another engineer (not holding the quotation): the cable grid shows "Version 1 (newer available)" on line 2; the line's
//                       panel says "Cable version 1" and "Version 2 is available" but has no "Use latest" button.
//   r13VersionsEngineer The engineer holding it: Use latest shows the difference (weight 9000 to 9500) and does not change anything; "Keep
//                       version 1" leaves the line; Use latest then "Use version 2" moves the line (the grid says Version 2, the latest).
//   r13VersionsMaster   Manager Aya on Master Data > Cables: Versions on the cable lists version 2 (current) and version 1 (superseded, with
//                       its weight 9000) and Compare shows the weight difference; there is no edit or delete button on a version.
// They run after r13Matching* (fresh.sh). Each step reads ctx.state.versions made by r13VersionsReader.
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const qa = (s, id) => s.all(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));

function seed() {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedCableVersions.mts')], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 240000, maxBuffer: 20 * 1024 * 1024 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}

async function openLine2(s, id) {
  await s.go(`/internal/technical-office/quotations/${id}`);
  await s.waitFor(() => Boolean(q(s, 'line-cable-version-chip-2')) || /could not be opened/.test(mainText(s)), { what: 'the cable grid', timeout: 25000 }).catch(() => {});
  await s.settle(500);
  const toggle = s.all('button').find((b) => b.getAttribute('aria-label') === 'Show drums of line 2');
  if (toggle) await s.click(toggle, { settle: 600 });
  await s.waitFor(() => Boolean(panel2(s)), { what: 'the line cable version', timeout: 15000 }).catch(() => {});
}
// The panels of all lines are on the page (line 1 is a different cable on its latest version): look at line 2's own.
const panel2 = (s) => s.document.querySelector('[data-testid="line-cable-version"][data-line-number="2"]');
const within = (s, id) => (panel2(s) ? s.all(`[data-testid="${id}"]`, panel2(s))[0] ?? null : null);
const chip = (s) => (q(s, 'line-cable-version-chip-2') ? s.text(q(s, 'line-cable-version-chip-2')) : '');

export async function r13VersionsReader(ctx, report) {
  const made = seed();
  report.check('R13-10A seed: a cable with two versions and a quotation whose line uses version 1', Boolean(made?.id), JSON.stringify(made).slice(0, 200));
  if (!made?.id) return;
  ctx.state.versions = made;
  const s = await loginAs('to.local.2');
  ctx.sessions.push(s);
  await openLine2(s, made.id);
  report.check('R13-10A reader: the grid shows "Version 1 (newer available)" on line 2', /Version 1 \(newer available\)/.test(chip(s)), chip(s));
  report.check('R13-10A reader: the line panel says "Cable version 1" and "Version 2 is available"', Boolean(panel2(s)) && /Cable version 1/.test(s.text(panel2(s))) && /Version 2 is available/.test(s.text(panel2(s))), panel2(s) ? s.text(panel2(s)).slice(0, 120) : 'no panel');
  report.check('R13-10A reader (not holding the quotation): there is no "Use latest" button', Boolean(panel2(s)) && !within(s, 'line-cable-version-use-latest'), '');
}

export async function r13VersionsEngineer(ctx, report) {
  const made = ctx.state.versions;
  if (!made?.id) return;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openLine2(s, made.id);
  report.check('R13-10A engineer: line 2 is on version 1 and the panel offers "Use latest"', /Version 1 \(newer available\)/.test(chip(s)) && Boolean(within(s, 'line-cable-version-use-latest')), chip(s));
  await s.click(within(s, 'line-cable-version-use-latest'), { settle: 1200 });
  const preview = within(s, 'line-cable-version-preview');
  report.check('R13-10A engineer: Use latest first shows the difference (weight 9000 to 9500)', Boolean(preview) && /Weight \(kg\/km\)/.test(s.text(preview)) && /9000/.test(s.text(preview)) && /9500/.test(s.text(preview)), preview ? s.text(preview).slice(0, 160) : 'no preview');
  report.check('R13-10A engineer: looking at the difference changed nothing (still version 1)', /Version 1 \(newer available\)/.test(chip(s)), chip(s));
  await s.click(within(s, 'line-cable-version-cancel'), { settle: 500 });
  report.check('R13-10A engineer: "Keep version 1" closes the difference and leaves the line on version 1', !within(s, 'line-cable-version-preview') && /Version 1 \(newer available\)/.test(chip(s)), chip(s));
  await s.click(within(s, 'line-cable-version-use-latest'), { settle: 1000 });
  await s.click(within(s, 'line-cable-version-confirm'), { settle: 2500 });
  await s.waitFor(() => /^Version 2$/.test(chip(s).trim()), { what: 'the grid saying Version 2', timeout: 20000 }).catch(() => {});
  report.check('R13-10A engineer: after "Use version 2" the grid says Version 2 and the line is on the latest version', /^Version 2$/.test(chip(s).trim()), chip(s));
  report.check('R13-10A engineer: the panel says this is the latest version and the button is gone', /latest version/.test(within(s, 'line-cable-version-latest') ? s.text(within(s, 'line-cable-version-latest')) : '') && !within(s, 'line-cable-version-use-latest'), '');
}

export async function r13VersionsMaster(ctx, report) {
  const made = ctx.state.versions;
  if (!made?.id) return;
  const s = await loginAs('to.aya');
  ctx.sessions.push(s);
  await s.go('/internal/master-data?tab=cables');
  await s.settle(2500);
  const search = s.all('input').find((i) => /^Search material/.test(i.getAttribute('placeholder') || ''));
  if (search) await s.type(search, made.material, { settle: 800 });
  const open = s.all('button').find((b) => b.getAttribute('aria-label') === `Versions of ${made.material}`);
  report.check('R13-10A manager (Aya): Master Data > Cables has a Versions button on the cable', Boolean(open), search ? 'searched' : 'no search box');
  if (!open) return;
  await s.click(open, { settle: 1500 });
  await s.waitFor(() => Boolean(q(s, 'cable-versions-table')), { what: 'the version list', timeout: 15000 }).catch(() => {});
  const two = q(s, 'cable-version-row-2');
  const one = q(s, 'cable-version-row-1');
  report.check('R13-10A manager (Aya): version 2 is current with weight 9500 and who changed it', Boolean(two) && /Current/.test(s.text(two)) && /9500/.test(s.text(two)) && /Musab|to\.musab/i.test(s.text(two)), two ? s.text(two).slice(0, 200) : 'no row');
  report.check('R13-10A manager (Aya): version 1 is superseded, closed, and still shows weight 9000', Boolean(one) && /Superseded/.test(s.text(one)) && /9000/.test(s.text(one)), one ? s.text(one).slice(0, 200) : 'no row');
  // The engineer moved the quotation line to version 2 in the step before: version 2 is now used by that line, version 1 by none.
  report.check('R13-10A manager (Aya): "Lines using it" says 1 for version 2 (the moved line) and 0 for version 1', Boolean(two) && Boolean(one) && /1\s*$/.test(s.text(two).trim()) && /0\s*$/.test(s.text(one).trim()), `${two ? s.text(two).slice(-12) : ''} | ${one ? s.text(one).slice(-12) : ''}`);
  const compare = s.all('button', q(s, 'cable-versions-compare')).find((b) => /^Compare$/.test(s.text(b).trim()));
  if (compare) await s.click(compare, { settle: 1200 });
  const diff = q(s, 'cable-version-diff-weight');
  report.check('R13-10A manager (Aya): Compare lists the weight difference 9000 to 9500', Boolean(diff) && /9000/.test(s.text(diff)) && /9500/.test(s.text(diff)), diff ? s.text(diff) : 'no diff');
  const panel = q(s, 'cable-versions-panel');
  const labels = panel ? s.all('button', panel).map((b) => `${s.text(b)} ${b.getAttribute('aria-label') || ''}`) : [];
  report.check('R13-10A manager (Aya): there is no button to edit or delete a version', panel && !labels.some((l) => /delete|remove|edit|save/i.test(l)), labels.join(' | '));
}
