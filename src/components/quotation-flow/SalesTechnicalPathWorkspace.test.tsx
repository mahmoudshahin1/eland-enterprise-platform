import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowCounters, SalesFlowListRow } from '../../services/quotationFlowApiService';
import { intakeSendBlocker, saveIntakeExtras, sendCreatedQuotation } from '../inquiry-quotation/RfqIntakeWorkspace';
import type { FlowActionInput } from '../../services/quotationFlowApiService';
import { SALES_STAGE_FILTERS, SalesPathTable, canEditRouting, lastActionLabel, salesLinkFilterText, salesListQuery, salesWhereNow } from './SalesTechnicalPathWorkspace';

const counters: FlowCounters = {
  totalWorkingDays: 4.5,
  technicalOfficeWorkingDays: 3.5,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'LATE',
  departmentWorkingDays: { SALES: 1, TECHNICAL_OFFICE: 3.5, PROCUREMENT: 0, COSTING: 0 },
  holdWorkingDays: 0,
};

const row = (patch: Partial<SalesFlowListRow>): SalesFlowListRow => ({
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
  versionCreatedAt: '2026-12-14T09:00:00.000Z',
  departmentNow: { department: 'TECHNICAL_OFFICE', label: 'Technical Office', workingDays: 1.5 },
  versions: [
    { id: 'inq-1', inquiryNumber: 'INQ-0001', versionNo: 2, isCurrent: true, createdAt: '2026-12-14T09:00:00.000Z', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', whereNow: 'Technical Office · Eng. A' },
    { id: 'inq-0', inquiryNumber: 'INQ-0001-old', versionNo: 1, isCurrent: false, createdAt: '2026-12-10T09:00:00.000Z', stage: 'CLOSED', toStatus: 'RETURNED_TO_SALES', whereNow: 'Replaced by a newer version' },
  ],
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
      whereNow: undefined,
      customer: undefined,
      dateFrom: undefined,
      sentFrom: undefined,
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

  it('a dashboard link\'s filters go to the server as they came and are named over the list (review fx-4 #1, #18)', () => {
    const q = salesListQuery({ scope: 'all', status: '', region: 'NONE', search: '', whereNow: 'DRAFT,RETURNED', customer: 'Acme', dateFrom: '2026-09-18', sentFrom: '2026-12-01' }, 1);
    assert.deepEqual([q.whereNow, q.region, q.customer, q.dateFrom, q.sentFrom], ['DRAFT,RETURNED', 'NONE', 'Acme', '2026-09-18', '2026-12-01']);
    assert.equal(salesLinkFilterText({}), '');
    const text = salesLinkFilterText({ whereNow: 'OPEN', customer: 'Acme', sentFrom: '2026-12-01' });
    assert.match(text, /customer Acme/);
    assert.match(text, /sent to the Technical Office since 2026-12-01/);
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

  it('a row takes the colour of where it stands: red only for the server\'s late answer, teal only for returned', () => {
    const tone = (patch: Partial<SalesFlowListRow>) =>
      /<tr class="eq-row[^"]*" data-tone="([a-z]+)"/.exec(renderToStaticMarkup(React.createElement(SalesPathTable, { rows: [row(patch)], selectedId: null, onSelect: () => undefined })))?.[1];
    // The counter alone is past its days (LATE): without the server's `late` the row is not red.
    assert.equal(tone({}), 'info');
    assert.equal(tone({ late: true }), 'late');
    assert.equal(tone({ stage: 'SALES', toStatus: 'RETURNED_TO_SALES' }), 'returned');
    assert.equal(tone({ late: true, stage: 'SALES', toStatus: 'RETURNED_TO_SALES' }), 'late');
    assert.equal(tone({ priority: 'URGENT' }), 'hot');
    assert.equal(tone({ stage: 'SALES', toStatus: 'RELEASED' }), 'ok');
    assert.equal(tone({ stage: 'SALES', toStatus: 'NOT_SENT' }), 'none');
  });

  it('shows the department it is in now, and a version never sent says so', () => {
    const html = renderToStaticMarkup(
      React.createElement(SalesPathTable, {
        rows: [
          row({}),
          row({
            inquiryId: 'inq-3',
            inquiryNumber: 'INQ-0003',
            versionNo: 1,
            isUpdate: false,
            stage: 'SALES',
            toStatus: 'NOT_SENT',
            whereNow: 'With Sales',
            lastAction: null,
            lastActionAt: null,
            departmentNow: { department: 'SALES', label: 'Sales', workingDays: 0.5 },
            versions: [],
          }),
        ],
        selectedId: null,
        onSelect: () => undefined,
      })
    );
    assert.match(html, /Department now/);
    assert.match(html, /Technical Office<\/span> <span[^>]*>1.5 d/);
    assert.match(html, /With Sales · Not sent/);
    assert.match(html, /Sales<\/span> <span[^>]*>0.5 d/);
    assert.match(html, /Created/, 'a row with no step yet shows when it was created');
    assert.equal(salesWhereNow({ stage: 'SALES', toStatus: 'RETURNED_TO_SALES', whereNow: 'Returned to Sales' }), 'Returned to Sales');
    assert.equal(lastActionLabel('send_to_technical_office'), 'Sent to the Technical Office');
    assert.equal(lastActionLabel('new_version'), 'New version');
    assert.equal(lastActionLabel(null), null);
  });

  it('the arrow opens the earlier versions under the row, newest first', () => {
    const three = row({
      versionNo: 3,
      versions: [
        { id: 'inq-1', inquiryNumber: 'INQ-0001-V3', versionNo: 3, isCurrent: true, createdAt: '2026-12-15T09:00:00.000Z', stage: 'SALES', toStatus: 'NOT_SENT', whereNow: 'With Sales' },
        { id: 'inq-b', inquiryNumber: 'INQ-0001-V2', versionNo: 2, isCurrent: false, createdAt: '2026-12-14T09:00:00.000Z', stage: 'CLOSED', toStatus: 'RETURNED_TO_SALES', whereNow: 'Replaced by a newer version' },
        { id: 'inq-a', inquiryNumber: 'INQ-0001', versionNo: 1, isCurrent: false, createdAt: '2026-12-10T09:00:00.000Z', stage: 'CLOSED', toStatus: 'RETURNED_TO_SALES', whereNow: 'Replaced by a newer version' },
      ],
    });
    const closed = renderToStaticMarkup(React.createElement(SalesPathTable, { rows: [three], selectedId: null, onSelect: () => undefined }));
    assert.match(closed, /aria-expanded="false"/);
    assert.match(closed, /Show versions of INQ-0001/);
    assert.doesNotMatch(closed, /sales-path-version-row/);
    const open = renderToStaticMarkup(
      React.createElement(SalesPathTable, { rows: [three], selectedId: 'inq-b', onSelect: () => undefined, defaultExpanded: ['inq-1'] })
    );
    assert.match(open, /aria-expanded="true"/);
    assert.equal((open.match(/data-testid="sales-path-version-row"/g) || []).length, 2, 'the current version is the row itself');
    assert.ok(open.indexOf('>V2<') < open.indexOf('>V1<'), 'newest first');
    assert.match(open, /Replaced by a newer version/);
    // A quotation with one version has no arrow.
    const single = renderToStaticMarkup(React.createElement(SalesPathTable, { rows: [row({ versions: [] })], selectedId: null, onSelect: () => undefined }));
    assert.doesNotMatch(single, /aria-expanded/);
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
    assert.match(notice, /quotation was created/);
    assert.match(notice, /Only Sales sets the region/);
    assert.match(notice, /big\.pdf \(File too large\)/);
    assert.doesNotMatch(notice, /boq\.xlsx/);
  });

  it('New Quotation: the send buttons need a region (Technical Office) or a question (Costing)', () => {
    assert.equal(intakeSendBlocker('draft', { marketRegion: '', question: '' }), null);
    assert.match(intakeSendBlocker('technical_office', { marketRegion: '', question: '' }) ?? '', /region/);
    assert.equal(intakeSendBlocker('technical_office', { marketRegion: 'LOCAL', question: '' }), null);
    assert.match(intakeSendBlocker('costing', { marketRegion: '', question: '   ' }) ?? '', /question/);
    assert.equal(intakeSendBlocker('costing', { marketRegion: '', question: 'Copper price?' }), null);
  });

  it('New Quotation: after creating, sends to the Technical Office or to Costing; a failed send stays a draft', async () => {
    const calls: Array<[string, FlowActionInput]> = [];
    const runAction = async (id: string, input: FlowActionInput) => void calls.push([id, input]);
    assert.deepEqual(await sendCreatedQuotation({ runAction }, 'inq-1', 'draft', { marketRegion: 'LOCAL', priority: 'NORMAL', question: '' }), { sent: false });
    assert.equal(calls.length, 0, 'Save draft sends nothing');

    assert.deepEqual(await sendCreatedQuotation({ runAction }, 'inq-1', 'technical_office', { marketRegion: 'EXPORT_EUROPE', priority: 'URGENT', question: '' }), { sent: true });
    assert.deepEqual(calls[0], ['inq-1', { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }]);

    assert.deepEqual(await sendCreatedQuotation({ runAction }, 'inq-2', 'costing', { marketRegion: '', priority: 'NORMAL', question: '  Copper price?  ' }), { sent: true });
    assert.deepEqual(calls[1], ['inq-2', { action: 'send_to_costing', comment: 'Copper price?' }]);

    const failed = await sendCreatedQuotation(
      {
        runAction: async () => {
          throw new Error('Choose the market region before sending to the Technical Office.');
        },
      },
      'inq-3',
      'technical_office',
      { marketRegion: '', priority: 'NORMAL', question: '' }
    );
    assert.equal(failed.sent, false);
    assert.match(failed.notice ?? '', /^Saved as a draft, not sent to the Technical Office: Choose the market region/);
  });

  it('New Quotation screen: named New Quotation, with Save draft, Send to Costing and Send to Technical Office', () => {
    const intake = readFileSync('src/components/inquiry-quotation/RfqIntakeWorkspace.tsx', 'utf8');
    assert.match(intake, /title="New quotation"/);
    assert.doesNotMatch(intake, /NEW REQUEST|Create request with/);
    assert.match(intake, /data-testid="intake-save-draft"[\s\S]{0,120}Save draft/);
    assert.match(intake, /className="eq-btn[^"]*"[\s\S]{0,200}submit\('technical_office'\)[\s\S]{0,400}Send to Technical Office/);
    assert.match(intake, /disabled=\{!ready \|\| !canSend \|\| !marketRegion/, 'Send to Technical Office needs the region');
    assert.match(intake, /Question for Costing \*/);
    const page = readFileSync('src/components/internal/SalesQuotations.tsx', 'utf8');
    assert.doesNotMatch(page, /RFQ Intake|>\s*New Inquiry\s*</);
    assert.match(page, /if \(mode !== 'draft'\)[\s\S]{0,700}\?tab=technical_path&inquiry=/, 'a sent quotation opens in the Quotations list, where it shows where it is now');
    const menu = readFileSync('src/app/internalNavMenu.ts', 'utf8');
    assert.match(menu, /key: 'new_inquiry'[^\n]*label: 'New Quotation'/);
  });

  it('the Sales Quotations list is the Technical Office path list, and its old deep link still opens it', () => {
    const route = readFileSync('src/app/salesWorkspaceRoute.ts', 'utf8');
    assert.match(route, /'technical_path'/);
    const view = readFileSync('src/components/internal/SalesQuotationsView.tsx', 'utf8');
    assert.match(view, /<SalesTechnicalPathWorkspace/);
  });

  it('the path bar follows the inquiry open in Inquiries & Quotes, including a new version just copied', () => {
    const page = readFileSync('src/components/internal/SalesQuotationsView.tsx', 'utf8');
    assert.match(page, /onOpenInquiry=\{\(id, changeNo\) => setOpen\(\{ id, changeNo \}\)\}/);
    assert.match(page, /<WhereNowBar\s+inquiryId=\{open\.id\}\s+reloadKey=\{open\.changeNo\}/);
    assert.match(page, /\[jwtToken, inquiryId, reloadKey(?:, ownReload)?\]/, 'the bar reloads after a change');
    const workspace = readFileSync('src/components/inquiry-quotation/InquiryQuotationWorkspace.tsx', 'utf8');
    assert.match(workspace, /onOpenInquiryRef\.current\?\.\(screen === 'detail' && openId \? openId : null, refreshKey\)/);
    // A copy to a new version opens the new version (setOpenId) and bumps refreshKey.
    assert.match(workspace, /handleInquiryChanged = useCallback\(\(inquiry: CommercialInquiryDto\) => \{\s*setOpenId\(inquiry\.id\);\s*setRefreshKey/);
  });
});
