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
 * Only the inquiry's recorded process decides, as everywhere else in the app, so a sales-created Eland
 * inquiry on the Standard path is never VIP. Owner decision 8 (16 Dec 2026): the one-time migration
 * 20261216090000_record_older_eland_inquiry_process recorded the process on older Eland inquiries, so the
 * old customer-name rule is gone.
 */
export function isVipFastTrackOffer(input: { commercialMetadata: unknown }): boolean {
  return getInquiryProcessCode(input) === 'VIP_FAST_TRACK';
}
