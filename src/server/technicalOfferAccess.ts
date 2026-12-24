/**
 * R13-5: who may write a cable's technical offer (TDS), checked on the server.
 *
 * The Technical Office writes it as before (and R13-3's ownership rule still applies: only the owning department changes
 * a quotation). An APPROVED Urgent request defers the upload to Costing, so Costing may then upload, replace or remove
 * it, and only while Costing owns the quotation. Sales, Procurement and Planning never can.
 */

import type { RequestActor } from './auth';
import { QuotationFlowError } from './quotationFlowService';
import { requireViewer } from './quotationFlowTechnicalRepository';
import { isUrgentApproved } from './urgentRequestService';

export type TechnicalOfferWriter = 'TECHNICAL_OFFICE' | 'COSTING_FOR_URGENT';

/** The cheap part, before the quotation is looked up: only the Technical Office and Costing can ever write a technical offer. */
export function precheckTechnicalOfferRole(actor: RequestActor): void {
  const roles = requireViewer(actor);
  if (!roles.technicalOffice && !roles.costing) throw new QuotationFlowError('Only the Technical Office changes the technical side of a quotation.', 'FORBIDDEN');
}

export async function requireTechnicalOfferWriter(actor: RequestActor, inquiryId: string): Promise<TechnicalOfferWriter> {
  const roles = requireViewer(actor);
  if (roles.technicalOffice) return 'TECHNICAL_OFFICE';
  if (roles.costing && (await isUrgentApproved(inquiryId))) return 'COSTING_FOR_URGENT';
  throw new QuotationFlowError(
    roles.costing
      ? 'Costing adds the technical offer only when an approved Urgent request deferred it.'
      : 'Only the Technical Office changes the technical side of a quotation.',
    'FORBIDDEN'
  );
}
