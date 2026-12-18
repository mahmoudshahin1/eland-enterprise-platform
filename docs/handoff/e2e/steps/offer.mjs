// fx4z: Generate Quotation in Quotations & Inquiries is offered only where the server makes the offer.
// Runs last (it creates an offer on qa). As sales.local.1, the quotation's owner.
import { loginAs } from '../harness.mjs';

const GEN = /^Generate Quotation$/;
// The header button (outlined); the Quotation tab has its own filled blue button.
const headerGen = (s) => s.all('button').find((b) => GEN.test(s.text(b)) && !b.className.includes('bg-blue-600'));
const tabGen = (s) => s.all('button').find((b) => GEN.test(s.text(b)) && b.className.includes('bg-blue-600'));

async function openRegister(s, q) {
  await s.go(`/internal/quotations?inquiry=${q.id}`);
  await s.waitFor(() => s.has(q.number) && s.findClickable('Overview', { exact: true }), { what: `register ${q.number}`, timeout: 20000 });
  await s.settle(1200);
}

export async function salesOfferHeader(ctx, report) {
  const q = ctx.state.q.qa;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await openRegister(s, q);
  // These Sales quotations are on the V2 configuration workflow: the server makes no legacy offer for them, so
  // neither Generate Quotation button is offered; the offer is made from the Quotation tab's V2 panel.
  report.check(`Header Generate Quotation is not offered on ${q.number} (V2 quotation; the server would refuse it)`, !headerGen(s), '');
  await s.click(s.findClickable(/^Quotation\s*\d*$/), { settle: 1200 });
  report.check('Quotation tab has no legacy Generate Quotation button on a V2 quotation', !tabGen(s), '');
  // This quotation is at Costing: the V2 panel says the offer comes after Costing, and offers no Create draft
  // that the server would refuse. (The full-path steps make and issue the offer after Costing done.)
  const waiting = await s.waitFor(() => s.has('Sales can create the offer after Costing finishes.'), { what: 'waiting for Costing', timeout: 15000 }).then(() => true).catch(() => false);
  const create = s.findClickable('Create draft', { exact: true });
  report.check('Quotation tab at Costing says the offer comes after Costing, with no Create draft', waiting && !create, s.text(s.document.querySelector('main') || s.document.body).slice(0, 200));
  if (!create) return;
  const n1 = s.requests.length;
  await s.click(create, { settle: 2500 });
  const cr = s.requests.slice(n1).filter((r) => r.method === 'POST');
  const made = await s.waitFor(() => !s.findClickable('Create draft', { exact: true }) && cr.some((r) => r.status < 400), { what: 'draft created', timeout: 10000 }).then(() => true).catch(() => false);
  if (!made) {
    // The V2 offer needs every line configured in the V2 configurator (a current configuration snapshot); the
    // Sales > Technical Office > Costing path does not make one, so the run cannot reach "offer exists" here.
    const body = s.text(s.document.body).match(/Line 1:[^;]*;?/);
    report.note(`Create draft refused (${cr.map((r) => r.status).join(',')}): ${body ? body[0] : ''} (an offer cannot be made from the UI in this run)`);
    return;
  }
  await s.settle(1000);
  report.check('Header Generate Quotation is hidden once the version has its offer', !headerGen(s), '');

  // A later visit (fresh page load) still hides it.
  await openRegister(s, q);
  report.check('Header Generate Quotation stays hidden when the quotation is opened again', !headerGen(s), s.text(s.document.querySelector('main') || s.document.body).slice(0, 160));
}
