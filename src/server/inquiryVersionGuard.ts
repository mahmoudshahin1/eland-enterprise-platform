import { inquiryWriteLockedReason, type InquiryVersionRow } from '../domain/inquiryVersioning';

/**
 * Item 8: one guard for every write on an inquiry version. Throws INVALID_STATE (HTTP 409) with the
 * locked line when the version is approved, an earlier version, or cancelled.
 */
export function assertInquiryVersionWritable(row: InquiryVersionRow): void {
  const reason = inquiryWriteLockedReason(row);
  if (!reason) return;
  const err = new Error(reason) as Error & { code: string };
  err.code = 'INVALID_STATE';
  throw err;
}
