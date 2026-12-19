import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { salesStateInquirySearch, salesWorkspaceRoute } from './salesWorkspaceRoute';

describe('Sales page address: a quotation handed over in the router state (R2 review)', () => {
  it('goes into the address, so the quotation page keeps it', () => {
    assert.equal(salesStateInquirySearch('', 'q1'), '?inquiry=q1');
    assert.equal(salesStateInquirySearch('?tab=workflow', 'q1'), '?tab=workflow&inquiry=q1');
    assert.equal(salesWorkspaceRoute('?tab=workflow&inquiry=q1').editorWorkflowTab, true);
  });

  it('leaves an address that already names a quotation, or one the state does not open', () => {
    assert.equal(salesStateInquirySearch('?inquiry=q2', 'q1'), null);
    assert.equal(salesStateInquirySearch('', null), null);
    assert.equal(salesStateInquirySearch('?tab=requests', 'q1'), null);
    assert.equal(salesStateInquirySearch('?request=r1', 'q1'), null);
  });

  it('drops a list mark: the quotation itself opens', () => {
    const next = salesStateInquirySearch('?tab=quotations&selected=q9', 'q1');
    assert.equal(next, '?tab=quotations&inquiry=q1');
    assert.equal(salesWorkspaceRoute(next!).editInquiryId, 'q1');
  });
});
