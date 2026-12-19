/**
 * The market sources OneFlow used: the Central Bank of Egypt exchange rates (USD, EUR, GBP buy and sell) and the
 * Westmetall page of the official LME cash prices (copper, aluminium and their date).
 * Ported read-only from OneFlow 4.8 server.js (parseCbe, parseLme, fetchRates, fetchLme). Fetches and parses only;
 * it writes nothing. The market price service decides what to store (marketPriceService.ts); the costing scripts
 * (scripts/costing/oneflowMarketFetch.ts) re-export it.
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

/** The fetch the sources use; tests pass their own (synthetic pages, a refused request, a redirect, a huge page). */
export type MarketFetch = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal; redirect?: 'manual' }
) => Promise<{
  ok: boolean;
  status: number;
  type?: string;
  headers?: { get(name: string): string | null };
  /** The body as a stream, read up to MAX_PAGE_BYTES; text() is used when there is none. */
  body?: ReadableStream<Uint8Array> | null;
  text: () => Promise<string>;
}>;

const defaultFetch: MarketFetch = (url, init) => fetch(url, init);

export type MarketFetchResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** A source page is read up to this size; a larger answer is refused (it is not the page we know). */
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;

const TOO_LARGE = 'the answer is larger than 2 MB and was refused.';

/** Reads the body, stopping (and refusing) past MAX_PAGE_BYTES. */
async function readCapped(r: Awaited<ReturnType<MarketFetch>>): Promise<string> {
  const declared = Number(r.headers?.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_PAGE_BYTES) throw new Error(TOO_LARGE);
  if (!r.body) {
    const text = await r.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_PAGE_BYTES) throw new Error(TOO_LARGE);
    return text;
  }
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PAGE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error(TOO_LARGE);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

/**
 * One source page. A redirect is not followed (redirect: 'manual'): the page we know is at its own address, and an
 * answer that sends us elsewhere is a failure said plainly. The body is read up to 2 MB.
 */
async function fetchPage(url: string, headers: Record<string, string>, fetchImpl: MarketFetch): Promise<string> {
  const r = await fetchImpl(url, { headers, signal: AbortSignal.timeout(30000), redirect: 'manual' });
  if (r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)) {
    throw new Error(`it sent the request to another address (redirect, status ${r.status || 'unknown'}), which is not followed.`);
  }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return readCapped(r);
}

/** The CBE exchange rates now (OneFlow fetchRates). Never throws: a failure comes back with its reason. */
export async function fetchCbeRates(fetchImpl: MarketFetch = defaultFetch, now: () => Date = () => new Date()): Promise<MarketFetchResult<OneFlowFxDoc>> {
  try {
    const html = await fetchPage(ONEFLOW_CBE_URL, { ...FETCH_HEADERS }, fetchImpl);
    return { ok: true, data: parseCbe(html, now()) };
  } catch (e) {
    return { ok: false, error: fetchErrorText(e) };
  }
}

/** The Westmetall LME cash prices now (OneFlow fetchLme). Never throws: a failure comes back with its reason. */
export async function fetchWestmetallLme(fetchImpl: MarketFetch = defaultFetch): Promise<MarketFetchResult<OneFlowLmeParse>> {
  try {
    const html = await fetchPage(
      ONEFLOW_LME_URL,
      { Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9', 'User-Agent': FETCH_HEADERS['User-Agent'] },
      fetchImpl
    );
    return { ok: true, data: parseLme(html) };
  } catch (e) {
    return { ok: false, error: fetchErrorText(e) };
  }
}

/** The names the costing scripts use. */
export const fetchOneFlowCbeRates = (): Promise<MarketFetchResult<OneFlowFxDoc>> => fetchCbeRates();
export const fetchOneFlowWestmetallLme = (): Promise<MarketFetchResult<OneFlowLmeParse>> => fetchWestmetallLme();
