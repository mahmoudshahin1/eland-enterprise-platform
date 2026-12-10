/**
 * VIP Fast Track inquiry numbers: INQ-YY-MM-000001.
 *
 * - One NumberSequence row per calendar month (code INQ_VIP_YYMM), so the serial
 *   restarts at 000001 every month and every year without any reset job.
 * - Year/month come from the creation moment in Cairo time (Africa/Cairo, DST-aware),
 *   whatever time zone the server runs in. Business decision 2026-11-22.
 * - Standard inquiries keep INQ_PORTAL / INQ_COMMERCIAL. Quotations are not affected.
 */
export const VIP_INQUIRY_NUMBER_PREFIX = 'INQ-';
export const VIP_INQUIRY_NUMBER_FORMAT = '{PREFIX}{YY}-{MM}-{######}';
export const VIP_INQUIRY_SEQUENCE_CODE_PREFIX = 'INQ_VIP_';
export const VIP_INQUIRY_NUMBER_TIME_ZONE = 'Africa/Cairo';

const VIP_INQUIRY_NUMBER_PATTERN = /^INQ-\d{2}-(0[1-9]|1[0-2])-\d{6}$/;

const cairoYearMonthFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: VIP_INQUIRY_NUMBER_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
});

/** Calendar year and month (1-12) of `now` in Cairo. */
export function cairoYearMonth(now: Date = new Date()): { year: number; month: number } {
  const parts = cairoYearMonthFormatter.formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  if (!Number.isFinite(year) || !Number.isFinite(month)) {
    throw new Error(`Cannot resolve ${VIP_INQUIRY_NUMBER_TIME_ZONE} date for ${now.toISOString()}.`);
  }
  return { year, month };
}

export function vipInquiryPeriod(now: Date = new Date()): { yy: string; mm: string; sequenceCode: string } {
  const { year, month } = cairoYearMonth(now);
  const yy = String(year).slice(-2);
  const mm = String(month).padStart(2, '0');
  return { yy, mm, sequenceCode: `${VIP_INQUIRY_SEQUENCE_CODE_PREFIX}${yy}${mm}` };
}

/**
 * A Date whose server-local year/month equal the Cairo year/month of `now`.
 * formatSequenceValue reads local getters, so passing this keeps the text
 * (INQ-YY-MM-…) identical to the sequence row (INQ_VIP_YYMM) on any server time zone.
 */
export function vipInquiryCalendarDate(now: Date = new Date()): Date {
  const { year, month } = cairoYearMonth(now);
  return new Date(year, month - 1, 15, 12, 0, 0);
}

export function isVipInquirySequenceCode(code: string): boolean {
  return /^INQ_VIP_\d{4}$/.test(code.trim().toUpperCase());
}

export function isVipInquiryNumber(value: string | null | undefined): boolean {
  return typeof value === 'string' && VIP_INQUIRY_NUMBER_PATTERN.test(value.trim());
}
