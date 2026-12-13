import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveOrderCustomerPoReference } from './commercialCommitmentRepository';
import { V2_QUOTATION_APPROVE_PRICING_LABEL } from '../components/cable-configurator/v2/components/QuotationSectionV2';

describe('Phase 1 T5 and T9 checks', () => {
  it('T5: V2 quotation pricing approval label is explicit ("Approve pricing")', () => {
    assert.equal(V2_QUOTATION_APPROVE_PRICING_LABEL, 'Approve pricing');
  });

  it('T9: resolveOrderCustomerPoReference falls back to customerPoTenderNo and never reads inquiry customerReference (RFQ No.)', () => {
    assert.equal(
      resolveOrderCustomerPoReference('ORD-PO-1', { customerPoTenderNo: 'INQ-PO-2' }),
      'ORD-PO-1'
    );
    assert.equal(
      resolveOrderCustomerPoReference(null, { customerPoTenderNo: 'TENDER-2026-88', customerReference: 'RFQ-WRONG' }),
      'TENDER-2026-88'
    );
    assert.equal(
      resolveOrderCustomerPoReference('', { customerReference: 'RFQ-WRONG' }),
      null
    );
  });
});
