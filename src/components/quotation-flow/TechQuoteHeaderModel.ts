import type { QuotationFlowDetail, TechnicalQuotation } from '../../services/quotationFlowApiService';

/** Who sent this version to the Technical Office, and when. */
export interface SentToOffice {
  byName: string | null;
  at: string | null;
}

/** The needed-by date measured in working days (Sunday to Thursday) from today. */
export interface NeededBy {
  date: string;
  /** Working days left after today up to and including the date; negative when late. */
  workingDays: number;
  tone: 'normal' | 'attention' | 'late';
  hint: string;
}

export interface TechQuoteHeaderFacts {
  sent: SentToOffice;
  customer: string | null;
  contactPerson: string | null;
  destination: string | null;
  neededBy: NeededBy | null;
  priority: TechnicalQuotation['priority'];
  customerReference: string | null;
  project: string | null;
  version: string;
  cables: number;
  engineer: string | null;
  whereNow: string;
  salesNotes: string | null;
}

/**
 * The latest "Send to Technical Office" step on this version gives the Sales person and the time; an older
 * quotation with no such step falls back to the Sales owner and the stored send time.
 */
export function sentToOffice(detail: Pick<QuotationFlowDetail, 'events' | 'versionNo' | 'salesUserName' | 'sentToTechnicalOfficeAt'>): SentToOffice {
  const sends = (detail.events ?? [])
    .filter((e) => e.action === 'send_to_technical_office' && e.versionNo === detail.versionNo)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const latest = sends[0];
  return {
    byName: latest?.actorName ?? detail.salesUserName ?? null,
    at: latest?.createdAt ?? detail.sentToTechnicalOfficeAt ?? null,
  };
}

const DAY_MS = 86_400_000;
const CAIRO_TIME_ZONE = 'Africa/Cairo';

/** Today's date in Cairo as YYYY-MM-DD. */
export function cairoToday(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: CAIRO_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return parts.slice(0, 10);
}

const dayNumber = (isoDate: string): number => Math.floor(Date.UTC(+isoDate.slice(0, 4), +isoDate.slice(5, 7) - 1, +isoDate.slice(8, 10)) / DAY_MS);
const isWorkingDayNumber = (day: number): boolean => {
  const weekday = new Date(day * DAY_MS).getUTCDay();
  return weekday !== 5 && weekday !== 6;
};

/**
 * Working days (Sunday to Thursday) from today to the date: the days after today up to and including the
 * date, or, when the date is past, minus the working days after it up to and including today.
 */
export function workingDaysUntil(isoDate: string, today: string): number {
  const from = dayNumber(today);
  const to = dayNumber(isoDate);
  if (to === from) return 0;
  const [start, end, sign] = to > from ? [from, to, 1] : [to, from, -1];
  let count = 0;
  for (let day = start + 1; day <= end; day += 1) if (isWorkingDayNumber(day)) count += 1;
  return sign * count;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function neededBy(requestedDeliveryDate: string | null | undefined, now: Date): NeededBy | null {
  if (!requestedDeliveryDate || !/^\d{4}-\d{2}-\d{2}/.test(requestedDeliveryDate)) return null;
  const date = requestedDeliveryDate.slice(0, 10);
  const today = cairoToday(now);
  const workingDays = workingDaysUntil(date, today);
  if (date < today) {
    const late = Math.max(1, -workingDays);
    return { date, workingDays, tone: 'late', hint: `${plural(late, 'working day')} late` };
  }
  if (date === today) return { date, workingDays: 0, tone: 'attention', hint: 'Due today' };
  return {
    date,
    workingDays,
    tone: workingDays <= 2 ? 'attention' : 'normal',
    hint: `${plural(workingDays, 'working day')} left`,
  };
}

const clean = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/** Every fact the header shows, worked out from the flow detail and the technical view. */
export function techQuoteHeaderFacts(detail: QuotationFlowDetail, technical: TechnicalQuotation, now: Date): TechQuoteHeaderFacts {
  const versions = detail.versions ?? [];
  const highest = versions.reduce((max, v) => Math.max(max, v.versionNo), detail.versionNo);
  return {
    sent: sentToOffice(detail),
    customer: clean(technical.customerName ?? detail.customerName),
    contactPerson: clean(technical.contactPerson),
    destination: clean(detail.marketRegionLabel),
    neededBy: neededBy(technical.requestedDeliveryDate, now),
    priority: technical.priority ?? detail.priority,
    customerReference: clean(technical.customerReference),
    project: clean(technical.projectName ?? detail.projectName),
    version: highest > 1 ? `V${detail.versionNo} of ${highest}` : `V${detail.versionNo}`,
    cables: technical.lines.length,
    engineer: clean(detail.holderName ?? detail.engineerName),
    whereNow: detail.whereNow,
    salesNotes: clean(technical.salesNotes),
  };
}
