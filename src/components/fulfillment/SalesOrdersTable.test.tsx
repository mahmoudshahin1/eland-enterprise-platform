import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SalesOrdersTable } from './CommercialFulfillmentWorkspace';
import type { EpcSalesOrderDto } from '../../services/commercialFulfillmentApiService';

const order = (over: Partial<EpcSalesOrderDto>): EpcSalesOrderDto => ({
  id: 'o1', salesOrderNumber: 'SO26-00001', status: 'CONFIRMED', orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', customerId: 'c', customerName: 'Customer A', integrationStatus: 'NOT_IMPLEMENTED', ...over,
});
const cells = (o: EpcSalesOrderDto) =>
  [...renderToStaticMarkup(<SalesOrdersTable orders={[o]} onOpen={() => undefined} />).matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

describe('My Orders list', () => {
  it('shows the date, the quotation, the customer PO, the cables and the total of the order', () => {
    const row = cells(order({ createdAt: '2026-12-24T12:00:00.000Z', currency: 'EGP', grandTotal: '6413614.71', customerReference: 'PO-778', commercialOffer: { inquiryId: 'i', quotationNumber: 'QUO26-00001', versionNo: 2 }, lines: [{ id: 'l', lineNumber: 1, itemDescription: 'x', quantity: 1 }] }));
    assert.deepEqual(row, ['SO26-00001', '24 Dec 2026', 'Customer A', 'QUO26-00001 V2', 'PO-778', '1', 'Confirmed', '6,413,614.71 EGP']);
  });
  it('an order with no quotation or total says so with a dash', () => {
    assert.deepEqual(cells(order({})).slice(3), ['—', '—', '0', 'Confirmed', '—']);
  });
});
