import { parseInquiryDrumSchedule } from './inquiryDrumSchedule';

/** Cable-lines expression: `1 × 1,000m (EWD2600-K26) + 2 × 800m (EWD2200-39)`. */
export function formatInquiryDrumScheduleExpression(line: {
  drumSchedule?: unknown;
  drumType?: string | null;
  requestedQuantity?: number | string | null;
  cuttingLengthMeters?: number | string | null;
  requestedLengthMeters?: number | string | null;
}): string {
  const meters = (value: number) => Number(value).toLocaleString('en-GB');
  const schedule = parseInquiryDrumSchedule(line.drumSchedule);
  if (schedule?.rows.length) {
    return schedule.rows
      .map((row) => `${row.noOfDrums} × ${meters(row.cuttingLengthM)}m (${row.drumCode})`)
      .join(' + ');
  }
  const drums = Number(line.requestedQuantity);
  const cutting = Number(line.cuttingLengthMeters);
  const code = String(line.drumType || '').trim();
  // rc8: without a cutting length nothing is planned yet — the total length is distributed by the Technical Office.
  // (Before, "1 × 15,000m (Wood Reel 220)" was shown for an unplanned 15 km line.)
  if (Number.isFinite(drums) && drums > 0 && Number.isFinite(cutting) && cutting > 0) {
    return `${drums} × ${meters(cutting)}m${code ? ` (${code})` : ''}`;
  }
  const total = Number(line.requestedLengthMeters);
  return Number.isFinite(total) && total > 0 ? 'To be planned' : code || '—';
}
