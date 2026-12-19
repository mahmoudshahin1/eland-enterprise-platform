// Scenario 7 (back to Sales) and scenario 8 (versions from the UI), all as sales.local.1.
// R2: a list row opens the quotation's own page (src/components/sales-quotation); the page's header carries the
// number and version, where it is now and the steps; its sections are tabs. Helpers: ../salesPage.mjs.
import { loginAs } from '../harness.mjs';
import {
  headerTitle,
  nextStep,
  nextStepText,
  openFromList,
  openList as openPath,
  openSection,
  openTechnical,
  pathCell,
  pathHeads,
  pathRow,
  pathTable,
  result,
  stepButton,
  stepLabels,
  waitPage,
  whereNow,
} from '../salesPage.mjs';

/** Opens the quotation's page from the list (the list must be on screen). */
const selectRow = (s, number, version) => openFromList(s, number, version);
function steps(s) {
  return s.all('[data-testid="sales-technical-section"] [data-testid="flow-tracker-step"]').map((li) => s.text(li));
}
const COPY = 'Copy to new version';
// The steps of the page header that act on the quotation (Copy to new version makes a new version; it changes nothing
// on this one).
const actionSteps = (s) => stepLabels(s).filter((t) => !t.startsWith(COPY));
const banner = (s) => s.document.querySelector('[data-testid="inquiry-version-banner"]');

export async function salesBack(ctx, report) {
  const q = ctx.state.q;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await openPath(s);
  const heads = pathHeads(s);
  report.check('Sales path: list has Department now and Last action columns', heads.includes('Department now') && heads.includes('Last action'), heads.join('|'));

  // qa: released. The list row shows the department now, the last step and its label (columns found by heading).
  const qaRow = await s.waitFor(() => pathRow(s, q.qa.number), { what: 'qa row' });
  const qaCells = s.all(':scope > td', qaRow).map((td) => s.text(td));
  report.note(`Sales path row qa: ${JSON.stringify(qaCells)}`);
  report.check('Sales path: qa row says where it is now (released)', /Released|Costing/i.test(pathCell(s, qaRow, 'Where now')), pathCell(s, qaRow, 'Where now'));
  const qaLast = pathCell(s, qaRow, 'Last action');
  report.check('Sales path: qa row has a last-step label (not just Created)', Boolean(qaLast) && !/^Created/.test(qaLast), qaLast);
  report.check('Sales path: qa (V1 only) has no version arrow', !s.document.querySelector(`button[aria-label="Show versions of ${q.qa.number}"]`));

  // The row opens qa's own page; its progress tracker is on Technical Office & Costing.
  await selectRow(s, q.qa.number, 1);
  await openTechnical(s);
  const st = steps(s);
  report.note(`qa tracker: ${JSON.stringify(st.map((x) => x.slice(0, 120)))}`);
  report.check('Tracker: first step is Created (oldest first)', /^Start\s*Created/.test(st[0] || '') || /Created/.test((st[0] || '').slice(0, 30)), st[0]);
  report.check('Tracker: last step is the Release', /Released|Release/.test(st[st.length - 1] || ''), st[st.length - 1]);
  const stepEls = s.all('[data-testid="sales-technical-section"] [data-testid="flow-tracker-step"]');
  const stamps = stepEls.map((li) => s.text(li.querySelector('.ml-auto') || li));
  report.note(`qa tracker times: ${JSON.stringify(stamps)}`);
  // Each finished step says how long the quotation stayed there (working time; the last step is still open); the email is the name's tooltip.
  report.check('Tracker: each step shows how long the quotation stayed there', st.length > 0 && st.every((x) => /Stayed |There .* so far/.test(x)), st.map((x) => x.slice(0, 12)).join('|'));
  report.check('Tracker: steps show the department', st.some((x) => /TECHNICAL OFFICE|Technical Office/.test(x)) && st.some((x) => /PROCUREMENT|Procurement/.test(x)), '');
  const emailTips = s.all('[data-testid="sales-technical-section"] [data-testid="flow-tracker-step"] span[title]').map((e) => e.getAttribute('title') || '');
  report.check('Tracker: steps show who, with their email when pointing at the name', st.some((x) => /Mai Ezzat|Eslam Farouk/.test(x)) && emailTips.some((t) => /@/.test(t)), emailTips.slice(0, 3).join('|'));
  report.check('Tracker: procurement answer shows Available', st.some((x) => /Available/.test(x)), '');
  const badges = stepEls.flatMap((li) => s.all('span', li)).filter((e) => /rounded|border/.test(e.className || '') && s.text(e).length < 40).map((e) => s.text(e));
  report.note(`tracker badges: ${JSON.stringify([...new Set(badges)])}`);
  report.check('Tracker: steps carry a status badge', badges.length > 0, '');
  // Sent and read-only: no send step in the header, and Details is read-only with no region and priority to change.
  const qaSteps = stepLabels(s);
  await openSection(s, 'Details');
  const readOnly = await s.waitFor(() => s.document.querySelector('[data-testid="sales-details-read-only"]'), { what: 'Details read-only line', timeout: 15000 }).catch(() => null);
  report.check(
    'Sales: released quotation is read-only (Details says read-only, no region and priority to change, no send button)',
    Boolean(readOnly) && /Read-only/.test(s.text(readOnly)) && !s.document.querySelector('[data-testid="sales-path-routing"]') && !qaSteps.some((t) => /^Send to (Technical Office|Costing)/.test(t)),
    `${readOnly ? s.text(readOnly) : 'no read-only line'} / steps ${qaSteps.join('|')}`
  );
  const ownerPanel = await s.waitFor(() => s.document.querySelector('[data-testid="sales-owner-panel"]'), { what: 'owner panel', timeout: 10000 }).catch(() => null);
  const owner = s.text(s.document.querySelector('[data-testid="sales-owner-name"]') || s.document.createElement('i'));
  report.check('Sales: owner panel names the owner (Mai Ezzat); a rep has no Change owner', Boolean(ownerPanel) && /Mai Ezzat/.test(owner) && !s.findClickable('Change owner', { exact: true, root: ownerPanel || s.document.createElement('i') }), owner);

  // qe: the Costing answer is back with Sales (Technical Office & Costing: what Costing answered).
  await openPath(s);
  await selectRow(s, q.qe.number);
  const qeSection = await openTechnical(s);
  const qeText = s.text(qeSection.querySelector('[data-testid="sales-answers"]') || qeSection);
  report.check('Sales: the Costing reply shows on qe', /4\.2 USD\/kg/.test(qeText), qeText.slice(0, 500));
  await openPath(s);
  const qeRow = s.all(':scope > td', pathRow(s, q.qe.number)).map((td) => s.text(td));
  report.note(`Sales path row qe: ${JSON.stringify(qeRow)}`);

  // qb: returned by the Technical Office.
  await selectRow(s, q.qb.number);
  const qbSection = await openTechnical(s);
  const qbText = s.text(qbSection);
  report.check('Sales: returned quotation shows "Returned by the Technical Office" with the engineer comment', /Returned by the Technical Office/.test(qbText) && /delivery port/.test(qbText), qbText.slice(0, 400));
  report.note(`qb header steps: ${stepLabels(s).join(' | ')}`);
  // Scenario 7 counters.
  const counters = s.text(qbSection.querySelector('[data-testid="flow-tracker"]')).slice(0, 600);
  report.note(`qb counters panel: ${counters}`);
  await openPath(s);
  const qbRowEl = pathRow(s, q.qb.number);
  const qbRow = s.all(':scope > td', qbRowEl).map((td) => s.text(td));
  report.check('Sales path: qb row says Returned and Department now is Sales', /Returned/i.test(pathCell(s, qbRowEl, 'Where now')) && /Sales/.test(pathCell(s, qbRowEl, 'Department now')), JSON.stringify(qbRow));

  // A Sales notification opens the exact quotation (the Costing answer on qe): its own page.
  const panel = await s.openNotifications();
  const nt = s.text(panel);
  report.check('Sales: told of the Costing answer by an in-app notification', nt.includes(q.qe.number), nt.slice(0, 400));
  if (nt.includes(q.qe.number)) {
    await s.clickNotification(q.qe.number);
    await s.settle(1200);
    const det = await waitPage(s, q.qe.number).catch(() => null);
    report.check('Sales: the notification opens the exact quotation (link carries its id, the quotation opens)', s.path().includes(q.qe.id) && Boolean(det), `${s.path()} :: ${det ? headerTitle(s) : s.text(s.document.querySelector('main')).slice(0, 300)}`);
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
  await openSection(m, 'Details');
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
  const note = await s.waitFor(() => s.document.querySelector('[data-testid="sales-path-send-owner-only"]'), { what: 'owner-only note', timeout: 10000 }).catch(() => null);
  report.check('Change owner: the former owner can no longer send it to the Technical Office (owner-only note, no Send button)', Boolean(note) && /Sales owner/.test(s.text(note)) && !stepLabels(s).some((t) => t.startsWith('Send to Technical Office')), `${note ? s.text(note) : 'no note'} / steps ${stepLabels(s).join('|')}`);
}

export async function salesVersions(ctx, report) {
  const q = ctx.state.q;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await openPath(s);
  await selectRow(s, q.qb.number, 1);
  // The page header's Copy to new version opens the copy dialog (one Copy button on the page).
  const copy = await s.waitFor(() => stepButton(s, COPY), { what: 'Copy to new version step', timeout: 20000 });
  report.check('Versions: Copy to new version is enabled on a sent quotation returned to Sales', !copy.disabled, copy.title);
  await s.click(copy, { settle: 300 });
  const dlgBox = await s.waitFor(() => s.document.querySelector('[data-testid="copy-version-dialog"]'), { what: 'copy dialog' });
  const reason = dlgBox.querySelector('textarea[placeholder="Reason"]');
  const confirm = s.all('button', dlgBox).find((b) => s.text(b) === COPY);
  report.note(`copy dialog: ${s.text(dlgBox).slice(0, 300)}; confirm disabled before reason=${confirm.disabled}`);
  await s.type(reason, 'Delivery port and steel drums confirmed by the customer.');
  await s.click(confirm, { settle: 1500 });
  const note = await s.waitFor(() => s.all('[role="status"], [role="alert"], .fixed').map((e) => s.text(e)).find((t) => /V2 created|new version V2|Copied V1/.test(t)), { what: 'copy notice', timeout: 8000 }).catch(() => '');
  // The page moves to V2 with the same number.
  const v2Shown = await waitPage(s, q.qb.number, 2).then(() => true, () => false);
  report.check('Versions: the page header moves to V2 with the same number', v2Shown, headerTitle(s));
  report.note(`after copy: path=${s.path()} notice="${note}" header="${headerTitle(s)}" where now="${whereNow(s)}"`);
  report.check('Versions: V2 created from the UI', /V2/.test(note) || v2Shown, note || s.text(s.document.querySelector('main')).slice(0, 400));

  // Back on the list: the row is now V2, the arrow lists V1, and V1 is read-only.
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
  await selectRow(s, q.qb.number, 2);
  const v2Buttons = actionSteps(s);
  report.note(`V2 actions: ${v2Buttons.join(' | ')}`);
  await openTechnical(s);
  const vt = s.all('[data-testid="sales-technical-section"] [data-testid="flow-tracker"] table tbody tr').map((tr) => s.text(tr));
  report.note(`Versions table: ${JSON.stringify(vt)}`);
  report.check('Versions: newest version first in the tracker (V2 then V1)', /^V2/.test(vt[0] || '') && /^V1/.test(vt[1] || ''), JSON.stringify(vt));
  report.check('Versions: V1 marked superseded', /Superseded/.test(vt[1] || ''), vt[1]);
  report.check('Versions: V2 can be sent to the Technical Office', v2Buttons.includes('Send to Technical Office'), v2Buttons.join('|'));
  // Open V1 from the version arrow: read-only, with Copy to new version for the owner.
  await openPath(s);
  const arrow2 = await s.waitFor(() => s.document.querySelector(`button[aria-label="Show versions of ${q.qb.number}"]`), { what: 'version arrow', timeout: 10000 }).catch(() => null);
  if (arrow2 && arrow2.getAttribute('aria-expanded') !== 'true') await s.click(arrow2, { settle: 400 });
  const v1Row = s.all('[data-testid="sales-path-version-row"]').find((tr) => /^V1/.test(s.text(tr)));
  if (v1Row) await s.click(v1Row, { settle: 1200 });
  await waitPage(s, q.qb.number, 1).catch(() => null);
  const older = await s.waitFor(() => { const b = banner(s); return b && /You're viewing V1; V2 is the newest/.test(s.text(b)) ? b : null; }, { what: 'older version banner', timeout: 15000 }).catch(() => null);
  const headerText = s.text(s.document.querySelector('[data-testid="sales-quotation-header"]') || s.document.createElement('i'));
  report.check('Versions: older V1 opens read-only (banner: viewing V1, V2 is the newest, read-only)', Boolean(older) && /read-only/.test(s.text(older)) && /Older version · read-only/.test(headerText), older ? `${s.text(older)} / ${headerText.slice(0, 120)}` : s.text(s.document.querySelector('main') || s.document.body).slice(0, 300));
  const copyBtn = nextStepText(s) === COPY ? nextStep(s) : null;
  report.check('Versions: older V1 offers Copy to new version to the owner', Boolean(copyBtn), copyBtn ? `${s.text(copyBtn)} disabled=${copyBtn.disabled} title=${copyBtn.title || ''}` : `no copy step: ${stepLabels(s).join('|')}`);
  if (copyBtn) report.note(`V1 copy: disabled=${copyBtn.disabled}; reason="${copyBtn.title || ''}" (V2 is not sent yet)`);
  const v1Buttons = actionSteps(s);
  report.check('Versions: V1 has no action buttons', v1Buttons.length === 0, v1Buttons.join('|'));
  // The quotation's own detail (the register's part of the page) says the same, and Copy is offered once, in the header.
  report.check(
    'Versions: V1 in its quotation detail is read-only, with Copy to new version (in the page header, not twice)',
    Boolean(older) && /V1/.test(s.text(older)) && /read-only/.test(s.text(older)) && !older.querySelector('[data-testid="inquiry-version-banner-copy"]') && Boolean(copyBtn),
    older ? s.text(older) : s.text(s.document.querySelector('main')).slice(0, 300)
  );

  // Send V2 to the Technical Office again.
  await openPath(s);
  await selectRow(s, q.qb.number, 2);
  await s.click(await s.waitFor(() => stepButton(s, 'Send to Technical Office'), { what: 'Send to Technical Office step' }), { settle: 400 });
  const dlg = await s.waitFor(() => { const d = s.all('[role="dialog"]'); return d[d.length - 1]; }, { what: 'send dialog' });
  report.note(`send V2 dialog: ${s.text(dlg).slice(0, 300)}`);
  const ta = dlg.querySelector('textarea');
  if (ta) await s.type(ta, 'V2: steel drums, port Hamburg.');
  await s.click(dlg.querySelector('[data-testid="flow-action-confirm"]'), { settle: 1500 });
  await s.waitFor(() => !s.document.contains(dlg), { what: 'send done', timeout: 15000 }).catch(() => {});
  await s.waitFor(() => /Technical Office/.test(whereNow(s)), { what: 'V2 at the Technical Office', timeout: 15000 }).catch(() => {});
  const sentSection = await openTechnical(s).catch(() => null);
  const after = sentSection ? s.text(sentSection) : '';
  const to = result(s, 'technical-office');
  report.check(
    'Versions: V2 sent back to the Technical Office',
    /Technical Office/.test(whereNow(s)) && to.state === 'with_technical_office' && !/Returned by the Technical Office/.test(after) && !stepLabels(s).some((t) => t.startsWith('Send to Technical Office')),
    `${headerTitle(s)} · where now "${whereNow(s)}" · TO result ${to.state} · steps ${stepLabels(s).join('|')}`
  );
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
