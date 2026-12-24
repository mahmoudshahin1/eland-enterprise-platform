export const LINE_ATTACHMENT_KIND_TECHNICAL_OFFER = 'TECHNICAL_OFFER';
export const LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET = 'COSTING_TECHNICAL_SHEET';

export const LINE_ATTACHMENT_KIND_LABELS: Record<string, string> = {
  TECHNICAL_OFFER: 'Technical Offer (TDS)',
  COSTING_TECHNICAL_SHEET: 'Technical Sheet / BOM (Costing only)',
};

export const ATTACHMENT_SOURCE_CABLE_MASTER = 'CABLE_MASTER_DEFAULT';
export const ATTACHMENT_SOURCE_MANUAL = 'MANUAL_UPLOAD';
export const ATTACHMENT_SOURCE_REPORT_TAILOR = 'REPORT_TAILOR';
/** R13-14.3: the approved TDS of the line's cable version, linked to its CableTds. Written by the server only. */
export const ATTACHMENT_SOURCE_APPROVED_CABLE_TDS = 'APPROVED_CABLE_TDS';

export interface InquiryLineAttachmentSummary {
  id: string;
  kind: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  source: string;
  uploadedBy?: string | null;
  createdAt: string;
}

export function lineHasRequiredTechnicalOffer(
  attachments: InquiryLineAttachmentSummary[] | undefined | null
): boolean {
  return (attachments || []).some((a) => a.kind === LINE_ATTACHMENT_KIND_TECHNICAL_OFFER);
}

/**
 * R13-5: the one coverage rule that Release and an approved-Urgent Issue share. A cable is covered when the Technical
 * Office (or, for an approved Urgent request, Costing) uploaded its technical offer, alone or as part of one combined
 * PDF, or (R13-14.3) when the line's own cable version has a current approved TDS (`versionHasApprovedTds`, from
 * approvedTdsOfLine). The Cable Master sheet the system attaches on its own (source SYSTEM_TDS) is neither.
 */
export function lineHasEngineerTechnicalOffer(
  attachments: Array<{ kind: string; source: string }> | undefined | null,
  versionHasApprovedTds = false
): boolean {
  return versionHasApprovedTds || (attachments || []).some((a) => a.kind === LINE_ATTACHMENT_KIND_TECHNICAL_OFFER && a.source === ATTACHMENT_SOURCE_MANUAL);
}

export function canEditLineTechnicalAttachments(actor: {
  userType?: string;
  permissions?: Record<string, boolean> | { technicalOffice?: boolean };
}): boolean {
  if (actor.userType !== 'internal') return false;
  if (!actor.permissions) return true;
  return actor.permissions.technicalOffice !== false;
}
