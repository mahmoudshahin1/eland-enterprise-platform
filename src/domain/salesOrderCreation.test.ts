import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CREATE_SALES_ORDER_LABEL, salesOrderReadiness, salesOrderReleaseMetadata } from './salesOrderCreation';
import { isInquiryOrdered } from './inquiryOrderState';

const base = { quotationStatus: 'ACCEPTED', portalLifecycle: 'ACCEPTED', fulfillmentType: 'DIRECT_ORDER', inquiryMetadata: {} };

describe('Sales Order readiness', () => {
  it('an accepted direct-order quotation is ready', () => {
    assert.deepEqual(salesOrderReadiness(base), { ready: true });
    assert.equal(CREATE_SALES_ORDER_LABEL, 'Create Sales Order');
  });

  it('notAccepted_notReady: a submitted quotation the customer has not approved', () => {
    const result = salesOrderReadiness({ ...base, quotationStatus: 'SUBMITTED', portalLifecycle: 'NOT_SUBMITTED' });
    assert.equal(result.ready, false);
    assert.equal(result.ready === false && result.reason, 'NOT_ACCEPTED_BY_CUSTOMER');
  });

  it('no quotation yet', () => {
    const result = salesOrderReadiness({ ...base, quotationStatus: null });
    assert.equal(result.ready === false && result.reason, 'NO_QUOTATION');
  });

  it('activeOrder_alreadyOrdered: released metadata blocks a second order', () => {
    const result = salesOrderReadiness({ ...base, inquiryMetadata: { releasedSalesOrderId: 'so-1' } });
    assert.equal(result.ready === false && result.reason, 'ALREADY_ORDERED');
  });

  it('a Sales Agreement path is not created as a Sales Order', () => {
    const result = salesOrderReadiness({ ...base, fulfillmentType: 'SALES_AGREEMENT' });
    assert.equal(result.ready === false && result.reason, 'WRONG_FULFILLMENT_PATH');
  });

  it('release metadata is exactly what the customer "Order" step reads', () => {
    const meta = salesOrderReleaseMetadata({ salesOrderId: 'so-1', salesOrderNumber: 'SO26-00001', releasedAt: '2026-11-25T10:00:00Z', releasedBy: 'Eng. Mohamed' });
    assert.equal(meta.salesOrderNumber, 'SO26-00001');
    assert.equal(isInquiryOrdered(meta), true);
    assert.equal(meta.productionStatus, 'RELEASED_TO_PRODUCTION');
  });
});
