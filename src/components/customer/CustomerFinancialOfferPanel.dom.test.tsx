/**
 * Eland (VIP) customer offer, in a real DOM (jsdom): a shipment whose freight is inside the cable prices is listed
 * with "Included in cable prices" in place of an amount, so the shipping rows add up to the shipping total.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { CustomerFinancialOfferPanel } from './CustomerFinancialOfferPanel';
import {
  CUSTOMER_FREIGHT_IN_CABLE_PRICES,
  projectCustomerFinancialOffer,
  type CustomerOfferSource,
} from '../../domain/financialOfferCustomerProjection';

const customer: TestUser = { id: 'c1', fullName: 'Eland Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {} };

const source = (freightInProductPrices: boolean): CustomerOfferSource => ({
  id: 'off1',
  inquiryId: 'inq1',
  versionNo: 1,
  currencyCode: 'USD',
  productsTotal: '12500',
  shipmentTotal: freightInProductPrices ? '0' : '2800',
  inquiryTotal: freightInProductPrices ? '12500' : '15300',
  warnings: [],
  productLines: [{ inquiryLineId: 'L1', description: 'Cable 4x95', lengthMeters: '1000', quantity: '1', unitPrice: '12500', lineTotal: '12500' }],
  shipmentLines: [
    {
      destinationPortCode: 'GBDON',
      incotermCode: 'CIF',
      groupTotal: '2800',
      shipmentCostSnapshotId: 'scs1',
      freightInProductPrices,
      typeLines: [{ containerTypeCode: '40HQ', containerQuantity: 1, rateAmount: '2800', lineTotal: '2800' }],
    },
  ],
});

describe('customer offer projection: freight inside the cable prices', () => {
  it('lists the costed shipment without an amount, so the rows add up to the shipping total', () => {
    const offer = projectCustomerFinancialOffer(source(true));
    assert.deepEqual(offer.shipping, [
      { destination: 'GBDON', incoterm: 'CIF', containerType: '40HQ', quantity: 1, rate: '', total: CUSTOMER_FREIGHT_IN_CABLE_PRICES, includedInCablePrices: true },
    ]);
    assert.equal(offer.shippingTotal, '0');
    const amounts = offer.shipping.filter((row) => !row.includedInCablePrices).reduce((sum, row) => sum + Number(row.total), 0);
    assert.equal(amounts, Number(offer.shippingTotal));
  });

  it('a shipment not costed into the prices keeps its amounts, as before', () => {
    const offer = projectCustomerFinancialOffer(source(false));
    assert.deepEqual(offer.shipping, [{ destination: 'GBDON', incoterm: 'CIF', containerType: '40HQ', quantity: 1, rate: '2800', total: '2800' }]);
  });
});

describe('customer offer panel (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('shows "Included in cable prices" in place of the rate and total of a costed shipment', async () => {
    const dom = installDom(customer, () => undefined);
    restore = dom.restore;
    const ui = await mount(<CustomerFinancialOfferPanel offer={projectCustomerFinancialOffer(source(true))} />, '/');
    const rows = Array.from(ui.host.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim()));
    assert.deepEqual(rows[1], ['GBDON', 'CIF', '40HQ', '1', '—', 'Included in cable prices']);
    assert.match(ui.host.textContent || '', /Shipping total0\.00 USD/);
    assert.match(ui.host.textContent || '', /Inquiry total12,500\.00 USD/);
    await ui.unmount();
  });

  it('a shipment not costed into the prices shows its rate and total as before', async () => {
    const dom = installDom(customer, () => undefined);
    restore = dom.restore;
    const ui = await mount(<CustomerFinancialOfferPanel offer={projectCustomerFinancialOffer(source(false))} />, '/');
    const rows = Array.from(ui.host.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim()));
    assert.deepEqual(rows[1], ['GBDON', 'CIF', '40HQ', '1', '2,800.00 USD', '2,800.00 USD']);
    await ui.unmount();
  });
});
