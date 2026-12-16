import { InquiryProcessCode } from '@prisma/client';
import {
  readInquiryProcessFromMetadata,
  SYSTEM_DEFAULT_INQUIRY_PROCESS,
} from './inquiryProcessResolver';

export interface InquiryProcessCarrier {
  commercialMetadata?: unknown;
}

export function getInquiryProcessCode(inquiry: InquiryProcessCarrier): InquiryProcessCode {
  const resolved = readInquiryProcessFromMetadata(inquiry.commercialMetadata);
  return resolved?.processCode ?? SYSTEM_DEFAULT_INQUIRY_PROCESS.processCode;
}

export function canSubmitInquiry(inquiry: InquiryProcessCarrier): boolean {
  return getInquiryProcessCode(inquiry) === 'STANDARD_WORKFLOW';
}

export function canCalculateInquiry(inquiry: InquiryProcessCarrier): boolean {
  return getInquiryProcessCode(inquiry) === 'VIP_FAST_TRACK';
}

export function assertVipCalculateAllowed(inquiry: InquiryProcessCarrier): void {
  if (!canCalculateInquiry(inquiry)) {
    const err = new Error(
      'CALCULATE is only available for VIP Fast Track inquiries. This inquiry uses Standard Workflow — use SUBMIT instead.'
    ) as Error & { code: string };
    err.code = 'INQUIRY_PROCESS_ACTION_DENIED';
    throw err;
  }
}

export function assertStandardSubmitAllowed(inquiry: InquiryProcessCarrier): void {
  if (!canSubmitInquiry(inquiry)) {
    const err = new Error(
      'SUBMIT is only available for Standard Workflow inquiries. This inquiry uses VIP Fast Track — use CALCULATE instead.'
    ) as Error & { code: string };
    err.code = 'INQUIRY_PROCESS_ACTION_DENIED';
    throw err;
  }
}

/**
 * Item 15: whether an offer is a VIP fast-track offer (customer may see it before Sales issues it).
 * The inquiry's recorded process decides. Only an older inquiry with no recorded process falls back to the
 * old rule (an Eland customer name), so a sales-created Eland inquiry on the Standard path is never VIP.
 */
export function isVipFastTrackOffer(input: { commercialMetadata: unknown; customerNames: Array<string | null | undefined> }): boolean {
  const recorded = readInquiryProcessFromMetadata(input.commercialMetadata);
  if (recorded) return recorded.processCode === 'VIP_FAST_TRACK';
  return input.customerNames.some((name) => String(name || '').toLowerCase().includes('eland'));
}
