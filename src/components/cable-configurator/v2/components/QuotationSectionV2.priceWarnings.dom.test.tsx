/**
 * Owner decision 24 Dec, in a real DOM (jsdom): Sales reads the missing-data warning of a VIP quotation on the panel
 * where it prices, approves and issues it, open and in words, and no alarm approval is asked. A Sales quotation keeps
 * its alarm list, which now names the currency whose rate is missing.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../../dashboard/domTestHarness';
import { QuotationSectionV2 } from './QuotationSectionV2';

const salesManager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];

const WORDS = [
  'No approved pricing rule: this price is the cost, with no margin.',
  'No exchange rate for EUR: amounts were converted at 1. Check before using this price.',
];

const quotation = (over: Record<string, unknown>) => ({
  id: 'q1',
  quotationNumber: 'QUO26-00002',
  versionNo: 1,
  status: 'DRAFT',
  currency: 'EUR',
  commercialPricingStatus: 'PRICING_APPROVED',
  technicalOfferStatus: 'READY',
  commercialOfferStatus: 'READY',
  quotationApprovedAt: '2026-12-24T08:00:00Z',
  sellingPrice: '100',
  lines: [{ id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: '100' }],
  ...over,
});

const server = (answer: Record<string, unknown>) => (call: FetchCall) => {
  const p = pathOf(call.url);
  if (p === '/api/v2/inquiries/inq1/quotation' && call.method === 'GET') return { body: answer };
  if (p === '/api/v2/inquiries/inq1/quotation/readiness') return { body: { ready: true, stage: 'ISSUE', blockingReasons: [], warnings: [], decision5Status: 'SIGNED' } };
  return undefined;
};

const noAlarms = { applies: false, hardBlockedLines: [], approvalRequiredLines: [], approved: true };

describe('V2 quotation panel: price worked out with missing data', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('a VIP quotation: the warning is open above Issue, says Warning in words, and asks no reason', async () => {
    const dom = installDom(salesManager, server({ quotation: quotation({ priceWarnings: WORDS }), pricingApproval: { applies: false }, pricingAlarm: noAlarms }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="price-missing-data-warning"]')), 'the warning');
    const box = ui.byTestId('price-missing-data-warning');
    assert.equal(box.getAttribute('role'), 'alert');
    assert.match(box.textContent || '', /^Warning/);
    assert.deepEqual(Array.from(box.querySelectorAll('li')).map((li) => li.textContent), WORDS);
    assert.ok(box.querySelector('svg'), 'an icon with the words, not colour alone');
    assert.equal(box.closest('details, [hidden], [aria-hidden="true"], [inert]'), null, 'open: nothing to press to read it');
    const issue = ui.byTestId('v2-quotation-issue') as HTMLButtonElement;
    assert.equal(issue.disabled, false, 'the warning blocks nothing');
    assert.ok(box.compareDocumentPosition(issue) & Node.DOCUMENT_POSITION_FOLLOWING, 'read before the button');
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-alarm-reason"]'), null);
    await ui.unmount();
  });

  it('a VIP quotation with nothing missing shows no warning', async () => {
    const dom = installDom(salesManager, server({ quotation: quotation({}), pricingApproval: { applies: false }, pricingAlarm: noAlarms }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-status"]')), 'the quotation');
    assert.equal(ui.host.querySelector('[data-testid="price-missing-data-warning"]'), null);
    await ui.unmount();
  });

  it('a Sales quotation keeps its alarm list, naming the currency without a rate', async () => {
    const dom = installDom(
      salesManager,
      server({
        quotation: quotation({ commercialPricingStatus: 'PRICING_CALCULATED', quotationApprovedAt: null }),
        pricingApproval: { applies: true, canApprove: true, refusedReason: null },
        pricingAlarm: { applies: true, hardBlockedLines: [], approvalRequiredLines: [{ lineNumber: 1, codes: ['QUOTE_FX_NOT_CONFIGURED'] }], approved: false },
      })
    );
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-pricing-alarms"]')), 'the alarm list');
    assert.match(ui.byTestId('v2-quotation-pricing-alarms').textContent || '', /Line 1: No exchange rate for EUR: amounts were converted at 1\./);
    assert.ok(ui.byTestId('v2-quotation-alarm-reason'), 'approved with a reason, as the other pricing alarms');
    assert.equal(ui.host.querySelector('[data-testid="price-missing-data-warning"]'), null);
    await ui.unmount();
  });
});
