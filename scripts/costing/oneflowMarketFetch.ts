/**
 * OneFlow CBE FX + Westmetall LME Cash Offer fetch/parse.
 * Ported read-only from origin/reference/oneflow-4.8 server.js (parseCbe ~448-460, parseLme ~478-486).
 * Does not write to any database. Callers decide what to store.
 */

export const ONEFLOW_CBE_URL =
  process.env.CBE_URL || 'https://www.cbe.org.eg/en/economic-research/statistics/cbe-exchange-rates';
export const ONEFLOW_LME_URL = process.env.LME_URL || 'https://www.westmetall.com/en/markdaten.php';

const FETCH_HEADERS = {
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
} as const;

const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
  januar: 1,
  februar: 2,
  'märz': 3,
  mai: 5,
  juni: 6,
  juli: 7,
  oktober: 10,
  dezember: 12,
};

function p2(n: number) {
  return String(n).padStart(2, '0');
}

/** "YYYY-MM-DD HH:mm" in Cairo local time (the time the rates were fetched, as the Costing team reads it). */
export function cairoStamp(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

/** A fetch error with its cause kept (Node's fetch says only "fetch failed"; the cause says why). */
export function fetchErrorText(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const cause = (e as Error & { cause?: unknown }).cause;
  if (cause === undefined || cause === null) return e.message;
  const causeText = cause instanceof Error ? cause.message : String(cause);
  return causeText && causeText !== e.message ? `${e.message} (cause: ${causeText})` : e.message;
}

export interface OneFlowFxSide {
  buy: number;
  sell: number;
}

export interface OneFlowFxDoc {
  fetched: string;
  fx: {
    date: string;
    USD: OneFlowFxSide;
    EUR: OneFlowFxSide;
    GBP: OneFlowFxSide;
  };
}

export interface OneFlowLmeParse {
  date: string;
  AL: number;
  CU: number;
}

/** OneFlow server.js parseCbe */
export function parseCbe(html: string, now: Date = new Date()): OneFlowFxDoc {
  const t = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
  const pat: Record<'USD' | 'EUR' | 'GBP', RegExp> = {
    USD: /US\s*Dollar/i,
    EUR: /\bEuro\b/i,
    GBP: /Pound\s*Sterling/i,
  };
  const fx: Partial<OneFlowFxDoc['fx']> = {};
  const got: string[] = [];
  for (const c of ['USD', 'EUR', 'GBP'] as const) {
    const m = new RegExp(pat[c].source + '\\D*?(\\d+\\.\\d+)\\D+?(\\d+\\.\\d+)', 'i').exec(t);
    if (m && +m[1] > 1 && +m[2] > 1) {
      fx[c] = { buy: +m[1], sell: +m[2] };
      got.push(c);
    }
  }
  if (got.length < 3) {
    throw new Error(
      `Rates not found in the page (found: ${got.join(',') || 'none'}). The page layout may have changed or the request was blocked.`
    );
  }
  const d = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  // No date on the page: today's date in Cairo (the CBE's day), not the UTC day.
  const iso = d ? `${d[3]}-${p2(+d[2])}-${p2(+d[1])}` : cairoStamp(now).slice(0, 10);
  return {
    fetched: cairoStamp(now),
    fx: { date: iso, USD: fx.USD!, EUR: fx.EUR!, GBP: fx.GBP! },
  };
}

/** OneFlow server.js parseLme */
export function parseLme(html: string): OneFlowLmeParse {
  const s = String(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ');
  const i = s.search(/Official LME-Prices/i);
  if (i < 0) {
    throw new Error(
      'The section "Official LME-Prices" was not found (page layout changed or request blocked).'
    );
  }
  const part = s.slice(i, i + 900);
  const dm = /(\d{1,2})\.\s*([A-Za-zäÄ]+)\s+(\d{4})/.exec(part);
  if (!dm || !MONTHS[dm[2].toLowerCase()]) throw new Error('The price date was not found.');
  const date = `${dm[3]}-${p2(MONTHS[dm[2].toLowerCase()])}-${p2(+dm[1])}`;
  const num = (name: string) => {
    const m = new RegExp(name + '\\s+([\\d,]+(?:\\.\\d+)?)', 'i').exec(part);
    const v = m ? +m[1].replace(/,/g, '') : NaN;
    if (!(v > 0)) throw new Error(name + ' cash price was not found.');
    return v;
  };
  return { date, AL: num('Aluminium'), CU: num('Copper') };
}

export async function fetchOneFlowCbeRates(): Promise<
  { ok: true; data: OneFlowFxDoc } | { ok: false; error: string }
> {
  try {
    const r = await fetch(ONEFLOW_CBE_URL, {
      headers: FETCH_HEADERS,
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = parseCbe(await r.text());
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: fetchErrorText(e) };
  }
}

export async function fetchOneFlowWestmetallLme(): Promise<
  { ok: true; data: OneFlowLmeParse } | { ok: false; error: string }
> {
  try {
    const r = await fetch(ONEFLOW_LME_URL, {
      headers: {
        Accept: 'text/html',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent': FETCH_HEADERS['User-Agent'],
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = parseLme(await r.text());
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: fetchErrorText(e) };
  }
}
