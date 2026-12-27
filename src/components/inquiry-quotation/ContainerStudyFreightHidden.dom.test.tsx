/**
 * 3F question 8 on the whole inquiry screen, in a real DOM (jsdom) with a mocked server: an ordinary customer opens the container study and
 * reads no freight figure, in the planner or in the totals under it; the other customers' screen is as before.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { CommercialInquiryDetail } from './CommercialInquiryDetail';

const buyer: TestUser = { id: 'c1', fullName: 'Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {}, userType: 'customer' };

const inquiry = (over: Record<string, unknown>) => ({
  id: 'inq-1', inquiryNumber: 'INQ26-00902', customerId: 'c1', customerName: 'Company', inquiryDate: '2026-12-01', currency: 'USD', status: 'DRAFT', incoterms: 'CIF', versionNo: 1, isCurrent: true,
  commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', portalLifecycle: 'NOT_SUBMITTED', preferredContainerType: '40HQ', destinationPortCode: 'ROTTERDAM' },
  commercialProductsTotal: 12500, commercialValueState: 'CURRENT', quotations: [],
  lines: [{ id: 'l-1', lineNumber: 1, materialNumber: 'MAT-01', cableDescription: 'Cable', requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: 1000, commercialLineTotal: 12500 }],
  ...over,
});

const shipment = {
  inquiryId: 'inq-1', processCode: 'STANDARD_WORKFLOW', containerStudyOptional: false, shipmentCalculationRequired: true,
  groups: [{ shipmentGroupId: 'g', destination: 'ROTTERDAM', incoterm: 'CIF', containers: [{ containerType: '40HQ', quantity: 1, rate: null, total: null }], shipmentTotal: '3321', currency: 'USD', hasPersistedShipmentSnapshot: true, governedStatus: 'CONFIRMED', presentationLabel: 'CALCULATED', information: null, missingChargeCount: 0 }],
};

/** An issued offer that waits for the customer's answer: the "Offer ready" bar shows on every tab. */
const offer = { id: 'q-1', quotationNumber: 'QT26-1', versionNo: 1, status: 'ISSUED', issuedAt: '2026-12-02T00:00:00.000Z', validUntil: '2099-01-01T00:00:00.000Z', sellingPrice: 15821, currency: 'USD', lines: [{ id: 'ql-1', lineNumber: 1, itemDescription: 'Cable', plannedLengthM: 1000, sellingPrice: 12500 }] };
const quoted = { status: 'QUOTED', commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', workflowChannel: 'V2_CONFIGURATION', portalLifecycle: 'SUBMITTED', preferredContainerType: '40HQ', destinationPortCode: 'ROTTERDAM' } };

describe('Container study page of a customer: freight figures (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const open = async (over: Record<string, unknown>, tab: 'container_study' | 'lines') => {
    restore = installDom(buyer, (call: FetchCall) => {
      const path = call.url.split('?')[0];
      if (path === '/api/inquiries/inq-1' && call.method === 'GET') return { body: { inquiry: inquiry(over) } };
      if (path === '/api/v2/inquiries/inq-1/quotation') return { body: { quotation: offer } };
      return path.endsWith('/customer-container-study') ? { body: shipment } : undefined;
    }).restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="inq-1" initialTab={tab} onBack={() => undefined} portalMode="customer" />, '/');
    await ui.waitFor(() => /Total Drums/.test(ui.text()), 'the totals under the page');
    if (tab === 'container_study') await ui.waitFor(() => /ROTTERDAM · CIF/.test(ui.text()), 'the shipment status');
    const shown = ui.text();
    await ui.unmount();
    return shown;
  };

  it('an ordinary customer: the containers and the products value, no freight', async () => {
    const shown = await open({ freightHidden: true }, 'container_study');
    assert.match(shown, /Containers Needed:/);
    assert.match(shown, /Estimated Value/);
    assert.doesNotMatch(shown, /freight \/ unit|sea freight|products (\+|and) freight|total contract value|grand total|shipment total|3,?321/i);
  });

  it('a VIP customer: the freight per container, and under the page the freight and the grand total', async () => {
    const shown = await open({}, 'container_study');
    for (const words of [/Freight \/ Unit:/, /Estimated Sea Freight:/, /Sea Freight \(\w+\)/, /All Inclusive: Products \+ Freight/, /Total contract value/, /Shipment total 3321 USD/]) assert.match(shown, words);
  });

  it('with an offer to answer: its bar gives no grand total here (products + freight), and gives it on the other tabs and to a VIP customer', async () => {
    const shown = await open({ ...quoted, freightHidden: true }, 'container_study');
    assert.match(shown, /Offer ready/i);
    assert.doesNotMatch(shown, /grand total|15,?821/i);
    restore?.();
    assert.match(await open({ ...quoted, freightHidden: true }, 'lines'), /Offer ready.*Grand total\s*\d[\d,.]* USDValid until/is);
    restore?.();
    assert.match(await open(quoted, 'container_study'), /Offer ready.*Grand total\s*\d[\d,.]* USDValid until/is);
  });

  it('a VIP customer whose total holds an estimate: the shipment status does not report the freight as 0', async () => {
    const unconfirmed = {
      ...shipment,
      groups: [{ ...shipment.groups[0], shipmentTotal: '0', hasPersistedShipmentSnapshot: false, information: 'Calculation completed using available data. 1 charge value was not available and was treated as 0.', missingChargeCount: 1 }],
    };
    restore = installDom(buyer, (call: FetchCall) => {
      const path = call.url.split('?')[0];
      if (path === '/api/inquiries/inq-1' && call.method === 'GET') return { body: { inquiry: inquiry({}) } };
      return path.endsWith('/customer-container-study') ? { body: unconfirmed } : undefined;
    }).restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="inq-1" initialTab="container_study" onBack={() => undefined} portalMode="customer" />, '/');
    await ui.waitFor(() => /ROTTERDAM · CIF/.test(ui.text()), 'the shipment status');
    assert.doesNotMatch(ui.text(), /Shipment total 0|treated as 0/);
    assert.match(ui.text(), /sea freight shown on this page is an estimate/i);
    await ui.unmount();
  });

  it('the other tabs of an ordinary customer are not part of the decision', async () => {
    assert.match(await open({ freightHidden: true }, 'lines'), /Sea Freight \(\w+\)/);
  });
});
