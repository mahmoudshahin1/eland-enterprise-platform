import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

const TO_PAGES = [
  'src/components/technical-office/TechnicalOfficeDashboardS1.tsx',
  'src/components/technical-office/TechnicalOfficeDispatchQueueS2.tsx',
  'src/components/technical-office/TechnicalManagerOverviewS5.tsx',
  'src/components/technical-office/TechnicalOfficeMyWorkS6.tsx',
  'src/components/technical-office/TechnicalOfficeRequestDetailS3.tsx',
  'src/components/technical-office/TeDesignWorkbench.tsx',
];

describe('item 10: screen design rules on the Technical Office pages', () => {
  it('10.1: the shell is built from the shared PageHeader and tab bar, not a page-local header', () => {
    const shell = read('src/components/internal/TechnicalOffice.tsx');
    assert.match(shell, /<PageHeader/);
    assert.match(shell, /<Tabs/);
    assert.ok(!/<section className="bg-white border/.test(shell), 'no page-local header section');
    assert.ok(!/TAB_CLASS/.test(shell), 'no page-local tab styling');
  });

  it('10.5: every page reports errors through the shared ErrorState', () => {
    for (const file of TO_PAGES) {
      const src = read(file);
      assert.match(src, /<ErrorState/, `${file} uses ErrorState`);
      assert.ok(!/role="alert" className="border border-red-300/.test(src), `${file} has no page-local error box`);
    }
  });

  it('10.2: one primary action per screen; row actions and mode switches are secondary', () => {
    const myWork = read('src/components/technical-office/TechnicalOfficeMyWorkS6.tsx');
    assert.equal((myWork.match(/className="eq-btn"/g) || []).length, 0, 'opening a request is a row action');
    const manager = read('src/components/technical-office/TechnicalManagerOverviewS5.tsx');
    assert.equal((manager.match(/className="eq-btn[ "]/g) || []).length, 1, 'only the delegation submit is primary');
    const workbench = read('src/components/technical-office/TeDesignWorkbench.tsx');
    assert.ok(!/viewMode === 'ticket' \? 'eq-btn'/.test(workbench), 'the mode switch is not a primary button');
    assert.match(workbench, /<Tabs/);
    const queue = read('src/components/technical-office/TechnicalOfficeDispatchQueueS2.tsx');
    assert.equal((queue.match(/className="eq-btn"/g) || []).length, 1, 'only the delegation confirm is primary');
    // S3: the two primary buttons belong to different request states, so only one ever shows.
    const detail = read('src/components/technical-office/TechnicalOfficeRequestDetailS3.tsx');
    assert.match(detail, /request\.state === 'TO_IN_REVIEW' && \(\s*<button type="button" className="eq-btn"/);
    assert.match(detail, /request\.state === 'CABLE_CREATED' && \(\s*<>\s*<button type="button" className="eq-btn"/);
  });

  it('10.4 / 10.6: the stage and the card lead are decided in helpers, not in JSX', () => {
    const list = read('src/components/customer/CustomerInquiryList.tsx');
    assert.match(list, /inquiryCardLead\(inquiry\)/);
    assert.ok(!/resolveInquiryLineDrumsQuantity/.test(list));
    const register = read('src/components/inquiry-quotation/CommercialInquiryList.tsx');
    assert.match(register, /inquiryRowStage\(row\)/);
  });
});
