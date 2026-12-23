// R13 step 9 (one cable matcher, item-list proposals, manual search, Excel import with approval), "screens and buttons": through the real
// buttons in the built app, one step per role, on an _e2e database only. seedCableMatching.mts makes the cables, a Sales quotation with an
// Excel item list (4 items) attached by Sales, the same quotation taken by to.local.1, and the import workbooks.
//   r13MatchingEngineer   Technical Office engineer holding the quotation: the cable page shows "Proposals for the item list": up to three
//                         cables for each item with Parameters, Text and (for a named material number) "Material number match 100%"
//                         apart; nothing is chosen (the quotation still has its one line); "Accept all exact material-number matches"
//                         takes item 1 only (item 3 names a number but states another size); Use this on item 2; item 4 has no length
//                         and waits for one; Search cables finds by text and parameters, does not offer the cable waiting for approval,
//                         and Bind adds a line only with a length.
//   r13MatchingReader     Another engineer (not holding it): sees the proposals and the search results, has no Use this, no accept button, no Bind.
//   r13MatchingSales      Sales rep: the Sales quotation page shows no proposals and no search.
//   r13ImportEngineer     Engineer on Technical Office > Cable import: Download template, a workbook missing the Armour column is refused
//                         by name, a good one is staged (a new cable and a change to an existing one) together with a TDS PDF; no Approve
//                         or Reject for the uploader. R13-14.2: Add TDS files; a file that is not a PDF fails with Send again; an unmatched
//                         PDF is given its cable; another is removed.
//   r13ImportOwnBatch     Manager Musab uploads a file of his own: there is no Approve or Reject on it (another manager decides).
//   r13ImportManager      Manager Aya: Approve and Reject on the engineer's batch; Reject needs a reason (the button waits); she
//                         approves: the new cable is created and the change to the existing one becomes its next version (R13-10A). Before
//                         that she sees the BOM line by line (same, changed, removed, added) and each row's TDS with Open; after it, who
//                         approved each TDS and for which version.
//   r13ImportAdmin        Admin: sets the "Technical Office Section Head" label on a user in Administration (audited badge); on Cable import
//                         Admin has no queue and no Approve (Admin has no import approval).
//   r13ImportAfter        The engineer again: the approved cable is in the search and can be bound; the open items were rematched and the
//                         changed ones are marked.
//   r13DrumsEngineer      R13-14.6: the engineer uploads a workbook of drums alone (a new drum, a changed one, and the drum list of a
//                         cable): it is staged, with no decision for the uploader.
//   r13DrumsManager       Manager Aya: the drums field by field (Filled in by the system, Changed) and the drum list; Approve says what
//                         it takes and writes it.
//   r13DrumsQuotation     The engineer: on a quotation with that cable and nothing entered, Cutting & Drums starts from the approved
//                         drum, says so, and can be changed.
// They run after r13Containers* (fresh.sh). Each step reads ctx.state.matching made by r13MatchingEngineer.
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const qa = (s, id) => s.all(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const pdfFile = (name) => ({ name, content: Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF\n`), mime: 'application/pdf' });

function seed() {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedCableMatching.mts')], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 240000, maxBuffer: 20 * 1024 * 1024 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}

async function openQuotation(s, id) {
  await s.go(`/internal/technical-office/quotations/${id}`);
  await s.waitFor(() => qa(s, 'techquote-item-proposals').length === 1 || /could not be opened/.test(mainText(s)), { what: 'the proposals panel', timeout: 25000 }).catch(() => {});
  await s.settle(600);
}
const items = (s) => qa(s, 'item-proposal');
const statuses = (s) => items(s).map((e) => e.getAttribute('data-status'));
const button = (s, re, root) => s.all('button', root).find((b) => re.test(`${s.text(b)} ${b.getAttribute('aria-label') || ''}`));
const lineCount = (s) => qa(s, 'techquote-cutting-row').length || s.all('[data-testid^="techquote-line"]').length;

export async function r13MatchingEngineer(ctx, report) {
  const made = seed();
  report.check('R13-9 seed: cables, a Sales quotation with an item list, taken by the engineer', Boolean(made?.id), JSON.stringify(made).slice(0, 200));
  if (!made?.id) return;
  ctx.state.matching = made;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openQuotation(s, made.id);

  report.check('R13-9 engineer: the cable page shows "Proposals for the item list" with the 4 items', items(s).length === 4, `${items(s).length} items`);
  const first = items(s)[0];
  report.check('R13-9 engineer: item 1 (it names a material number) shows "Material number match 100%" first', Boolean(first) && /Material number match 100%/.test(s.text(first)) && qa(s, 'proposed-exact').length >= 1, first ? s.text(first).slice(0, 160) : '');
  const second = items(s)[1];
  const cards2 = second ? s.all('[data-testid="proposed-cable"]', second) : [];
  report.check('R13-9 engineer: item 2 has up to three cables, each with Parameters and Text apart', cards2.length >= 1 && cards2.length <= 3 && cards2.every((c) => /Parameters \d+%/.test(s.text(c)) && /Text \d+%/.test(s.text(c))), `${cards2.length} cards`);
  report.check('R13-9 engineer: nothing is chosen (every item open, no cable added)', statuses(s).every((x) => x === 'OPEN'), statuses(s).join(','));
  report.check('R13-9 engineer: the pending cable is not proposed', !/E2E9-PEND/.test(mainText(s).replace(/waiting for approval/g, '')) || !qa(s, 'proposed-cable').some((c) => /E2E9-PEND/.test(s.text(c))), '');

  const accept = q(s, 'proposals-accept-exact');
  report.check('R13-9 engineer: "Accept all exact material-number matches (1)" (item 3 names a number but states another size, so it is not counted)', Boolean(accept) && /\(1\)/.test(s.text(accept)), accept ? s.text(accept) : 'no button');
  if (accept) await s.click(accept, { settle: 1500 });
  await s.waitFor(() => statuses(s)[0] === 'BOUND', { what: 'item 1 chosen', timeout: 15000 }).catch(() => {});
  report.check('R13-9 engineer: only item 1 was taken (item 3 and the others stay open)', statuses(s).join(',') === 'BOUND,OPEN,OPEN,OPEN', statuses(s).join(','));
  report.check('R13-9 engineer: the page says item 3 was left, and why', /item 3 \(The material number is named/.test(s.text(q(s, 'proposals-notice') || main(s))), s.text(q(s, 'proposals-notice') || main(s)).slice(0, 200));

  const useB = button(s, /Use E2E9-B for item 2/, items(s)[1]);
  report.check('R13-9 engineer: Use this is offered on item 2', Boolean(useB), '');
  if (useB) await s.click(useB, { settle: 1500 });
  await s.waitFor(() => statuses(s)[1] === 'BOUND', { what: 'item 2 chosen', timeout: 15000 }).catch(() => {});
  report.check('R13-9 engineer: Use this on item 2 added it (the item is marked done)', statuses(s)[1] === 'BOUND', statuses(s).join(','));

  // Item 4 has no length in the list: Use this waits for one.
  const item4 = items(s)[3];
  const use4 = item4 && s.all('button', item4).find((b) => /^Use /.test(b.getAttribute('aria-label') || ''));
  report.check('R13-9 engineer: item 4 (no length in the list) has Use this switched off until a length is typed', Boolean(use4) && use4.disabled === true, '');
  const length4 = item4 && s.input('Length in metres for item 4', 'input', item4);
  if (length4) await s.type(length4, '250');
  const use4b = item4 && s.all('button', item4).find((b) => /^Use /.test(b.getAttribute('aria-label') || ''));
  report.check('R13-9 engineer: with a length typed, Use this is on', Boolean(use4b) && use4b.disabled === false, '');
  if (use4b) await s.click(use4b, { settle: 1500 });
  await s.waitFor(() => statuses(s)[3] === 'BOUND', { what: 'item 4 chosen', timeout: 15000 }).catch(() => {});
  report.check('R13-9 engineer: item 4 was added with the typed length', statuses(s)[3] === 'BOUND', statuses(s).join(','));

  // The manual search.
  const open = q(s, 'techquote-open-cable-search');
  report.check('R13-9 engineer: a "Search cables" button is on the cable page', Boolean(open), '');
  if (open) await s.click(open, { settle: 600 });
  const box = q(s, 'techquote-cable-search');
  report.check('R13-9 engineer: the search panel opens', Boolean(box), '');
  if (box) {
    await s.type(s.input('Search text', 'input', box), 'E2E9');
    await s.click(q(s, 'cable-search-run'), { settle: 1500 });
    const hits = qa(s, 'cable-search-hit');
    report.check('R13-9 engineer: Search lists the approved cables and not the one waiting for approval', hits.length >= 3 && !hits.some((h) => h.getAttribute('data-material') === 'E2E9-PEND'), hits.map((h) => h.getAttribute('data-material')).join(','));
    const before = s.all('[data-testid^="techquote-line"], [data-testid="techquote-cutting-row"]').length;
    const bindC = button(s, /Bind E2E9-C/);
    report.check('R13-9 engineer: Bind is off until a length is typed', Boolean(bindC) && bindC.disabled === true, '');
    await s.type(s.input('Length in metres for E2E9-C', 'input', box), '200');
    await s.click(button(s, /Bind E2E9-C/), { settle: 2000 });
    await s.waitFor(() => /E2E9-C was added to the quotation/.test(mainText(s)), { what: 'the bind notice', timeout: 15000 }).catch(() => {});
    report.check('R13-9 engineer: Bind added the cable to the quotation (the page says so)', /E2E9-C was added to the quotation/.test(mainText(s)), mainText(s).slice(0, 160));
    ctx.state.matching.beforeBind = before;
  }
}

export async function r13MatchingReader(ctx, report) {
  const made = ctx.state.matching;
  if (!made?.id) return;
  const s = await loginAs('to.local.2');
  ctx.sessions.push(s);
  await s.go(`/internal/technical-office/quotations/${made.id}`);
  await s.waitFor(() => qa(s, 'techquote-item-proposals').length === 1 || /could not be opened/.test(mainText(s)), { what: 'the proposals panel', timeout: 25000 }).catch(() => {});
  await s.settle(600);
  report.check('R13-9 other engineer: reads the proposals', qa(s, 'item-proposal').length === 4, `${qa(s, 'item-proposal').length} items`);
  const panel = q(s, 'techquote-item-proposals');
  report.check('R13-9 other engineer: no Use this, no accept button, no rematch', Boolean(panel) && s.all('button', panel).length === 0, panel ? s.all('button', panel).map((b) => s.text(b)).join('|') : 'no panel');
  report.check('R13-9 other engineer: no Search cables button', !q(s, 'techquote-open-cable-search'), '');
}

export async function r13MatchingSales(ctx, report) {
  const made = ctx.state.matching;
  if (!made?.id) return;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await s.go(`/internal/quotations?inquiry=${made.id}`);
  await s.settle(2500);
  report.check('R13-9 Sales: the Sales quotation page shows no proposals and no cable search', !qa(s, 'techquote-item-proposals').length && !q(s, 'techquote-cable-search') && !q(s, 'techquote-open-cable-search'), mainText(s).slice(0, 120));
}

async function openImport(s) {
  await s.go('/internal/technical-office?tab=cable-import');
  await s.waitFor(() => qa(s, 'cable-import-page').length === 1 || /Cable import/.test(mainText(s)), { what: 'the Cable import page', timeout: 25000 }).catch(() => {});
  await s.settle(800);
}

async function uploadFile(s, name, base64) {
  const input = s.all('input[type="file"]', q(s, 'cable-import-page'))[0];
  await s.upload(input, name, Buffer.from(base64, 'base64'), XLSX_MIME);
  await s.click(q(s, 'cable-import-upload'), { settle: 1500 });
}

export async function r13ImportEngineer(ctx, report) {
  const made = ctx.state.matching;
  if (!made?.id) return;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openImport(s);
  report.check('R13-9 engineer: Cable import has Download template and Upload', Boolean(q(s, 'cable-import-template')) && Boolean(q(s, 'cable-import-upload')), mainText(s).slice(0, 100));
  await s.click(q(s, 'cable-import-template'), { settle: 800 });
  report.check('R13-9 engineer: Download template raised no error', !q(s, 'cable-import-error'), q(s, 'cable-import-error') ? s.text(q(s, 'cable-import-error')) : '');
  await uploadFile(s, 'bad.xlsx', made.badFile);
  await s.waitFor(() => Boolean(q(s, 'cable-import-error')), { what: 'the refusal', timeout: 15000 }).catch(() => {});
  report.check('R13-9 engineer: a workbook missing the Armour column is refused, naming the column', /missing the column: Armour/.test(q(s, 'cable-import-error') ? s.text(q(s, 'cable-import-error')) : ''), q(s, 'cable-import-error') ? s.text(q(s, 'cable-import-error')) : 'no error');
  await openImport(s);
  // R13-14.2: the Excel and a TDS PDF are chosen together.
  const chooser = s.all('input[type="file"]', q(s, 'cable-import-page'))[0];
  await s.uploadMany(chooser, [{ name: 'c2-import.xlsx', content: Buffer.from(made.goodFile, 'base64'), mime: XLSX_MIME }, pdfFile(`TDS ${made.materials.imp}.pdf`)]);
  await s.click(q(s, 'cable-import-upload'), { settle: 1500 });
  await s.waitFor(() => /2 cables staged/.test(q(s, 'cable-import-notice') ? s.text(q(s, 'cable-import-notice')) : ''), { what: 'the staged notice', timeout: 20000 }).catch(() => {});
  const notice = q(s, 'cable-import-notice') ? s.text(q(s, 'cable-import-notice')) : '';
  report.check('R13-9 engineer: the good workbook is staged (2 cables, 1 already in the Cable Master) and managers are told', /2 cables staged \(1 already in the Cable Master\)/.test(notice) && /Technical Office manager/.test(notice), notice);
  const batch = qa(s, 'cable-import-batch')[0];
  report.check('R13-9 engineer: the queue shows it as waiting for approval, with the change to the existing cable', Boolean(batch) && /Waiting for approval/.test(s.text(batch)) && /Sheath: PVC → HDPE|Designation/.test(s.text(batch)), batch ? s.text(batch).slice(0, 200) : '');
  report.check('R13-9 engineer: no Approve and no Reject for the engineer', !q(s, 'cable-import-approve') && !q(s, 'cable-import-reject'), '');
  ctx.state.matching.engineerBatch = batch?.getAttribute('data-batch') ?? null;
  if (batch) await tdsByEngineer(s, report, made);
}

const engineerBatch = (s) => qa(s, 'cable-import-batch').find((b) => /c2-import\.xlsx/.test(s.text(b)));
const tdsOfRow = (s, material) => {
  const row = s.all('[data-testid="cable-import-row"]', engineerBatch(s)).find((r) => r.getAttribute('data-material') === material);
  return row ? s.text(s.all('[data-testid="cable-import-row-tds"]', row)[0]) : '';
};

/** R13-14.2: the TDS files of the engineer's waiting batch. */
async function tdsByEngineer(s, report, made) {
  const { imp, c } = made.materials;
  await s.waitFor(() => tdsOfRow(s, imp).includes(`TDS ${imp}.pdf`), { what: 'the TDS sent with the Excel', timeout: 25000 }).catch(() => {});
  report.check('R13-14.2 engineer: the PDF chosen with the Excel is on its row, by name, with Open', tdsOfRow(s, imp).includes(`TDS ${imp}.pdf`) && /Open/.test(tdsOfRow(s, imp)), tdsOfRow(s, imp));
  report.check('R13-14.2 engineer: a row without a file says No TDS', tdsOfRow(s, c) === 'No TDS', tdsOfRow(s, c));
  const add = () => s.all('[data-testid="cable-import-add-tds"]', engineerBatch(s))[0];
  await s.uploadMany(add(), [{ name: 'broken.pdf', content: Buffer.from('not a pdf') }, pdfFile('loose.pdf'), pdfFile('spare.pdf')]);
  await s.waitFor(() => qa(s, 'cable-import-unmatched-file').length === 2 && qa(s, 'cable-import-tds-failed').length === 1, { what: 'the files', timeout: 25000 }).catch(() => {});
  const failed = q(s, 'cable-import-tds-failed');
  report.check('R13-14.2 engineer: a file that is not a PDF fails alone, with Send again', Boolean(failed) && /1 of 3/.test(s.text(failed)) && /broken\.pdf is not a PDF file/.test(s.text(failed)) && Boolean(q(s, 'cable-import-tds-retry')), failed ? s.text(failed) : 'no failure shown');
  const unmatched = () => q(s, 'cable-import-unmatched');
  report.check('R13-14.2 engineer: the two PDFs that fit no cable are listed as not matched and not used', Boolean(unmatched()) && /not used/.test(s.text(unmatched())) && /loose\.pdf/.test(s.text(unmatched())) && /spare\.pdf/.test(s.text(unmatched())), unmatched() ? s.text(unmatched()) : '');
  const select = s.document.querySelector('select[aria-label="Cable for loose.pdf"]');
  if (select) await s.select(select, c);
  await s.waitFor(() => tdsOfRow(s, c).includes('loose.pdf'), { what: 'the matched file', timeout: 20000 }).catch(() => {});
  report.check('R13-14.2 engineer: choosing its cable puts the unmatched PDF on that row', tdsOfRow(s, c).includes('loose.pdf'), tdsOfRow(s, c));
  const remove = s.document.querySelector('button[aria-label="Remove spare.pdf"]');
  if (remove) await s.click(remove, { settle: 1500 });
  await s.waitFor(() => !unmatched(), { what: 'the removed file to go', timeout: 20000 }).catch(() => {});
  report.check('R13-14.2 engineer: Remove takes a PDF off the import', !unmatched(), unmatched() ? s.text(unmatched()) : '');
}

export async function r13ImportOwnBatch(ctx, report) {
  const made = ctx.state.matching;
  if (!made?.id) return;
  const s = await loginAs('to.musab');
  ctx.sessions.push(s);
  await openImport(s);
  await uploadFile(s, 'musab-own.xlsx', made.ownFile);
  await s.waitFor(() => /1 cable staged/.test(q(s, 'cable-import-notice') ? s.text(q(s, 'cable-import-notice')) : ''), { what: 'the staged notice', timeout: 20000 }).catch(() => {});
  const own = qa(s, 'cable-import-batch').find((b) => /musab-own\.xlsx/.test(s.text(b)));
  report.check('R13-9 manager (Musab): his own upload is staged', Boolean(own), '');
  report.check('R13-9 manager (Musab): his own batch has no Approve and no Reject, and says another manager decides', Boolean(own) && !s.all('[data-testid="cable-import-approve"]', own).length && !s.all('[data-testid="cable-import-reject"]', own).length && /another Technical Office manager/.test(s.text(own)), own ? s.text(own).slice(-200) : '');
  const theirs = qa(s, 'cable-import-batch').find((b) => /c2-import\.xlsx/.test(s.text(b)));
  report.check('R13-9 manager (Musab): the engineer\'s batch has Approve and Reject for him (he did not upload it)', Boolean(theirs) && Boolean(s.all('[data-testid="cable-import-approve"]', theirs).length) && Boolean(s.all('[data-testid="cable-import-reject"]', theirs).length), '');
}

export async function r13ImportManager(ctx, report) {
  const made = ctx.state.matching;
  if (!made?.id) return;
  const s = await loginAs('to.aya');
  ctx.sessions.push(s);
  await openImport(s);
  const batch = qa(s, 'cable-import-batch').find((b) => /c2-import\.xlsx/.test(s.text(b)));
  report.check('R13-9 manager (Aya): sees the engineer\'s batch with Approve and Reject', Boolean(batch) && Boolean(s.all('[data-testid="cable-import-approve"]', batch).length) && Boolean(s.all('[data-testid="cable-import-reject"]', batch).length), '');
  if (!batch) return;
  // R13-14.1: before Approve, every field and every BOM line is on the screen (a batch of five rows or fewer opens by itself).
  await s.waitFor(() => s.all('[data-testid="cable-import-fields"]', batch).length > 0, { what: 'the fields of the rows', timeout: 20000 }).catch(() => {});
  const reviews = s.all('[data-testid="cable-import-review"]', batch);
  const rows = s.all('[data-testid="cable-import-row"]', batch);
  report.check('R13-14.1 manager (Aya): every row shows its 15 fields before Approve', reviews.length === rows.length && reviews.every((r) => s.all('[data-testid="cable-import-fields"] tbody tr', r).length === 15), `${reviews.length} of ${rows.length} rows`);
  report.check('R13-14.1 manager (Aya): every row shows its BOM lines, or says why there are none', reviews.every((r) => s.all('[data-testid="cable-import-bom"] tbody tr', r).length > 0 || /gives no BOM/.test(s.text(r))), reviews.map((r) => s.all('[data-testid="cable-import-bom"] tbody tr', r).length).join(', '));
  await s.click(s.all('[data-testid="cable-import-show-all"]', batch)[0], { settle: 400 });
  report.check('R13-14.1 manager (Aya): Hide all closes the rows', s.all('[data-testid="cable-import-review"]', batch).length === 0, '');
  await s.click(s.all('[data-testid="cable-import-show-all"]', batch)[0], { settle: 400 });
  report.check('R13-14.1 manager (Aya): Show all opens them again', s.all('[data-testid="cable-import-review"]', batch).length === rows.length, '');
  const bomStates = s.all('[data-testid="cable-import-bom"] tbody tr', batch).map((r) => `${r.getAttribute('data-raw')}=${r.getAttribute('data-state')}`).sort().join(' ');
  report.check('R13-14.1 manager (Aya): the BOM of the existing cable shows a same, a changed, a removed and an added line', bomStates === 'E2E9-RM1=SAME E2E9-RM2=CHANGED E2E9-RM3=REMOVED E2E9-RM4=ADDED', bomStates);
  // R13-14.2: each row's TDS by name, and Open.
  const opened = [];
  s.window.open = (url) => { opened.push(url); return null; };
  const openTds = s.all('[data-testid="cable-import-tds-open"]', batch)[0];
  if (openTds) await s.click(openTds, { settle: 1500 });
  report.check('R13-14.2 manager (Aya): both rows show their TDS and Open opens the PDF', s.all('[data-testid="cable-import-tds-open"]', batch).length === 2 && opened.length === 1, `${s.all('[data-testid="cable-import-tds-open"]', batch).length} files, ${opened.length} opened, ${q(s, 'cable-import-error') ? s.text(q(s, 'cable-import-error')) : ''}`);
  await s.click(s.all('[data-testid="cable-import-reject"]', batch)[0], { settle: 400 });
  const confirm = q(s, 'cable-import-reject-confirm');
  report.check('R13-9 manager (Aya): Reject waits for a reason (the button is off)', Boolean(confirm) && confirm.disabled === true, '');
  await s.click(button(s, /^Cancel/, batch), { settle: 300 });
  // Approve the whole batch: the new cable is created, the change to the existing one is only kept.
  await s.click(s.all('[data-testid="cable-import-approve"]', batch)[0], { settle: 2500 });
  await s.waitFor(() => /new cable created/.test(q(s, 'cable-import-notice') ? s.text(q(s, 'cable-import-notice')) : ''), { what: 'the approval notice', timeout: 20000 }).catch(() => {});
  const notice = q(s, 'cable-import-notice') ? s.text(q(s, 'cable-import-notice')) : '';
  report.check('R13-9 manager (Aya): Approve created the new cable and gave the existing one a new version', /1 new cable created, 1 existing cable got a new version/.test(notice), notice);
  report.check('R13-10A manager (Aya): nothing is left "waiting to be applied" (the change became a version, nothing was overwritten)', !q(s, 'cable-import-not-applied'), q(s, 'cable-import-not-applied') ? s.text(q(s, 'cable-import-not-applied')).slice(0, 160) : '');
  const done = qa(s, 'cable-import-batch').find((b) => /c2-import\.xlsx/.test(s.text(b)));
  const approvedTds = done ? s.all('[data-testid="cable-import-row-tds"]', done).map((t) => s.text(t)) : [];
  report.check('R13-14.2 manager (Aya): each TDS says who approved it and for which version; 2 TDS files in the notice', approvedTds.length === 2 && approvedTds.every((t) => /TDS approved by .+ for version \d+/.test(t)) && /2 TDS files approved/.test(notice), `${approvedTds.join(' | ')} | ${notice}`);
  report.check('R13-9 manager (Aya): the batch now reads Approved, by her', Boolean(done) && /Approved/.test(s.text(done)) && /Decided by/.test(s.text(done)), done ? s.text(done).slice(0, 160) : '');
}

export async function r13ImportAdmin(ctx, report) {
  const s = await loginAs('admin.test');
  ctx.sessions.push(s);
  await s.go('/internal/technical-office?tab=cable-import');
  await s.settle(2500);
  report.check('R13-9 Admin: no Approve and no Reject on Cable import (Admin has no import approval)', !q(s, 'cable-import-approve') && !q(s, 'cable-import-reject'), mainText(s).slice(0, 120));
  report.check('R13-9 Admin: the import queue refuses Admin with the Technical Office message', /Only the Technical Office uses the cable import/.test(mainText(s)), mainText(s).slice(0, 160));
  await s.go('/internal/administration');
  const usersTab = await s.waitFor(() => s.all('[role="tab"]').find((b) => /^Users/.test(s.text(b))), { what: 'the Users tab', timeout: 25000 }).catch(() => null);
  if (usersTab) await s.click(usersTab, { settle: 2000 });
  const searchBox = s.input('Search name, email, department', 'input');
  if (searchBox) await s.type(searchBox, 'to.local.2');
  await s.settle(2000);
  const edit = s.all('tbody tr button', main(s)).find((b) => /^Edit$/.test(s.text(b).trim()));
  report.check('R13-9 Admin: the user list has an Edit button for a Technical Office engineer', Boolean(edit), '');
  if (!edit) return;
  await s.click(edit, { settle: 600 });
  const box = q(s, 'section-head-checkbox');
  report.check('R13-9 Admin: the edit form has the "Technical Office Section Head" label (a label only)', Boolean(box) && /label only/.test(s.text(box.closest('label'))), '');
  if (!box) return;
  await s.check(box, true);
  await s.click(button(s, /^Save/), { settle: 2000 });
  await s.waitFor(() => qa(s, 'section-head-badge').length >= 1, { what: 'the Section Head badge', timeout: 15000 }).catch(() => {});
  report.check('R13-9 Admin: after Save the user shows the "TO Section Head" badge', qa(s, 'section-head-badge').length >= 1, '');
}

export async function r13ImportAfter(ctx, report) {
  const made = ctx.state.matching;
  if (!made?.id) return;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openQuotation(s, made.id);
  report.check('R13-9 engineer after the import: the open item 3 was rematched and nothing was bound by the rematch', statuses(s)[2] === 'OPEN', statuses(s).join(','));
  const open = q(s, 'techquote-open-cable-search');
  if (open) await s.click(open, { settle: 600 });
  const box = q(s, 'techquote-cable-search');
  if (box) {
    await s.type(s.input('Search text', 'input', box), made.materials.imp);
    await s.click(q(s, 'cable-search-run'), { settle: 1500 });
    const hit = qa(s, 'cable-search-hit').find((h) => h.getAttribute('data-material') === made.materials.imp);
    report.check('R13-9 engineer after the import: the approved new cable is in the search', Boolean(hit), qa(s, 'cable-search-hit').map((h) => h.getAttribute('data-material')).join(','));
    if (hit) {
      await s.type(s.input(`Length in metres for ${made.materials.imp}`, 'input', box), '120');
      await s.click(button(s, new RegExp(`Bind ${made.materials.imp}`)), { settle: 2000 });
      await s.waitFor(() => new RegExp(`${made.materials.imp} was added to the quotation`).test(mainText(s)), { what: 'the bind notice', timeout: 15000 }).catch(() => {});
      report.check('R13-9 engineer after the import: the approved cable can be bound (Bind adds it)', new RegExp(`${made.materials.imp} was added to the quotation`).test(mainText(s)), '');
    }
  }
  const click = q(s, 'proposals-refresh');
  if (click) {
    await s.click(click, { settle: 2000 });
    report.check('R13-9 engineer after the import: Rematch item lists reports the result', Boolean(q(s, 'proposals-notice')), q(s, 'proposals-notice') ? s.text(q(s, 'proposals-notice')) : '');
  }
}

/* R13-14.6: drums in the same Excel, and the approved drum on a quotation. */
const drumsBatch = (s) => qa(s, 'cable-import-batch').find((b) => /drums-import\.xlsx/.test(s.text(b)));

export async function r13DrumsEngineer(ctx, report) {
  const made = ctx.state.matching;
  if (!made?.drumsFile) return;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openImport(s);
  await uploadFile(s, 'drums-import.xlsx', made.drumsFile);
  await s.waitFor(() => /staged/.test(q(s, 'cable-import-notice') ? s.text(q(s, 'cable-import-notice')) : ''), { what: 'the staged notice', timeout: 20000 }).catch(() => {});
  const notice = q(s, 'cable-import-notice') ? s.text(q(s, 'cable-import-notice')) : '';
  report.check('R13-14.6 engineer: a workbook of drums alone is staged, and the notice counts them', /drums-import\.xlsx: 2 drums, 1 cable drum list staged\./.test(notice), notice || (q(s, 'cable-import-error') ? s.text(q(s, 'cable-import-error')) : ''));
  const batch = drumsBatch(s);
  report.check('R13-14.6 engineer: the drums and the drum list are in the queue, with no Approve for the uploader', Boolean(batch) && s.all('[data-testid="cable-import-drums-row"]', batch).length === 2 && s.all('[data-testid="cable-import-cable-drums-row"]', batch).length === 1 && !s.all('[data-testid="cable-import-approve"]', batch).length, batch ? s.text(batch).slice(0, 200) : 'no batch');
}

export async function r13DrumsManager(ctx, report) {
  const made = ctx.state.matching;
  if (!made?.drumsFile) return;
  const s = await loginAs('to.aya');
  ctx.sessions.push(s);
  await openImport(s);
  const batch = drumsBatch(s);
  if (!batch) return report.check('R13-14.6 manager (Aya): sees the drums import', false, 'no batch');
  await s.waitFor(() => s.all('[data-testid="cable-import-drum-review"]', batch).length === 2, { what: 'the drums field by field', timeout: 20000 }).catch(() => {});
  const reviews = s.all('[data-testid="cable-import-drum-review"]', batch).map((r) => s.text(r)).join(' | ');
  report.check('R13-14.6 manager (Aya): each drum shows its 13 fields, what the system fills in and what changes', s.all('[data-testid="cable-import-drum-review"] tr[data-field]', batch).length === 26 && /Filled in by the system/.test(reviews) && /Changed/.test(reviews) && /Not given: the current value stays/.test(reviews), reviews.slice(0, 300));
  const list = s.all('[data-testid="cable-import-cable-drum-review"]', batch)[0];
  report.check('R13-14.6 manager (Aya): the cable\'s drum list shows both drums as Added, the default marked', Boolean(list) && s.all('tr[data-drum]', list).length === 2 && /Default/.test(s.text(list)) && /Added/.test(s.text(list)), list ? s.text(list) : '');
  const approve = s.all('[data-testid="cable-import-approve"]', batch)[0];
  report.check('R13-14.6 manager (Aya): Approve says what it takes', Boolean(approve) && /Approve all: 2 drums, 1 cable drum list/.test(s.text(approve)), approve ? s.text(approve) : '');
  if (!approve) return;
  await s.click(approve, { settle: 2500 });
  await s.waitFor(() => /Drum Master/.test(q(s, 'cable-import-notice') ? s.text(q(s, 'cable-import-notice')) : ''), { what: 'the approval notice', timeout: 20000 }).catch(() => {});
  const notice = q(s, 'cable-import-notice') ? s.text(q(s, 'cable-import-notice')) : '';
  report.check('R13-14.6 manager (Aya): the drums are written and the list approved', /1 drum added, 1 changed/.test(notice) && /Drum list approved for 1 cable/.test(notice), notice);
}

export async function r13DrumsQuotation(ctx, report) {
  const made = ctx.state.matching;
  if (!made?.drumQuotationId) return;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await s.go(`/internal/technical-office/quotations/${made.drumQuotationId}`);
  await s.waitFor(() => qa(s, 'techquote-cutting-approved-drum').length === 1, { what: 'the suggested drum', timeout: 25000 }).catch(() => {});
  const note = q(s, 'techquote-cutting-approved-drum');
  report.check('R13-14.6 engineer: Cutting & Drums starts from the cable\'s approved drum and says where it came from', Boolean(note) && /from the cable's approved drums/.test(s.text(note)) && s.text(note).includes(made.drums.kept), note ? s.text(note) : 'no suggestion');
  const row = q(s, 'techquote-cutting-row');
  const lengths = row ? s.all('input[placeholder="e.g. 1000"]', row).map((i) => i.value).join(',') : '';
  report.check('R13-14.6 engineer: 500 m is two drums of 200 m and one of 100 m, not yet saved', lengths === '200,100' && !q(s, 'techquote-cutting-unsaved'), lengths);
  const save = q(s, 'techquote-save-cutting');
  if (save) await s.click(save, { settle: 2500 });
  report.check('R13-14.6 engineer: Save keeps the suggested drums', Boolean(q(s, 'techquote-cutting-saved')), q(s, 'techquote-cutting-error') ? s.text(q(s, 'techquote-cutting-error')) : '');
}
