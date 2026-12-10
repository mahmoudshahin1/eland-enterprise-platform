import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  customerTabFromFilter,
  salesOrderMatchesSearch,
  stripOrderForCustomerDisplay,
  toApiLifecycle,
} from './salesOrdersViewModel';

describe('salesOrdersViewModel', () => {
  it('maps API statuses onto customer DRAFT / CONFIRMED lifecycle', () => {
    assert.equal(toApiLifecycle('DRAFT'), 'DRAFT');
    assert.equal(toApiLifecycle('CONFIRMED'), 'CONFIRMED');
    assert.equal(toApiLifecycle('CANCELLED'), 'CANCELLED');
    assert.equal(toApiLifecycle('weird'), 'OTHER');
  });

  it('opens the Confirmed tab from Open / Delivered KPI hints', () => {
    assert.equal(customerTabFromFilter('Open'), 'CONFIRMED');
    assert.equal(customerTabFromFilter('Delivered'), 'CONFIRMED');
    assert.equal(customerTabFromFilter('All'), 'ALL');
    assert.equal(customerTabFromFilter(undefined), 'ALL');
  });

  it('strips costing, margin and integration fields from a customer order view', () => {
    const stripped = stripOrderForCustomerDisplay({
      id: 'so-1',
      salesOrderNumber: 'SO26-00029',
      status: 'CONFIRMED',
      customerName: 'DEMO',
      currency: 'USD',
      grandTotal: 10,
      integrationStatus: 'NOT_SENT',
      commitmentId: 'c-1',
      costingRunId: 'run',
      margin: 9,
      d365SalesOrderId: 'x',
      lines: [
        {
          lineNumber: 1,
          materialNumber: '10009541',
          quantity: 1,
          unitPrice: 10,
          lineAmount: 10,
          costingRunId: 'hidden',
          marginPercent: 40,
        },
      ],
    });
    assert.equal(stripped.salesOrderNumber, 'SO26-00029');
    assert.equal('integrationStatus' in stripped, false);
    assert.equal('commitmentId' in stripped, false);
    assert.equal('costingRunId' in stripped, false);
    assert.equal('margin' in stripped, false);
    const line = (stripped.lines as Array<Record<string, unknown>>)[0];
    assert.equal(line.materialNumber, '10009541');
    assert.equal('costingRunId' in line, false);
    assert.equal('marginPercent' in line, false);
  });

  it('searches by SO number, order/delivery date (ISO or day-first) and customer', () => {
    const order = {
      soNumber: 'SO-2026-00042',
      orderDate: '2026-12-03',
      deliveryDate: '2027-01-15',
      customerName: 'Delta Contracting',
      customerCode: 'C-1009',
      projectName: 'Ain Sokhna Substation',
    };
    for (const q of ['00042', 'so-2026', '2026-12-03', '2026-12', '03/12/2026', '12/2026', '15/01/2027', 'delta', 'C-1009', 'sokhna']) {
      assert.equal(salesOrderMatchesSearch(order, q), true, q);
    }
    for (const q of ['2026-11', '04/12/2026', 'acme']) {
      assert.equal(salesOrderMatchesSearch(order, q), false, q);
    }
  });
});