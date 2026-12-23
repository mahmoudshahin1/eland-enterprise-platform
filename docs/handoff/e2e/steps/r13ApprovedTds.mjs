// R13-14.3 (the approved TDS counts on the quotation), "screens and buttons": through the real buttons in the built app, on an _e2e
// database only. seedApprovedTds.mts makes a cable whose TDS is approved by a real cable import and a quotation with that cable and one
// without, held by to.local.1.
//   r13ApprovedTdsEngineer  Technical Office: line 1 shows "TDS approved" with who, when and version, and Open reads it; line 2 is
//                           missing and Release stays off; the engineer uploads line 2 and releases; line 1 keeps the approved file.
//   r13ApprovedTdsIssue     A newer TDS is approved after Release; Costing finishes; the Sales rep drafts and prices, the Sales manager
//                           approves, the rep issues: the offer keeps the file of the Release.
import { loginAs } from '../harness.mjs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT, SCRIPTS } from '../e2eEnv.mjs';
import { PDF } from './to.mjs';
import { decide } from './to2.mjs';
import { offerStatus, openOffer, pressOfferStep } from '../salesPage.mjs';

const q = (s, id) => s.document.querySelector(`[data-testid="${id}"]`);
const main = (s) => s.document.querySelector('main') || s.document.body;
const mainText = (s) => s.text(main(s));

function seed(...args) {
  const r = spawnSync('npx', ['tsx', path.join(SCRIPTS, 'seedApprovedTds.mts'), ...args], { cwd: APP_ROOT, encoding: 'utf8', env: process.env, timeout: 240000, maxBuffer: 20 * 1024 * 1024 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: (r.stderr || r.stdout || '').slice(0, 300) }; }
}
const linesText = (id) => {
  const got = seed('lines', id);
  return got.lines ? got.lines.map((l) => `${l.line}:${l.source}:${l.fileName}`).join(' | ') : got.error;
};

async function openTo(s, id) {
  await s.go(`/internal/technical-office/quotations/${id}`);
  await s.waitFor(() => q(s, 'techquote-decisions') || /could not be opened/.test(mainText(s)), { what: 'Technical Office quotation page', timeout: 25000 }).catch(() => {});
  await s.settle(800);
}
const counter = (s) => (q(s, 'techquote-tds-counter') ? s.text(q(s, 'techquote-tds-counter')) : '');
const releaseButton = (s) => {
  const panel = q(s, 'techquote-decisions');
  return panel ? s.findClickable('Release', { root: panel, exact: true }) || s.findClickable(/^Release/, { root: panel }) : null;
};

export async function r13ApprovedTdsEngineer(ctx, report) {
  const made = seed();
  report.check('R13-14.3 seed: a cable with an approved TDS and a quotation with the engineer', Boolean(made?.id), JSON.stringify(made).slice(0, 200));
  if (!made?.id) return;
  ctx.state.approvedTds = made;
  const s = await loginAs('to.local.1');
  ctx.sessions.push(s);
  await openTo(s, made.id);

  const box = q(s, 'techquote-approved-tds');
  const said = box ? s.text(box) : '';
  report.check('R13-14.3 engineer: line 1 shows "TDS approved" with the file, who, when and the version', /TDS approved/.test(said) && said.includes(made.tds) && /by .+ on .+, version \d+/.test(said), said || mainText(s).slice(0, 200));
  report.check('R13-14.3 engineer: the counter says 1 of 2 and line 2 is missing', /TDS 1 of 2/.test(counter(s)) && /TDS Missing/.test(mainText(s)), counter(s));
  const before = s.requests.length;
  const open = s.document.querySelector('button[aria-label="Open approved TDS of line 1"]');
  if (open) await s.click(open, { settle: 1500 });
  const read = s.requests.slice(before).find((r) => /\/approved-tds$/.test(r.url.split('?')[0]));
  report.check('R13-14.3 engineer: Open reads the approved TDS', Boolean(read) && read.status === 200, read ? `${read.status}` : 'no request');
  const release = releaseButton(s);
  report.check('R13-14.3 engineer: Release waits for line 2', Boolean(release) && release.disabled && /for every cable first: 1 of 2 done\./.test(s.text(q(s, 'techquote-decisions'))), s.text(q(s, 'techquote-decisions') || main(s)).slice(0, 200));

  const input = s.document.querySelector('input[aria-label="Upload TDS of line 2"]');
  report.check('R13-14.3 engineer: line 2 has Upload TDS', Boolean(input), '');
  if (!input) return;
  await s.upload(input, 'own-line-2.pdf', PDF);
  await s.waitFor(() => /TDS 2 of 2/.test(counter(s)), { what: 'the upload of line 2', timeout: 20000 }).catch(() => {});
  report.check('R13-14.3 engineer: with line 2 uploaded the counter says 2 of 2', /TDS 2 of 2/.test(counter(s)), counter(s));
  await decide(s, report, 'Release', { comment: 'Technical offer ready.' });
  const lines = linesText(made.id);
  report.check('R13-14.3 engineer: after Release line 1 carries the approved file and line 2 the upload', lines === `1:APPROVED_CABLE_TDS:${made.tds} | 2:MANUAL_UPLOAD:own-line-2.pdf`, lines);
}

export async function r13ApprovedTdsIssue(ctx, report) {
  const made = ctx.state.approvedTds;
  if (!made?.id) return;
  const newer = seed('newer', made.material);
  report.check('R13-14.3: a newer TDS is approved after Release', Boolean(newer.tds) && newer.tds !== made.tds, newer.error || newer.tds);
  const costing = seed('costing', made.id);
  report.check('R13-14.3: Costing finishes', Boolean(costing.ok), costing.error || '');
  if (!costing.ok) return;

  const rep = await loginAs('sales.local.1');
  ctx.sessions.push(rep);
  const quotation = { id: made.id, number: made.number };
  await openOffer(rep, quotation);
  const draft = await pressOfferStep(rep, quotation, 'Create draft');
  const priced = await pressOfferStep(rep, quotation, 'Price');
  report.check('R13-14.3 Sales rep: Create draft and Price', draft.posted && priced.posted, `${draft.message} | ${priced.message} | ${priced.status}`);

  const manager = await loginAs('sales.local.manager');
  ctx.sessions.push(manager);
  await openOffer(manager, quotation);
  const approved = await pressOfferStep(manager, quotation, 'Approve pricing');
  report.check('R13-14.3 Sales manager: Approve pricing', approved.posted, `${approved.message} | ${approved.statuses.join(', ')}`);

  await openOffer(rep, quotation);
  const issued = await pressOfferStep(rep, quotation, 'Issue');
  report.check('R13-14.3 Sales rep: Issue', issued.posted && /^Issued/.test(offerStatus(rep)), `${issued.message} | ${offerStatus(rep)} | ${issued.statuses.join(', ')}`);
  const lines = linesText(made.id);
  report.check('R13-14.3: the issued quotation keeps the TDS of the Release, not the newer one', lines.startsWith(`1:APPROVED_CABLE_TDS:${made.tds} |`), lines);
}
