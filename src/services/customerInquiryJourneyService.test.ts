import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  mapInquiryStatusLabel,
} from '../services/customerInquiryJourneyService';

describe('customerInquiryJourneyService', () => {
  it('maps inquiry statuses to customer-friendly labels', () => {
    assert.equal(mapInquiryStatusLabel('ENGINEERING_REVIEW'), 'Engineering Review');
    assert.equal(mapInquiryStatusLabel('QUOTED'), 'Quotation Issued');
  });
});
