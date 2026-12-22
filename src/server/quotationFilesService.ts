/**
 * R13-5: the Technical Office and Costing add files to the quotation itself (not to one cable) and choose who sees them.
 *
 * The write rules live with the files (commercialRepository.addInquiryAttachment): the owner-only lock of R13-3, the
 * visibility choice, the uploading department. This file only decides who may use the quotation-page route; Sales and the
 * customer keep the Sales inquiry route they always had.
 */

import type { RequestActor } from './auth';
import { QuotationFlowError } from './quotationFlowService';
import { addInquiryAttachment, deleteInquiryAttachment } from './commercialRepository';
import { requireViewer } from './quotationFlowTechnicalRepository';

function requireFileWriter(actor: RequestActor) {
  const roles = requireViewer(actor);
  if (!(roles.technicalOffice || roles.costing || roles.admin)) {
    throw new QuotationFlowError('Only the Technical Office and Costing add files here. Sales adds files on the inquiry.', 'FORBIDDEN');
  }
  return roles;
}

export async function uploadQuotationFile(inquiryId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireFileWriter(actor);
  return addInquiryAttachment(
    inquiryId,
    {
      fileName: String(body.fileName || ''),
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
      contentBase64: String(body.contentBase64 || ''),
      visibility: body.visibility,
    },
    actor
  );
}

export async function removeQuotationFile(inquiryId: string, attachmentId: string, actor: RequestActor) {
  requireFileWriter(actor);
  return deleteInquiryAttachment(inquiryId, attachmentId, actor);
}
