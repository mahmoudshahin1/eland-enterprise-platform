/**
 * R13-5 (D7): what an APPROVED Urgent request changes at Release and at Issue, and nothing more.
 *
 * Release: the Technical Office may release without the technical offer (TDS) on every cable only when the version's
 * Urgent request is APPROVED and every cable passes the existing Costing check (the same prepareLine check Costing done
 * runs, writing nothing). No criterion is added. Anything else keeps today's TDS rule at Release.
 *
 * Issue: never relaxed. On an approved-Urgent quotation the TDS must have been uploaded (the same coverage function as
 * Release), so the Cable Master sheet the system attaches on its own cannot stand in for the deferred upload.
 */

import type { RequestActor } from './auth';
import { QuotationFlowError } from './quotationFlowService';
import { costingReadinessRefusals } from './quotationFlowCostingDone';
import { urgentStatusOf } from './urgentRequestService';
import { NOT_URGENT, releaseWithoutTdsViolation } from '../domain/urgentRequest';

/**
 * Called at Release when lines still miss their uploaded technical offer. Returns when the release may go on without
 * it (Urgent APPROVED and every cable ready for Costing); returns NOT_URGENT when Urgent does not apply, so the
 * caller keeps today's message; throws, naming the failing cables, when Urgent is approved but a cable is not ready.
 */
export async function checkUrgentReleaseWithoutTds(
  version: { id: string; inquiryNumber: string },
  missingLines: number[],
  actor: RequestActor
): Promise<'allowed' | typeof NOT_URGENT> {
  const urgent = await urgentStatusOf(version.id);
  if (urgent !== 'APPROVED') return NOT_URGENT;
  const refusals = await costingReadinessRefusals(version, actor);
  const violation = releaseWithoutTdsViolation(urgent, refusals);
  if (violation === null) return 'allowed';
  throw new QuotationFlowError(
    `Urgent is approved, so the technical offer (TDS) can follow at Costing, but every cable must be ready for Costing first. ${violation}`,
    'VALIDATION_FAILED',
    { missingLines, urgentLines: refusals.map((r) => r.lineNumber).filter((n) => n > 0) }
  );
}

/** Issue on an approved-Urgent quotation: the lines whose technical offer was never uploaded (same function as Release). */
export async function issueMissingUploadedTds(inquiryId: string): Promise<number[]> {
  if ((await urgentStatusOf(inquiryId)) !== 'APPROVED') return [];
  // Imported here: quotationFlowService imports this module's callers, so a top-level import would be circular.
  const { linesMissingEngineerTechnicalOffer } = await import('./quotationFlowService');
  return linesMissingEngineerTechnicalOffer(inquiryId);
}
