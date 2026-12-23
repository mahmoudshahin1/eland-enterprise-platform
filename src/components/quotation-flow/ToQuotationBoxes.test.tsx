import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { HttpError } from '../../api/httpClient';
import type { FlowListRow } from '../../services/quotationFlowApiService';
import { chipToneClass, clockTime, donutArcs, isFlowConflict, rowFlowActions } from './ToFlowModel';
import { ToDonut, ToFlowTable } from './ToFlowParts';
import { deptActions, isDeptBoxDepartment } from './DeptBoxModel';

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
  priority: 'URGENT',
  stage: 'TECHNICAL_OFFICE',
  stageLabel: 'Technical Office',
  toStatus: 'IN_BOX',
  toStatusLabel: 'In the box',
  whereNow: 'Technical Office box',
  holderUserId: null,
  holderName: null,
  salesUserName: 'Sara',
  stageEnteredAt: '2026-12-15T08:00:00.000Z',
  lastComment: null,
  lastAction: 'send_to_technical_office',
  lastActionAt: '2026-12-15T08:00:00.000Z',
  releasedAt: null,
  counters: {
    totalWorkingDays: 1,
    technicalOfficeWorkingDays: 1,
    technicalOfficeDueDays: 3,
    technicalOfficeTone: 'ON_TIME',
    departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 },
    holdWorkingDays: 0,
  },
  ...over,
});

describe('Technical Office box: row buttons follow the same rule as the server', () => {
  it('every engineer may Take from the box; only the manager or an admin may also Assign', () => {
    assert.deepEqual(rowFlowActions(row(), { id: 'e1', roles: ['TECHNICAL_OFFICE_ENGINEER'] }), ['take']);
    const manager = rowFlowActions(row(), { id: 'm1', roles: ['TECHNICAL_OFFICE_MANAGER'] });
    assert.ok(manager.includes('take') && manager.includes('assign'));
    assert.ok(rowFlowActions(row(), { id: 'a1', roles: ['SYSTEM_ADMINISTRATOR'] }).includes('assign'));
    assert.deepEqual(rowFlowActions(row(), { id: 'p1', roles: ['PROCUREMENT_USER'] }), []);
    assert.deepEqual(rowFlowActions(row(), { roles: ['TECHNICAL_OFFICE_ENGINEER'] }), [], 'no user id, no buttons');
  });

  it('a quotation someone holds cannot be taken; the manager can still assign it', () => {
    const held = row({ toStatus: 'IN_PROGRESS', holderUserId: 'e2' });
    assert.ok(!rowFlowActions(held, { id: 'e1', roles: ['TECHNICAL_OFFICE_ENGINEER'] }).includes('take'));
    assert.ok(rowFlowActions(held, { id: 'm1', roles: ['TECHNICAL_OFFICE_MANAGER'] }).includes('assign'));
    const atProcurement = row({ stage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT', holderUserId: 'e2' });
    assert.ok(!rowFlowActions(atProcurement, { id: 'm1', roles: ['TECHNICAL_OFFICE_MANAGER'] }).includes('assign'));
  });

  it('a 409 from the server means someone else took it first', () => {
    assert.equal(isFlowConflict(new HttpError('x', { status: 409, error: 'Someone already took this quotation.', code: 'CONFLICT' })), true);
    assert.equal(isFlowConflict(new HttpError('x', { status: 403, error: 'Forbidden', code: 'FORBIDDEN' })), false);
    assert.equal(isFlowConflict(new Error('network')), false);
  });
});

describe('Technical Office dashboards: pieces', () => {
  it('shows the update time as HH:MM:SS', () => {
    assert.match(clockTime(new Date(2026, 11, 16, 9, 5, 7)), /^09:05:07$/);
    assert.equal(clockTime('not a date'), '');
  });

  it('donut arcs share the full circle; nothing is drawn when all counts are 0', () => {
    const arcs = donutArcs(
      [
        { label: 'New', value: 3, color: '#0050a2' },
        { label: 'Updates', value: 1, color: '#f05335' },
      ],
      100
    );
    assert.deepEqual(arcs.map((a) => [a.label, a.length, a.offset]), [['New', 75, -0], ['Updates', 25, -75]]);
    assert.deepEqual(donutArcs([{ label: 'New', value: 0, color: '#000' }], 100), []);
    const svg = renderToString(<ToDonut label="Local" segments={[{ label: 'New', value: 2, color: '#0050a2' }]} center={2} />);
    assert.match(svg, /<svg/);
    assert.match(svg, /stroke-dasharray/);
  });

  it('quotation chips are red when late and green when done', () => {
    assert.match(chipToneClass('LATE'), /red/);
    assert.match(chipToneClass('DONE'), /green/);
  });

  it('the list shows number, version, priority and the empty text', () => {
    const html = renderToString(<ToFlowTable caption="Box" columns={['quotation', 'priority', 'counter']} rows={[row()]} emptyText="Empty" onOpen={() => undefined} />);
    assert.match(html, /Q26-00042/);
    assert.match(html, /V<!-- -->2/);
    assert.match(html, /Urgent/);
    const empty = renderToString(<ToFlowTable caption="Box" columns={['quotation']} rows={[]} emptyText="The box is empty." onOpen={() => undefined} />);
    assert.match(empty, /The box is empty\./);
  });
});

describe('Department boxes', () => {
  it('shows only the department’s own steps, and only when the server lists them', () => {
    assert.deepEqual(deptActions('procurement', ['procurement_reply', 'take']), ['procurement_reply']);
    assert.deepEqual(deptActions('procurement', []), []);
    assert.deepEqual(deptActions('costing', ['costing_complete', 'costing_reply']), ['costing_reply', 'costing_complete']);
    assert.deepEqual(deptActions('planning', ['release']), []);
    assert.equal(isDeptBoxDepartment('planning'), true);
    assert.equal(isDeptBoxDepartment('sales'), false);
  });
});

describe('Where the boxes live', () => {
  it('Technical Office: Quotation box for the TO roles, the Dashboard and Incoming pages for the manager (R3), existing tabs kept', () => {
    const shell = read('src/components/internal/TechnicalOffice.tsx');
    // The tab list and the landing tab come from the pure rules in technicalOfficeTabs.ts (tested there).
    assert.match(shell, /items=\{technicalOfficeTabs\(viewer\)/);
    assert.match(shell, /initialTechnicalOfficeTab\(rawTab, viewer\)/);
    for (const kept of ['<TechnicalOfficeDashboardS1', '<TechnicalOfficeDispatchQueueS2', '<TechnicalManagerOverviewS5', '<TechnicalOfficeMyWorkS6']) {
      assert.ok(shell.includes(kept), kept);
    }
    // The manager has his own Dashboard and Incoming pages; his old links redirect; the Design Workbench gave way to VIP Custom Cables.
    assert.ok(shell.includes('<TechnicalOfficeManagerDashboard />'));
    assert.ok(shell.includes('<TechnicalOfficeIncomingPage key={searchParams.toString()} />'));
    assert.match(shell, /managerLegacyLink\(searchParams\.toString\(\), overviewLinkAccess\(roleCodes, hasPermission\)\.sales\)/);
    assert.ok(!shell.includes('<TechnicalOfficeLiveDashboard'));
    assert.ok(!shell.includes('<TeDesignWorkbench'));
  });

  it('the manager pages refresh when the work changes, and have a Refresh button', () => {
    const incoming = read('src/components/quotation-flow/useIncomingPage.ts');
    assert.match(incoming, /useLiveRefresh\(INCOMING_TOPICS, \(\) => void load\(page\), \{ fallbackMs: INCOMING_REFRESH_MS/);
    assert.match(read('src/components/dashboard/useDashboardData.ts'), /export function useTechnicalOfficeManagerHome\(period: OverviewPeriod\)/);
    assert.match(read('src/components/quotation-flow/TechnicalOfficeManagerDashboard.tsx'), /useTechnicalOfficeManagerHome\(period\)/);
    const hooks = read('src/components/dashboard/useDashboardData.ts');
    assert.match(hooks, /DASHBOARD_REFRESH_MS = 30_000/);
    assert.match(hooks, /useLiveRefresh\(DASHBOARD_TOPICS, \(\) => void refresh\(\), \{ fallbackMs: refreshMs/);
    assert.match(read('src/components/dashboard/DashboardShell.tsx'), /Updated \{agoText\(generatedAt, nowMs\)\}/);
    const parts = read('src/components/quotation-flow/ToFlowParts.tsx');
    assert.match(parts, /setInterval\(/);
    assert.match(parts, /clearInterval\(/);
  });

  it('Costing keeps its workspace by default and opens the box with ?tab=quotation_box', () => {
    const hub = read('src/components/internal/CostingHub.tsx');
    assert.match(hub, /COSTING_QUOTATION_BOX_TAB = 'quotation_box'/);
    assert.match(hub, /<CustomCableQueue stage="costing"/);
    assert.match(hub, /<CostingWorkspaceShell token=\{jwtToken\} \/>/);
    // R5: a link may open the box on its releases or its questions (?scope=, the Costing home page's cards).
    assert.match(hub, /<DepartmentQuotationBox key=\{`\$\{scopeParam\}:\$\{lateParam\}`\} department="costing" initialScope=\{scopeParam\} initialLate=\{lateParam\}/); // 6L: the Late rule is part of the box's address
  });

  it('Procurement and Planning have their own pages with their boxes (?inquiry= opens one)', () => {
    const page = read('src/components/internal/DepartmentBoxPage.tsx');
    assert.match(page, /searchParams\.get\('inquiry'\)/);
    assert.match(page, /<DepartmentQuotationBox key=\{`\$\{department\}:\$\{lateParam\}`\} department=\{department\} initialLate=\{lateParam\}/); // 6L: the Late rule is part of the box's address
    const app = read('src/app/InternalPortalPages.tsx');
    assert.match(app, /internalTab === 'procurement_box' && <DepartmentBoxPage department="procurement" \/>/);
    assert.match(app, /internalTab === 'planning_box' && <DepartmentBoxPage department="planning" \/>/);
  });
});
