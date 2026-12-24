import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAgreementTraceability,
  buildSalesOrderTraceability,
  classifyFulfillmentException,
  fulfillmentExceptionTitle,
  operationalStatusLabel,
  orderOriginLabel,
  parseFulfillmentWorkspaceView,
  resolveFulfillmentActions,
  salesOrderInquiryLabel,
} from './commercialFulfillmentWorkflow';

describe('commercialFulfillmentWorkflow — exception classification', () => {
  it('classifies MTO bypass / MTS eligibility / over-release / immutability / conflict', () => {
    assert.equal(
      classifyFulfillmentException({
        message:
          'Cable X has fulfillment policy MTO (MTO only). Direct MTS sales orders are not allowed. Use Quotation → Commercial Approval → Sales Order.',
      }),
      'mts_eligibility'
    );
    assert.equal(
      classifyFulfillmentException({
        message: 'Release quantity 50 exceeds remaining quantity 10 on agreement line.',
      }),
      'over_release'
    );
    assert.equal(
      classifyFulfillmentException({
        message: 'Only the current quotation revision can be commercially approved.',
      }),
      'immutable_revision'
    );
    assert.equal(
      classifyFulfillmentException({
        message: 'An active sales agreement already exists for commitment CC-1.',
        code: 'CONFLICT',
      }),
      'duplicate_idempotent'
    );
    assert.equal(
      classifyFulfillmentException({ message: 'Sign in is required.', code: 'UNAUTHORIZED', status: 403 }),
      'forbidden'
    );
  });

  it('maps operational status labels Sales expects', () => {
    assert.equal(operationalStatusLabel('DRAFT'), 'Draft');
    assert.equal(operationalStatusLabel('CONFIRMED'), 'Confirmed');
    assert.equal(operationalStatusLabel('ACTIVE'), 'Confirmed');
    assert.equal(operationalStatusLabel('COMPLETED'), 'Fulfilled');
    assert.equal(operationalStatusLabel('CANCELLED'), 'Cancelled');
  });

  it('labels order origins for cable sales paths', () => {
    assert.equal(orderOriginLabel('QUOTATION'), 'From quotation');
    assert.equal(orderOriginLabel('AGREEMENT_RELEASE'), 'Agreement release');
    assert.equal(orderOriginLabel('DIRECT_MTS'), 'Direct MTS');
  });

  it('hides fulfillment actions from customers', () => {
    const customer = resolveFulfillmentActions({ userType: 'customer', hasSalesQuotations: false });
    assert.equal(customer.canCreateDirectMts, false);
    assert.equal(customer.canCreateRelease, false);
    assert.equal(customer.canApproveCommercial, false);

    const sales = resolveFulfillmentActions({ userType: 'internal', hasSalesQuotations: true });
    assert.equal(sales.canCreateDirectMts, true);
    assert.equal(sales.canCreateSalesOrder, true);
  });

  it('parses workspace view query', () => {
    assert.equal(parseFulfillmentWorkspaceView('agreements'), 'agreements');
    assert.equal(parseFulfillmentWorkspaceView('direct-mts'), 'direct-mts');
    assert.equal(parseFulfillmentWorkspaceView('nope'), 'orders');
  });

  it('builds SO and agreement traceability including Direct MTS no-commitment', () => {
    const soSteps = buildSalesOrderTraceability({
      orderOrigin: 'DIRECT_MTS',
      lines: [
        {
          configurationId: 'CFG-1',
          engineeringRevision: 'R2',
          bomVersion: 'B1',
          costingRunId: 'CR-9',
        },
      ],
    });
    assert.ok(soSteps.some((s) => s.key === 'commitment' && /None/.test(s.value)));
    assert.ok(soSteps.some((s) => s.key === 'eng' && s.value === 'R2'));
    assert.ok(soSteps.some((s) => s.key === 'costing' && s.muted));

    const agSteps = buildAgreementTraceability({
      agreementNumber: 'SA-1',
      quotation: { quotationNumber: 'Q-1', versionNo: 2 },
      commitment: { commitmentNumber: 'CC-1' },
      releases: [{ releaseNumber: 'REL-1', salesOrder: { salesOrderNumber: 'SO-9' } }],
    });
    assert.ok(agSteps.some((s) => s.value === 'Q-1 V2'));
    assert.ok(agSteps.some((s) => s.value === 'REL-1 → SO-9'));
  });

  it('shows the readable inquiry number (with version) in SO traceability, linked to the inquiry, never the raw id', () => {
    const steps = buildSalesOrderTraceability(
      {
        orderOrigin: 'QUOTATION',
        inquiryId: 'cmxpz76eg0006y8cgydbq7frf',
        inquiry: { id: 'cmxpz76eg0006y8cgydbq7frf', inquiryNumber: 'INQ26-00010', versionNo: 2 },
        quotation: { quotationNumber: 'QUO26-00009', versionNo: 1 },
        lines: [{ costingRunId: 'cmrun', costingRunNumber: 'CR-00012', costingCalculationId: 'cmcalc', costingCalculationNumber: 'CC-00034' }],
      },
      { inquiryHref: (id) => `/internal/quotations?inquiry=${id}` }
    );
    const inquiry = steps.find((s) => s.key === 'inquiry');
    assert.equal(inquiry?.value, 'INQ26-00010 V2');
    assert.equal(inquiry?.href, '/internal/quotations?inquiry=cmxpz76eg0006y8cgydbq7frf');
    assert.equal(steps.find((s) => s.key === 'costing')?.value, 'CR-00012 · CC-00034');
    assert.ok(!steps.some((s) => s.value.includes('cmxpz76eg')), 'no raw inquiry id is shown');

    const unresolved = buildSalesOrderTraceability({ inquiryId: 'cmxpz76eg0006y8cgydbq7frf', quotationId: 'cmquo' });
    assert.equal(unresolved.find((s) => s.key === 'inquiry')?.value, 'Linked inquiry');
    assert.equal(unresolved.find((s) => s.key === 'quotation')?.value, 'Linked quotation');
    assert.equal(salesOrderInquiryLabel({ inquiryNumber: 'INQ26-00010' }), 'INQ26-00010 V1');
    assert.equal(salesOrderInquiryLabel(null), null);
  });

  it('exposes titles for each exception kind', () => {
    assert.match(fulfillmentExceptionTitle('over_release'), /Over-release/i);
    assert.match(fulfillmentExceptionTitle('mto_bypass'), /MTO/i);
  });
});
