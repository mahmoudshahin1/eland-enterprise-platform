/**
 * R13-9, pressed in a real DOM (jsdom): the manual cable search of a Technical Office quotation. Searching binds nothing; Bind needs a
 * length and is the only thing that adds a line; the request carries which cable and what was typed, never a percent; a reader has no
 * Bind. The server is a mocked fetch.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { TechQuoteCableSearch } from './TechQuoteCableSearch';

const engineer: TestUser = { id: 'e1', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE_ENGINEER'], permissions: { technicalOffice: true } };

const hit = (n: number, over: Record<string, unknown> = {}) => ({
  materialNumber: `1000${n}`, itemCode: `IC-${n}`, customerCode: `CC-${n}`, description: `Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2 no. ${n}`, params: { cores: 4, sizeMm2: 240 }, parameterScore: 100, textSimilarity: 62, ...over,
});

async function typeInto(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('TechQuoteCableSearch in the browser', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });

  const open = async (canEdit = true, bindFails = false) => {
    const bound: unknown[] = [];
    dom = installDom(engineer, (call: FetchCall) => {
      if (call.method === 'GET' && call.url.includes('/library/search')) {
        const page = Number(new URL(`http://x${call.url}`).searchParams.get('page') || 1);
        return { body: { total: 12, page, pageSize: 10, hits: page === 1 ? Array.from({ length: 10 }, (_, i) => hit(i + 1)) : [hit(11), hit(12)] } };
      }
      if (call.method === 'POST' && call.url.endsWith('/lines/bind-searched')) {
        return bindFails ? { status: 400, body: { error: 'Cable 10003 is not approved yet in the Cable Master, so it cannot be used on a quotation.', code: 'VALIDATION_FAILED' } } : { body: { inquiryId: 'q1', lines: [] } };
      }
      return undefined;
    });
    ui = await mount(<TechQuoteCableSearch token="tok" inquiryId="q1" canEdit={canEdit} onClose={() => undefined} onBound={(t, n) => bound.push([t, n])} />, '/internal/technical-office/quotations/q1');
    return { bound, calls: () => dom!.calls };
  };
  const input = (label: string) => ui!.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const search = async (q: string, extra: Record<string, string> = {}) => {
    await typeInto(input('Search text'), q);
    for (const [label, value] of Object.entries(extra)) await typeInto(input(label), value);
    await ui!.click(ui!.byTestId('cable-search-run'));
    await ui!.waitFor(() => ui!.all('[data-testid="cable-search-hit"]').length > 0, 'the results');
  };

  it('Search sends the text and the typed parameters to the library for this quotation, shows the figures, and adds nothing', async () => {
    const { calls } = await open();
    await search('10003', { Cores: '4', 'Size mm²': '240', Conductor: 'CU' });
    const sent = new URL(`http://x${calls().find((c) => c.url.includes('/library/search'))!.url}`).searchParams;
    assert.deepEqual([sent.get('q'), sent.get('cores'), sent.get('sizeMm2'), sent.get('conductor'), sent.get('inquiryId'), sent.get('forQuotationLine')], ['10003', '4', '240', 'CU', 'q1', 'true']);
    assert.equal(ui!.all('[data-testid="cable-search-hit"]').length, 10);
    assert.match(ui!.all('[data-testid="cable-search-hit"]')[0].textContent ?? '', /100%/);
    assert.match(ui!.text(), /12 cables, page 1 of 2/);
    assert.equal(calls().filter((c) => c.method === 'POST').length, 0, 'searching binds nothing');
  });

  it('the results are paged', async () => {
    await open();
    await search('x');
    await ui!.click(ui!.button('Next'));
    await ui!.waitFor(() => ui!.all('[data-testid="cable-search-hit"]').length === 2, 'page 2');
    assert.match(ui!.text(), /page 2 of 2/);
    assert.equal((ui!.button('Next') as HTMLButtonElement).disabled, true);
  });

  it('Bind needs a length; it sends which cable, the length and what was typed (no percent), and tells the page', async () => {
    const { calls, bound } = await open();
    await search('10003', { Cores: '4' });
    const bind = () => ui!.button(/Bind 10003/) as HTMLButtonElement;
    assert.equal(bind().disabled, true, 'no length yet');
    await typeInto(input('Length in metres for 10003'), '500');
    assert.equal(bind().disabled, false);
    await ui!.click(bind());
    const sent = calls().find((c) => c.url.endsWith('/lines/bind-searched'))!.body as Record<string, unknown>;
    assert.deepEqual(sent, { materialNumber: '10003', lengthMeters: 500, criteria: { q: '10003', cores: '4' } });
    assert.equal('matchPercent' in sent, false);
    assert.equal(bound.length, 1);
  });

  it('a cable the server refuses (not approved, inactive, another customer\'s) is reported and nothing is added', async () => {
    const { bound } = await open(true, true);
    await search('10003');
    await typeInto(input('Length in metres for 10003'), '500');
    await ui!.click(ui!.button(/Bind 10003/));
    assert.match(ui!.host.querySelector('[role="alert"]')?.textContent ?? '', /not approved yet/);
    assert.equal(bound.length, 0);
  });

  it('someone who does not hold the quotation can search but has no Bind', async () => {
    await open(false);
    await search('x');
    assert.equal(ui!.all('button').filter((b) => /^Bind /.test(b.getAttribute('aria-label') ?? '')).length, 0);
    assert.equal(ui!.all('input[aria-label^="Length in metres"]').length, 0);
  });
});
