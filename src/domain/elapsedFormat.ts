/** Time that has passed, in the owner's words (22 Dec): minutes, then hours, then days and hours past 24. Always rounded down. */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function formatElapsed(ms: number): string {
  const t = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (t < HOUR) return `${Math.floor(t / MINUTE)} min`;
  if (t < DAY) return `${Math.floor(t / HOUR)} h`;
  return `${Math.floor(t / DAY)} d ${Math.floor((t % DAY) / HOUR)} h`;
}

/** "2.9 of 3 working days": the Late rule's own count beside an age, rounded down so that it never reads past the limit early. */
export function workingDaysOfLimit(workingDays: number, dueDays: number): string {
  return `${Math.floor(Math.max(0, workingDays) * 10) / 10} of ${dueDays} working days`;
}
