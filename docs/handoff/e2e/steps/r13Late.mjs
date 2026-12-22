// R13 step 6L (the late rule for every department), "screens and buttons": through the real buttons in the built app, one step
// per role. Quotations are made by seedLateQuotations.mts (an _e2e database only): six quotations with their steps back-dated,
// so "late" is true whatever weekday the run happens on, and the late scan has told the people once for each late stay.
//   r13LateEngineer     Technical Office engineer: the late quotation's page says Late, the quotation that is not late does not;
//                       the bell holds the notice (Action required), and Open & Act lands on that quotation and marks it read.
//   r13LateManager      Technical Office manager: Incoming and its Late view show the Late word and tint on late rows only; the
//                       count of the Late view equals the rows listed; the bell notices of the office.
//   r13LateCosting      Costing manager: the Costing box shows Late beside the number of the late one only; Late only lists
//                       just the late ones; the home's Late card opens the box on Late only; the bell notice opens the box.
//   r13LateProcurement  Procurement manager: the same for the Procurement box.
//   r13LateSales        Sales rep (owner) and Sales manager of the region: the Sales list says Late on the quotation that is late
//                       with Sales; both have the notice in the bell.
//   r13LatePlanning     Planning: never told (no notice, no Late word on its list).
//   r13LateAdmin        Administrator: the Workflow notifications switch for the late notice (Bell, Email; no WhatsApp).
// They run after r13ToPilotManager (fresh.sh). Each step reads ctx.state.late made by r13LateEngineer.
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));
const rowWith = (s, text) => s.all('tbody tr').find((r) => s.has(text, r));
const badges = (s, root) => s.all('[data-testid="late-badge"]', root || main(s));

function seed() {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedLateQuotations.mts')], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 240000 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}

/** The bell's rows that say a quotation is late (waits for the bell to have loaded them). */
async function lateNotices(s, expectNumber, { allTab = false } = {}) {
  const panel = await s.openNotifications();
  // The bell opens on "Action required" when anything waits, so a notice that was read has left that list: look on "All" to see it as read.
  if (allTab) {
    const all = s.all('[role="tab"]', panel).find((t) => /^All\b/.test(s.text(t)));
    if (all) await s.click(all, { settle: 400 });
  }
  await s.waitFor(() => !expectNumber || s.has(expectNumber, panel), { what: `the late notice of ${expectNumber}`, timeout: 15000 }).catch(() => {});
  return s.all('[data-testid="notification-row"]', panel).filter((r) => / is late at /.test(s.text(r)));
}

export async function r13LateEngineer(ctx, report) {
  const a = seed();
  const made = a.error ? null : a;
  report.check('R13-6L seed: six quotations (late at the office, in the box, at Procurement, in Costing, with Sales; one on time)', Boolean(made?.TO?.id && made?.FRESH?.id && made?.COST?.id), a.error || JSON.stringify(Object.keys(a)));
  if (!made) return;
  ctx.state.late = made;
  report.check('R13-6L scan: the late scan told people once per late quotation (5 late stays)', made.scan?.late === 5 && made.scan?.noticed === 5, JSON.stringify(made.scan));
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);

  await s.go(`/internal/technical-office/quotations/${made.TO.id}`);
  await s.waitFor(() => q(s, 'techquote-decisions') || /could not be opened/.test(mainText(s)), { what: 'the late quotation page', timeout: 25000 }).catch(() => {});
  await s.settle(600);
  report.check('R13-6L engineer: the late quotation\'s page says Late beside its status', badges(s).length >= 1 && /Late/.test(s.text(badges(s)[0])), mainText(s).slice(0, 160));
  await s.go(`/internal/technical-office/quotations/${made.FRESH.id}`);
  await s.waitFor(() => q(s, 'techquote-decisions') || /could not be opened/.test(mainText(s)), { what: 'the on-time quotation page', timeout: 25000 }).catch(() => {});
  await s.settle(600);
  report.check('R13-6L engineer: the quotation that is not late says nothing', badges(s).length === 0, mainText(s).slice(0, 120));

  // The bell: one notice for the quotation the engineer holds, with Action required; none for the one in the box or at Procurement.
  const rows = await lateNotices(s, made.TO.number);
  const mine = rows.find((r) => s.has(made.TO.number, r));
  report.check('R13-6L engineer: the bell has "<number> V1 is late at Technical Office" with Action required', Boolean(mine) && /V1 is late at Technical Office/.test(s.text(mine)) && /Action required/.test(s.text(mine)), rows.map((r) => s.text(r).slice(0, 100)).join(' | '));
  report.check('R13-6L engineer: the notice says who has it and the rule (3 working days, Sunday to Thursday)', Boolean(mine) && /Over 3 working days \(Sunday to Thursday\)/.test(s.text(mine)), mine ? s.text(mine).slice(0, 220) : 'no notice');
  report.check('R13-6L engineer: no notice for the quotations in the box or at Procurement (they are not the engineer\'s to chase)', !rows.some((r) => s.has(made.BOX.number, r) || s.has(made.PROC.number, r)), '');
  if (mine) {
    await s.click(mine.querySelector('[data-testid="notification-open"]'), { settle: 1500 });
    await s.waitFor(() => s.path().includes(made.TO.id), { what: 'the quotation from the notice', timeout: 15000 }).catch(() => {});
    report.check('R13-6L engineer: Open & Act lands on that quotation at the Technical Office page', s.path() === `/internal/technical-office/quotations/${made.TO.id}`, s.path());
    const again = await lateNotices(s, made.TO.number, { allTab: true });
    const same = again.find((r) => s.has(made.TO.number, r));
    report.check('R13-6L engineer: after opening it, the notice is read (no longer Action required)', Boolean(same) && !/Action required/.test(s.text(same)), same ? s.text(same).slice(0, 120) : 'gone');
  }
}

export async function r13LateManager(ctx, report) {
  const made = ctx.state.late;
  if (!made) { report.check('R13-6L manager: the late quotations were made by r13LateEngineer', false, 'no state'); return; }
  const s = await loginAs('to.mohamed.abdelsattar');
  ctx.sessions.push(s);
  await s.go('/internal/technical-office?tab=incoming');
  await s.waitFor(() => rowWith(s, made.TO.number), { what: 'the late quotation in Incoming', timeout: 25000 }).catch(() => {});
  await s.settle(800);
  const late = rowWith(s, made.TO.number);
  const box = rowWith(s, made.BOX.number);
  const fresh = rowWith(s, made.FRESH.number);
  report.check('R13-6L manager: Incoming says Late on the quotation the office holds late', Boolean(late) && badges(s, late).length >= 1, late ? s.text(late).slice(0, 120) : mainText(s).slice(0, 120));
  report.check('R13-6L manager: Incoming says Late on the late quotation nobody has taken (in the box), once', Boolean(box) && badges(s, box).length >= 1, box ? s.text(box).slice(0, 120) : 'not listed');
  report.check('R13-6L manager: the late row is tinted (data-late) and the on-time row is not', late?.getAttribute('data-late') === 'true' && (!fresh || (fresh.getAttribute('data-late') === null && badges(s, fresh).length === 0)), fresh ? s.text(fresh).slice(0, 100) : 'fresh row not listed');

  // The Late view: exactly the late rows, each with the word, and a count that equals what is listed.
  await s.go('/internal/technical-office?tab=incoming&view=open&due=late');
  await s.waitFor(() => rowWith(s, made.TO.number), { what: 'the Late view', timeout: 25000 }).catch(() => {});
  await s.settle(1000);
  const listed = s.all('[data-testid="assign-row"]');
  const inList = (number) => listed.some((r) => s.has(number, r));
  report.check('R13-6L manager: the Late view lists what is late at the Technical Office (held and in the box), not the one late at Procurement and not the on-time one', inList(made.TO.number) && inList(made.BOX.number) && !inList(made.PROC.number) && !inList(made.FRESH.number), listed.map((r) => s.text(r).slice(0, 40)).join(' | ').slice(0, 300));
  report.check('R13-6L manager: every row of the Late view says Late (the list and the word are one rule)', listed.length > 0 && listed.every((r) => badges(s, r).length >= 1), `${listed.length} rows, ${listed.filter((r) => badges(s, r).length >= 1).length} with the word`);

  const rows = await lateNotices(s, made.TO.number);
  report.check('R13-6L manager: the bell holds the notices of the office (held and in the box)', rows.some((r) => s.has(made.TO.number, r)) && rows.some((r) => s.has(made.BOX.number, r)), rows.map((r) => s.text(r).slice(0, 80)).join(' | '));
  const boxNotice = rows.find((r) => s.has(made.BOX.number, r));
  report.check('R13-6L manager: a quotation nobody has says "In the box, nobody has it."', Boolean(boxNotice) && /In the box, nobody has it\./.test(s.text(boxNotice)), boxNotice ? s.text(boxNotice).slice(0, 200) : 'none');

  // Tracking: the quotation that is late at Procurement keeps its Late mark here, titled with the department that has it.
  await s.go('/internal/technical-office?tab=quotations');
  await s.waitFor(() => q(s, 'shared-tab-tracking'), { what: 'the Tracking tab', timeout: 25000 }).catch(() => {});
  if (q(s, 'shared-tab-tracking')) await s.click(q(s, 'shared-tab-tracking'), { settle: 1500 });
  await s.waitFor(() => rowWith(s, made.PROC.number), { what: 'the Procurement quotation in Tracking', timeout: 25000 }).catch(() => {});
  const tracked = rowWith(s, made.PROC.number);
  const trackedFresh = rowWith(s, made.FRESH.number);
  report.check('R13-6L manager: Tracking shows Late on the quotation late at Procurement, titled "Late at Procurement", with the tint', Boolean(tracked) && badges(s, tracked).length === 1 && /Late at Procurement/.test(badges(s, tracked)[0].getAttribute('title') || '') && tracked.getAttribute('data-late') === 'true', tracked ? s.text(tracked).slice(0, 140) : mainText(s).slice(0, 140));
  report.check('R13-6L manager: Tracking shows nothing on the on-time quotation', !trackedFresh || (badges(s, trackedFresh).length === 0 && trackedFresh.getAttribute('data-late') === null), trackedFresh ? s.text(trackedFresh).slice(0, 100) : 'not listed');
}

async function boxStep(ctx, report, { who, department, path: boxPath, number, other, label, homeCard }) {
  const made = ctx.state.late;
  if (!made) { report.check(`R13-6L ${label}: the late quotations were made by r13LateEngineer`, false, 'no state'); return; }
  const s = await loginAs(who);
  ctx.sessions.push(s);
  await s.go(boxPath);
  await s.waitFor(() => rowWith(s, number), { what: `the ${label} box`, timeout: 25000 }).catch(() => {});
  await s.settle(800);
  const late = rowWith(s, number);
  report.check(`R13-6L ${label}: the box says Late beside the number of the late quotation`, Boolean(late) && badges(s, late).length === 1 && s.text(late.querySelector('td')).includes('Late'), late ? s.text(late).slice(0, 120) : mainText(s).slice(0, 120));
  const withWord = s.all('tbody tr').filter((r) => badges(s, r).length > 0);
  report.check(`R13-6L ${label}: only late rows say Late (every marked row is tinted, no unmarked row is)`, withWord.every((r) => r.getAttribute('data-late') === 'true') && s.all('tbody tr[data-late="true"]').length === withWord.length, `${withWord.length} marked`);
  // Late only: the same rows the word marks.
  const toggle = q(s, 'dept-late-only');
  report.check(`R13-6L ${label}: the box has a Late only switch`, Boolean(toggle), '');
  if (toggle) {
    await s.click(toggle, { settle: 1500 });
    await s.waitFor(() => rowWith(s, number), { what: 'the late list', timeout: 15000 }).catch(() => {});
    const listed = s.all('tbody tr').filter((r) => s.all('td', r).length > 1);
    report.check(`R13-6L ${label}: Late only keeps the late quotation and every listed row says Late`, Boolean(rowWith(s, number)) && listed.length > 0 && listed.every((r) => badges(s, r).length === 1), `${listed.length} rows`);
    report.check(`R13-6L ${label}: Late only drops the on-time quotation`, !other || !rowWith(s, other), '');
    await s.click(toggle, { settle: 1200 });
  }
  // The home's Late card opens this box on Late only (the number on the card is the list's size).
  await s.go('/internal');
  const card = await s.waitFor(() => s.all('h3').find((h) => /^Late \(over 3 working days\)$/.test(s.text(h))), { what: 'the Late card on the home page', timeout: 20000 }).catch(() => null);
  report.check(`R13-6L ${label}: the home page has a Late card`, Boolean(card), mainText(s).slice(0, 160));
  if (card) {
    const panel = card.closest('.eq-panel');
    // The label itself says "3 working days": read the number after it.
    const value = Number((s.text(panel).replace(s.text(card), '').match(/(\d+)/) || [])[1]);
    await s.click(s.findClickable('Open list', { root: panel, exact: true }), { settle: 2500 });
    await s.waitFor(() => q(s, 'dept-late-only'), { what: 'the box on Late only', timeout: 20000 }).catch(() => {});
    await s.settle(1200);
    const listed = s.all('tbody tr').filter((r) => s.all('td', r).length > 1);
    report.check(`R13-6L ${label}: the card opens the box on Late only and the card's number equals the rows listed`, q(s, 'dept-late-only')?.checked === true && listed.length === value && /late=1/.test(s.window.location.search), `card ${value}, listed ${listed.length}, ${s.window.location.search}`);
  }
  // The bell: the notice for this department opens the department's own page.
  const rows = await lateNotices(s, number);
  const mine = rows.find((r) => s.has(number, r));
  report.check(`R13-6L ${label}: the bell has "<number> V1 is late at ${department}" with Action required`, Boolean(mine) && new RegExp(`V1 is late at ${department}`).test(s.text(mine)) && /Action required/.test(s.text(mine)), rows.map((r) => s.text(r).slice(0, 90)).join(' | '));
  if (mine) {
    await s.click(mine.querySelector('[data-testid="notification-open"]'), { settle: 1500 });
    await s.waitFor(() => s.window.location.pathname === boxPath.split('?')[0], { what: 'the department page from the notice', timeout: 15000 }).catch(() => {});
    report.check(`R13-6L ${label}: Open & Act lands on the ${label} page with that quotation open`, s.window.location.pathname === boxPath.split('?')[0] && s.window.location.search.includes(made[homeCard].id), s.path());
  }
}

export async function r13LateCosting(ctx, report) {
  const made = ctx.state.late;
  await boxStep(ctx, report, { who: 'costing.flow.manager', department: 'Costing', path: '/internal/costing?tab=quotation_box', number: made?.COST?.number, other: made?.FRESH?.number, label: 'Costing', homeCard: 'COST' });
}

export async function r13LateProcurement(ctx, report) {
  const made = ctx.state.late;
  await boxStep(ctx, report, { who: 'procurement.flow.manager', department: 'Procurement', path: '/internal/procurement', number: made?.PROC?.number, other: made?.FRESH?.number, label: 'Procurement', homeCard: 'PROC' });
}

export async function r13LateSales(ctx, report) {
  const made = ctx.state.late;
  if (!made) { report.check('R13-6L Sales: the late quotations were made by r13LateEngineer', false, 'no state'); return; }
  const rep = await loginAs('sales.local.1');
  ctx.sessions.push(rep);
  await rep.go('/internal/quotations?tab=quotations');
  await rep.waitFor(() => rowWith(rep, made.SALES.number), { what: 'the late Sales quotation in the Sales list', timeout: 25000 }).catch(() => {});
  await rep.settle(800);
  const row = rowWith(rep, made.SALES.number);
  report.check('R13-6L Sales rep: the Sales list says Late on the quotation that waits with Sales for over 3 working days', Boolean(row) && badges(rep, row).length === 1 && row.getAttribute('data-late') === 'true', row ? rep.text(row).slice(0, 140) : mainText(rep).slice(0, 140));
  const rows = await lateNotices(rep, made.SALES.number);
  const mine = rows.find((r) => rep.has(made.SALES.number, r));
  report.check('R13-6L Sales rep: the bell has "<number> V1 is late at Sales" for the owner', Boolean(mine) && /V1 is late at Sales/.test(rep.text(mine)), rows.map((r) => rep.text(r).slice(0, 90)).join(' | '));
  if (mine) {
    await rep.click(mine.querySelector('[data-testid="notification-open"]'), { settle: 1500 });
    report.check('R13-6L Sales rep: Open lands on the Sales quotation', /\/internal\/quotations/.test(rep.path()) && !/Access denied|Page not found/i.test(mainText(rep)), `${rep.path()}${rep.window.location.search}`);
  }
  const mgr = await loginAs('sales.local.manager');
  ctx.sessions.push(mgr);
  const mrows = await lateNotices(mgr, made.SALES.number);
  report.check('R13-6L Sales manager (Local): the bell has the same notice', mrows.some((r) => mgr.has(made.SALES.number, r)), mrows.map((r) => mgr.text(r).slice(0, 90)).join(' | '));
  const other = await loginAs('sales.europe.manager');
  ctx.sessions.push(other);
  const orows = await lateNotices(other, made.SALES.number);
  report.check('R13-6L Sales manager (Europe): not told about a Local quotation', !orows.some((r) => other.has(made.SALES.number, r)), '');
}

export async function r13LatePlanning(ctx, report) {
  const made = ctx.state.late;
  if (!made) { report.check('R13-6L Planning: the late quotations were made by r13LateEngineer', false, 'no state'); return; }
  const s = await loginAs('planning.flow.1');
  ctx.sessions.push(s);
  const rows = await lateNotices(s, null);
  report.check('R13-6L Planning: no late notice in the bell (Planning is never told)', rows.length === 0, rows.map((r) => s.text(r).slice(0, 90)).join(' | '));
  await s.go('/internal/planning');
  await s.waitFor(() => rowWith(s, made.COST.number) || /No quotations|Nothing/.test(mainText(s)), { what: 'the Planning list', timeout: 25000 }).catch(() => {});
  await s.settle(800);
  report.check('R13-6L Planning: the Planning list shows no Late word and has no Late only switch', badges(s).length === 0 && !q(s, 'dept-late-only'), `${badges(s).length} marks`);
}

export async function r13LateAdmin(ctx, report) {
  const s = await loginAs('admin.test');
  ctx.sessions.push(s);
  await s.go('/internal/administration');
  const tab = await s.waitFor(() => s.all('[role="tab"], button').find((b) => s.text(b) === 'Workflow governance'), { what: 'Workflow governance tab', timeout: 25000 }).catch(() => null);
  if (!tab) { report.check('R13-6L admin: Administration has the Workflow governance tab', false, ''); return; }
  await s.click(tab, { settle: 2500 });
  const row = await s.waitFor(() => q(s, 'notification-event-QUOTATION_LATE'), { what: 'the late notice row', timeout: 20000 }).catch(() => null);
  report.check('R13-6L admin: Workflow notifications has a row "A quotation is late in a department"', Boolean(row), '');
  if (!row) return;
  const box = (label) => s.all('input[type="checkbox"]', q(s, 'notification-event-QUOTATION_LATE')).find((c) => /: (.*)$/.exec(c.getAttribute('aria-label') || '')?.[1] === label);
  report.check('R13-6L admin: the late row has a Bell switch and an Email switch, on by default, and no WhatsApp switch', Boolean(box('Bell')) && Boolean(box('Email')) && box('Bell').checked && box('Email').checked && !box('WhatsApp') && Boolean(q(s, 'late-whatsapp-none')), '');
  const before = box('Bell').checked;
  await s.click(box('Bell'), { settle: 1500 });
  report.check('R13-6L admin: Bell off is saved for the late notice only (Email stays on)', before === true && box('Bell').checked === false && box('Email').checked === true, `bell ${box('Bell').checked}, email ${box('Email').checked}`);
  await s.click(box('Bell'), { settle: 1500 });
  report.check('R13-6L admin: Bell on again restores it', box('Bell').checked === true, '');
}
