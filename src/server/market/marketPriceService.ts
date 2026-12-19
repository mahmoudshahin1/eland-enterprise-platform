/**
 * Market prices from the sources OneFlow used: the Central Bank of Egypt exchange rates (USD, EUR, GBP; the sell
 * rate as the rate, the buy rate next to it) and the Westmetall LME cash prices (copper, aluminium).
 *
 * A fetch (the daily job, or "Refresh from market") saves what it found as drafts that go through the normal
 * approval (user decision): an exchange rate is created and submitted, never approved; an LME import is created in
 * review, never approved or published. A draft is made only when the value or the date changed: prices already
 * stored (same date and values, whatever their state) are not stored again. That includes a REJECTED LME import and
 * a rate taken out of use (the rate table has no REJECTED state): a value a Costing manager turned down is not
 * fetched again as a new draft for the same date and values, so the decision sticks (a new date or a changed value
 * is a new draft). A failure changes nothing, and the run status says
 * why it failed. Fetched prices are drafts until approved: none is used before that.
 *
 * The database and the network are behind MarketPriceDeps, so the rules are tested without either.
 */
import {
  MARKET_SOURCE_NAMES,
  emptyKindStatus,
  keptAfterFailure,
  plainFetchError,
  type MarketKindStatus,
  type MarketLastGood,
  type MarketPriceKind,
  type MarketPriceStatus,
  type MarketRunOutcome,
} from '../../domain/market/marketPriceStatus';
import { cairoClock, fxPageIsCurrent, latestCbeRateDay, lmePageIsCurrent, previousLondonBusinessDay } from '../../domain/market/marketPriceSchedule';
import { fetchCbeRates, fetchWestmetallLme, type MarketFetch, type OneFlowFxDoc, type OneFlowLmeParse } from './marketSources';

export interface MarketActor {
  id?: string;
  name?: string;
  email?: string;
}

/** Who the schedule's drafts are made by. */
export const MARKET_SCHEDULE_ACTOR: MarketActor = { name: 'Market price fetch (automatic)' };

/** The rate table's base currency (rates are stored per unit of USD, EUR, GBP in LE). */
export const FX_BASE_CURRENCY = 'LE';
export const FX_CURRENCIES = ['USD', 'EUR', 'GBP'] as const;

/** A run holds the kind for this long at most (the two fetches time out at 30 s). */
export const RUN_LEASE_MS = 2 * 60_000;

export interface FxDraft {
  fromCurrency: string;
  toCurrency: string;
  /** CBE sell rate. */
  rate: number;
  /** CBE buy rate. */
  buyRate: number;
  /** The CBE rate date, YYYY-MM-DD. */
  effectiveFrom: string;
  sourceReference: string;
  changeNotes: string;
}

export interface MetalDraft {
  /** The LME price date, YYYY-MM-DD. */
  date: string;
  /** Cash price, USD per tonne. */
  CU: number;
  AL: number;
  sourceName: string;
}

/** The stores the service writes through (the rate table, the LME imports, the run status). */
export interface MarketPriceStore {
  readStatus(): Promise<MarketPriceStatus>;
  /** Marks a run of the kind as going on; false when another run holds it. */
  claimRun(kind: MarketPriceKind, now: Date, leaseMs: number): Promise<boolean>;
  /** Changes the kind's status (and frees the run). */
  saveKindStatus(kind: MarketPriceKind, update: (current: MarketKindStatus) => MarketKindStatus): Promise<void>;
  /** True when the table already has this pair with this date and these values (any state, taken out of use too). */
  fxRateStored(draft: FxDraft): Promise<boolean>;
  /** Creates the draft rate and submits it for approval (never approves it). */
  createFxDraft(draft: FxDraft, actor: MarketActor): Promise<{ id: string; code: string }>;
  /** True when an LME import already has copper and aluminium at these cash prices on this date (any state, REJECTED too). */
  metalPricesStored(draft: MetalDraft): Promise<boolean>;
  /** Creates the LME import in review (never approves or publishes it). */
  createMetalDraft(draft: MetalDraft, actor: MarketActor): Promise<{ id: string }>;
}

export interface MarketPriceDeps {
  fetch?: MarketFetch;
  now: () => Date;
  store: MarketPriceStore;
}

export type MarketTrigger = { by: 'schedule' } | { by: 'user'; actor: MarketActor };

export interface MarketRefreshResult {
  kind: MarketPriceKind;
  outcome: MarketRunOutcome | 'BUSY';
  /** One plain sentence for the screen. */
  message: string;
  /** The date of the prices the source showed (null when the fetch failed). */
  date: string | null;
  created: Array<{ label: string; id: string }>;
  status: MarketKindStatus;
}

const actorName = (a: MarketActor) => a.name || a.email || a.id || 'system';

const fmt = (n: number, digits: number) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** The draft rates a CBE page gives (sell as the rate, buy next to it), one per currency. */
export function fxDraftsOf(doc: OneFlowFxDoc, fetchedStamp: string): FxDraft[] {
  return FX_CURRENCIES.map((c) => ({
    fromCurrency: c,
    toCurrency: FX_BASE_CURRENCY,
    rate: doc.fx[c].sell,
    buyRate: doc.fx[c].buy,
    effectiveFrom: doc.fx.date,
    sourceReference: `${MARKET_SOURCE_NAMES.FX}, rates of ${doc.fx.date} (fetched ${fetchedStamp} Cairo)`,
    changeNotes: 'Fetched from the market. The sell rate is the rate; the buy rate is kept next to it.',
  }));
}

/** The draft LME import a Westmetall page gives. */
export function metalDraftOf(p: OneFlowLmeParse): MetalDraft {
  return { date: p.date, CU: p.CU, AL: p.AL, sourceName: `${MARKET_SOURCE_NAMES.LME}, cash prices of ${p.date}` };
}

/** The LME table text the import parser reads (copper and aluminium cash; no 3-month price from this source). */
export function lmeTableText(d: MetalDraft): string {
  const [y, m, day] = d.date.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const label = `${String(day).padStart(2, '0')} ${months[m - 1]} ${String(y).slice(2)}`;
  return [
    'LME Official Prices',
    `${label} | Cash Ask | 3M Ask`,
    `Copper (${label}) | ${d.CU.toFixed(2)} |`,
    `Aluminium (${label}) | ${d.AL.toFixed(2)} |`,
  ].join('\n');
}

const SAME = 1e-9;
const close = (a: unknown, b: number) => a != null && Math.abs(Number(a) - b) <= SAME * Math.max(1, Math.abs(b));

/**
 * True when one of the stored rates of the pair and date (any state: draft, submitted, approved, inactive, …; the
 * rate table has no REJECTED state) has the draft's rate and buy rate. A rate taken out of use counts on purpose: the
 * same value for the same date is not fetched again as a new draft, so a Costing manager's decision sticks.
 */
export function fxDraftAlreadyStored(rows: ReadonlyArray<{ rate: unknown; buyRate: unknown }>, draft: Pick<FxDraft, 'rate' | 'buyRate'>): boolean {
  return rows.some((r) => close(r.rate, draft.rate) && close(r.buyRate, draft.buyRate));
}

/**
 * True when one LME import (any state of the import and of its rows, rejected too) has copper and aluminium at the
 * draft's cash prices for that date. As for rates, a rejected import counts on purpose, so the rejection sticks.
 */
export function metalDraftAlreadyStored(
  rows: ReadonlyArray<{ importBatchId: string; instrumentCode: string; cashAsk: unknown }>,
  draft: Pick<MetalDraft, 'CU' | 'AL'>
): boolean {
  const byBatch = new Map<string, { cu: boolean; al: boolean }>();
  for (const r of rows) {
    const hit = byBatch.get(r.importBatchId) ?? { cu: false, al: false };
    if (r.instrumentCode === 'COPPER' && close(r.cashAsk, draft.CU)) hit.cu = true;
    if (r.instrumentCode === 'ALUMINIUM' && close(r.cashAsk, draft.AL)) hit.al = true;
    byBatch.set(r.importBatchId, hit);
  }
  return [...byBatch.values()].some((h) => h.cu && h.al);
}

/**
 * Fetches one kind now and saves new drafts. Never throws for a fetch or store failure: the result and the stored
 * status say what happened.
 */
export async function refreshMarketPrices(kind: MarketPriceKind, trigger: MarketTrigger, deps: MarketPriceDeps): Promise<MarketRefreshResult> {
  const startedAt = deps.now();
  const by = trigger.by === 'user' ? actorName(trigger.actor) : MARKET_SCHEDULE_ACTOR.name!;
  const actor = trigger.by === 'user' ? trigger.actor : MARKET_SCHEDULE_ACTOR;
  const today = cairoClock(startedAt).day;
  if (!(await deps.store.claimRun(kind, startedAt, RUN_LEASE_MS))) {
    const status = (await deps.store.readStatus())[kind];
    return {
      kind,
      outcome: 'BUSY',
      message: `A fetch from ${MARKET_SOURCE_NAMES[kind]} is already running. Try again in a minute.`,
      date: null,
      created: [],
      status,
    };
  }

  const base = (current: MarketKindStatus): MarketKindStatus => ({
    ...current,
    lastAttemptAt: startedAt.toISOString(),
    lastTrigger: trigger.by,
    lastBy: by,
    runningUntil: null,
    scheduledDay: kind === 'FX' && trigger.by === 'schedule' ? today : current.scheduledDay,
  });

  let result: Omit<MarketRefreshResult, 'status'>;
  let update: (current: MarketKindStatus) => MarketKindStatus;
  try {
    const run = kind === 'FX' ? await runFx(deps, actor) : await runLme(deps, actor);
    if (run.ok === false) {
      const error = run.error;
      result = { kind, outcome: 'FAILED', message: '', date: null, created: [] };
      update = (current) => {
        result.message = `${error} ${keptAfterFailure(kind, current)}`;
        return { ...base(current), lastOutcome: 'FAILED', error, lastMessage: result.message };
      };
    } else {
      const created = run.created;
      const outcome: MarketRunOutcome = created.length > 0 ? 'CREATED' : 'UNCHANGED';
      let message = run.message;
      // The page shows the newest prices for today: the schedule stops for the day (okDay). Otherwise it tries again.
      const current = kind === 'LME' ? lmePageIsCurrent(run.date, today) : fxPageIsCurrent(run.date, today);
      if (kind === 'LME' && !current) {
        message += ` The page still shows the prices of ${run.date}, not yet those of ${previousLondonBusinessDay(today)}; the daily fetch tries again every 15 minutes.`;
      }
      if (kind === 'FX' && !current) {
        message += ` The page still shows the rates of ${run.date}, not yet those of ${latestCbeRateDay(today)}; the daily fetch tries again every 30 minutes.`;
      }
      const lastGood: MarketLastGood = {
        date: run.date,
        values: run.values,
        fetchedAt: startedAt.toISOString(),
        ...(outcome === 'UNCHANGED' ? { alreadyStored: true } : {}),
      };
      result = { kind, outcome, message, date: run.date, created };
      update = (cur) => ({
        ...base(cur),
        lastOutcome: outcome,
        error: null,
        lastMessage: message,
        lastSuccessAt: startedAt.toISOString(),
        lastGood,
        okDay: current ? today : cur.okDay,
      });
    }
  } catch (err) {
    // A store failure (the database) after the fetch: nothing half-saved is reported as saved.
    const error = `Saving the fetched prices failed: ${err instanceof Error ? err.message : String(err)}`;
    result = { kind, outcome: 'FAILED', message: '', date: null, created: [] };
    update = (current) => {
      result.message = `${error} ${keptAfterFailure(kind, current)}`;
      return { ...base(current), lastOutcome: 'FAILED', error, lastMessage: result.message };
    };
  }
  let saved: MarketKindStatus = emptyKindStatus();
  await deps.store.saveKindStatus(kind, (current) => {
    saved = update(current);
    return saved;
  });
  return { ...result, status: saved };
}

type RunOutcome =
  | { ok: false; error: string }
  | { ok: true; date: string; values: Record<string, number>; created: Array<{ label: string; id: string }>; message: string };

async function runFx(deps: MarketPriceDeps, actor: MarketActor): Promise<RunOutcome> {
  const fetched = await fetchCbeRates(deps.fetch, deps.now);
  if (fetched.ok === false) return { ok: false, error: plainFetchError('FX', fetched.error) };
  const doc = fetched.data;
  const drafts = fxDraftsOf(doc, doc.fetched);
  const created: Array<{ label: string; id: string }> = [];
  const kept: string[] = [];
  for (const d of drafts) {
    if (await deps.store.fxRateStored(d)) {
      kept.push(d.fromCurrency);
      continue;
    }
    const row = await deps.store.createFxDraft(d, actor);
    created.push({ label: `${d.fromCurrency} ${fmt(d.rate, 4)} (buy ${fmt(d.buyRate, 4)})`, id: row.id });
  }
  const values: Record<string, number> = {};
  for (const c of FX_CURRENCIES) {
    values[c] = doc.fx[c].sell;
    values[`${c}_BUY`] = doc.fx[c].buy;
  }
  const date = doc.fx.date;
  let message: string;
  if (created.length === 0) message = `No new draft: the rates of ${date} from the ${MARKET_SOURCE_NAMES.FX} are already stored.`;
  else {
    message = `New draft rates of ${date} submitted for approval: ${created.map((c) => c.label).join(', ')}. They are used once approved.`;
    if (kept.length) message += ` ${kept.join(', ')} already stored.`;
  }
  return { ok: true, date, values, created, message };
}

async function runLme(deps: MarketPriceDeps, actor: MarketActor): Promise<RunOutcome> {
  const fetched = await fetchWestmetallLme(deps.fetch);
  if (fetched.ok === false) return { ok: false, error: plainFetchError('LME', fetched.error) };
  const draft = metalDraftOf(fetched.data);
  const values = { CU: draft.CU, AL: draft.AL };
  const prices = `copper ${fmt(draft.CU, 2)}, aluminium ${fmt(draft.AL, 2)} USD per tonne`;
  if (await deps.store.metalPricesStored(draft)) {
    return { ok: true, date: draft.date, values, created: [], message: `No new draft: the LME cash prices of ${draft.date} (${prices}) are already stored.` };
  }
  const batch = await deps.store.createMetalDraft(draft, actor);
  return {
    ok: true,
    date: draft.date,
    values,
    created: [{ label: `LME ${draft.date}`, id: batch.id }],
    message: `New LME import of ${draft.date} in review: ${prices}. It is used once approved and published.`,
  };
}
