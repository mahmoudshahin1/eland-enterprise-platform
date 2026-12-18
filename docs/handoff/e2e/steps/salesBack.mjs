// Scenario 7 (back to Sales) and scenario 8 (versions from the UI), all as sales.local.1.
import { loginAs } from '../harness.mjs';

const PATH = '/internal/quotations?tab=technical_path';

function pathTable(s) {
  return s.document.querySelector('[data-testid="sales-path-table"]');
}
function pathRow(s, number) {
  const t = pathTable(s);
  if (!t) return null;
  return s.all('tbody tr', t).find((tr) => tr.getAttribute('data-testid') !== 'sales-path-version-row' && s.has(number, tr));
}
async function openPath(s) {
  const back = s.document.querySelector('[data-testid="sales-back-to-quotations"]');
  if (back) await s.click(back, { settle: 800 });
  const tab = s.all('[role="tablist"][aria-label="Sales workspace"] button[role="tab"]').find((b) => s.text(b) === 'Quotations');
  if (tab && tab.getAttribute('aria-selected') !== 'true') await s.click(tab, { settle: 800 });
  else if (!tab) await s.go(PATH);
  // Show everybody's quotations so a test run does not depend on the "Mine" scope (a manager owns none, so
  // under Mine the list is empty and draws no table).
  const all = await s.waitFor(() => s.all('[role="radiogroup"][aria-label="Whose quotations"] [role="radio"]').find((b) => s.text(b) === 'All'), { what: 'Whose quotations', timeout: 20000 });
  if (all.getAttribute('aria-checked') !== 'true') await s.click(all, { settle: 800 });
  await s.waitFor(() => pathTable(s), { what: 'Sales path table', timeout: 20000 });
}
async function selectRow(s, number) {
  const row = await s.waitFor(() => pathRow(s, number), { what: `path row ${number}`, timeout: 15000 });
  await s.click(row, { settle: 800 });
  await s.waitFor(() => {
    const d = s.document.querySelector('[data-testid="sales-path-detail"]');
    return d && s.has(number, d) && s.document.querySelector('[data-testid="flow-tracker-steps"]');
  }, { what: `detail of ${number}`, timeout: 15000 });
  return s.document.querySelector('[data-testid="sales-path-detail"]');
}
function steps(s) {
  return s.all('[data-testid="flow-tracker-step"]').map((li) => s.text(li));
}
const OPEN_REGISTER = 'Open in Quotations & Inquiries';
function detailButtons(s) {
  const d = s.document.querySelector('[data-testid="sales-path-detail"]');
  const bar = d && d.querySelector('.eq-card');
  return bar ? s.all('button', bar).map((b) => s.text(b)) : [];
}
// Buttons that act on the quotation (the Workflow panel and the way to the register only read).
function actionButtons(s) {
  return detailButtons(s).filter((t) => t !== OPEN_REGISTER && t !== 'Workflow');
}

export async function salesBack(ctx, report) {
  const q = ctx.state.q;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await openPath(s);
  const heads = s.all('thead th', pathTable(s)).map((th) => s.text(th));
  report.check('Sales path: list has Department now and Last action columns', heads.includes('Department now') && heads.includes('Last action'), heads.join('|'));

  // qa: released. The list row shows the department now, the last step and its label.
  const qaRow = await s.waitFor(() => pathRow(s, q.qa.number), { what: 'qa row' });
  const qaCells = s.all(':scope > td', qaRow).map((td) => s.text(td));
  report.note(`Sales path row qa: ${JSON.stringify(qaCells)}`);
  // The Owner column (Sales managers see every owner's quotations) shifts the later columns by one.
  const off = heads.includes('Owner') ? 1 : 0;
  report.check('Sales path: qa row says where it is now (released)', /Released|Costing/i.test(qaCells[5 + off] || ''), qaCells[5 + off]);
  report.check('Sales path: qa row has a last-step label (not just Created)', qaCells[9] && !/^Created/.test(qaCells[9]), qaCells[9]);
  report.check('Sales path: qa (V1 only) has no version arrow', !s.document.querySelector(`button[aria-label="Show versions of ${q.qa.number}"]`));

  await selectRow(s, q.qa.number);
  const st = steps(s);
  report.note(`qa tracker: ${JSON.stringify(st.map((x) => x.slice(0, 120)))}`);
  report.check('Tracker: first step is Created (oldest first)', /^Start\s*Created/.test(st[0] || '') || /Created/.test((st[0] || '').slice(0, 30)), st[0]);
  report.check('Tracker: last step is the Release', /Released|Release/.test(st[st.length - 1] || ''), st[st.length - 1]);
  const stamps = s.all('[data-testid="flow-tracker-step"]').map((li) => s.text(li.querySelector('.ml-auto') || li));
  report.note(`qa tracker times: ${JSON.stringify(stamps)}`);
  // Each finished step says how long the quotation stayed there (working time; the last step is still open); the email is the name's tooltip.
  report.check('Tracker: each step shows how long the quotation stayed there', st.every((x) => /Stayed |There .* so far/.test(x)), st.map((x) => x.slice(0, 12)).join('|'));
  report.check('Tracker: steps show the department', st.some((x) => /TECHNICAL OFFICE|Technical Office/.test(x)) && st.some((x) => /PROCUREMENT|Procurement/.test(x)), '');
  const emailTips = s.all('[data-testid="flow-tracker-step"] span[title]').map((e) => e.getAttribute('title') || '');
  report.check('Tracker: steps show who, with their email when pointing at the name', st.some((x) => /Mai Ezzat|Eslam Farouk/.test(x)) && emailTips.some((t) => /@/.test(t)), emailTips.slice(0, 3).join('|'));
  report.check('Tracker: procurement answer shows Available', st.some((x) => /Available/.test(x)), '');
  const badges = s.all('[data-testid="flow-tracker-step"] span').filter((e) => /rounded|border/.test(e.className || '') && s.text(e).length < 40).map((e) => s.text(e));
  report.note(`tracker badges: ${JSON.stringify([...new Set(badges)])}`);
  report.check('Tracker: steps carry a status badge', badges.length > 0, '');
  report.check('Sales: released quotation is read-only (Sent and read-only note, no send button)', s.has('Sent and read-only') && !detailButtons(s).includes('Send to Technical Office'), detailButtons(s).join('|'));
  const owner = s.text(s.document.querySelector('[data-testid="sales-owner-name"]') || s.document.createElement('i'));
  report.check('Sales: owner panel names the owner (Mai Ezzat); a rep has no Change owner', /Mai Ezzat/.test(owner) && !s.findClickable('Change owner', { exact: true, root: s.document.querySelector('[data-testid="sales-owner-panel"]') || s.document.createElement('i') }), owner);

  // qe: the Costing answer is back with Sales.
  await selectRow(s, q.qe.number);
  const qeText = s.text(s.document.querySelector('[data-testid="sales-path-detail"]'));
  report.check('Sales: the Costing reply shows on qe', /4\.2 USD\/kg/.test(qeText), qeText.slice(0, 500));
  const qeRow = s.all(':scope > td', pathRow(s, q.qe.number)).map((td) => s.text(td));
  report.note(`Sales path row qe: ${JSON.stringify(qeRow)}`);

  // qb: returned by the Technical Office.
  await selectRow(s, q.qb.number);
  const qbText = s.text(s.document.querySelector('[data-testid="sales-path-detail"]'));
  report.check('Sales: returned quotation shows "Returned by the Technical Office" with the engineer comment', /Returned by the Technical Office/.test(qbText) && /delivery port/.test(qbText), qbText.slice(0, 400));
  report.note(`qb detail buttons: ${detailButtons(s).join(' | ')}`);
  const qbRow = s.all(':scope > td', pathRow(s, q.qb.number)).map((td) => s.text(td));
  report.check('Sales path: qb row says Returned and Department now is Sales', /Returned/i.test(qbRow[5 + off] || '') && /Sales/.test(qbRow[6 + off] || ''), JSON.stringify(qbRow));

  // Scenario 7 counters.
  const counters = s.text(s.document.querySelector('[data-testid="flow-tracker"]')).slice(0, 600);
  report.note(`qb counters panel: ${counters}`);

  // A Sales notification opens the exact quotation (the Costing answer on qe).
  const panel = await s.openNotifications();
  const nt = s.text(panel);
  report.check('Sales: told of the Costing answer by an in-app notification', nt.includes(q.qe.number), nt.slice(0, 400));
  if (nt.includes(q.qe.number)) {
    await s.clickNotification(q.qe.number);
    await s.settle(1200);
    // The Costing answer opens the quotation itself (?inquiry=<id>: the editor with its Where now bar), or its path detail.
    const det = await s.waitFor(() => {
      const d = s.document.querySelector('[data-testid="sales-path-detail"], [data-testid="sales-technical-path-bar"]');
      return d && s.has(q.qe.number, d) ? d : null;
    }, { what: 'qe opened', timeout: 15000 }).catch(() => null);
    report.check('Sales: the notification opens the exact quotation (link carries its id, the quotation opens)', s.path().includes(q.qe.id) && Boolean(det), `${s.path()} :: ${det ? s.text(det).slice(0, 160) : s.text(s.document.querySelector('main')).slice(0, 300)}`);
  }

  await salesOwnerChange(ctx, report);
}

// Change owner by a Sales manager (item 0): the manager moves qe to another Sales rep; the old owner can no
// longer send it to the Technical Office and is told why.
export async function salesOwnerChange(ctx, report) {
  const q = ctx.state.q;
  const m = await loginAs('sales.local.manager');
  ctx.sessions.push(m);
  await openPath(m);
  await selectRow(m, q.qe.number);
  const panel = await m.waitFor(() => m.document.querySelector('[data-testid="sales-owner-panel"]'), { what: 'owner panel' });
  const before = m.text(panel.querySelector('[data-testid="sales-owner-name"]'));
  const change = m.findClickable('Change owner', { exact: true, root: panel });
  report.check('Change owner: a Sales manager sees Change owner on the quotation', Boolean(change), m.text(panel));
  if (!change) return;
  await m.click(change, { settle: 300 });
  const sel = await m.waitFor(() => { const x = panel.querySelector('#sales-owner-choice'); return x && !x.disabled && x.options.length > 1 ? x : null; }, { what: 'Sales users', timeout: 10000 });
  const opt = [...sel.options].find((o) => o.value && m.text(o) !== before.replace(/ \(set by a Sales manager\)$/, ''));
  report.check('Change owner: the list offers other Sales users', Boolean(opt), [...sel.options].map((o) => m.text(o)).join('|'));
  if (!opt) return;
  const newName = m.text(opt);
  await m.select(sel, opt.value);
  await m.click(m.findClickable('Save owner', { exact: true, root: panel }), { settle: 1200 });
  const after = await m.waitFor(() => { const t = m.text(m.document.querySelector('[data-testid="sales-owner-name"]') || m.document.createElement('i')); return t.includes(newName) ? t : null; }, { what: 'new owner shown', timeout: 10000 }).catch(() => m.text(m.document.querySelector('[data-testid="sales-owner-panel"]') || m.document.createElement('i')));
  report.check(`Change owner: owner is now ${newName}, marked as set by a Sales manager`, after.includes(newName) && /set by a Sales manager/.test(after), `before="${before}" after="${after}"`);
  ctx.state.qeOwner = newName;

  // The former owner (Mai Ezzat) opens qe: no Send to Technical Office, and the note says why.
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await openPath(s);
  await selectRow(s, q.qe.number);
  await s.settle(600);
  const note = s.document.querySelector('[data-testid="sales-path-send-owner-only"]');
  report.check('Change owner: the former owner can no longer send it to the Technical Office (owner-only note, no Send button)', Boolean(note) && /Sales owner/.test(s.text(note)) && !detailButtons(s).includes('Send to Technical Office'), `${note ? s.text(note) : 'no note'} / buttons ${detailButtons(s).join('|')}`);
}

export async function salesVersions(ctx, report) {
  const q = ctx.state.q;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await openPath(s);
  await selectRow(s, q.qb.number);
  // Open in Quotations & Inquiries and copy to a new version.
  await s.click(s.findClickable(OPEN_REGISTER, { exact: true }), { settle: 1500 });
  const copy = await s.waitFor(() => s.findClickable('Copy to new version', { exact: true }), { what: 'Copy to new version button', timeout: 20000 });
  report.check('Versions: Copy to new version is enabled on a sent quotation returned to Sales', !copy.disabled, copy.title);
  await s.click(copy, { settle: 300 });
  const reason = await s.waitFor(() => s.document.querySelector('textarea[placeholder="Reason"]'), { what: 'reason box' });
  const dlgBox = reason.closest('div.fixed') || reason.parentElement;
  const confirm = s.all('button', dlgBox).find((b) => s.text(b) === 'Copy to new version');
  report.note(`copy dialog: ${s.text(dlgBox).slice(0, 300)}; confirm disabled before reason=${confirm.disabled}`);
  await s.type(reason, 'Delivery port and steel drums confirmed by the customer.');
  await s.click(confirm, { settle: 1500 });
  const note = await s.waitFor(() => s.all('[role="status"], [role="alert"], .fixed').map((e) => s.text(e)).find((t) => /new version V2|Copied V1/.test(t)), { what: 'copy notice', timeout: 8000 }).catch(() => '');
  await s.waitFor(() => /V2/.test(s.text(s.document.querySelector('[data-testid="sales-technical-path-bar"]') || s.document.createElement('i'))), { what: 'bar on V2', timeout: 10000 }).catch(() => {});
  const bar = s.text(s.document.querySelector('[data-testid="sales-technical-path-bar"]') || s.document.createElement('i'));
  const v2Shown = bar.includes(`${q.qb.number} V2`);
  report.check('Versions: Where now bar above the editor moves to V2 with the same number', v2Shown, bar);
  report.note(`after copy: path=${s.path()} notice="${note}" bar="${s.text(s.document.querySelector('[data-testid="sales-technical-path-bar"]') || s.document.createElement('i'))}"`);
  report.check('Versions: V2 created from the UI', /V2/.test(note) || v2Shown, note || s.text(s.document.querySelector('main')).slice(0, 400));

  // Back on the path: the row is now V2, the arrow lists V1, and V1 is read-only.
  await openPath(s);
  const row = await s.waitFor(() => pathRow(s, q.qb.number), { what: 'qb row' });
  report.check('Versions: path row shows the newest version V2', /V2/.test(s.text(row.querySelector('td'))), s.text(row).slice(0, 120));
  const arrow = s.document.querySelector(`button[aria-label="Show versions of ${q.qb.number}"]`);
  report.check('Versions: version arrow appears once there are two versions', Boolean(arrow));
  if (arrow) {
    await s.click(arrow, { settle: 400 });
    const vrows = s.all('[data-testid="sales-path-version-row"]').map((tr) => s.text(tr));
    report.check('Versions: arrow lists the older V1', vrows.some((t) => /^V1/.test(t)), JSON.stringify(vrows));
  }
  await selectRow(s, q.qb.number);
  const vt = s.all('[data-testid="flow-tracker"] table tbody tr').map((tr) => s.text(tr));
  report.note(`Versions table: ${JSON.stringify(vt)}`);
  report.check('Versions: newest version first in the tracker (V2 then V1)', /^V2/.test(vt[0] || '') && /^V1/.test(vt[1] || ''), JSON.stringify(vt));
  report.check('Versions: V1 marked superseded', /Superseded/.test(vt[1] || ''), vt[1]);
  const v2Buttons = actionButtons(s);
  report.note(`V2 actions: ${v2Buttons.join(' | ')}`);
  report.check('Versions: V2 can be sent to the Technical Office', v2Buttons.includes('Send to Technical Office'), v2Buttons.join('|'));
  // Open V1 from the version arrow: read-only, with Copy to new version for the owner.
  const arrow2 = s.document.querySelector(`button[aria-label="Show versions of ${q.qb.number}"]`);
  if (arrow2 && arrow2.getAttribute('aria-expanded') !== 'true') await s.click(arrow2, { settle: 400 });
  const v1Row = s.all('[data-testid="sales-path-version-row"]').find((tr) => /^V1/.test(s.text(tr)));
  if (v1Row) await s.click(v1Row, { settle: 1200 });
  const banner = await s.waitFor(() => { const b = s.document.querySelector('[data-testid="older-version-banner"]'); return b && /You're viewing V1; V2 is the newest/.test(s.text(b)) ? b : null; }, { what: 'older version banner', timeout: 15000 }).catch(() => null);
  report.check('Versions: older V1 opens read-only (banner: viewing V1, V2 is the newest, read-only)', Boolean(banner) && /read-only/.test(s.text(banner)), banner ? s.text(banner) : s.text(s.document.querySelector('[data-testid="sales-path-detail"]') || s.document.body).slice(0, 300));
  const copyBtn = banner && banner.querySelector('[data-testid="copy-to-new-version"]');
  report.check('Versions: older V1 offers Copy to new version to the owner', Boolean(copyBtn) && /Copy to new version/.test(s.text(copyBtn)), copyBtn ? `${s.text(copyBtn)} disabled=${copyBtn.disabled} title=${copyBtn.title || ''}` : 'no copy button');
  if (copyBtn) report.note(`V1 copy: disabled=${copyBtn.disabled}; reason="${copyBtn.title || ''}" (V2 is not sent yet)`);
  const v1Buttons = actionButtons(s);
  report.check('Versions: V1 has no action buttons', v1Buttons.length === 0, v1Buttons.join('|'));
  // The register shows the same: open V1 there.
  await s.click(s.findClickable(OPEN_REGISTER, { exact: true }), { settle: 1500 });
  const regBanner = await s.waitFor(() => { const b = s.document.querySelector('[data-testid="inquiry-version-banner"]'); return b && /V1/.test(s.text(b)) ? b : null; }, { what: 'register version banner', timeout: 15000 }).catch(() => null);
  report.check('Versions: V1 in Quotations & Inquiries is read-only with Copy to new version', Boolean(regBanner) && /read-only/.test(s.text(regBanner)) && Boolean(regBanner.querySelector('[data-testid="inquiry-version-banner-copy"]')), regBanner ? s.text(regBanner) : s.text(s.document.querySelector('main')).slice(0, 300));
  await openPath(s);

  // Send V2 to the Technical Office again.
  await selectRow(s, q.qb.number);
  await s.click(s.findClickable('Send to Technical Office', { exact: true }), { settle: 400 });
  const dlg = await s.waitFor(() => { const d = s.all('[role="dialog"]'); return d[d.length - 1]; }, { what: 'send dialog' });
  report.note(`send V2 dialog: ${s.text(dlg).slice(0, 300)}`);
  const ta = dlg.querySelector('textarea');
  if (ta) await s.type(ta, 'V2: steel drums, port Hamburg.');
  await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1500 });
  await s.waitFor(() => !s.document.contains(dlg), { what: 'send done', timeout: 15000 }).catch(() => {});
  const after = s.text(s.document.querySelector('[data-testid="sales-path-detail"]'));
  report.check('Versions: V2 sent back to the Technical Office', /In the box|Technical Office/.test(after.slice(0, 400)) && !/Returned by the Technical Office/.test(after), after.slice(0, 300));
  ctx.state.qbV2 = true;

  await toUpdateCheck(ctx, report);
}

export async function toUpdateCheck(ctx, report) {
  const q = ctx.state.q;
  // An update goes straight back to the engineer who returned it (to.local.2): My work shows V2.
  const to = await loginAs('to.local.2');
  ctx.sessions.push(to);
  const { openBox, boxRows, pickCard } = await import('./to.mjs');
  await openBox(to);
  await pickCard(to, 'My work');
  await to.waitFor(() => boxRows(to).some((t) => t.includes(q.qb.number)), { what: 'qb in My work', timeout: 10000 }).catch(() => {});
  const rows = boxRows(to).filter((t) => t.includes(q.qb.number));
  report.check('Versions: V2 goes back to the engineer who returned it (My work), same quotation number, marked V2', rows.some((t) => /V2/.test(t)), JSON.stringify(rows));
  report.note(`My work rows: ${JSON.stringify(boxRows(to).map((t) => t.slice(0, 160)))}`);
}
