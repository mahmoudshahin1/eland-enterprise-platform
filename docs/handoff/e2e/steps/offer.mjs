// fx4z: Generate Quotation (the legacy offer) is offered only where the server makes the offer. R2: a Sales quotation
// opens on its own page, whose header carries the offer's steps (Create draft, Price, Approve pricing, Issue) and whose
// Offer section holds the offer panel. Runs last (it may create an offer on qa). As sales.local.1, the quotation's owner.
import { loginAs } from '../harness.mjs';
import { headerTitle, offerPanel, openOffer, pressOfferStep, stepButton, stepLabels } from '../salesPage.mjs';

const GEN = /^Generate Quotation$/;
const genButtons = (s, root) => s.all('button', root || s.document).filter((b) => GEN.test(s.text(b)));
const headerEl = (s) => s.document.querySelector('[data-testid="sales-quotation-header"]');
const WAITING_FOR_COSTING_TEXT = 'Sales can create the offer after Costing finishes.';

export async function salesOfferHeader(ctx, report) {
  const q = ctx.state.q.qa;
  const s = await loginAs('sales.local.1');
  ctx.sessions.push(s);
  await openOffer(s, q);
  // These Sales quotations are on the V2 configuration workflow: the server makes no legacy offer for them, so
  // Generate Quotation is offered neither in the page header nor anywhere else on the page (the Offer section
  // included); the offer is made from the header's steps.
  report.check(`Header Generate Quotation is not offered on ${q.number} (V2 quotation; the server would refuse it)`, Boolean(headerEl(s)) && genButtons(s, headerEl(s)).length === 0 && genButtons(s).length === 0, `${headerTitle(s)} · steps ${stepLabels(s).join('|')}`);
  report.check('Offer section has no legacy Generate Quotation button on a V2 quotation', Boolean(offerPanel(s)) && genButtons(s).length === 0, '');
  // This quotation is at Costing: the Offer section says the offer comes after Costing, and the header offers no
  // Create draft that the server would refuse. (The full-path steps make and issue the offer after Costing done.)
  const waiting = await s.waitFor(() => { const w = s.document.querySelector('[data-testid="v2-quotation-waiting-costing"]'); return w && s.text(w) === WAITING_FOR_COSTING_TEXT ? w : null; }, { what: 'waiting for Costing', timeout: 15000 }).then(() => true).catch(() => false);
  const create = stepButton(s, 'Create draft');
  report.check('Offer section at Costing says the offer comes after Costing, with no Create draft', waiting && !create, `steps ${stepLabels(s).join('|')} :: ${s.text(offerPanel(s) || s.document.querySelector('main') || s.document.body).slice(0, 200)}`);
  if (!create || create.disabled) return;
  const r = await pressOfferStep(s, q, 'Create draft');
  if (!r.posted) {
    // The V2 offer needs every line configured in the V2 configurator (a current configuration snapshot); the
    // Sales > Technical Office > Costing path does not make one, so the run cannot reach "offer exists" here.
    const body = s.text(s.document.body).match(/Line 1:[^;]*;?/);
    report.note(`Create draft refused (${r.statuses.join(',')}): ${body ? body[0] : ''} (an offer cannot be made from the UI in this run)`);
    return;
  }
  await s.settle(1000);
  report.check('Header Generate Quotation is hidden once the version has its offer', genButtons(s).length === 0, '');

  // A later visit (fresh page load) still hides it.
  await openOffer(s, q);
  report.check('Header Generate Quotation stays hidden when the quotation is opened again', genButtons(s).length === 0, s.text(s.document.querySelector('main') || s.document.body).slice(0, 160));
}
