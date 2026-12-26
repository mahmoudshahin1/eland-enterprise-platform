import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainError } from '../../platform/errors/domainError';
import type { RequestActor } from '../../server/auth';
import { assertCanAccessInquiryOwnership } from '../../server/rbac';
import { V2_DRUM_AUTOMATIC_CONTROL_LABEL, V2_DRUM_MANUAL_CONTROL_LABEL } from '../cable-configurator/v2/components/DrumSelectionSectionV2';
import { CLEAR_SELECTED_CABLE_LABEL, OPEN_CABLE_SEARCH_LABEL, REPLACE_CABLE_LABEL } from '../inquiry-quotation/InquiryLineEditorModal';

/** Two checks on the customer's own inquiry, kept from the test of the removed V2 customer pages. */
describe('the customer inquiry', () => {
  it('belongs to its customer on the server, not only by hiding rows', () => {
    const actorA: RequestActor = { userType: 'customer', customerScopeStatus: 'resolved', customerId: 'cust-a', customerScopeKeys: ['cust-a'], customerMasterIds: ['master-a'] };
    assert.doesNotThrow(() => assertCanAccessInquiryOwnership(actorA, 'cust-a', 'master-a'));
    assert.throws(
      () => assertCanAccessInquiryOwnership(actorA, 'cust-b', 'master-b'),
      (err: unknown) => err instanceof DomainError && err.code === 'UNAUTHORIZED'
    );
  });

  it('keeps the words of its cable and drum controls', () => {
    assert.equal(V2_DRUM_AUTOMATIC_CONTROL_LABEL, 'Automatic Drum Selection');
    assert.equal(V2_DRUM_MANUAL_CONTROL_LABEL, 'Manual Drum Selection');
    assert.equal(CLEAR_SELECTED_CABLE_LABEL, 'Clear selected cable');
    assert.equal(REPLACE_CABLE_LABEL, 'Replace cable');
    assert.equal(OPEN_CABLE_SEARCH_LABEL, 'Open Cable Search');
  });
});
