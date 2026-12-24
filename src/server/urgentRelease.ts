/**
 * R13-5 (D7): what an APPROVED Urgent request asks for at Issue. Release no longer asks any quotation for a technical
 * offer (TDS) (owner decision, 24 Dec), so Urgent changes nothing there.
 *
 * Issue: on an approved-Urgent quotation the TDS must have been uploaded (the same coverage function Release reads), so
 * the Cable Master sheet the system attaches on its own cannot stand in for the deferred upload.
 */

import { urgentStatusOf } from './urgentRequestService';

/** Issue on an approved-Urgent quotation: the lines whose technical offer was never uploaded (same function as Release). */
export async function issueMissingUploadedTds(inquiryId: string): Promise<number[]> {
  if ((await urgentStatusOf(inquiryId)) !== 'APPROVED') return [];
  // Imported here: quotationFlowService imports this module's callers, so a top-level import would be circular.
  const { linesMissingEngineerTechnicalOffer } = await import('./quotationFlowService');
  return linesMissingEngineerTechnicalOffer(inquiryId);
}
