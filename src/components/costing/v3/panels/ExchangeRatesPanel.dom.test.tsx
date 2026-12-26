/** A typed exchange rate is a draft: it is sent for approval from its own row, and only a draft offers it. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, skip, type FetchCall, type TestUser } from '../../../dashboard/domTestHarness';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_USER'], permissions: { costingPricing: true } };
let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
});

const RATES = [
  { id: 'r-draft', fromCurrency: 'USD', toCurrency: 'LE', rate: 50, workflowStatus: 'DRAFT' },
  { id: 'r-done', fromCurrency: 'EUR', toCurrency: 'LE', rate: 55, workflowStatus: 'APPROVED' },
];

async function mount(answer: (call: FetchCall) => { status?: number; body: unknown } | undefined) {
  const dom = installDom(costing, answer);
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { ExchangeRatesPanel } = await import('./ExchangeRatesPanel');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const seen = { refreshed: 0, error: null as string | null };
  cleanup = async () => {
    await act(async () => root.unmount());
    dom.restore();
  };
  const data = { currencies: [{ code: 'LE', isBaseCurrency: true }, { code: 'USD' }, { code: 'EUR' }], exchangeRates: RATES } as never;
  await act(async () =>
    root.render(<ExchangeRatesPanel token="t" data={data} loading={false} refresh={async () => { seen.refreshed += 1; }} setError={(m) => { seen.error = m; }} onNavigate={() => undefined} />)
  );
  const row = (currency: string) => Array.from(host.querySelectorAll('tbody tr')).find((tr) => tr.textContent!.includes(currency))!;
  const button = (currency: string, name: string) => Array.from(row(currency).querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
  const press = async (currency: string, name: string) => {
    await act(async () => button(currency, name)!.click());
    for (let i = 0; i < 4; i += 1) await act(async () => new Promise((r) => setTimeout(r, 5)));
  };
  return { dom, seen, button, press };
}

describe('Exchange Rates: send a typed rate for approval', { skip }, () => {
  it('calls the submit route for the row and reads the list again', async () => {
    const page = await mount((call) => (call.url.endsWith('/submit') ? { body: { exchangeRate: { id: 'r-draft' } } } : undefined));
    await page.press('USD', 'Actions');
    await page.press('USD', 'Submit for approval');
    assert.deepEqual(page.dom.calls.filter((c) => c.method === 'POST').map((c) => c.url), ['/api/admin/costing/exchange-rates/r-draft/submit']);
    assert.deepEqual([page.seen.refreshed, page.seen.error], [1, null]);
  });

  it('is not offered on an approved rate, and a refusal is said', async () => {
    const page = await mount((call) => (call.url.endsWith('/submit') ? { status: 403, body: { error: 'Your role is not authorized to manage exchange rates.' } } : undefined));
    await page.press('EUR', 'Actions');
    assert.ok(page.button('EUR', 'Edit'));
    assert.equal(page.button('EUR', 'Submit for approval'), undefined);
    await page.press('USD', 'Actions');
    await page.press('USD', 'Submit for approval');
    assert.equal(page.seen.error, 'Your role is not authorized to manage exchange rates.');
  });
});
