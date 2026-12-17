import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { approveSalesOrderDocument, saveSalesOrderFormDetails, type DocumentOrder, type SalesOrderDocumentDeps } from './salesOrderDocumentService';
import { normalizeSalesOrderFormDetails, SalesOrderFormValidationError } from '../domain/salesOrderFormDetails';
import { buildSalesOrderDocument } from '../domain/salesOrderDocument';
import { planWorkflowNotification } from '../domain/workflowNotificationPlan';
import { projectSalesOrderForActor } from './commercialProjection';
import type { RequestActor } from './auth';

const sales = { id: 'u1', name: 'Sales User', userType: 'internal' } as unknown as RequestActor;
const customer = { id: 'c1', name: 'Buyer', userType: 'customer' } as unknown as RequestActor;

function world(initial: Partial<DocumentOrder> = {}) {
  const order: DocumentOrder = {
    id: 'so1',
    salesOrderNumber: 'SO26-00001',
    status: 'CONFIRMED',
    customerName: 'Eland Cables',
    customerMasterId: 'cm1',
    inquiryId: 'inq1',
    currency: 'USD',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    lines: [{ lineNumber: 1, itemDescription: 'Cable', quantity: '2', unitPrice: '10', lineAmount: '20' }],
    ...initial,
  };
  const calls = { notify: [] as Array<{ event: string; ctx: Record<string, unknown> }>, approvals: 0 };
  const deps: SalesOrderDocumentDeps = {
    assertCanEdit: (actor) => {
      if ((actor as { userType?: string }).userType === 'customer') throw new Error('forbidden');
    },
    load: async () => ({ ...order }),
    saveForm: async (_id, form) => {
      order.formDetails = form;
      return { ...order };
    },
    markApproved: async (_id, by, at) => {
      if (order.documentApprovedAt) return null;
      calls.approvals += 1;
      order.documentApprovedAt = at;
      order.documentApprovedBy = by;
      return { ...order };
    },
    inquiryNumber: async () => 'INQ-26-0001',
    renderPdf: async () => Buffer.from('%PDF-test'),
    notify: async (event, ctx) => {
      calls.notify.push({ event, ctx: ctx as Record<string, unknown> });
    },
    audit: async () => {},
    now: () => new Date('2026-12-04T10:00:00Z'),
  };
  return { order, deps, calls };
}

describe('Sales Order form details', () => {
  it('keeps known fields, drops blanks and normalizes numbers', () => {
    const form = normalizeSalesOrderFormDetails({ wfCode: ' WF-9 ', bank: '', salesTaxPercent: '14.0', unknown: 'x' });
    assert.deepEqual(form, { wfCode: 'WF-9', salesTaxPercent: '14' });
  });

  it('rejects an out-of-range percentage and a bad date', () => {
    assert.throws(
      () => normalizeSalesOrderFormDetails({ advancePaymentPercent: '130', startDeliveryDate: '12/01/2026' }),
      (err: unknown) => err instanceof SalesOrderFormValidationError && err.problems.length === 2
    );
  });

  it('prints the entered fields, and only system fields on the preliminary customer copy', () => {
    const input = {
      salesOrderNumber: 'SO26-00001',
      status: 'CONFIRMED',
      customerName: 'X',
      createdAt: new Date(),
      formDetails: { lgNumber: 'LG-77', advancePaymentPercent: '30' },
      lines: [],
    };
    const full = buildSalesOrderDocument(input, { printedBy: 'p', printedAt: new Date() });
    assert.equal(full.commercial.find((f) => f.label === 'LG #')?.value, 'LG-77');
    assert.equal(full.commercial.find((f) => f.label === 'Advance Payment %')?.value, '30.00');
    assert.equal(full.stage, 'PRELIMINARY');
    const preliminary = buildSalesOrderDocument(input, { printedBy: 'p', printedAt: new Date(), includeFormDetails: false });
    assert.equal(preliminary.commercial.find((f) => f.label === 'LG #')?.value, '');
  });

  it('hides the form fields from the customer until the document is approved', () => {
    const draft = projectSalesOrderForActor({ formDetails: { bank: 'NBE' }, documentApprovedBy: 'S', lines: [] } as Record<string, unknown>, customer);
    assert.equal('formDetails' in draft, false);
    assert.equal('documentApprovedBy' in draft, false);
    const approved = projectSalesOrderForActor({ formDetails: { bank: 'NBE' }, documentApprovedAt: new Date(), lines: [] } as Record<string, unknown>, customer);
    assert.deepEqual(approved.formDetails, { bank: 'NBE' });
  });
});

describe('Sales Order document service', () => {
  it('saves the form for Sales and refuses a customer', async () => {
    const { deps, order } = world();
    await saveSalesOrderFormDetails(sales, 'so1', { nsoNumber: 'NSO-1' }, deps);
    assert.deepEqual(order.formDetails, { nsoNumber: 'NSO-1' });
    await assert.rejects(() => saveSalesOrderFormDetails(customer, 'so1', {}, deps), /forbidden/);
  });

  it('approves once and e-mails the customer the PDF', async () => {
    const { deps, calls } = world();
    const result = await approveSalesOrderDocument(sales, 'so1', deps);
    assert.equal(result.warnings.length, 0);
    assert.equal(calls.approvals, 1);
    assert.equal(calls.notify[0].event, 'SALES_ORDER_DOCUMENT_APPROVED');
    const attachments = calls.notify[0].ctx.emailAttachments as Array<{ filename: string; contentBase64: string }>;
    assert.equal(attachments[0].filename, 'SO26-00001.pdf');
    assert.equal(Buffer.from(attachments[0].contentBase64, 'base64').toString(), '%PDF-test');
    await assert.rejects(() => approveSalesOrderDocument(sales, 'so1', deps), /already approved/);
    await assert.rejects(() => saveSalesOrderFormDetails(sales, 'so1', { bank: 'x' }, deps), /already approved/);
  });

  it('refuses to approve a draft order, and a failed e-mail never undoes the approval', async () => {
    const draft = world({ status: 'DRAFT' });
    await assert.rejects(() => approveSalesOrderDocument(sales, 'so1', draft.deps), /before approving/);
    const failing = world();
    failing.deps.notify = async () => {
      throw new Error('smtp down');
    };
    const result = await approveSalesOrderDocument(sales, 'so1', failing.deps);
    assert.ok(failing.order.documentApprovedAt);
    assert.match(result.warnings[0], /smtp down/);
  });

  it('plans a customer notice that links to the portal Sales Orders', () => {
    const plan = planWorkflowNotification('SALES_ORDER_DOCUMENT_APPROVED', { salesOrderNumber: 'SO26-00001', inquiryNumber: 'INQ-1', customerMasterId: 'cm1' });
    assert.equal(plan.audience.kind, 'customer');
    assert.equal(plan.link, '/customer/sales-orders');
    assert.match(plan.emailBody, /attached/);
  });

  it('with the order id the customer notice opens that order (feedback item 5)', () => {
    const plan = planWorkflowNotification('SALES_ORDER_DOCUMENT_APPROVED', { salesOrderNumber: 'SO26-00001', salesOrderId: 'so_1', inquiryId: 'inq_1', customerMasterId: 'cm1' });
    assert.equal(plan.link, '/customer/sales-orders?order=so_1');
    assert.equal(plan.entityType, 'EpcSalesOrder');
    assert.equal(plan.entityId, 'so_1');
  });
});
