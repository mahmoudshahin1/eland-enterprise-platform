import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowCounters, FlowListRow } from '../../services/quotationFlowApiService';
import { saveIntakeExtras } from '../inquiry-quotation/RfqIntakeWorkspace';
import { SALES_STAGE_FILTERS, SalesPathTable, canEditRouting, salesListQuery } from './SalesTechnicalPathWorkspace';

const counters: FlowCounters = {
  totalWorkingDays: 4.5,
  technicalOfficeWorkingDays: 3.5,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'LATE',
  departmentWorkingDays: { SALES: 1, TECHNICAL_OFFICE: 3.5, PROCUREMENT: 0, COSTING: 0 },
  holdWorkingDays: 0,
};

const row = (patch: Partial<FlowListRow>): FlowListRow => ({
  inquiryId: 'inq-1',
  inquiryNumber: 'INQ-0001',
  versionNo: 2,
  isUpdate: true,
  customerName: 'Acme Power',
  projectName: 'Substation 4',
  customerReference: null,
  lineCount: 3,
  marketRegion: 'EXPORT_AFRICA',
  marketRegionLabel: 'Export Africa',
  priority: 'NORMAL',
  stage: 'TECHNICAL_OFFICE',
  stageLabel: 'Technical Office',
  toStatus: 'IN_PROGRESS',
  toStatusLabel: 'In progress',
  whereNow: 'Technical Office · Eng. A',
  holderUserId: null,
  holderName: null,
  salesUserName: null,
  stageEnteredAt: null,
  lastComment: null,
  lastAction: 'Take',
  lastActionAt: '2026-12-15T09:00:00.000Z',
  releasedAt: null,
  counters,
  ...patch,
});

describe('Sales Technical Office path', () => {
  it('sends only the filters in use, with server paging', () => {
    assert.deepEqual(salesListQuery({ scope: 'mine', status: '', region: '', search: '  ' }, 1), {
      page: 1,
      pageSize: 25,
      scope: 'mine',
      status: undefined,
      region: undefined,
      search: undefined,
    });
    const q = salesListQuery({ scope: 'all', status: 'COSTING_QUESTION', region: 'LOCAL', search: ' acme ' }, 3);
    assert.equal(q.scope, undefined);
    assert.equal(q.status, 'COSTING_QUESTION');
    assert.equal(q.region, 'LOCAL');
    assert.equal(q.search, 'acme');
    assert.equal(q.page, 3);
    assert.deepEqual(
      SALES_STAGE_FILTERS.map((s) => s.value),
      ['', 'SALES', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION', 'CLOSED']
    );
  });

  it('lets Sales set region and priority only on the current version before it is sent', () => {
    const base = { isCurrent: true, stage: 'SALES' as const, toStatus: 'NOT_SENT' as const, availableActions: [] };
    assert.equal(canEditRouting(base, true), true);
    assert.equal(canEditRouting(base, false), false);
    assert.equal(canEditRouting({ ...base, availableActions: ['send_to_technical_office'] }, false), true);
    assert.equal(canEditRouting({ ...base, isCurrent: false }, true), false);
    assert.equal(canEditRouting({ ...base, toStatus: 'RETURNED_TO_SALES' }, true), false);
    assert.equal(canEditRouting({ ...base, stage: 'COSTING_QUESTION' }, true), false);
  });

  it('shows every column and marks urgent rows', () => {
    const html = renderToStaticMarkup(
      React.createElement(SalesPathTable, {
        rows: [row({}), row({ inquiryId: 'inq-2', inquiryNumber: 'INQ-0002', priority: 'URGENT', marketRegion: null, marketRegionLabel: null })],
        selectedId: 'inq-1',
        onSelect: () => undefined,
      })
    );
    for (const text of ['INQ-0001', 'V2', 'Acme Power', 'Substation 4', 'Export Africa', 'Technical Office · Eng. A', '3.5 d / 3', '4.5 d', 'Take']) {
      assert.ok(html.includes(text), `shows ${text}`);
    }
    assert.equal((html.match(/data-urgent="true"/g) || []).length, 1);
    assert.match(html, /Urgent/);
    assert.match(html, /Not set/);
    assert.match(html, /aria-selected="true"/);
  });

  it('after creating, saves region/priority and keeps every attached file, and reports what failed', async () => {
    const calls: string[] = [];
    const ok = await saveIntakeExtras(
      {
        setRouting: async (id, input) => void calls.push(`route ${id} ${input.marketRegion} ${input.priority}`),
        upload: async (id, file) => void calls.push(`upload ${id} ${file.name}`),
      },
      'inq-9',
      { marketRegion: 'LOCAL', priority: 'NORMAL', files: [new File(['a'], 'boq.xlsx'), new File(['b'], 'spec.pdf')] }
    );
    assert.equal(ok, undefined);
    assert.deepEqual(calls, ['route inq-9 LOCAL NORMAL', 'upload inq-9 boq.xlsx', 'upload inq-9 spec.pdf']);

    calls.length = 0;
    await saveIntakeExtras(
      { setRouting: async () => void calls.push('route'), upload: async () => undefined },
      'inq-9',
      { marketRegion: '', priority: 'NORMAL', files: [] }
    );
    assert.deepEqual(calls, [], 'no routing call when nothing was chosen');

    const notice = await saveIntakeExtras(
      {
        setRouting: async () => {
          throw new Error('Only Sales sets the region and the priority.');
        },
        upload: async (_id, file) => {
          if (file.name === 'big.pdf') throw new Error('File too large');
        },
      },
      'inq-9',
      { marketRegion: '', priority: 'URGENT', files: [new File(['a'], 'boq.xlsx'), new File(['b'], 'big.pdf')] }
    );
    assert.ok(notice);
    assert.match(notice, /inquiry was created/);
    assert.match(notice, /Only Sales sets the region/);
    assert.match(notice, /big\.pdf \(File too large\)/);
    assert.doesNotMatch(notice, /boq\.xlsx/);
  });

  it('the Sales page has the Technical Office path tab and its deep link', () => {
    const page = readFileSync('src/components/internal/SalesQuotations.tsx', 'utf8');
    assert.match(page, /'technical_path'/);
    assert.match(page, /Technical Office path/);
    assert.match(page, /tabParam === 'technical_path'/);
    assert.match(page, /<SalesTechnicalPathWorkspace/);
  });
});
