/**
 * Human-readable notification time (English, local time zone, 24-hour clock).
 *
 *   < 1 min            -> "Just now"
 *   < 60 min           -> "12 min ago"
 *   same calendar day  -> "Today, 20:58"
 *   previous day       -> "Yesterday, 20:58"
 *   otherwise          -> "25 Nov 2026, 20:58"
 *
 * Invalid input returns an empty string. `now` is injectable for tests.
 */

const MINUTE_MS = 60_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function formatNotificationTime(value: string | number | Date | null | undefined, now: Date | number = new Date()): string {
  if (value === null || value === undefined || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime()) || Number.isNaN(nowDate.getTime())) return '';

  const elapsed = nowDate.getTime() - date.getTime();
  // Small clock skew between server and browser can make a fresh row look slightly in the future.
  if (elapsed < MINUTE_MS) return 'Just now';
  if (elapsed < 60 * MINUTE_MS) return `${Math.floor(elapsed / MINUTE_MS)} min ago`;

  const time = timeFormat.format(date);
  const dayDiff = Math.round((startOfLocalDay(nowDate) - startOfLocalDay(date)) / 86_400_000);
  if (dayDiff === 0) return `Today, ${time}`;
  if (dayDiff === 1) return `Yesterday, ${time}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${time}`;
}
