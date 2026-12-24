/**
 * "Refresh from market" and the last-updated line on the two price screens: Exchange Rates (Costing configuration)
 * and LME official prices (Master Data). The server is a mocked fetch: the button sends the kind, the outcome is
 * shown, the list reloads after a new draft, a failed fetch is said plainly with the last good prices kept, and a
 * user who may not manage the prices sees the line without the button.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { ExchangeRatesPanel } from '../costing/v3/panels/ExchangeRatesPanel';
import { MarketMetalImportPanel } from '../internal/MarketMetalImportPanel';
import { emptyKindStatus, type MarketKindStatus } from '../../domain/market/marketPriceStatus';
import type { WorkspaceData } from '../costing/v3/useCostingWorkspaceData';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_USER'], permissions: { costingPricing: true } };

const SCHEDULE = { enabled: true, fxHour: 9, fxUntilHour: 16, lmeHour: 15 };
const good = (date: string, fetchedAt: string): MarketKindStatus => ({
  ...emptyKindStatus(),
  lastOutcome: 'UNCHANGED',
  lastSuccessAt: fetchedAt,
  lastAttemptAt: fetchedAt,
  lastGood: { date, values: { CU: 11240.5, AL: 2688 }, fetchedAt },
});

function routes(opts: { kind: 'FX' | 'LME'; statuses: MarketKindStatus[]; canRefresh?: boolean; refresh?: { status?: number; body: unknown } }) {
  let served = 0;
  return installDom(costing, (call: FetchCall) => {
    const p = call.url.split('?')[0];
    if (p === '/api/market-prices/status') {
      const status = opts.statuses[Math.min(served, opts.statuses.length - 1)];
      served += 1;
      return { body: { kind: opts.kind, source: 'x', status, canRefresh: opts.canRefresh ?? true, schedule: SCHEDULE } };
    }
    if (p === '/api/market-prices/refresh') return opts.refresh ?? { body: { outcome: 'UNCHANGED', message: 'nothing' } };
    if (p === '/api/master/market-metals/imports') return { body: { imports: [] } };
    return undefined;
  });
}

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const statusCalls = (calls: FetchCall[]) => calls.filter((c) => c.url.startsWith('/api/market-prices/status'));
const refreshCalls = (calls: FetchCall[]) => calls.filter((c) => c.url === '/api/market-prices/refresh');

const EMPTY: WorkspaceData = {
  dashboard: null,
  currencies: [],
  exchangeRates: [],
  rawMaterials: [],
  rmPrices: [],
  boms: [],
  scrapRules: [],
  metalCostComponents: [],
  marketMetalPriceDefaults: [],
  audit: [],
};

describe('Refresh from market: LME official prices (Master Data)', { skip }, () => {
  it('shows the date and source of the last prices, and a refresh that made a draft reloads the imports', async () => {
    const dom = routes({
      kind: 'LME',
      statuses: [good('2026-12-16', '2026-12-17T13:00:00Z'), { ...good('2026-12-17', '2026-12-20T13:00:00Z'), lastOutcome: 'CREATED' }],
      refresh: { body: { outcome: 'CREATED', message: 'New LME import of 2026-12-17 in review: copper 11,300.00, aluminium 2,700.00 USD per tonne. It is used once approved and published.' } },
    });
    restore = dom.restore;
    const page = await mount(<MarketMetalImportPanel />, '/internal/master-data?tab=metals');
    await page.waitFor(() => Boolean(q('market-price-LME-last-updated')), 'the last-updated line');
    assert.equal(
      q('market-price-LME-last-updated')!.textContent,
      'Last fetched: prices of 2026-12-16 from Westmetall (LME official cash prices), on 17 Dec 2026 15:00 (Cairo time) (drafts until approved).'
    );
    assert.match(q('market-price-LME')!.textContent || '', /Fetched on its own Sunday to Thursday from 15:00 \(Cairo time\), every 15 minutes/);
    assert.equal(q('market-price-LME-failure'), null);
    const importLoads = () => dom.calls.filter((c) => c.url === '/api/master/market-metals/imports').length;
    const before = importLoads();

    await page.click(q('market-price-LME-refresh')!);
    await page.waitFor(() => Boolean(q('market-price-LME-outcome')), 'the outcome');
    assert.deepEqual(refreshCalls(dom.calls).map((c) => [c.method, c.body]), [['POST', { kind: 'LME' }]]);
    assert.match(q('market-price-LME-outcome')!.textContent || '', /^New LME import of 2026-12-17 in review/);
    await page.waitFor(() => /prices of 2026-12-17/.test(q('market-price-LME-last-updated')!.textContent || ''), 'the new date');
    assert.equal(statusCalls(dom.calls).length, 2, 'the status is read again');
    assert.ok(importLoads() > before, 'the imports list is reloaded');
    await page.unmount();
  });

  it('a failed fetch is said plainly: nothing was changed, the last fetched prices are drafts until approved', async () => {
    const failed: MarketKindStatus = {
      ...good('2026-12-16', '2026-12-17T13:00:00Z'),
      lastOutcome: 'FAILED',
      lastAttemptAt: '2026-12-20T13:15:00Z',
      error: 'The Westmetall page refused the request (HTTP 403).',
    };
    const dom = routes({
      kind: 'LME',
      statuses: [good('2026-12-16', '2026-12-17T13:00:00Z'), failed],
      refresh: {
        body: {
          outcome: 'FAILED',
          message:
            'The Westmetall page refused the request (HTTP 403). Nothing was changed. The last prices fetched from Westmetall (LME official cash prices) are of 2026-12-16 (drafts until approved).',
        },
      },
    });
    restore = dom.restore;
    const page = await mount(<MarketMetalImportPanel />, '/internal/master-data?tab=metals');
    await page.waitFor(() => Boolean(q('market-price-LME-refresh')), 'the button');
    await page.click(q('market-price-LME-refresh')!);
    await page.waitFor(() => Boolean(q('market-price-LME-failure')), 'the failure line');
    assert.equal(
      q('market-price-LME-failure')!.textContent,
      'The last fetch (20 Dec 2026 15:15) failed: The Westmetall page refused the request (HTTP 403). Nothing was changed. The last prices fetched from Westmetall (LME official cash prices) are of 2026-12-16 (drafts until approved).'
    );
    assert.match(q('market-price-LME-outcome')!.textContent || '', /HTTP 403\)\. Nothing was changed\./);
    assert.match(q('market-price-LME-last-updated')!.textContent || '', /^Last fetched: prices of 2026-12-16/, 'the last fetched date is still shown');
    assert.doesNotMatch(q('market-price-LME')!.textContent || '', /in use/, 'never says fetched prices are in use');
    await page.unmount();
  });

  it('without the right to manage the prices the line shows and the button does not', async () => {
    const dom = routes({ kind: 'LME', statuses: [good('2026-12-16', '2026-12-17T13:00:00Z')], canRefresh: false });
    restore = dom.restore;
    const page = await mount(<MarketMetalImportPanel />, '/internal/master-data?tab=metals');
    await page.waitFor(() => Boolean(q('market-price-LME-last-updated')), 'the last-updated line');
    assert.equal(q('market-price-LME-refresh'), null);
    await page.unmount();
  });
});

describe('Refresh from market: Exchange Rates (Costing configuration)', { skip }, () => {
  it('the button fetches the CBE rates, shows the outcome and reloads the rates after a new draft', async () => {
    const fxGood: MarketKindStatus = { ...emptyKindStatus(), lastGood: { date: '2026-12-20', values: { USD: 49.6 }, fetchedAt: '2026-12-20T07:05:00Z' } };
    const dom = routes({
      kind: 'FX',
      statuses: [emptyKindStatus(), fxGood],
      refresh: { body: { outcome: 'CREATED', message: 'New draft rates of 2026-12-20 submitted for approval: USD 49.6000 (buy 49.5000). They are used once approved.' } },
    });
    restore = dom.restore;
    let reloads = 0;
    const page = await mount(
      <ExchangeRatesPanel
        token="tok"
        data={EMPTY}
        loading={false}
        refresh={async () => {
          reloads += 1;
        }}
        setError={() => undefined}
        onNavigate={() => undefined}
      />,
      '/internal/costing?tab=exchange_rates'
    );
    await page.waitFor(() => Boolean(q('market-price-FX-last-updated')), 'the last-updated line');
    assert.equal(q('market-price-FX-last-updated')!.textContent, 'Not fetched from Central Bank of Egypt yet.');
    assert.match(q('market-price-FX')!.textContent || '', /from 9:00 \(Cairo time\), every 30 minutes until the day's rates show, last try before 16:00/);
    assert.equal(q('market-price-FX-refresh')!.textContent, 'Refresh from market');
    await page.click(q('market-price-FX-refresh')!);
    await page.waitFor(() => Boolean(q('market-price-FX-outcome')), 'the outcome');
    assert.deepEqual(refreshCalls(dom.calls)[0].body, { kind: 'FX' });
    assert.match(q('market-price-FX-outcome')!.textContent || '', /^New draft rates of 2026-12-20 submitted for approval/);
    assert.equal(
      q('market-price-FX-last-updated')!.textContent,
      'Last fetched: rates of 2026-12-20 from Central Bank of Egypt, on 20 Dec 2026 09:05 (Cairo time) (drafts until approved).'
    );
    assert.equal(reloads, 1, 'the rates list is reloaded');
    await page.unmount();
  });

  it('nothing new: the outcome says so and the list is not reloaded', async () => {
    const dom = routes({ kind: 'FX', statuses: [emptyKindStatus()], refresh: { body: { outcome: 'UNCHANGED', message: 'No new draft: the rates of 2026-12-20 from the Central Bank of Egypt are already stored.' } } });
    restore = dom.restore;
    let reloads = 0;
    const page = await mount(
      <ExchangeRatesPanel token="tok" data={EMPTY} loading={false} refresh={async () => void (reloads += 1)} setError={() => undefined} onNavigate={() => undefined} />,
      '/internal/costing?tab=exchange_rates'
    );
    await page.waitFor(() => Boolean(q('market-price-FX-refresh')), 'the button');
    await page.click(q('market-price-FX-refresh')!);
    await page.waitFor(() => Boolean(q('market-price-FX-outcome')), 'the outcome');
    assert.match(q('market-price-FX-outcome')!.textContent || '', /^No new draft/);
    assert.equal(reloads, 0);
    await page.unmount();
  });

  it('prices a run found already stored are said to be already stored, not drafts', async () => {
    const stored: MarketKindStatus = {
      ...emptyKindStatus(),
      lastOutcome: 'UNCHANGED',
      lastGood: { date: '2026-12-20', values: { USD: 49.6 }, fetchedAt: '2026-12-20T07:05:00Z', alreadyStored: true },
    };
    const dom = routes({ kind: 'FX', statuses: [stored] });
    restore = dom.restore;
    const page = await mount(
      <ExchangeRatesPanel token="tok" data={EMPTY} loading={false} refresh={async () => undefined} setError={() => undefined} onNavigate={() => undefined} />,
      '/internal/costing?tab=exchange_rates'
    );
    await page.waitFor(() => Boolean(q('market-price-FX-last-updated')), 'the last-updated line');
    assert.equal(
      q('market-price-FX-last-updated')!.textContent,
      'Last fetched: rates of 2026-12-20 from Central Bank of Egypt, on 20 Dec 2026 09:05 (Cairo time) (already stored).'
    );
    await page.unmount();
  });
});
