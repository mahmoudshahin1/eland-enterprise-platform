import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CustomerHomeHero } from './CustomerHomeHero';
import { CustomerHomeKpis } from './CustomerHomeKpis';

const noop = () => undefined;

describe('Customer Home header and KPI strip', () => {
  it('greets the customer and carries the primary New Inquiry action', () => {
    const html = renderToStaticMarkup(<CustomerHomeHero firstName="David" onNewInquiry={noop} />);
    assert.match(html, /Welcome back, David!/);
    assert.match(html, /New Inquiry/);
    assert.doesNotMatch(html, /disabled=""/);
  });

  it('disables the action and says Creating while an inquiry is being created', () => {
    const html = renderToStaticMarkup(<CustomerHomeHero firstName="David" onNewInquiry={noop} creatingInquiry />);
    assert.match(html, /Creating/);
    assert.match(html, /disabled=""/);
  });

  it('shows the create error inside the header', () => {
    const html = renderToStaticMarkup(<CustomerHomeHero firstName="" onNewInquiry={noop} error="Unable to create inquiry" />);
    assert.match(html, /role="alert"/);
    assert.match(html, /Unable to create inquiry/);
  });

  it('renders four compact KPI tiles including open and delivered orders', () => {
    const html = renderToStaticMarkup(
      <CustomerHomeKpis values={{ totalInquiries: 26, quotations: 2, openOrders: 3, deliveredOrders: 1 }} onNavigateTab={noop} />
    );
    for (const label of ['Total Inquiries', 'Quotations', 'Open Orders', 'Delivered Orders']) assert.match(html, new RegExp(label));
    assert.match(html, />26</);
  });

  it('keeps decorative gradients, spin animation and glass blur out of the Home components', () => {
    for (const file of ['CustomerHomeHero', 'CustomerHomeKpis', 'CustomerHomeProductCategories']) {
      const src = readFileSync(join(process.cwd(), 'src', 'components', 'customer', `${file}.tsx`), 'utf8');
      assert.doesNotMatch(src, /animate-\[spin|backdrop-blur|bg-gradient-to-(r|br)/);
    }
  });
});
