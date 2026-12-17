import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import type { FlowListRow } from '../../services/quotationFlowApiService';
import {
  ENGINEER_CARDS,
  EMPTY_FILTER,
  LIST_STATUSES,
  LIVE_DEFAULT_VIEW,
  agoText,
  canTakeRow,
  engineerCardView,
  engineerListQuery,
  filterIsSet,
  filterQuery,
  isEngineerCard,
  liveView,
  rowDialogActions,
} from './ToFlowModel';
import { ToFlowFilters, ToFlowTable, ToRowActions } from './ToFlowParts';
import { STATUS_DOT_COLOR, StatusDot, toStatusTone } from './FlowBits';
import { boxColumns } from './TechnicalOfficeQuotationBox';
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

describe('Engineer box: the cards are the filter (B1, B2, B5, items 1, 15)', () => {
  it('has six cards and no Box / My work / All / Done tabs; Done today is one of them', () => {
    assert.deepEqual(ENGINEER_CARDS, ['inBox', 'myWork', 'onHold', 'nearLimit', 'late', 'doneToday']);
    assert.equal(isEngineerCard('doneToday'), true);
    assert.equal(isEngineerCard('done'), false);
    const box = read('src/components/quotation-flow/EngineerQuotationBox.tsx');
    assert.doesNotMatch(box, /role="tablist"/);
  });

  it('each card picks its list; the other filters stay', () => {
    const f = { ...EMPTY_FILTER, region: 'LOCAL' as const, status: 'IN_PROGRESS', lateOnly: true };
    const inBox = engineerListQuery(engineerCardView('inBox'), f);
    assert.deepEqual([inBox.scope, inBox.status, inBox.lateOnly, inBox.region], ['box', '', false, 'LOCAL']);
    const mine = engineerListQuery(engineerCardView('myWork'), f);
    assert.deepEqual([mine.scope, mine.status], ['mine', 'IN_PROGRESS'], 'a status the card lists is kept');
    const hold = engineerListQuery(engineerCardView('onHold'), f);
    assert.deepEqual([hold.scope, hold.status, hold.region], ['all', 'ON_HOLD', 'LOCAL']);
    const late = engineerListQuery(engineerCardView('late'), EMPTY_FILTER);
    assert.deepEqual([late.scope, late.lateOnly], ['all', true]);
    const near = engineerListQuery(engineerCardView('nearLimit'), EMPTY_FILTER);
    assert.deepEqual([near.scope, near.nearOnly], ['mine', true]);
    const done = engineerListQuery(engineerCardView('doneToday'), f);
    assert.deepEqual([done.scope, done.status], ['done_today', ''], 'an open status does not narrow the done list');
  });

  it('filters become the query; empty and unticked ones are sent as empty', () => {
    const q = filterQuery({ ...EMPTY_FILTER, customer: 'Nile', dateFrom: '2026-12-01', hasAttachments: true });
    assert.equal(q.customer, 'Nile');
    assert.equal(q.dateFrom, '2026-12-01');
    assert.equal(q.hasAttachments, true);
    assert.equal(q.lateOnly, false);
    assert.equal(filterIsSet(EMPTY_FILTER), false);
    assert.equal(filterIsSet({ ...EMPTY_FILTER, lateOnly: true }), true);
    assert.deepEqual(LIST_STATUSES.done, ['RELEASED', 'RETURNED_TO_SALES', 'REJECTED']);
  });

  it('the full filter bar (under More filters) shows every filter of the plan', () => {
    const html = renderToString(
      <ToFlowFilters
        value={EMPTY_FILTER}
        onChange={() => undefined}
        startOpen
        extended={{ statuses: LIST_STATUSES.open, options: { salesAgents: [{ id: 's1', name: 'Sara' }], engineers: [{ id: 'e2', name: 'Omar', marketRegion: 'LOCAL', teamName: 'Local' }] } }}
      />
    );
    for (const text of ['Region', 'Priority', 'Status', 'Sales agent', 'Engineer', 'Customer', 'Ref No', 'From', 'To', 'Search', 'Has attachments', 'Late only', 'Sara', 'Omar', 'Nobody (in the box)', 'On hold']) {
      assert.ok(html.includes(text), text);
    }
    const plain = renderToString(<ToFlowFilters value={EMPTY_FILTER} onChange={() => undefined} />);
    assert.ok(!plain.includes('Late only'), 'other lists keep the short filter bar');
    const closed = renderToString(<ToFlowFilters value={EMPTY_FILTER} onChange={() => undefined} extended={{ statuses: LIST_STATUSES.open, options: null }} />);
    assert.match(closed, /More filters/);
    assert.ok(!closed.includes('Late only'), 'advanced filters stay behind More filters');
  });
});

describe('Engineer box: columns and row actions (B3, B4)', () => {
  it('Take is the first column; Done today has no Take', () => {
    for (const card of ['inBox', 'myWork', 'onHold', 'nearLimit', 'late'] as const) assert.equal(boxColumns(card)[0], 'take');
    assert.ok(!boxColumns('doneToday').includes('take'));
    for (const c of ['trxDate', 'engineer', 'status', 'days', 'statusDate', 'files'] as const) assert.ok(boxColumns('late').includes(c), c);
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
  it('the box refreshes live (polling every 30 seconds while the stream is down), and skips a hidden tab', () => {
    const box = read('src/components/quotation-flow/EngineerQuotationBox.tsx');
    assert.match(box, /BOX_REFRESH_MS = 30_000/);
    assert.match(box, /useLiveRefresh\(BOX_TOPICS, \(\) => void list\.reload\(\), \{ fallbackMs: BOX_REFRESH_MS/);
    assert.match(read('src/services/live/liveRefresh.ts'), /document\.visibilityState !== 'hidden'/);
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

  it('a received-today ring opens today\'s arrivals in its region; the meter\'s "not done" opens those still open (review fix)', () => {
    const ring = liveView({ kind: 'received', region: 'EXPORT_AFRICA', label: 'Export Africa' });
    assert.deepEqual([ring.scope, ring.filter.region, ring.label], ['received_today', 'EXPORT_AFRICA', 'Received today: Export Africa']);
    const all = liveView({ kind: 'received', region: '', label: 'All regions' });
    assert.deepEqual([all.scope, all.filter.region, all.label], ['received_today', '', 'Received today']);
    const open = liveView({ kind: 'received', region: '', label: '', openOnly: true });
    assert.deepEqual([open.scope, open.label], ['received_today_open', 'Received today, not done yet']);
    const live = read('src/components/quotation-flow/TechnicalOfficeLiveDashboard.tsx');
    assert.match(live, /kind: 'received', region: r\.value/);
    assert.match(live, /onPickOpen=\{\(\) => pick\('received:open', \{ kind: 'received', region: '', label: '', openOnly: true \}\)\}/);
    assert.ok(!live.includes('Refreshes every 30 seconds'));
  });

  it('says how long ago it was updated', () => {
    const now = Date.parse('2026-12-16T10:00:00.000Z');
    assert.equal(agoText('2026-12-16T10:00:00.000Z', now), 'just now');
    assert.equal(agoText('2026-12-16T09:59:35.000Z', now), '25 s ago');
    assert.equal(agoText('2026-12-16T09:57:00.000Z', now), '3 min ago');
    assert.equal(agoText('2026-12-16T07:00:00.000Z', now), '3 h ago');
    assert.equal(agoText(null, now), '');
  });

  it('rings show done and not done of what came today; the screen has every card and team columns (item 16)', () => {
    const ring = renderToString(<RingButton label="Total" newCount={3} updates={1} done={2} selected onClick={() => undefined} />);
    assert.match(ring, /aria-pressed="true"/);
    assert.match(ring, /Total: 4 received today \(3 new, 1 updates\), 2 done, 2 not done/);
    assert.match(ring, /3<!-- --> new · <!-- -->1<!-- --> updates/);
    assert.match(ring, /2<!-- --> done/);
    const live = read('src/components/quotation-flow/TechnicalOfficeLiveDashboard.tsx');
    for (const label of ['In the box', 'In progress', 'Returned to Sales', 'On hold', 'At Procurement', 'Close to the limit', 'label="Late"', 'Done today', 'Not done (open)', 'VIP cable requests', 'label="Total"']) {
      assert.ok(live.includes(label), label);
    }
    const panels = read('src/components/quotation-flow/LiveDashboardPanels.tsx');
    assert.match(panels, /teams\.map/);
    assert.match(panels, /Oldest/);
  });
});
