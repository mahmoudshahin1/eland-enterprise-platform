/**
 * Plain wording for counts and working time on screens: "1 update" / "2 updates",
 * and working days that read naturally under one day ("about 2 hours", "15 min").
 */

/** "1 quotation", "3 quotations"; pass the plural when it is not the word plus "s". */
export function countLabel(n: number, singular: string, pluralWord = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

const one = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * Working time given in working days (one working day = 24 working hours, Sunday to Thursday).
 * Under one day it reads in hours or minutes; from one day on in working days with one decimal.
 */
export function formatWorkingDays(days: number | null | undefined): string {
  if (days == null || !Number.isFinite(days)) return '—';
  if (days <= 0) return '0 working days';
  if (days < 1) {
    const minutes = Math.round(days * 24 * 60);
    if (minutes < 60) return `${Math.max(1, minutes)} min`;
    const hours = Math.round(minutes / 60);
    // Just under a day rounds to 24 hours: read it as the day it is.
    if (hours >= 24) return '1 working day';
    return `about ${countLabel(hours, 'hour')}`;
  }
  const rounded = Math.round(days * 10) / 10;
  return `${one(rounded)} working day${rounded === 1 ? '' : 's'}`;
}

/** The short form beside a figure: "15 min", "2 h", "1.5 d". */
export function formatWorkingDaysShort(days: number | null | undefined): string {
  if (days == null || !Number.isFinite(days)) return '—';
  if (days <= 0) return '0 d';
  if (days < 1) {
    const minutes = Math.round(days * 24 * 60);
    if (minutes < 60) return `${Math.max(1, minutes)} min`;
    const hours = Math.round(minutes / 60);
    return hours >= 24 ? '1 d' : `${hours} h`;
  }
  return `${one(Math.round(days * 10) / 10)} d`;
}
