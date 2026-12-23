import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildSalesOrderDocument, DEFAULT_SALES_ORDER_DELIVERY_TERM } from './salesOrderDocument';
import { buildExcelSheetData } from '../utils/exportRowsToExcel';

const so = {
  salesOrderNumber: 'SO26-00001',
  status: 'CONFIRMED',
  orderFulfillmentMode: 'MTO',
  customerName: 'Eland Cables',
  customerReference: 'PO-77',
  currency: 'USD',
  paymentTerms: 'LC at sight',
  createdBy: 'sales.user',
  createdAt: new Date('2026-12-01T10:00:00Z'),
  lines: [
    { lineNumber: 2, itemDescription: 'Cable B', quantity: '1', unitPrice: '5', lineAmount: '5', materialNumber: '100002' },
    { lineNumber: 1, itemDescription: 'CU/XLPE 4x16 - 0.6/1 kV', quantity: '2.5', unitPrice: '10', discountPercent: '3', materialNumber: '100001', customerCableCode: 'EC-1' },
  ],
};

describe('buildSalesOrderDocument', () => {
  const doc = buildSalesOrderDocument(so, { printedBy: 'Printer', printedAt: new Date('2026-12-04T00:00:00Z') });
  const value = (list: Array<{ label: string; value: string }>, label: string) => list.find((f) => f.label === label)?.value;

  it('fills the header from the stored order and leaves unknown fields blank', () => {
    assert.equal(value(doc.header, 'SO # (Export)'), 'SO26-00001');
    assert.equal(value(doc.header, 'Create Date'), '01/12/2026');
    assert.equal(value(doc.header, 'Delivery Type'), 'Make to order');
    assert.equal(value(doc.header, 'WF Code'), '');
    assert.equal(value(doc.header, 'Printed by'), 'Printer');
    assert.equal(value(doc.customer, 'Cust. PO #'), 'PO-77');
    assert.equal(value(doc.customer, 'Delivery Term'), DEFAULT_SALES_ORDER_DELIVERY_TERM);
  });

  it('orders lines, splits the description and totals the value', () => {
    assert.equal(doc.lines[0].cableCode, 'EC-1');
    assert.equal(doc.lines[0].cableName, 'CU/XLPE 4x16');
    assert.equal(doc.lines[0].secondaryDescription, '0.6/1 kV');
    assert.equal(doc.lines[0].internalCode, '100001');
    assert.equal(doc.lines[0].deliveryBatches, 'Single Batch Delivery');
    assert.equal(value(doc.commercial, 'Total Value (USD)'), '30.00');
    assert.equal(value(doc.commercial, 'Special Discount %'), '3.00');
    assert.equal(value(doc.commercial, 'Payment Terms'), 'LC at sight');
    assert.deepEqual([...doc.signatures], ['Created by', 'PP Dept.', 'Sales Dept.', 'Finance Dept.']);
  });
});

describe('buildExcelSheetData', () => {
  it('puts English headers first and blanks for missing values', () => {
    const data = buildExcelSheetData([{ a: 'x', b: null }], [
      { header: 'Col A', value: (r) => r.a },
      { header: 'Col B', value: (r) => r.b },
    ]);
    assert.deepEqual(data, [['Col A', 'Col B'], ['x', '']]);
  });
});

describe('the revision on the Sales Order document', () => {
  const label = (revisionNo?: number) => buildSalesOrderDocument({ ...so, revisionNo }, { printedBy: 'Printer', printedAt: new Date('2026-12-04T00:00:00Z') }).header.find((f) => f.label === 'SO # (Export)')?.value;
  it('prints the revision the order is at: no label for the first order, Rev. 1 for the first revision, Rev. 2 for the next', () => {
    assert.equal(label(undefined), 'SO26-00001');
    assert.equal(label(1), 'SO26-00001');
    assert.equal(label(2), 'SO26-00001 (Rev. 1)');
    assert.equal(label(3), 'SO26-00001 (Rev. 2)');
  });
});
