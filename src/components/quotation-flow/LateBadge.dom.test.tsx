/**
 * R13 step 6L (LR6, LR7), pressed in a real DOM (jsdom) with a mocked server: the one Late mark.
 * Every list shows the Late word and a quiet row tint only for a row the SERVER marked `late`, and nothing for a row it did not
 * (the screen never works the rule out). The lists covered: the Technical Office list, the Costing and Procurement boxes
 * (the word beside the number), the Sales list, and the Assign table. Then the Workflow notifications switch of the late
 * notice: Bell and Email switch only that event, and there is no WhatsApp switch for it.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { DepartmentQuotationBox } from './DepartmentQuotationBox';
import { ToFlowTable } from './ToFlowParts';
import { AssignTable } from './AssignParts';
import { LateBadge, lateRowClass } from './LateBadge';
import { SalesQuotations } from '../internal/SalesQuotations';
import { WorkflowNotificationSwitches } from '../internal/WorkflowNotificationSwitches';
import type { FlowListRow } from '../../services/quotationFlowApiService';
import type { AssignRow } from '../../services/technicalOfficeDashboardApiService';
import { overviewCardLink } from '../dashboard/dashboardLinks';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_MANAGER'], permissions: { costingPricing: true } };
const procurement: TestUser = { id: 'p1', fullName: 'Pia Procurement', roles: ['PROCUREMENT_MANAGER'], permissions: { procurementCosting: true } };
const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const admin: TestUser = { id: 'a1', fullName: 'Ada Admin', roles: ['SYSTEM_ADMINISTRATOR'], permissions: { adminWorkflows: true } };
const pathOf = (url: string) => url.split('?')[0];

const counters = {
  totalWorkingDays: 9,
  technicalOfficeWorkingDays: 1,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'DONE',
  departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 8 },
  holdWorkingDays: 0,
};
const flowRow = (over: Record<string, unknown> = {}) =>
  ({
    inquiryId: 'inq-1',
    inquiryNumber: 'QUO26-00001',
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
    stageEnteredAt: '2026-12-01T08:00:00.000Z',
    lastComment: null,
    lastAction: 'release',
    lastActionAt: '2026-12-01T08:00:00.000Z',
    releasedAt: '2026-12-01T08:00:00.000Z',
    counters,
    versions: [],
    departmentNow: { department: 'COSTING', label: 'Costing', workingDays: 8 },
    ...over,
  }) as unknown as FlowListRow;

const LATE = { late: true, lateDepartment: 'COSTING' };
const mark = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[data-testid="late-badge"]'));
const rowOf = (host: HTMLElement, number: string) => Array.from(host.querySelectorAll<HTMLElement>('tbody tr')).find((r) => r.textContent?.includes(number));

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

describe('R13 6L: the Late mark is shown only where the server says late', { skip }, () => {
  it('the mark itself: nothing without `late`, the word Late with the department in its title with it', async () => {
    const dom = installDom(costing, () => undefined);
    restore = dom.restore;
    const none = await mount(<LateBadge late={false} lateDepartment="COSTING" />, '/x');
    assert.equal(mark(none.host).length, 0, 'not late: nothing');
    await none.unmount();
    const missing = await mount(<LateBadge />, '/x');
    assert.equal(mark(missing.host).length, 0, 'no field at all: nothing');
    await missing.unmount();
    const on = await mount(<LateBadge late lateDepartment="PROCUREMENT" />, '/x');
    assert.equal(on.byTestId('late-badge').textContent, 'Late');
    assert.match(on.byTestId('late-badge').getAttribute('title') ?? '', /Procurement/);
    assert.match(on.byTestId('late-badge').getAttribute('title') ?? '', /3 working days/);
    await on.unmount();
    assert.equal(lateRowClass({ late: true }) !== '', true);
    assert.equal(lateRowClass({ late: false }), '');
    assert.equal(lateRowClass({}), '');
  });

  it('Technical Office list: the late row has the word beside its status and a tint; the other row has neither', async () => {
    const dom = installDom(costing, () => undefined);
    restore = dom.restore;
    const rows = [
      flowRow({ inquiryId: 'a', inquiryNumber: 'QUO26-00011', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', toStatusLabel: 'In progress', whereNow: 'Technical Office', ...{ late: true, lateDepartment: 'TECHNICAL_OFFICE' } }),
      flowRow({ inquiryId: 'b', inquiryNumber: 'QUO26-00012', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', toStatusLabel: 'In progress', whereNow: 'Technical Office' }),
    ];
    const opened: string[] = [];
    const ui = await mount(
      <ToFlowTable caption="Technical Office list" columns={['quotation', 'where', 'status']} rows={rows} emptyText="None" onOpen={(r) => opened.push(r.inquiryId)} testId="to-list" />,
      '/internal/technical-office'
    );
    const late = rowOf(ui.host, 'QUO26-00011')!;
    const plain = rowOf(ui.host, 'QUO26-00012')!;
    assert.equal(mark(late).length >= 1, true, 'the late row says Late');
    assert.equal(late.getAttribute('data-late'), 'true');
    assert.match(late.className, /bg-late-tint/, 'and has the quiet tint');
    assert.equal(mark(plain).length, 0, 'the other row says nothing');
    assert.equal(plain.getAttribute('data-late'), null);
    assert.doesNotMatch(plain.className, /bg-late-tint/);
    await ui.click(late);
    assert.deepEqual(opened, ['a'], 'the late row opens like any other');
    await ui.unmount();
  });

  for (const [department, user, route] of [
    ['costing', costing, '/internal/costing?tab=quotation_box'],
    ['procurement', procurement, '/internal/procurement?tab=quotation_box'],
  ] as const) {
    it(`${department} box: the word sits beside the number of the late row only (no status column here)`, async () => {
      const dom = installDom(user, (call: FetchCall) => {
        if (pathOf(call.url) === `/api/quotation-flow/departments/${department}/quotations`) {
          return {
            body: {
              page: 1,
              pageSize: 20,
              total: 2,
              rows: [flowRow({ inquiryId: 'a', inquiryNumber: 'QUO26-00021', ...LATE, lateDepartment: department.toUpperCase() }), flowRow({ inquiryId: 'b', inquiryNumber: 'QUO26-00022' })],
            },
          };
        }
        if (pathOf(call.url).startsWith('/api/quotation-flow/')) return { body: {} };
        return undefined;
      });
      restore = dom.restore;
      const ui = await mount(<DepartmentQuotationBox department={department} selectedId={null} onSelect={() => undefined} />, route);
      await ui.waitFor(() => ui.text().includes('QUO26-00021'), 'the rows');
      const late = rowOf(ui.host, 'QUO26-00021')!;
      const plain = rowOf(ui.host, 'QUO26-00022')!;
      assert.equal(mark(late).length, 1, 'one Late word on the late row');
      assert.ok(late.querySelector('td')!.contains(mark(late)[0]), 'beside the quotation number');
      assert.equal(mark(plain).length, 0, 'none on the other row');
      assert.equal(mark(ui.host).length, 1, 'one in the whole box');
      await ui.unmount();
    });
  }

  it('Sales list: the late row says Late beside where it is now and is tinted; an on-time row does not', async () => {
    const dom = installDom(salesRep, (call: FetchCall) => {
      const p = pathOf(call.url);
      if (p === '/api/quotation-flow/sales/quotations') {
        return {
          body: {
            page: 1,
            pageSize: 25,
            total: 2,
            rows: [
              flowRow({ inquiryId: 'a', inquiryNumber: 'QUO26-00031', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', toStatusLabel: 'In the box', whereNow: 'Technical Office (in the box)', late: true, lateDepartment: 'TECHNICAL_OFFICE', salesOwnerName: 'Sara Sales' }),
              flowRow({ inquiryId: 'b', inquiryNumber: 'QUO26-00032', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', toStatusLabel: 'In progress', whereNow: 'Technical Office', salesOwnerName: 'Sara Sales' }),
            ],
          },
        };
      }
      if (p === '/api/sales-workbench') return { body: { requests: [], statusCounts: { all: 0 }, canAssign: false } };
      if (p === '/api/sales-workbench/sales-users') return { body: { users: [] } };
      if (p === '/api/rfq-intake/customers') return { body: { customers: [] } };
      return undefined;
    });
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => ui.text().includes('QUO26-00031'), 'the Sales rows');
    const late = rowOf(ui.host, 'QUO26-00031')!;
    const plain = rowOf(ui.host, 'QUO26-00032')!;
    assert.equal(mark(late).length, 1);
    assert.equal(late.getAttribute('data-late'), 'true');
    assert.equal(mark(plain).length, 0);
    assert.equal(plain.getAttribute('data-late'), null);
    await ui.unmount();
  });

  it('Assign table: a late Sales quotation shows the word beside its status; a VIP request and an on-time quotation do not', async () => {
    const dom = installDom(costing, () => undefined);
    restore = dom.restore;
    const assign = (over: Partial<AssignRow>): AssignRow => ({
      kind: 'SALES',
      key: 'k',
      number: 'QUO26-00041',
      versionNo: 1,
      requestNumbers: [],
      requestIds: [],
      assignableRequestIds: [],
      inquiryId: 'a',
      vipGroupKey: null,
      customerName: 'Nile Contracting',
      projectName: 'Substation 4',
      cableCount: 2,
      cables: [],
      sentByName: 'Sara',
      sentAt: '2026-12-01T08:00:00.000Z',
      marketRegion: 'LOCAL',
      priority: 'NORMAL',
      status: 'IN_PROGRESS',
      statusLabel: 'In progress',
      assigneeId: null,
      assigneeName: null,
      timer: { tone: 'LATE', label: '9 days' },
      attachmentCount: 0,
      lastActionAt: null,
      isUpdate: false,
      flow: null,
      ...over,
    } as AssignRow);
    const rows = [assign({ key: 'k1', number: 'QUO26-00041', late: true, lateDepartment: 'TECHNICAL_OFFICE' }), assign({ key: 'k2', number: 'QUO26-00042' }), assign({ key: 'k3', kind: 'VIP', number: 'REQ-00043', requestNumbers: ['REQ-00043'], inquiryId: null })];
    const ui = await mount(<AssignTable rows={rows} loading={false} emptyText="None" renderActions={() => null} onOpen={() => undefined} />, '/internal/technical-office?tab=incoming');
    assert.equal(mark(rowOf(ui.host, 'QUO26-00041')!).length, 1);
    assert.equal(rowOf(ui.host, 'QUO26-00041')!.getAttribute('data-late'), 'true');
    assert.equal(mark(rowOf(ui.host, 'QUO26-00042')!).length, 0);
    assert.equal(mark(rowOf(ui.host, 'REQ-00043')!).length, 0);
    assert.equal(mark(ui.host).length, 1);
    await ui.unmount();
  });
});

describe('R13 6L: the late notice switch in Workflow notifications', { skip }, () => {
  it('Bell and Email switch only this event; Email off is sent as that one setting; there is no WhatsApp switch', async () => {
    let settings: Array<{ eventCode: string; channel: string; enabled: boolean }> = [{ eventCode: 'QUOTATION_LATE', channel: 'BELL', enabled: false }];
    const dom = installDom(admin, (call: FetchCall) => {
      const p = pathOf(call.url);
      if (p === '/api/quotation-flow/notification-settings' && call.method === 'GET') return { body: { settings } };
      if (p === '/api/quotation-flow/notification-settings' && call.method === 'PUT') {
        const input = call.body as { eventCode: string; channel: string; enabled: boolean };
        settings = [...settings.filter((s) => !(s.eventCode === input.eventCode && s.channel === input.channel)), input];
        return { body: input };
      }
      return undefined;
    });
    restore = dom.restore;
    const ui = await mount(<WorkflowNotificationSwitches token="tok" />, '/internal/admin/workflows');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="notification-event-QUOTATION_LATE"]')), 'the late row');
    const row = ui.byTestId('notification-event-QUOTATION_LATE');
    const box = (label: string) => row.querySelector<HTMLInputElement>(`input[aria-label="A quotation is late in a department: ${label}"]`);
    assert.equal(box('Bell')!.checked, false, 'the saved Bell setting (off) shows');
    assert.equal(box('Email')!.checked, true, 'Email is on until switched off');
    assert.equal(box('WhatsApp'), null, 'no WhatsApp switch for a late notice');
    assert.ok(row.querySelector('[data-testid="late-whatsapp-none"]'));
    dom.calls.length = 0;
    await ui.click(box('Email')!);
    const put = dom.calls.filter((c) => c.method === 'PUT');
    assert.deepEqual(put.map((c) => c.body), [{ eventCode: 'QUOTATION_LATE', channel: 'EMAIL', enabled: false }]);
    await ui.waitFor(() => row.querySelector<HTMLInputElement>('input[aria-label$=": Email"]')!.checked === false, 'Email shown off');
    // another event's row is untouched
    const other = ui.host.querySelector('[data-testid="notification-event-QUOTATION_FLOW_SEND_TO_TECHNICAL_OFFICE"]');
    if (other) assert.equal(other.querySelector<HTMLInputElement>('input[aria-label$=": Email"]')!.checked, true, 'other events keep their own switches');
    await ui.unmount();
  });
});

describe('R13 6L: Late only in the Procurement and Costing boxes, and the overview cards that open it', { skip }, () => {
  const boxRoute = (department: string, seen: string[]) => (call: FetchCall) => {
    if (pathOf(call.url) === `/api/quotation-flow/departments/${department}/quotations`) {
      seen.push(call.url);
      const lateOnly = new URL(call.url, 'http://x').searchParams.get('lateOnly') === 'true';
      const rows = [flowRow({ inquiryId: 'a', inquiryNumber: 'QUO26-00051', ...LATE, lateDepartment: department.toUpperCase() }), flowRow({ inquiryId: 'b', inquiryNumber: 'QUO26-00052' })];
      return { body: { page: 1, pageSize: 20, total: lateOnly ? 1 : 2, rows: lateOnly ? rows.slice(0, 1) : rows } };
    }
    if (pathOf(call.url).startsWith('/api/quotation-flow/')) return { body: {} };
    return undefined;
  };

  it('Costing: pressing Late only asks the server for the late ones and shows only them; clearing it brings the rest back', async () => {
    const seen: string[] = [];
    const dom = installDom(costing, boxRoute('costing', seen));
    restore = dom.restore;
    const ui = await mount(<DepartmentQuotationBox department="costing" selectedId={null} onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
    await ui.waitFor(() => ui.text().includes('QUO26-00052'), 'both rows');
    assert.equal(new URL(seen[seen.length - 1], 'http://x').searchParams.get('lateOnly'), null, 'not asked for late only by default');
    await ui.click(ui.byTestId('dept-late-only'));
    await ui.waitFor(() => !ui.text().includes('QUO26-00052'), 'only the late row');
    assert.equal(new URL(seen[seen.length - 1], 'http://x').searchParams.get('lateOnly'), 'true');
    assert.ok(ui.text().includes('QUO26-00051'));
    await ui.click(ui.byTestId('dept-late-only'));
    await ui.waitFor(() => ui.text().includes('QUO26-00052'), 'both rows again');
    await ui.unmount();
  });

  it('Procurement opened from the overview card (initialLate) starts on Late only; Planning has no such switch', async () => {
    const seen: string[] = [];
    const dom = installDom(procurement, boxRoute('procurement', seen));
    restore = dom.restore;
    const ui = await mount(<DepartmentQuotationBox department="procurement" selectedId={null} onSelect={() => undefined} initialLate />, '/internal/procurement?late=1');
    await ui.waitFor(() => ui.text().includes('QUO26-00051'), 'the late row');
    assert.equal((ui.byTestId('dept-late-only') as HTMLInputElement).checked, true);
    assert.equal(new URL(seen[0], 'http://x').searchParams.get('lateOnly'), 'true', 'the very first request is already the late list');
    assert.ok(!ui.text().includes('QUO26-00052'));
    await ui.unmount();
    const plan = installDom({ id: 'pl1', fullName: 'Pia Planning', roles: ['PLANNING_USER'], permissions: {} }, boxRoute('planning', []));
    restore = plan.restore;
    const planning = await mount(<DepartmentQuotationBox department="planning" selectedId={null} onSelect={() => undefined} />, '/internal/planning');
    await planning.waitFor(() => planning.text().includes('QUO26-00052'), 'the Planning rows');
    assert.equal(planning.all('[data-testid="dept-late-only"]').length, 0, 'Planning has no late rule, so no switch');
    assert.equal(mark(planning.host).length, 0, 'and no Late word or tint on its rows, even for a row the server marked late');
    assert.equal(planning.host.querySelectorAll('tbody tr[data-late]').length, 0);
    await planning.unmount();
  });

  it('the overview late cards open the right box on Late only; a person without that department gets no link', () => {
    const can = { sales: true, technicalOffice: true, technicalOfficeManager: true, procurement: true, costing: true, planning: false, orders: false, masterData: false };
    assert.equal(overviewCardLink('procurement', 'late', can), '/internal/procurement?late=1');
    assert.equal(overviewCardLink('costing', 'late', can), '/internal/costing?tab=quotation_box&late=1');
    assert.equal(overviewCardLink('procurement', 'late', { ...can, procurement: false }), null);
    assert.equal(overviewCardLink('costing', 'late', { ...can, costing: false }), null);
    assert.equal(overviewCardLink('costing', 'toPrice', can), '/internal/costing?tab=quotation_box&scope=released', 'the other cards are unchanged');
  });
});
