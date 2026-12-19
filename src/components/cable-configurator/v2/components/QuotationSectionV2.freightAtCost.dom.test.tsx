/**
 * The Sales offer says why a line's price is higher: "Incl. freight at cost: X" under each line whose price carries
 * the costed freight at cost (the staff quotation read sends freightAtCost per line). Pressed in jsdom with a mocked
 * server.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../../dashboard/domTestHarness';
import { QuotationSectionV2 } from './QuotationSectionV2';
import { freightAtCostLabel } from './quotationSectionSteps';

const salesRep: TestUser = { id: 's1', fullName: 'Sam Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];

const priced = {
  id: 'q1',
  quotationNumber: 'QUO26-00002',
  versionNo: 1,
  status: 'DRAFT',
  currency: 'USD',
  commercialPricingStatus: 'PRICING_CALCULATED',
  technicalOfferStatus: 'NOT_READY',
  commercialOfferStatus: 'NOT_READY',
  sellingPrice: '20500',
  lines: [
    { id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: '12500', freightAtCost: '1830.25' },
    { id: 'l2', lineNumber: 2, itemDescription: 'AL/XLPE 4x240', sellingPrice: '8000', freightAtCost: null },
  ],
};

const server = (call: FetchCall) => {
  const p = pathOf(call.url);
  if (p === '/api/v2/inquiries/inq1/quotation' && call.method === 'GET') return { body: { quotation: priced } };
  if (p === '/api/v2/inquiries/inq1/quotation/readiness')
    return { body: { ready: true, stage: 'APPROVE', blockingReasons: [], warnings: [], decision5Status: 'SIGNED' } };
  return undefined;
};

describe('freight at cost label (pure)', () => {
  it('names the freight in the offer currency, and nothing when the price carries none', () => {
    assert.equal(freightAtCostLabel('1830.25', 'USD'), `Incl. freight at cost: ${(1830.25).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`);
    assert.equal(freightAtCostLabel(null, 'USD'), null);
    assert.equal(freightAtCostLabel(0, 'USD'), null);
    assert.equal(freightAtCostLabel(undefined, 'EUR'), null);
  });
});

describe('Sales offer: freight at cost per line', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('shows "Incl. freight at cost" under the line that carries it, and not under the other', async () => {
    const dom = installDom(salesRep, server);
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-totals"]')), 'the totals');
    assert.match(ui.byTestId('v2-quotation-line-freight-1').textContent || '', /^Incl\. freight at cost: 1,830\.25 USD$/);
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-line-freight-2"]'), null, 'no freight in line 2');
    // The line price stays the price with the freight in it.
    assert.match(ui.byTestId('v2-quotation-totals').textContent || '', /12,500\.00 USD/);
    await ui.unmount();
  });
});
