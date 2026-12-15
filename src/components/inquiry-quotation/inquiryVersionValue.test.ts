import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inquiryVersionValue, inquiryVersionValueLabel } from './inquiryVersionValue';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

const version = (patch: Partial<CommercialInquiryDto>) =>
  ({ id: 'v1', inquiryNumber: 'INQ26-00001', versionNo: 1, isCurrent: true, status: 'DRAFT', currency: 'USD', lines: [], ...patch }) as unknown as CommercialInquiryDto;

describe('version value (items 5 and 7)', () => {
  it('shows the version commercial total that the customer may see', () => {
    const v = version({ commercialProductsTotal: 12500, commercialValueState: 'PRICED' });
    assert.equal(inquiryVersionValue(v), 12500);
    assert.match(inquiryVersionValueLabel(v), /12,500 USD/);
  });

  it('withholds the value while the figures wait for a recalculation', () => {
    const v = version({ commercialProductsTotal: 12500, commercialValueState: 'RECALCULATION_REQUIRED' });
    assert.equal(inquiryVersionValue(v), null);
    assert.equal(inquiryVersionValueLabel(v), '—');
  });

  it('shows a dash when the version has no value yet', () => {
    assert.equal(inquiryVersionValueLabel(version({ commercialProductsTotal: null, commercialValueState: 'UNPRICED' })), '—');
  });

  it('never mixes a cost into the value: a staff version with only line costs shows a dash', () => {
    const unpriced = version({
      commercialProductsTotal: null,
      commercialValueState: 'UNPRICED',
      lines: [{ id: 'l1', materialCost: 900 } as never],
    });
    const priced = version({ id: 'v2', commercialProductsTotal: 1500, commercialValueState: 'PRICED' });
    assert.equal(inquiryVersionValue(unpriced), null);
    assert.equal(inquiryVersionValue(priced), 1500);
  });
});
