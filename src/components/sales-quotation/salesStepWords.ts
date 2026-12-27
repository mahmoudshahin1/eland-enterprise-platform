/**
 * One plain sentence under the steps of the Sales quotation page: what the state asks of Sales now. It only words the
 * steps the page already offers (domain/salesQuotationPage), it decides nothing. Null when the page says it elsewhere
 * (a server's reason, an older version, a quotation nobody owns).
 */
import type { SalesFlowState, SalesSteps } from '../../domain/salesQuotationPage';

export function salesNowSentence(flow: SalesFlowState, steps: SalesSteps, state: { termsChanged?: boolean; returned?: boolean } = {}): string | null {
  if (!flow.isCurrent) return null;
  const next = steps.primary;
  if (flow.stage === 'PROCUREMENT') return 'At Procurement now. It goes back to the Technical Office, then to Costing, then to you.';
  if (flow.stage === 'TECHNICAL_OFFICE') return 'With the Technical Office now. It goes to Costing next, then back to you.';
  if (flow.stage === 'COSTING') return 'At Costing now. It comes back to you when Costing is done.';
  if (flow.stage === 'COSTING_QUESTION') return 'Your question is with Costing. The answer comes back to you.';
  if (flow.stage !== 'SALES' || !next) return null;
  if (next.kind === 'sales_order') return next.disabledReason ? null : 'The customer accepted the offer. Create the Sales Order now.';
  if (next.kind === 'customer_reply') return 'The offer is issued. The customer answers by mail, so Sales records the answer here.';
  if (next.kind === 'close_lost') return 'The customer rejected the offer. Close it as lost, or copy it to a new version.';
  if (next.kind === 'offer') {
    if (next.disabledReason && next.step !== 'ISSUE') return null;
    if (state.termsChanged && next.step !== 'PRICE') return 'The prices are still the old ones. Press Apply and price in the Offer section.';
    if (state.returned) return 'The price was returned. Change it if needed, then price again.';
    if (next.step === 'CREATE_DRAFT') return 'Costing is done. Create the draft of the offer, then price it.';
    if (next.step === 'PRICE') return steps.offerNote ? null : 'The draft is made. Enter the margin and discount, or leave them empty: the pricing rule decides.';
    if (next.step === 'APPROVE') return 'The offer is priced. Check it, then approve the pricing.';
    return next.disabledReason ? null : 'The price is ready. Issue the offer.';
  }
  if (next.kind === 'flow' && next.action === 'send_to_technical_office') {
    if (flow.lastAction === 'costing_reply') return 'Costing answered your question. Read the answer, then send it to the Technical Office.';
    return flow.toStatus === 'RETURNED_TO_SALES' ? 'Returned to Sales. Answer the question, then send it again.' : 'With Sales now. Send it to the Technical Office when the details are complete.';
  }
  return null;
}
