/**
 * Costing, Procurement and Planning boxes: each row has an Open button beside Workflow (like the Technical
 * Office lists). Open selects the quotation (a row click toggles it).
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { DepartmentQuotationBox } from './DepartmentQuotationBox';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_MANAGER'], permissions: { costingPricing: true } };

const ROW = {
  inquiryId: 'inq-7',
  inquiryNumber: 'QUO26-00007',
  versionNo: 1,
  isUpdate: false,
  customerName: 'Nile Contracting',
  projectName: 'Substation 4',
  customerReference: null,
  lineCount: 2,
  marketRegion: 'LOCAL',
  marketRegionLabel: 'Local',
  priority: 'NORMAL',
  stage: 'COSTING',
  stageLabel: 'Costing',
  toStatus: 'RELEASED',
  toStatusLabel: 'Released',
  whereNow: 'Costing',
  holderUserId: null,
  holderName: null,
  salesUserName: 'Sara',
  stageEnteredAt: '2026-12-15T08:00:00.000Z',
  lastComment: null,
  lastAction: 'release',
  lastActionAt: '2026-12-15T08:00:00.000Z',
  releasedAt: '2026-12-15T08:00:00.000Z',
  counters: {
    totalWorkingDays: 1,
    technicalOfficeWorkingDays: 1,
    technicalOfficeDueDays: 3,
    technicalOfficeTone: 'DONE',
    departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 },
    holdWorkingDays: 0,
  },
};

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

describe('Department box rows have an Open button', { skip }, () => {
  it('Open selects the quotation without the row click toggling it too', async () => {
    const dom = installDom(costing, (call: FetchCall) => {
      const p = call.url.split('?')[0];
      if (p === '/api/quotation-flow/departments/costing/quotations') return { body: { page: 1, pageSize: 20, total: 1, rows: [ROW] } };
      if (p.startsWith('/api/quotation-flow/')) return { body: {} };
      return undefined;
    });
    restore = dom.restore;
    const picked: Array<string | null> = [];
    const page = await mount(<DepartmentQuotationBox department="costing" selectedId={null} onSelect={(id) => picked.push(id)} />, '/internal/costing?tab=quotation_box');
    await page.waitFor(() => page.text().includes('QUO26-00007'), 'the row');
    const open = page.button(/Open QUO26-00007 V1/);
    assert.equal(open.textContent?.trim(), 'Open');
    await page.click(open);
    assert.deepEqual(picked, ['inq-7'], 'Open selects it once (the row click does not also run)');
    assert.ok(page.button(/Workflow/), 'Workflow is still there');
    await page.unmount();
  });

  it('on a narrow screen Open brings the selected quotation (under the list) into view', async () => {
    const dom = installDom(costing, (call: FetchCall) => {
      const p = call.url.split('?')[0];
      if (p === '/api/quotation-flow/departments/costing/quotations') return { body: { page: 1, pageSize: 20, total: 1, rows: [ROW] } };
      return undefined;
    });
    restore = dom.restore;
    const scrolled: string[] = [];
    const proto = window.HTMLElement.prototype as unknown as { scrollIntoView?: () => void };
    proto.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.getAttribute('aria-label') || this.tagName);
    };
    const Box: React.FC = () => {
      const [selected, setSelected] = React.useState<string | null>(null);
      return <DepartmentQuotationBox department="costing" selectedId={selected} onSelect={setSelected} />;
    };
    const page = await mount(<Box />, '/internal/costing?tab=quotation_box');
    await page.waitFor(() => page.text().includes('QUO26-00007'), 'the row');
    await page.click(page.button(/Open QUO26-00007 V1/));
    assert.deepEqual(scrolled, ['Selected quotation']);
    await page.unmount();
  });
});
