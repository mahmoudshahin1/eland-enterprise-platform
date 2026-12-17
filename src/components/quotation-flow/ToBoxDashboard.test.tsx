import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import type { FlowListRow } from '../../services/quotationFlowApiService';
import {
  BOX_TABS,
  EMPTY_FILTER,
  LIVE_DEFAULT_VIEW,
  TAB_STATUSES,
  agoText,
  canTakeRow,
  counterTarget,
  filterIsSet,
  filterQuery,
  liveView,
  rowDialogActions,
  selectedCounter,
} from './ToFlowModel';
import { ToFlowFilters, ToFlowTable, ToRowActions } from './ToFlowParts';
import { STATUS_DOT_COLOR, StatusDot, toStatusTone } from './FlowBits';
import { BOX_COLUMNS } from './TechnicalOfficeQuotationBox';
import { RingButton } from './TechnicalOfficeLiveDashboard';
import { initialTechnicalOfficeTab } from '../../domain/technicalOfficeTabs';

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const row = (over: Partial<FlowListRow> = {}): FlowListRow => ({
  inquiryId: 'inq-1',
  inquiryNumber: 'Q26-00042',
  versionNo: 2,
  isUpdate: true,
  customerName: 'Nile Contracting',
  projectName: 'Substation 4',
  customerReference: null,
  lineCount: 3,
  marketRegion: 'LOCAL',
  marketRegionLabel: 'Local',
  priority: 'NORMAL',
  stage: 'TECHNICAL_OFFICE',
  stageLabel: 'Technical Office',
  toStatus: 'IN_BOX',
  toStatusLabel: 'In the box',
  whereNow: 'Technical Office box',
  holderUserId: null,
  holderName: null,
  engineerName: null,
  trxDate: '2026-12-14T08:00:00.000Z',
  attachmentCount: 2,
  salesUserName: 'Sara',
  stageEnteredAt: '2026-12-15T08:00:00.000Z',
  lastComment: null,
  lastAction: 'send_to_technical_office',
  lastActionAt: '2026-12-15T08:00:00.000Z',
  releasedAt: null,
  counters: {
    totalWorkingDays: 4.5,
    technicalOfficeWorkingDays: 1,
    technicalOfficeDueDays: 3,
    technicalOfficeTone: 'ON_TIME',
    departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 },
    holdWorkingDays: 0,
  },
  ...over,
});

const engineer = { id: 'e1', roles: ['TECHNICAL_OFFICE_ENGINEER'] };
const manager = { id: 'm1', roles: ['TECHNICAL_OFFICE_MANAGER'] };

describe('Engineer box: tabs, counters and filters (B1, B2, B5)', () => {
  it('has the tabs Box, My work, All and Done; All lists everyone', () => {
    assert.deepEqual(BOX_TABS.map((t) => t.label), ['Box', 'My work', 'All', 'Done']);
    assert.deepEqual(BOX_TABS.map((t) => t.scope), ['box', 'mine', 'all', 'done']);
  });

  it('each counter opens its tab and filter', () => {
    const f = { ...EMPTY_FILTER, region: 'LOCAL' as const, status: 'IN_PROGRESS', lateOnly: true };
    assert.deepEqual(counterTarget('inBox', f), { tab: 'box', filter: { ...f, status: '', lateOnly: false, engineerId: '' } });
    assert.equal(counterTarget('myWork', f).tab, 'mine');
    const hold = counterTarget('onHold', f);
    assert.equal(hold.tab, 'all');
    assert.equal(hold.filter.status, 'ON_HOLD');
    assert.equal(hold.filter.region, 'LOCAL', 'the region filter stays');
    const late = counterTarget('late', EMPTY_FILTER);
    assert.equal(late.tab, 'all');
    assert.equal(late.filter.lateOnly, true);
    assert.equal(selectedCounter(late.tab, late.filter), 'late');
    assert.equal(selectedCounter(hold.tab, hold.filter), 'onHold');
    assert.equal(selectedCounter('done', EMPTY_FILTER), null);
  });

  it('filters become the query; empty and unticked ones are sent as empty', () => {
    const q = filterQuery({ ...EMPTY_FILTER, customer: 'Nile', dateFrom: '2026-12-01', hasAttachments: true });
    assert.equal(q.customer, 'Nile');
    assert.equal(q.dateFrom, '2026-12-01');
    assert.equal(q.hasAttachments, true);
    assert.equal(q.lateOnly, false);
    assert.equal(filterIsSet(EMPTY_FILTER), false);
    assert.equal(filterIsSet({ ...EMPTY_FILTER, lateOnly: true }), true);
    assert.deepEqual(TAB_STATUSES.done, ['RELEASED', 'RETURNED_TO_SALES', 'REJECTED']);
  });

  it('the full filter bar shows every filter of the plan', () => {
    const html = renderToString(
      <ToFlowFilters
        value={EMPTY_FILTER}
        onChange={() => undefined}
        extended={{ statuses: TAB_STATUSES.all, options: { salesAgents: [{ id: 's1', name: 'Sara' }], engineers: [{ id: 'e2', name: 'Omar', marketRegion: 'LOCAL', teamName: 'Local' }] } }}
      />
    );
    for (const text of ['Region', 'Priority', 'Status', 'Sales agent', 'Engineer', 'Customer', 'Ref No', 'From', 'To', 'Search', 'Has attachments', 'Late only', 'Sara', 'Omar', 'Nobody (in the box)', 'On hold']) {
      assert.ok(html.includes(text), text);
    }
    const plain = renderToString(<ToFlowFilters value={EMPTY_FILTER} onChange={() => undefined} />);
    assert.ok(!plain.includes('Late only'), 'other lists keep the short filter bar');
  });
});

describe('Engineer box: columns and row actions (B3, B4)', () => {
  it('Take is the first column; Done has no Take', () => {
    for (const tab of ['box', 'mine', 'all'] as const) assert.equal(BOX_COLUMNS[tab][0], 'take');
    assert.ok(!BOX_COLUMNS.done.includes('take'));
    for (const c of ['trxDate', 'engineer', 'status', 'days', 'statusDate', 'files'] as const) assert.ok(BOX_COLUMNS.all.includes(c), c);
  });

  it('Take is enabled for a box row and disabled when someone holds it', () => {
    const take = { canTake: (r: FlowListRow) => canTakeRow(r, engineer), onTake: () => undefined, takingId: null };
    const free = renderToString(<ToFlowTable caption="Box" columns={['take', 'quotation']} rows={[row()]} emptyText="" onOpen={() => undefined} take={take} />);
    assert.match(free, /<button[^>]*title="Take Q26-00042 V2"/);
    assert.doesNotMatch(free, /<button[^>]*disabled=""[^>]*aria-label="Take/);
    const held = row({ toStatus: 'IN_PROGRESS', toStatusLabel: 'In progress', holderUserId: 'e2', holderName: 'Omar', engineerName: 'Omar' });
    const html = renderToString(<ToFlowTable caption="All" columns={['take', 'engineer']} rows={[held]} emptyText="" onOpen={() => undefined} take={take} />);
    assert.match(html, /disabled=""/);
    assert.match(html, /Held by Omar/);
  });

  it('shows Trx date, engineer or In the box, status dot, both counters, status date and files', () => {
    const html = renderToString(
      <ToFlowTable caption="All" columns={['trxDate', 'engineer', 'status', 'days', 'statusDate', 'files']} rows={[row()]} emptyText="" onOpen={() => undefined} />
    );
    assert.match(html, /In the box/);
    assert.match(html, /data-status="IN_BOX"/);
    assert.match(html, /Total <!-- -->4\.5 d/);
    assert.match(html, /1 d<!-- --> \/ <!-- -->3/);
    assert.match(html, /2 files attached/);
    const none = renderToString(<ToFlowTable caption="All" columns={['files']} rows={[row({ attachmentCount: 0 })]} emptyText="" onOpen={() => undefined} />);
    assert.match(none, /No files/);
  });

  it('status colours: grey box, blue in progress, yellow hold, orange returned, green released, red rejected', () => {
    assert.equal(toStatusTone('IN_BOX'), 'neutral');
    assert.equal(toStatusTone('IN_PROGRESS'), 'info');
    assert.equal(toStatusTone('ON_HOLD'), 'warning');
    assert.equal(toStatusTone('RETURNED_TO_SALES'), 'copper');
    assert.equal(toStatusTone('RELEASED'), 'success');
    assert.equal(toStatusTone('REJECTED'), 'error');
    assert.equal(STATUS_DOT_COLOR.IN_PROGRESS, '#0050a2');
    assert.equal(STATUS_DOT_COLOR.RELEASED, '#16a34a');
    assert.match(renderToString(<StatusDot toStatus="ON_HOLD" label="On hold" />), /On hold/);
  });

  it('row actions: Open for all, Assign for the manager, Delegate and Return to box for the holder', () => {
    assert.deepEqual(rowDialogActions(row(), engineer), []);
    assert.deepEqual(rowDialogActions(row(), manager), ['assign']);
    const mine = row({ toStatus: 'IN_PROGRESS', holderUserId: 'e1' });
    assert.deepEqual(rowDialogActions(mine, engineer), ['delegate', 'return_to_box']);
    assert.deepEqual(rowDialogActions(mine, { id: 'e3', roles: ['TECHNICAL_OFFICE_ENGINEER'] }), [], 'not the holder');
    assert.deepEqual(rowDialogActions(mine, manager), ['assign'], 'the manager reassigns with Assign');
    const html = renderToString(<ToRowActions row={mine} actions={['delegate', 'return_to_box']} onOpen={() => undefined} onAction={() => undefined} />);
    assert.match(html, /Open/);
    assert.match(html, /Delegate/);
    assert.match(html, /Return to box/);
  });
});

describe('Box refresh and landing (B6, B7)', () => {
  it('the box refreshes every 30 seconds, and the timer skips a hidden tab', () => {
    const box = read('src/components/quotation-flow/TechnicalOfficeQuotationBox.tsx');
    assert.match(box, /BOX_REFRESH_MS = 30_000/);
    assert.match(box, /useVisibleInterval\(\(\) => void refreshAll\(\), BOX_REFRESH_MS/);
    const parts = read('src/components/quotation-flow/ToFlowParts.tsx');
    assert.match(parts, /document\.visibilityState !== 'hidden'/);
    assert.match(parts, /addEventListener\('visibilitychange'/);
    assert.match(parts, /removeEventListener\('visibilitychange'/);
  });

  it('the manager lands on the live dashboard and an engineer on the box; admins keep the dashboard', () => {
    const shell = read('src/components/internal/TechnicalOffice.tsx');
    assert.match(shell, /initialTechnicalOfficeTab\(rawTab, viewer\)/);
    const base = { manager: false, systemAdmin: false, canSeeManagerView: false, canSeeQuotationBox: true, canSeeLiveDashboard: false };
    assert.equal(initialTechnicalOfficeTab('', { ...base, engineerOnly: false, manager: true, canSeeLiveDashboard: true }), 'quotations-live');
    assert.equal(initialTechnicalOfficeTab('', { ...base, engineerOnly: true }), 'quotations');
    assert.equal(initialTechnicalOfficeTab('', { ...base, engineerOnly: false, systemAdmin: true, canSeeManagerView: true, canSeeLiveDashboard: true }), 'dashboard');
  });
});

describe('Manager dashboard (B8)', () => {
  it('a click on a ring, card, team box or engineer filters the table', () => {
    assert.deepEqual(liveView({ kind: 'region', region: 'EXPORT_EUROPE', label: 'Export Europe' }).filter.region, 'EXPORT_EUROPE');
    assert.equal(liveView({ kind: 'region', region: '', label: 'Total' }), LIVE_DEFAULT_VIEW);
    assert.equal(liveView({ kind: 'card', card: 'returnedToSales' }).scope, 'returned');
    const rejected = liveView({ kind: 'card', card: 'rejectedToday' });
    assert.deepEqual([rejected.scope, rejected.filter.status], ['done_today', 'REJECTED']);
    const released = liveView({ kind: 'card', card: 'releasedToday' });
    assert.deepEqual([released.scope, released.filter.status], ['done_today', 'RELEASED']);
    assert.equal(liveView({ kind: 'card', card: 'late' }).filter.lateOnly, true);
    assert.equal(liveView({ kind: 'card', card: 'inBox' }).scope, 'box');
    const team = liveView({ kind: 'teamBox', region: 'LOCAL', label: 'Local' });
    assert.deepEqual([team.scope, team.filter.region], ['box', 'LOCAL']);
    const eng = liveView({ kind: 'engineer', userId: 'e7', name: 'Omar' });
    assert.deepEqual([eng.scope, eng.filter.engineerId, eng.label], ['all', 'e7', 'Held by Omar']);
  });

  it('says how long ago it was updated', () => {
    const now = Date.parse('2026-12-16T10:00:00.000Z');
    assert.equal(agoText('2026-12-16T10:00:00.000Z', now), 'just now');
    assert.equal(agoText('2026-12-16T09:59:35.000Z', now), '25 s ago');
    assert.equal(agoText('2026-12-16T09:57:00.000Z', now), '3 min ago');
    assert.equal(agoText('2026-12-16T07:00:00.000Z', now), '3 h ago');
    assert.equal(agoText(null, now), '');
  });

  it('rings carry a label, both counts and a legend-ready split; the screen has every card and team columns', () => {
    const ring = renderToString(<RingButton label="Total" newCount={3} updates={1} selected onClick={() => undefined} />);
    assert.match(ring, /aria-pressed="true"/);
    assert.match(ring, /Total: 3 new, 1 updates today/);
    assert.match(ring, /3<!-- --> new · <!-- -->1<!-- --> updates/);
    const live = read('src/components/quotation-flow/TechnicalOfficeLiveDashboard.tsx');
    for (const label of ['In the box', 'In progress', 'Returned to Sales', 'On hold', 'At Procurement', 'Rejected today', 'Released today', 'label="Late"', 'Completion today', 'New and updates today', 'label="Total"']) {
      assert.ok(live.includes(label), label);
    }
    assert.match(live, /data\.teams\.map/);
    assert.match(live, /Done today/);
    assert.match(live, /Oldest/);
  });
});
