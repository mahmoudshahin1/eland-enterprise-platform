import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { DEFAULT_QUEUE_VIEW, QueueViewToggle, useQueueView } from './QueueViewToggle';

const Probe: React.FC = () => {
  const [view, setView] = useQueueView();
  return <QueueViewToggle value={view} onChange={setView} label="Probe view" />;
};

describe('item 11: list-or-card screens open on the list', () => {
  it('opens on the table even when an old stored choice says cards', () => {
    const store = new Map<string, string>([['eland.to.queueView', 'cards']]);
    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = 'window' in g;
    g.window = { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } };
    try {
      const html = renderToString(<Probe />);
      assert.equal(DEFAULT_QUEUE_VIEW, 'table');
      assert.match(html, /aria-pressed="true"[^>]*>.*Table/s);
      assert.doesNotMatch(html, /aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Cards/s);
    } finally {
      if (!hadWindow) delete g.window;
    }
  });

  it('stores no view choice: no localStorage, no URL parameter', () => {
    for (const file of [
      'src/components/technical-office/QueueViewToggle.tsx',
      'src/components/customer/CustomerInquiryList.tsx',
      'src/components/customer/CustomerCableRequestsPage.tsx',
      'src/components/customer/CustomerProductsPage.tsx',
    ]) {
      const source = readFileSync(file, 'utf8');
      assert.doesNotMatch(source, /localStorage[^\n]*(view|View)/, file);
      assert.doesNotMatch(source, /searchParams\.get\('view'\)/, file);
    }
  });

  it('every list-or-card screen uses the one shared toggle', () => {
    for (const file of [
      'src/components/customer/CustomerInquiryList.tsx',
      'src/components/customer/CustomerCableRequestsPage.tsx',
      'src/components/customer/CustomerProductsPage.tsx',
      'src/components/sales/SalesWorkbench.tsx',
      'src/components/custom-cable/CustomCableQueue.tsx',
    ]) {
      assert.match(readFileSync(file, 'utf8'), /useQueueView\(\)/, file);
    }
  });
});
