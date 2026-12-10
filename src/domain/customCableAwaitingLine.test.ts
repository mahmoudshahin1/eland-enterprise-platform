import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isLineAwaitingTechnicalOffice } from './customCableWorkflow';

describe('line awaiting the Technical Office', () => {
  const pending = { status: 'TECHNICAL_OFFICE_REQUIRED', materialNumber: null, technicalOfficeRequestId: 'TCR-1' };

  it('is a custom line with a request and no cable yet', () => {
    assert.equal(isLineAwaitingTechnicalOffice(pending), true);
  });

  it('is not an approved custom line, a catalog line, or an engineering exception without a request', () => {
    assert.equal(isLineAwaitingTechnicalOffice({ ...pending, status: 'CABLE_VALIDATED', materialNumber: '10099001' }), false);
    assert.equal(isLineAwaitingTechnicalOffice({ status: 'DRAFT', materialNumber: '10009487' }), false);
    assert.equal(isLineAwaitingTechnicalOffice({ ...pending, technicalOfficeRequestId: null }), false);
  });
});
