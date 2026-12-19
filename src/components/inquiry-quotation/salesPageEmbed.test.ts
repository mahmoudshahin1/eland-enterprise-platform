import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SALES_SECTION_TABS, salesSectionShownTabs, salesSectionTab } from './salesPageEmbed';
import { resolveInquiryWorkspaceTabs } from './inquiryWorkspaceTabs';

const allowedFor = (salesRepresentative: boolean) =>
  resolveInquiryWorkspaceTabs({
    isCustomer: false,
    canViewCosting: true,
    canViewExtendedInternal: true,
    isStandardWorkflow: true,
    withWorkflowStatus: true,
    salesQuotation: { salesRepresentative },
    counts: { lineCount: 0, documentCount: 0, quotationCount: 0 },
  }).map((t) => t.id);

describe('Sales quotation page: the detail tabs each section shows (R2 review)', () => {
  it('attachments sit with the lines, the offer is the quotation alone', () => {
    assert.deepEqual(SALES_SECTION_TABS.lines, ['lines', 'documents', 'technical_offer']);
    assert.deepEqual(SALES_SECTION_TABS.offer, ['quotation']);
  });

  it('a Sales manager keeps the Costing workbench under Technical Office & Costing; a representative does not get it', () => {
    assert.deepEqual(salesSectionShownTabs('technical', allowedFor(false)), ['costing']);
    assert.deepEqual(salesSectionShownTabs('technical', allowedFor(true)), []);
    assert.equal(salesSectionTab('technical', allowedFor(false)), 'costing');
    assert.equal(salesSectionTab('technical', allowedFor(true)), 'overview');
    assert.equal(salesSectionTab('technical', []), 'overview');
    assert.equal(salesSectionTab('drums', allowedFor(true)), 'drum_plan');
  });

  it('the other sections show what the tab list allows', () => {
    assert.deepEqual(salesSectionShownTabs('lines', allowedFor(true)), ['lines', 'documents', 'technical_offer']);
    assert.deepEqual(salesSectionShownTabs('details', allowedFor(true)), []);
    assert.deepEqual(salesSectionShownTabs('workflow', allowedFor(true)), ['workflow_status', 'activity']);
  });
});
