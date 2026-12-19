/**
 * Dates and times on internal screens are shown in Cairo time (Africa/Cairo), wherever the browser is: the time a
 * quotation was sent, a reply was recorded or a step was taken reads the same for every user.
 */
export const CAIRO_TIME_ZONE = 'Africa/Cairo';

/** A moment as a medium date and short time in Cairo ("Dec 19, 2026, 2:30 PM"); `empty` when missing or not a date. */
export function cairoDateTime(iso: string | null | undefined, empty = '', locale?: string): string {
  if (!iso) return empty;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return empty;
  return at.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: CAIRO_TIME_ZONE });
}
