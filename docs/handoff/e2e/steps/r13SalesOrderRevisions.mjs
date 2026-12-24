// R13 step 10B (Sales Order revisions and "Approve Sales Order Amendment"), "screens and buttons": through the real buttons in the built app, one
// step per role, on an _e2e database only. seedSalesOrderRevisions.mts makes a Sales Order of sales.local.1 at Rev.0 (from quotation version 1) and a
// revised version 2 whose amendment waits for approval. The panel is on the Order Release page (?order=<id>), which Sales and Planning open.
//   r13SoPlanning   Planning (view only): sees "Now SO Rev.0", the waiting amendment, who decides, and NO Approve button; Compare against the
//                   prepared version lists the line differences (quantity, price, a third line).
//   r13SoManager    Sales manager (not the owner): sees the amendment and "Only the quotation's Sales owner ...", no Approve button.
//   r13SoOtherRep   Another Sales rep: the same, no Approve button.
//   r13SoOwner      The owning Sales rep (sales.local.1): the Approve button waits for a reason; after approving, the order is Rev.1 with the same
//                   number, Rev.0 is still listed, Compare Rev.0 with Rev.1 shows the quantity change, and no amendment is waiting.
//   r13SoPlanningAfter  Planning again: "Now SO Rev.1", both revisions listed, no waiting amendment.
// They run after r13Versions* (fresh.sh). Each step reads ctx.state.soRevisions made by r13SoPlanning.
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));

function seed(...args) {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedSalesOrderRevisions.mts'), ...args], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 240000, maxBuffer: 20 * 1024 * 1024 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}

async function openOrder(s, id) {
  await s.go(`/internal/order-release?order=${encodeURIComponent(id)}`);
  await s.waitFor(() => Boolean(q(s, 'so-revisions')) || /could not|not authorized/i.test(mainText(s)), { what: 'the revisions panel', timeout: 25000 }).catch(() => {});
  await s.settle(500);
}
const panel = (s) => (q(s, 'so-revisions') ? s.text(q(s, 'so-revisions')) : '');

/** R13-16: the order's row on Planning's own list must be there, with exactly this revision and with or without "Amendment waiting". */
async function planningList(s, made, rev, waiting, report, when) {
  await s.go('/internal/planning');
  await s.waitFor(() => Boolean(q(s, `order-revision-${made.orderNumber}`) && q(s, 'dept-box-planning')), { what: 'the order on the Planning list', timeout: 20000 }).catch(() => {});
  const shown = q(s, 'dept-box-planning') ? q(s, `order-revision-${made.orderNumber}`) : null;
  const said = Boolean(q(s, `order-amendment-waiting-${made.orderNumber}`));
  report.check(`R13-16 Planning list ${when}: ${made.orderNumber} shows ${rev}${waiting ? ' with' : ' without'} "Amendment waiting"`, Boolean(shown) && s.text(shown) === rev && said === waiting, shown ? `${s.text(shown)}, waiting: ${said}` : 'no row');
}

async function compare(s, fromLabel, toLabel) {
  const selects = s.all('select', q(s, 'so-revisions-compare'));
  if (selects[0]) await s.select(selects[0], fromLabel);
  if (selects[1]) await s.select(selects[1], toLabel);
  await s.click(q(s, 'so-revisions-compare-button'), { settle: 1200 });
}

export async function r13SoPlanning(ctx, report) {
  const made = seed();
  report.check('R13-10B seed: a Sales Order at Rev.0 and a waiting amendment', Boolean(made?.orderId), JSON.stringify(made).slice(0, 200));
  if (!made?.orderId) return;
  ctx.state.soRevisions = made;
  const s = await loginAs('planning.flow.1');
  ctx.sessions.push(s);
  await planningList(s, made, 'Rev.0', true, report, 'before the approval');
  await openOrder(s, made.orderId);
  report.check('R13-10B Planning: the Sales Order page shows "Now ... Rev.0" and the revision list', /Now .*Rev\.0/.test(panel(s)) && Boolean(q(s, 'so-revision-row-0')), panel(s).slice(0, 120));
  report.check('R13-10B Planning: the waiting amendment is shown (the order would become Rev.1)', Boolean(q(s, 'so-amendment-pending')) && /would become Rev\.1/.test(s.text(q(s, 'so-amendment-pending'))), q(s, 'so-amendment-pending') ? s.text(q(s, 'so-amendment-pending')).slice(0, 140) : 'none');
  report.check('R13-10B Planning (view only): no "Approve Sales Order Amendment" button, and the page says who decides', !q(s, 'so-amendment-approve') && /Only the quotation's Sales owner/.test(q(s, 'so-amendment-blocked') ? s.text(q(s, 'so-amendment-blocked')) : ''), '');
  await compare(s, 'Rev.0', 'Prepared version (waiting)');
  const cmp = q(s, 'so-revisions-comparison');
  report.check('R13-10B Planning: Compare with the prepared version lists the quantity and price of line 1 and the added line 3', Boolean(cmp) && Boolean(q(s, 'so-diff-line1-quantity')) && Boolean(q(s, 'so-diff-line1-unitPrice')) && Boolean(q(s, 'so-diff-line3-line')), cmp ? s.text(cmp).slice(0, 160) : 'no comparison');
  // Back to the queue by its own button (the page keeps the open order when the address changes): the queue shows the revision and the waiting amendment.
  await s.click(s.all('button').find((b) => /Back to queue/.test(s.text(b))), { settle: 1200 });
  await s.waitFor(() => Boolean(q(s, `order-revision-${made.orderNumber}`)), { what: 'the queue row', timeout: 20000 }).catch(() => {});
  report.check('R13-10B Planning: the order queue shows the order as Rev.0 with "Amendment waiting"', /Rev\.0/.test(q(s, `order-revision-${made.orderNumber}`) ? s.text(q(s, `order-revision-${made.orderNumber}`)) : '') && Boolean(q(s, `order-amendment-waiting-${made.orderNumber}`)), q(s, `order-revision-${made.orderNumber}`) ? 'row found' : 'no row');
}

export async function r13SoManager(ctx, report) {
  const made = ctx.state.soRevisions;
  if (!made?.orderId) return;
  const s = await loginAs('sales.local.manager');
  ctx.sessions.push(s);
  await openOrder(s, made.orderId);
  report.check('R13-10B Sales manager (not the owner): sees the waiting amendment and no Approve button', Boolean(q(s, 'so-amendment-pending')) && !q(s, 'so-amendment-approve'), panel(s).slice(0, 100));
  report.check('R13-10B Sales manager: the page says only the Sales owner approves', /Only the quotation's Sales owner/.test(q(s, 'so-amendment-blocked') ? s.text(q(s, 'so-amendment-blocked')) : ''), '');
}

export async function r13SoOtherRep(ctx, report) {
  const made = ctx.state.soRevisions;
  if (!made?.orderId) return;
  const s = await loginAs('sales.local.2');
  ctx.sessions.push(s);
  await openOrder(s, made.orderId);
  report.check('R13-10B another Sales rep: sees the waiting amendment and no Approve button', Boolean(q(s, 'so-amendment-pending')) && !q(s, 'so-amendment-approve'), panel(s).slice(0, 100));
}

export async function r13SoOwner(ctx, report) {
  const made = ctx.state.soRevisions;
  if (!made?.orderId) return;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await openOrder(s, made.orderId);
  const approve = q(s, 'so-amendment-approve');
  report.check('R13-10B owner (sales.local.1): the Approve Sales Order Amendment button is there and waits for a reason', Boolean(approve) && approve.disabled === true, '');
  if (!approve) return;
  const box = s.input('Reason for approving the amendment', 'textarea');
  await s.type(box, 'The customer asked for 12 km on line 1 at a lower price and a third cable', { settle: 300 });
  report.check('R13-10B owner: the button works once a reason is typed', q(s, 'so-amendment-approve') && q(s, 'so-amendment-approve').disabled === false, '');
  await s.click(q(s, 'so-amendment-approve'), { settle: 2500 });
  await s.waitFor(() => /Rev\.1 approved/.test(q(s, 'so-revisions-notice') ? s.text(q(s, 'so-revisions-notice')) : ''), { what: 'the approval notice', timeout: 20000 }).catch(() => {});
  report.check('R13-10B owner: the order is now Rev.1 with the same number, and the notice says so', new RegExp(`${made.orderNumber} Rev\\.1 approved`).test(q(s, 'so-revisions-notice') ? s.text(q(s, 'so-revisions-notice')) : '') && /Now .*Rev\.1/.test(panel(s)), panel(s).slice(0, 120));
  report.check('R13-10B owner: Rev.0 is still listed beside Rev.1, with the approver and the reason', Boolean(q(s, 'so-revision-row-0')) && Boolean(q(s, 'so-revision-row-1')) && /12 km/.test(s.text(q(s, 'so-revision-row-1'))), q(s, 'so-revision-row-1') ? s.text(q(s, 'so-revision-row-1')).slice(0, 140) : '');
  report.check('R13-10B owner: no amendment is waiting any more', !q(s, 'so-amendment-pending'), '');
  await compare(s, 'Rev.0', 'Rev.1');
  report.check('R13-10B owner: Compare Rev.0 with Rev.1 shows the quantity of line 1 changed from 10 to 12', /10/.test(q(s, 'so-diff-line1-quantity') ? s.text(q(s, 'so-diff-line1-quantity')) : '') && /12/.test(q(s, 'so-diff-line1-quantity') ? s.text(q(s, 'so-diff-line1-quantity')) : ''), q(s, 'so-revisions-comparison') ? s.text(q(s, 'so-revisions-comparison')).slice(0, 140) : 'no comparison');
  // R13-16: the same owner on an order closed after its amendment was prepared. A fresh sign-in each time: the release page reads ?order= once.
  for (const [how, why] of [['cancelled', /cancelled, so it cannot be amended/], ['superseded', /replaced by another order, so it cannot be amended/]]) {
    const closed = seed(how);
    report.check(`R13-16 seed: a ${how} order with a prepared amendment`, Boolean(closed?.orderId), JSON.stringify(closed).slice(0, 200));
    if (!closed?.orderId) continue;
    const again = await loginAs('sales.local.1');
    ctx.sessions.push(again);
    await openOrder(again, closed.orderId);
    report.check(`R13-16 owner, ${how} order: its own page is open`, panel(again).includes(closed.orderNumber), panel(again).slice(0, 100) || 'no panel');
    const reason = q(again, 'so-amendment-blocked') ? again.text(q(again, 'so-amendment-blocked')) : '';
    report.check(`R13-16 owner, ${how} order: no Approve button, the reason only, nothing about waiting for the owner`, !q(again, 'so-amendment-approve') && !q(again, 'so-amendment-pending') && why.test(reason) && !/until the quotation/.test(panel(again)), reason || panel(again).slice(0, 140));
  }
}

export async function r13SoPlanningAfter(ctx, report) {
  const made = ctx.state.soRevisions;
  if (!made?.orderId) return;
  const s = await loginAs('planning.flow.1');
  ctx.sessions.push(s);
  await openOrder(s, made.orderId);
  report.check('R13-10B Planning after the approval: "Now ... Rev.1", both revisions listed, no amendment waiting', /Now .*Rev\.1/.test(panel(s)) && Boolean(q(s, 'so-revision-row-0')) && Boolean(q(s, 'so-revision-row-1')) && !q(s, 'so-amendment-pending'), panel(s).slice(0, 120));
  await s.click(s.all('button').find((b) => /Back to queue/.test(s.text(b))), { settle: 1200 });
  await s.waitFor(() => Boolean(q(s, `order-revision-${made.orderNumber}`)), { what: 'the queue row', timeout: 20000 }).catch(() => {});
  report.check('R13-10B Planning after the approval: the queue shows Rev.1 and no "Amendment waiting"', /Rev\.1/.test(q(s, `order-revision-${made.orderNumber}`) ? s.text(q(s, `order-revision-${made.orderNumber}`)) : '') && !q(s, `order-amendment-waiting-${made.orderNumber}`), '');
  await planningList(s, made, 'Rev.1', false, report, 'after the approval');
}
