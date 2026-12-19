/**
 * The market price service with an injected fetch (synthetic pages written here, the same shape as the live ones;
 * a refused request; a block page; a redirect; a huge page) and an in-memory store: drafts only, only when the value
 * or date changed (a rejected value is not fetched again), a failure changes nothing, one run at a time, the FX "day's
 * rates" and the LME "previous London business day" rules.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fxDraftAlreadyStored, metalDraftAlreadyStored, refreshMarketPrices, lmeTableText, metalDraftOf, MARKET_SCHEDULE_ACTOR, type FxDraft, type MarketActor, type MarketPriceStore, type MetalDraft } from './marketPriceService';
import { MAX_PAGE_BYTES, fetchCbeRates, fetchWestmetallLme, type MarketFetch } from './marketSources';
import { emptyKindStatus, type MarketKindStatus, type MarketPriceKind, type MarketPriceStatus } from '../../domain/market/marketPriceStatus';
import { parseLmeOfficialPriceTable } from '../../domain/lmeOfficialPriceImport';

const cbePage = (date: string, usd = ['49.5000', '49.6000']) =>
  [
    '<html><body><main>',
    `<h3>Exchange rates on ${date}</h3>`,
    '<table><thead><tr><th>Currency</th><th>Buy</th><th>Sell</th></tr></thead><tbody>',
    `<tr><td>US&nbsp;Dollar</td><td>${usd[0]}</td><td>${usd[1]}</td></tr>`,
    '<tr><td>Euro</td><td>58.1000</td><td>58.2000</td></tr>',
    '<tr><td>Pound Sterling</td><td>66.0000</td><td>66.2000</td></tr>',
    '</tbody></table></main></body></html>',
  ].join('');

const lmePage = (date: string, cu = '11,240.50') =>
  [
    '<html><body><div>',
    '<h2>Official LME-Prices in US Dollar per tonne</h2>',
    `<p>${date}</p>`,
    '<table><tr><th>Metal</th><th>Cash</th><th>3 months</th></tr>',
    `<tr><td>Copper</td><td>${cu}</td><td>11,200.00</td></tr>`,
    '<tr><td>Aluminium</td><td>2,688.00</td><td>2,701.00</td></tr>',
    '</table></div></body></html>',
  ].join('');

const BLOCK_PAGE = '<html><head><title>Just a moment...</title></head><body>Checking your browser before accessing the site.</body></html>';

function pages(answer: { status?: number; body: string }): MarketFetch & { calls: string[] } {
  const calls: string[] = [];
  const f: MarketFetch = async (url: string) => {
    calls.push(url);
    return { ok: (answer.status ?? 200) < 400, status: answer.status ?? 200, text: async () => answer.body };
  };
  return Object.assign(f, { calls });
}

class MemoryStore implements MarketPriceStore {
  status: MarketPriceStatus = { FX: emptyKindStatus(), LME: emptyKindStatus() };
  fx: Array<FxDraft & { id: string; workflowStatus: string; by: string }> = [];
  metals: Array<MetalDraft & { id: string; status: string; by: string }> = [];
  failCreate = false;
  async readStatus() {
    return structuredClone(this.status);
  }
  async claimRun(kind: MarketPriceKind, now: Date, leaseMs: number) {
    const until = this.status[kind].runningUntil;
    if (until && Date.parse(until) > now.getTime()) return false;
    this.status[kind] = { ...this.status[kind], runningUntil: new Date(now.getTime() + leaseMs).toISOString() };
    return true;
  }
  async saveKindStatus(kind: MarketPriceKind, update: (c: MarketKindStatus) => MarketKindStatus) {
    this.status[kind] = update(this.status[kind]);
  }
  async fxRateStored(d: FxDraft) {
    return this.fx.some((r) => r.fromCurrency === d.fromCurrency && r.effectiveFrom === d.effectiveFrom && r.rate === d.rate && r.buyRate === d.buyRate);
  }
  async createFxDraft(d: FxDraft, actor: MarketActor) {
    if (this.failCreate) throw new Error('PostgreSQL is not configured or not reachable.');
    const id = `fx-${this.fx.length + 1}`;
    // create (DRAFT) then submit: never approved here.
    this.fx.push({ ...d, id, workflowStatus: 'SUBMITTED', by: actor.name || '' });
    return { id, code: `FX-${id}` };
  }
  async metalPricesStored(d: MetalDraft) {
    return this.metals.some((m) => m.date === d.date && m.CU === d.CU && m.AL === d.AL);
  }
  async createMetalDraft(d: MetalDraft, actor: MarketActor) {
    const id = `lme-${this.metals.length + 1}`;
    this.metals.push({ ...d, id, status: 'IN_REVIEW', by: actor.name || '' });
    return { id };
  }
}

const at = (iso: string) => () => new Date(iso);
const costing = { by: 'user' as const, actor: { id: 'u1', name: 'Cara Costing' } };

test('FX: the CBE page gives three draft rates (sell as the rate, buy next to it), submitted, not approved', async () => {
  const store = new MemoryStore();
  const fetch = pages({ body: cbePage('20/12/2026') });
  const r = await refreshMarketPrices('FX', costing, { fetch, now: at('2026-12-20T07:05:00Z'), store });
  assert.equal(r.outcome, 'CREATED');
  assert.equal(r.date, '2026-12-20');
  assert.deepEqual(
    store.fx.map((x) => [x.fromCurrency, x.toCurrency, x.rate, x.buyRate, x.effectiveFrom, x.workflowStatus, x.by]),
    [
      ['USD', 'LE', 49.6, 49.5, '2026-12-20', 'SUBMITTED', 'Cara Costing'],
      ['EUR', 'LE', 58.2, 58.1, '2026-12-20', 'SUBMITTED', 'Cara Costing'],
      ['GBP', 'LE', 66.2, 66, '2026-12-20', 'SUBMITTED', 'Cara Costing'],
    ]
  );
  assert.match(store.fx[0].sourceReference, /^Central Bank of Egypt, rates of 2026-12-20 \(fetched 2026-12-20 09:05 Cairo\)$/);
  assert.match(r.message, /^New draft rates of 2026-12-20 submitted for approval: USD 49\.6000 \(buy 49\.5000\), EUR .*GBP .*They are used once approved\.$/);
  assert.equal(fetch.calls.length, 1);
  assert.match(fetch.calls[0], /cbe\.org\.eg/);
  // The status: last good prices, who and when, the run freed.
  assert.equal(store.status.FX.lastOutcome, 'CREATED');
  assert.equal(store.status.FX.lastBy, 'Cara Costing');
  assert.equal(store.status.FX.lastTrigger, 'user');
  assert.equal(store.status.FX.runningUntil, null);
  assert.deepEqual(store.status.FX.lastGood, {
    date: '2026-12-20',
    fetchedAt: '2026-12-20T07:05:00.000Z',
    values: { USD: 49.6, USD_BUY: 49.5, EUR: 58.2, EUR_BUY: 58.1, GBP: 66.2, GBP_BUY: 66 },
  });
  assert.equal(store.status.FX.scheduledDay, null, 'a press is not the morning run');
});

test('FX: the same rates and date again make no draft; a changed rate or a new date does', async () => {
  const store = new MemoryStore();
  await refreshMarketPrices('FX', costing, { fetch: pages({ body: cbePage('20/12/2026') }), now: at('2026-12-20T07:05:00Z'), store });
  const again = await refreshMarketPrices('FX', costing, { fetch: pages({ body: cbePage('20/12/2026') }), now: at('2026-12-20T08:00:00Z'), store });
  assert.equal(again.outcome, 'UNCHANGED');
  assert.equal(again.message, 'No new draft: the rates of 2026-12-20 from the Central Bank of Egypt are already stored.');
  assert.equal(store.fx.length, 3, 'no duplicate');
  assert.equal(store.status.FX.lastGood?.alreadyStored, true, 'no draft made: said to be already stored, not a draft');

  const usdMoved = await refreshMarketPrices('FX', costing, { fetch: pages({ body: cbePage('20/12/2026', ['49.7000', '49.8000']) }), now: at('2026-12-20T09:00:00Z'), store });
  assert.equal(usdMoved.outcome, 'CREATED');
  assert.deepEqual(usdMoved.created.map((c) => c.label), ['USD 49.8000 (buy 49.7000)']);
  assert.match(usdMoved.message, /EUR, GBP already stored\.$/);

  const newDay = await refreshMarketPrices('FX', costing, { fetch: pages({ body: cbePage('21/12/2026', ['49.7000', '49.8000']) }), now: at('2026-12-21T07:00:00Z'), store });
  assert.equal(newDay.created.length, 3, 'same values, new date: new drafts');
  assert.equal(store.fx.length, 7);
});

test('FX: a refused request (HTTP 403) changes no price, keeps the last good one and says why', async () => {
  const store = new MemoryStore();
  await refreshMarketPrices('FX', costing, { fetch: pages({ body: cbePage('17/12/2026') }), now: at('2026-12-17T07:00:00Z'), store });
  const r = await refreshMarketPrices('FX', { by: 'schedule' }, { fetch: pages({ status: 403, body: 'Forbidden' }), now: at('2026-12-20T07:00:00Z'), store });
  assert.equal(r.outcome, 'FAILED');
  assert.equal(
    r.message,
    'The Central Bank of Egypt page refused the request (HTTP 403). Nothing was changed. The last rates fetched from Central Bank of Egypt are of 2026-12-17 (drafts until approved).'
  );
  assert.doesNotMatch(r.message, /in use/, 'fetched rates are drafts until approved, never "in use"');
  assert.equal(store.fx.length, 3, 'nothing new stored');
  assert.equal(store.status.FX.error, 'The Central Bank of Egypt page refused the request (HTTP 403).');
  assert.equal(store.status.FX.lastGood?.date, '2026-12-17', 'the last good prices are kept');
  assert.equal(store.status.FX.lastSuccessAt, '2026-12-17T07:00:00.000Z');
  assert.equal(store.status.FX.lastBy, MARKET_SCHEDULE_ACTOR.name);
  assert.equal(store.status.FX.scheduledDay, '2026-12-20', 'the schedule ran today');
  assert.equal(store.status.FX.okDay, '2026-12-17', 'a failure is not an ok day for today: the next slot tries again');
  assert.equal(store.status.FX.runningUntil, null);
});

test('FX: a block page (HTTP 200 without the rates) is a failure, not a price', async () => {
  const store = new MemoryStore();
  const r = await refreshMarketPrices('FX', costing, { fetch: pages({ body: BLOCK_PAGE }), now: at('2026-12-20T07:00:00Z'), store });
  assert.equal(r.outcome, 'FAILED');
  assert.match(r.message, /^The Central Bank of Egypt page did not show the prices \(Rates not found in the page \(found: none\)/);
  assert.match(r.message, /Nothing was changed\. No rates were fetched from Central Bank of Egypt yet\.$/);
  assert.equal(store.fx.length, 0);
});

test('a database failure while saving is reported as a failure, not as saved', async () => {
  const store = new MemoryStore();
  store.failCreate = true;
  const r = await refreshMarketPrices('FX', costing, { fetch: pages({ body: cbePage('20/12/2026') }), now: at('2026-12-20T07:00:00Z'), store });
  assert.equal(r.outcome, 'FAILED');
  assert.match(r.message, /^Saving the fetched prices failed: PostgreSQL is not configured/);
  assert.equal(store.status.FX.runningUntil, null, 'the run is freed');
});

test('one run of a kind at a time: a second press while one runs is told to wait', async () => {
  const store = new MemoryStore();
  store.status.FX.runningUntil = '2026-12-20T07:01:00.000Z';
  const fetch = pages({ body: cbePage('20/12/2026') });
  const r = await refreshMarketPrices('FX', costing, { fetch, now: at('2026-12-20T07:00:00Z'), store });
  assert.equal(r.outcome, 'BUSY');
  assert.equal(r.message, 'A fetch from Central Bank of Egypt is already running. Try again in a minute.');
  assert.equal(fetch.calls.length, 0, 'not fetched');
  // An old lease (a run that died) does not block.
  const later = await refreshMarketPrices('FX', costing, { fetch, now: at('2026-12-20T07:05:00Z'), store });
  assert.equal(later.outcome, 'CREATED');
});

test('LME: the Westmetall page gives one import in review (copper and aluminium cash), never approved or published', async () => {
  const store = new MemoryStore();
  // Thursday 15:00 Cairo: the page shows Wednesday's prices (the previous London business day).
  const r = await refreshMarketPrices('LME', { by: 'schedule' }, { fetch: pages({ body: lmePage('16. December 2026') }), now: at('2026-12-17T13:00:00Z'), store });
  assert.equal(r.outcome, 'CREATED');
  assert.deepEqual(store.metals.map((m) => [m.date, m.CU, m.AL, m.status, m.by]), [['2026-12-16', 11240.5, 2688, 'IN_REVIEW', MARKET_SCHEDULE_ACTOR.name]]);
  assert.equal(r.message, 'New LME import of 2026-12-16 in review: copper 11,240.50, aluminium 2,688.00 USD per tonne. It is used once approved and published.');
  assert.equal(store.status.LME.okDay, '2026-12-17', 'no more retries today');
  assert.deepEqual(store.status.LME.lastGood?.values, { CU: 11240.5, AL: 2688 });

  const same = await refreshMarketPrices('LME', costing, { fetch: pages({ body: lmePage('16. December 2026') }), now: at('2026-12-17T14:00:00Z'), store });
  assert.equal(same.outcome, 'UNCHANGED');
  assert.match(same.message, /^No new draft: the LME cash prices of 2026-12-16 \(copper 11,240\.50, aluminium 2,688\.00 USD per tonne\) are already stored\.$/);
  assert.equal(store.metals.length, 1);
});

test('LME: a page still on older prices is stored if new, said, and tried again (okDay not set)', async () => {
  const store = new MemoryStore();
  // Sunday: the newest London prices are Friday's; the page still shows Thursday's.
  const r = await refreshMarketPrices('LME', { by: 'schedule' }, { fetch: pages({ body: lmePage('17. December 2026') }), now: at('2026-12-20T13:00:00Z'), store });
  assert.equal(r.outcome, 'CREATED');
  assert.match(r.message, /The page still shows the prices of 2026-12-17, not yet those of 2026-12-18; the daily fetch tries again every 15 minutes\.$/);
  assert.equal(store.status.LME.okDay, null);
  assert.equal(store.status.LME.lastAttemptAt, '2026-12-20T13:00:00.000Z');
});

test('LME: a refused request keeps the last good prices', async () => {
  const store = new MemoryStore();
  await refreshMarketPrices('LME', costing, { fetch: pages({ body: lmePage('16. December 2026') }), now: at('2026-12-17T13:00:00Z'), store });
  const r = await refreshMarketPrices('LME', costing, { fetch: pages({ status: 403, body: BLOCK_PAGE }), now: at('2026-12-20T13:00:00Z'), store });
  assert.equal(r.outcome, 'FAILED');
  assert.equal(
    r.message,
    'The Westmetall page refused the request (HTTP 403). Nothing was changed. The last prices fetched from Westmetall (LME official cash prices) are of 2026-12-16 (drafts until approved).'
  );
  assert.equal(store.metals.length, 1);
  assert.equal(store.status.LME.lastGood?.date, '2026-12-16');
});

test('the LME import text is read back by the import parser as copper and aluminium cash on that date', () => {
  const draft = metalDraftOf({ date: '2026-12-16', CU: 11240.5, AL: 2688 });
  assert.equal(draft.sourceName, 'Westmetall (LME official cash prices), cash prices of 2026-12-16');
  const sheet = parseLmeOfficialPriceTable(lmeTableText(draft));
  assert.equal(sheet.sheetDate, '2026-12-16');
  assert.deepEqual(
    sheet.rows.map((r) => [r.code, r.quoteDate, r.cashAsk, r.threeMonthAsk]),
    [
      ['COPPER', '2026-12-16', 11240.5, null],
      ['ALUMINIUM', '2026-12-16', 2688, null],
    ]
  );
});

test('FX: the day is ok only when the page shows the day\'s rates; an older page is said and tried again', async () => {
  const store = new MemoryStore();
  // Sunday 20 Dec, 09:00 Cairo: the page still shows Thursday's rates.
  const early = await refreshMarketPrices('FX', { by: 'schedule' }, { fetch: pages({ body: cbePage('17/12/2026') }), now: at('2026-12-20T07:00:00Z'), store });
  assert.equal(early.outcome, 'CREATED', 'new values are still stored as drafts');
  assert.match(early.message, /The page still shows the rates of 2026-12-17, not yet those of 2026-12-20; the daily fetch tries again every 30 minutes\.$/);
  assert.equal(store.status.FX.okDay, null, 'not an ok day');
  // 09:30: the day's rates show.
  const later = await refreshMarketPrices('FX', { by: 'schedule' }, { fetch: pages({ body: cbePage('20/12/2026') }), now: at('2026-12-20T07:30:00Z'), store });
  assert.equal(later.outcome, 'CREATED');
  assert.doesNotMatch(later.message, /still shows/);
  assert.equal(store.status.FX.okDay, '2026-12-20');
  // A press on Friday: Thursday's rates are the newest the CBE publishes (weekend carry).
  const friday = new MemoryStore();
  await refreshMarketPrices('FX', costing, { fetch: pages({ body: cbePage('17/12/2026') }), now: at('2026-12-18T08:00:00Z'), store: friday });
  assert.equal(friday.status.FX.okDay, '2026-12-18');
});

test('FX: a run that finds another one going (BUSY) changes nothing, so the next slot tries again', async () => {
  const store = new MemoryStore();
  store.status.FX.runningUntil = '2026-12-20T07:01:00.000Z';
  const r = await refreshMarketPrices('FX', { by: 'schedule' }, { fetch: pages({ body: cbePage('20/12/2026') }), now: at('2026-12-20T07:00:00Z'), store });
  assert.equal(r.outcome, 'BUSY');
  assert.equal(store.status.FX.okDay, null);
  assert.equal(store.status.FX.lastAttemptAt, null);
});

test('a rate taken out of use or a rejected LME import is not fetched again as a new draft for the same date and values', () => {
  // The store hands every stored row of the pair and date (any state) to these checks: none is left out by its state.
  assert.equal(fxDraftAlreadyStored([{ rate: '49.6', buyRate: '49.5' }], { rate: 49.6, buyRate: 49.5 }), true, 'a stored row (inactive) with the same values');
  assert.equal(fxDraftAlreadyStored([{ rate: 49.6, buyRate: 49.4 }], { rate: 49.6, buyRate: 49.5 }), false, 'another buy rate is a new draft');
  assert.equal(fxDraftAlreadyStored([], { rate: 49.6, buyRate: 49.5 }), false);
  const rows = [
    { importBatchId: 'rejected-batch', instrumentCode: 'COPPER', cashAsk: '11240.5' },
    { importBatchId: 'rejected-batch', instrumentCode: 'ALUMINIUM', cashAsk: 2688 },
  ];
  assert.equal(metalDraftAlreadyStored(rows, { CU: 11240.5, AL: 2688 }), true, 'a rejected import with the same prices');
  assert.equal(metalDraftAlreadyStored(rows, { CU: 11250, AL: 2688 }), false, 'a changed price is a new draft');
  assert.equal(
    metalDraftAlreadyStored([rows[0], { importBatchId: 'other', instrumentCode: 'ALUMINIUM', cashAsk: 2688 }], { CU: 11240.5, AL: 2688 }),
    false,
    'copper and aluminium must be in one import'
  );
});

test('a draft taken out of use stays out: the same values are not drafted again', async () => {
  const store = new MemoryStore();
  await refreshMarketPrices('FX', costing, { fetch: pages({ body: cbePage('20/12/2026') }), now: at('2026-12-20T07:00:00Z'), store });
  for (const r of store.fx) r.workflowStatus = 'INACTIVE';
  const again = await refreshMarketPrices('FX', costing, { fetch: pages({ body: cbePage('20/12/2026') }), now: at('2026-12-20T08:00:00Z'), store });
  assert.equal(again.outcome, 'UNCHANGED');
  assert.equal(store.fx.length, 3);
});

/** A fetch that answers with a given status, headers and body (a stream when asked). */
function answer(o: { status?: number; type?: string; headers?: Record<string, string>; body?: string; streamBytes?: number }) {
  const seen: Array<{ redirect?: string }> = [];
  const f: MarketFetch = async (_url, init) => {
    seen.push({ redirect: init.redirect });
    const status = o.status ?? 200;
    let cancelled = false;
    const stream =
      o.streamBytes !== undefined
        ? new ReadableStream<Uint8Array>({
            pull(controller) {
              if (cancelled) return;
              controller.enqueue(new Uint8Array(256 * 1024).fill(97));
            },
            cancel() {
              cancelled = true;
              (f as unknown as { cancelled: boolean }).cancelled = true;
            },
          })
        : null;
    return {
      ok: status >= 200 && status < 300,
      status,
      type: o.type,
      headers: { get: (n: string) => o.headers?.[n.toLowerCase()] ?? null },
      body: stream,
      text: async () => o.body ?? '',
    };
  };
  return Object.assign(f, { seen, cancelled: false });
}

test('a source page: a redirect is not followed and is a plain failure', async () => {
  const moved = answer({ status: 302, headers: { location: 'https://elsewhere.example/' } });
  const r = await fetchCbeRates(moved);
  assert.deepEqual(moved.seen, [{ redirect: 'manual' }], 'asked not to follow redirects');
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /^it sent the request to another address \(redirect, status 302\), which is not followed\.$/);
  const opaque = await fetchWestmetallLme(answer({ status: 0, type: 'opaqueredirect' }));
  assert.equal(opaque.ok, false);
  assert.match((opaque as { error: string }).error, /redirect/);

  const store = new MemoryStore();
  const run = await refreshMarketPrices('FX', costing, { fetch: answer({ status: 301 }), now: at('2026-12-20T07:00:00Z'), store });
  assert.equal(run.outcome, 'FAILED');
  assert.match(run.message, /^The Central Bank of Egypt page could not be read: it sent the request to another address \(redirect, status 301\)/);
  assert.equal(store.fx.length, 0);
});

test('a source page is read up to 2 MB; a larger answer is refused', async () => {
  const declared = await fetchCbeRates(answer({ headers: { 'content-length': String(MAX_PAGE_BYTES + 1) }, body: cbePage('20/12/2026') }));
  assert.equal(declared.ok, false);
  assert.match((declared as { error: string }).error, /larger than 2 MB/);

  const streamed = answer({ streamBytes: Infinity });
  const big = await fetchWestmetallLme(streamed);
  assert.equal(big.ok, false);
  assert.match((big as { error: string }).error, /larger than 2 MB/);
  assert.equal(streamed.cancelled, true, 'the stream is stopped, not read to the end');

  const text = await fetchCbeRates(answer({ body: 'x'.repeat(MAX_PAGE_BYTES + 1) }));
  assert.equal(text.ok, false);
  assert.match((text as { error: string }).error, /larger than 2 MB/);

  const small = await fetchCbeRates(answer({ body: cbePage('20/12/2026') }));
  assert.equal(small.ok, true, 'a normal page is read');
});

test('a normal page given as a stream is read whole', async () => {
  const html = lmePage('16. December 2026');
  const f: MarketFetch = async () => ({
    ok: true,
    status: 200,
    body: new ReadableStream<Uint8Array>({
      start(c) {
        const bytes = new TextEncoder().encode(html);
        c.enqueue(bytes.slice(0, 50));
        c.enqueue(bytes.slice(50));
        c.close();
      },
    }),
    text: async () => {
      throw new Error('not used');
    },
  });
  const r = await fetchWestmetallLme(f);
  assert.equal(r.ok, true);
  assert.equal((r as { data: { CU: number } }).data.CU, 11240.5);
});
