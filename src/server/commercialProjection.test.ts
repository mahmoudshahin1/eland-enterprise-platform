import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RequestActor } from './auth';
import {
  projectActivityEventForActor,
  projectAgreementReleaseForActor,
  projectApprovedCustomCableForActor,
  projectCommitmentForActor,
  projectInquiryForActor,
  projectLineCalculationForActor,
  projectQuotationForActor,
  projectSalesAgreementForActor,
  projectSalesOrderForActor,
  withoutInternalJsonKeys,
} from './commercialProjection';
import { projectCalculateResultForActor, type VipCalculateResult } from './vipCalculateService';
import { inquiryOwnershipRefusal } from './rbac';
import { DomainError, issue } from '../platform/errors/domainError';

/** R13-18: what a customer is sent is an allow list; internal readers get the very same record as before. */
const customer: RequestActor = { id: 'c', userType: 'customer', customerId: 'C-1' };
const internal: RequestActor = { id: 'u', userType: 'internal', roles: ['SALES_MANAGER'] };
const untyped: RequestActor = { id: 'x', name: 'Someone' };

const SECRET = 'must-not-leave';
const line = { id: 'l', lineNumber: 1, sellingPrice: 50, materialCost: SECRET, lineageSnapshot: { a: SECRET }, aNewColumn: SECRET, pricingSnapshot: { unitSellingPrice: 25, finalSellingPrice: 50, currency: 'USD', baseSellingPrice: SECRET, percentageValue: SECRET, freightAtCost: SECRET, aNewColumn: SECRET } };
const inquiry = { id: 'i', inquiryNumber: 'INQ-1', aNewColumn: SECRET, commercialMetadata: { portalLifecycle: 'OPEN', aNewKey: SECRET, containerStudy: { containers: 2, freightCost: SECRET } }, lines: [{ id: 'il', cableDescription: 'Cable', commercialUnitPrice: 25, materialCost: SECRET, aNewColumn: SECRET, configurationPayload: { cores: 3, materialCost: SECRET, deep: [{ marginPercent: SECRET, keep: 1 }] } }] };
const quotation = { id: 'q', quotationNumber: 'QUO-1', currency: 'USD', sellingPrice: 50, materialCostTotal: SECRET, aNewColumn: SECRET, inquiry, lines: [line] };
const order = { id: 'o', salesOrderNumber: 'SO-1', aNewColumn: SECRET, formDetails: { bank: SECRET }, quotation, lines: [{ id: 'ol', unitPrice: 25, lineageSnapshot: SECRET, aNewColumn: SECRET }] };
const release = { id: 'r', releaseNumber: 'REL-1', notes: SECRET, aNewColumn: SECRET, lines: [{ id: 'rl', unitPrice: 25, aNewColumn: SECRET }], salesOrder: order };
const agreement = { id: 'a', agreementNumber: 'AGR-1', aNewColumn: SECRET, quotation, releases: [release], lines: [{ id: 'al', unitPrice: 25, costingRunId: SECRET, aNewColumn: SECRET }] };
const commitment = { id: 'm', commitmentNumber: 'COM-1', aNewColumn: SECRET, quotation, salesOrders: [order], salesAgreements: [agreement] };

const records: Array<[string, unknown, (record: never, actor: RequestActor) => unknown, string]> = [
  ['inquiry', inquiry, projectInquiryForActor, 'INQ-1'],
  ['quotation', quotation, projectQuotationForActor, 'QUO-1'],
  ['sales order', order, projectSalesOrderForActor, 'SO-1'],
  ['commitment', commitment, projectCommitmentForActor, 'COM-1'],
  ['agreement', agreement, projectSalesAgreementForActor, 'AGR-1'],
  ['release', release, projectAgreementReleaseForActor, 'REL-1'],
  ['activity', { id: 'e', message: 'Line changed', oldValue: { a: SECRET }, newValue: { a: SECRET }, aNewColumn: SECRET }, projectActivityEventForActor, 'Line changed'],
  ['custom cable', { id: 'k', advarisCode: 'ADV-1', bomStructure: [SECRET], designParameters: { cores: 3, rawMaterial: SECRET }, aNewColumn: SECRET }, projectApprovedCustomCableForActor, 'ADV-1'],
];

describe('R13-18 the customer view of a commercial record', () => {
  for (const [name, record, project, kept] of records) {
    it(`${name}: a customer gets the named fields only, at every depth, and a new column is hidden`, () => {
      const text = JSON.stringify(project(record as never, customer));
      assert.ok(text.includes(kept));
      assert.equal(text.includes(SECRET), false, text);
    });
    it(`${name}: an actor whose type is not known gets the customer view`, () => {
      assert.deepEqual(project(record as never, untyped), project(record as never, customer));
      assert.deepEqual(project(record as never, { ...internal, userType: 'something-else' }), project(record as never, customer));
    });
    it(`${name}: an internal reader gets the record unchanged`, () => {
      assert.deepEqual(project(record as never, internal), record);
    });
  }

  it('the offer itself stays: the final and the unit selling price, the currency and the description', () => {
    const shown = projectQuotationForActor(quotation, customer) as unknown as { currency: string; sellingPrice: number; lines: Array<{ sellingPrice: number; pricingSnapshot: unknown }> };
    assert.deepEqual([shown.currency, shown.sellingPrice, shown.lines[0].sellingPrice], ['USD', 50, 50]);
    assert.deepEqual(shown.lines[0].pricingSnapshot, { unitSellingPrice: 25, finalSellingPrice: 50, currency: 'USD' });
  });

  it('a free-form value keeps everything that names no internal figure, dates included', () => {
    const at = new Date(0);
    assert.deepEqual(withoutInternalJsonKeys({ cores: 3, at, rawMaterialCurrency: 'USD', totalCost: 1, bomLines: [], list: [{ markup: 2, size: 5 }] }), { cores: 3, at, rawMaterialCurrency: 'USD', list: [{ size: 5 }] });
  });

  it('a stored calculation: the customer gets its status, no id, input or cost; an internal reader is as before', () => {
    const calculation = { id: SECRET, calculationNumber: SECRET, status: 'COMPLETED', inputSnapshot: SECRET, outputSnapshot: { status: 'READY', materialCost: SECRET } };
    const shown = JSON.stringify(projectLineCalculationForActor(calculation, customer, true));
    assert.equal(shown.includes(SECRET), false);
    assert.ok(shown.includes('READY'));
    assert.deepEqual(projectLineCalculationForActor(calculation, internal, true), calculation);
  });

  it('a Calculate answer: no run or calculation id and no material name for a customer; the metal price messages stay', () => {
    const result = {
      status: 'BLOCKED', gates: [{ gate: 'G', status: 'BLOCKED', message: 'Raw material XL-SECRET has no price.' }], blockingReasons: ['The copper price is required.', 'Raw material XL-SECRET has no price.'], optionalWarnings: [],
      optionalComponents: [], lines: [{ lineId: 'l', lineNumber: 1, costingStatus: 'READY', persisted: true, blockingReasons: [], calculationId: SECRET, costingRunId: SECRET }],
    } as unknown as VipCalculateResult;
    const shown = projectCalculateResultForActor(result, customer);
    const text = JSON.stringify(shown);
    assert.equal(text.includes(SECRET) || text.includes('XL-SECRET'), false, text);
    assert.equal(shown.blockingReasons[0], 'The copper price is required.');
    assert.equal(shown.lines[0].costingStatus, 'READY');
    assert.equal(projectCalculateResultForActor(result, internal), result);
  });
});

describe('R13-18 an ownership check that does not pass never lets a record out', () => {
  it('own record passes, another customer is refused, and any other failure is an error', () => {
    assert.equal(inquiryOwnershipRefusal(customer, 'C-1'), null);
    assert.ok(inquiryOwnershipRefusal(customer, 'C-2') instanceof DomainError);
    assert.ok(inquiryOwnershipRefusal(customer, 'C-1', null, () => { throw issue('UNAUTHORIZED', 'No.'); }) instanceof DomainError);
    assert.throws(() => inquiryOwnershipRefusal(customer, 'C-1', null, () => { throw new TypeError('the check broke'); }), TypeError);
  });
});
