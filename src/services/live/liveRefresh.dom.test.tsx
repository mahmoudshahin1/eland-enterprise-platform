/**
 * Live refresh in a real DOM (jsdom): the Costing box reloads when a change to a quotation arrives on the
 * stream, ignores changes it does not show, and does not reload while the user is typing in it (the reload
 * runs once they leave the field).
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../components/dashboard/domTestHarness';
import { DepartmentQuotationBox } from '../../components/quotation-flow/DepartmentQuotationBox';
import { liveStream } from './liveStreamClient';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_ENGINEER'], permissions: { costing: true } };
const LIST = '/api/quotation-flow/departments/costing/quotations';

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Live refresh on a page', { skip }, () => {
  let calls: FetchCall[] = [];

  const setup = async () => {
    const dom = installDom(costing, (call) => {
      if (call.url.split('?')[0] === LIST) return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
      if (call.url.startsWith('/api/quotation-flow/')) return { body: {} };
      return undefined;
    });
    restore = dom.restore;
    calls = dom.calls;
    const page = await mount(<DepartmentQuotationBox department="costing" selectedId={null} onSelect={() => undefined} />, '/internal/costing');
    await page.waitFor(() => calls.some((c) => c.url.split('?')[0] === LIST), 'the box to load');
    return page;
  };
  const listLoads = () => calls.filter((c) => c.url.split('?')[0] === LIST).length;
  const { act } = React as unknown as { act: (fn: () => Promise<void>) => Promise<void> };

  it('reloads when a quotation changes, once per burst, and ignores other topics', async () => {
    const page = await setup();
    const first = listLoads();
    await act(async () => {
      for (let i = 0; i < 3; i += 1) liveStream.emit({ type: 'change', change: { kind: 'line', topics: ['quotations', 'quotation:inq-9'] } });
      await wait(600);
    });
    await page.waitFor(() => listLoads() === first + 1, 'one reload');
    await act(async () => {
      liveStream.emit({ type: 'change', change: { kind: 'order', topics: ['orders'] } });
      await wait(600);
    });
    assert.equal(listLoads(), first + 1, 'an order change is not this box');
    await page.unmount();
  });

  it('does not reload while the user types in a field, and reloads when they leave it', async () => {
    const page = await setup();
    const first = listLoads();
    const search = page.all('input').find((i) => (i.getAttribute('placeholder') || '').startsWith('Number'));
    assert.ok(search, 'the search field');
    await act(async () => {
      search!.focus();
    });
    assert.equal(document.activeElement, search);
    await act(async () => {
      liveStream.emit({ type: 'change', change: { kind: 'status', topics: ['quotations', 'quotation:inq-9'] } });
      await wait(700);
    });
    assert.equal(listLoads(), first, 'no reload while typing');
    await act(async () => {
      search!.blur();
      await wait(50);
    });
    await page.waitFor(() => listLoads() === first + 1, 'the held reload after leaving the field');
    await page.unmount();
  });
});
