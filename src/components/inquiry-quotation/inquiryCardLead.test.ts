import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INQUIRY_PROJECT_NAME, inquiryCardLead, inquiryRowStage } from './inquiryCardLead';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

function inquiry(partial: Partial<CommercialInquiryDto>): CommercialInquiryDto {
  return {
    id: 'inq-1',
    inquiryNumber: 'INQ26-00001',
    customerId: 'c1',
    customerName: 'Customer',
    status: 'DRAFT',
    currency: 'EGP',
    projectName: DEFAULT_INQUIRY_PROJECT_NAME,
    lines: [],
    ...partial,
  } as CommercialInquiryDto;
}

const line = (extra: Record<string, unknown>) =>
  ({
    id: `l-${Math.random()}`,
    lineNumber: 1,
    cableDescription: '4x95 mm2 Cu/XLPE/SWA/PVC 0.6/1 kV',
    materialNumber: 'EL-4X95-CU',
    requestedQuantity: 1,
    ...extra,
  }) as never;

describe('item 9.1: the inquiry card leads with the number', () => {
  it('reads value, drum count and total length on its first line, material and description under it', () => {
    const lead = inquiryCardLead(
      inquiry({
        commercialProductsTotal: 1250000,
        commercialValueState: 'PRICED',
        lines: [
          line({ drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode: 'D18', noOfDrums: 3, cuttingLengthM: 500, drumTolerancePercent: 0 }] } }),
          line({ materialNumber: 'EL-3X50-AL', requestedQuantity: 2, cuttingLengthMeters: 250 }),
        ],
      })
    );
    assert.equal(lead.leadLine, '1,250,000 EGP · 5 drums · 2,000 m');
    assert.equal(lead.materialLine, 'EL-4X95-CU +1 more');
    assert.match(lead.descriptionLine, /^4x95 mm2/);
  });

  it('leaves the value out when there is no offer value, and never leads with the default project name', () => {
    const lead = inquiryCardLead(inquiry({ lines: [line({ requestedQuantity: 1, cuttingLengthMeters: 100 })] }));
    assert.equal(lead.valueLabel, null);
    assert.equal(lead.leadLine, '1 drum · 100 m');
    assert.ok(!lead.leadLine.includes(DEFAULT_INQUIRY_PROJECT_NAME));
    assert.ok(!lead.descriptionLine.includes(DEFAULT_INQUIRY_PROJECT_NAME));

    const empty = inquiryCardLead(inquiry({ lines: [] }));
    assert.equal(empty.leadLine, 'No cables yet');
    assert.equal(empty.descriptionLine, '');
  });

  it('withholds the value while the figures wait for a recalculation', () => {
    const lead = inquiryCardLead(
      inquiry({
        commercialProductsTotal: 900,
        commercialValueState: 'RECALCULATION_REQUIRED',
        lines: [line({ cuttingLengthMeters: 100 })],
      })
    );
    assert.equal(lead.valueLabel, null);
  });

  it('uses the stage the server decided, and the same rule when it is missing', () => {
    assert.equal(inquiryRowStage(inquiry({ stage: 'offer', lines: [] })), 'offer');
    assert.equal(inquiryRowStage(inquiry({ stage: null, status: 'CANCELLED' })), null);
    assert.equal(inquiryRowStage(inquiry({ lines: [] })), 'cables');
  });
});
