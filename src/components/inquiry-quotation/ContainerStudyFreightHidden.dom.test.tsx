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

describe('Container study page of a customer: freight figures (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const open = async (over: Record<string, unknown>, tab: 'container_study' | 'lines') => {
    restore = installDom(buyer, (call: FetchCall) => (call.url.split('?')[0] === '/api/inquiries/inq-1' && call.method === 'GET' ? { body: { inquiry: inquiry(over) } } : undefined)).restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="inq-1" initialTab={tab} onBack={() => undefined} portalMode="customer" />, '/');
    await ui.waitFor(() => /Total Drums/.test(ui.text()), 'the totals under the page');
    const shown = ui.text();
    await ui.unmount();
    return shown;
  };

  it('an ordinary customer: the containers and the products value, no freight', async () => {
    const shown = await open({ freightHidden: true }, 'container_study');
    assert.match(shown, /Containers Needed:/);
    assert.match(shown, /Estimated Value/);
    assert.doesNotMatch(shown, /freight \/ unit|sea freight|products \+ freight/i);
  });

  it('a VIP customer: the freight per container, and under the page the freight and the grand total', async () => {
    const shown = await open({}, 'container_study');
    for (const words of [/Freight \/ Unit:/, /Estimated Sea Freight:/, /Sea Freight \(\w+\)/, /All Inclusive: Products \+ Freight/]) assert.match(shown, words);
  });

  it('the other tabs of an ordinary customer are not part of the decision', async () => {
    assert.match(await open({ freightHidden: true }, 'lines'), /Sea Freight \(\w+\)/);
  });
});
