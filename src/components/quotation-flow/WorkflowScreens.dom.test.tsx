/**
 * R13-3, "screens and buttons": every rule of the workflow-ownership step has a button, and each button is pressed
 * here in a browser DOM (jsdom) with a mocked server, then the request it sends is checked.
 *
 *  - Technical Office page Decisions: Reject (manager only; reason and comment required), Reassign (Assign), Return to
 *    box (comment required), Release (waits for every TDS).
 *  - Costing box: Return to Technical Office (comment required), the read-only banner and the history.
 *  - Shared Box / Tracking: the tabs and every filter, Export Europe and Export Africa included.
 *  - Sales quotation page: the read-only banner and the history.
 *  - Administration > Workflows: reject reasons (add, rename, deactivate, reactivate; no delete) and the per-event,
 *    per-channel notification switches.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { DepartmentQuotationBox } from './DepartmentQuotationBox';
import { TechQuoteDecisions } from './TechQuoteDecisions';
import { SharedBoxTracking } from './SharedBoxTracking';
import { IncomingRowActions } from './IncomingParts';
import { SalesTechnicalCostingSection } from '../sales-quotation/SalesTechnicalCostingSection';
import { WorkflowRejectReasonsAdmin } from '../internal/WorkflowRejectReasonsAdmin';
import { WorkflowNotificationSwitches } from '../internal/WorkflowNotificationSwitches';
import type { FlowAction, QuotationFlowDetail } from '../../services/quotationFlowApiService';

const user = (id: string, roles: string[], permissions: Record<string, boolean> = {}): TestUser => ({ id, fullName: id, roles, permissions });
const manager = user('mgr', ['TECHNICAL_OFFICE_MANAGER']);
const engineer = user('eng', ['TECHNICAL_OFFICE_ENGINEER']);
const admin = user('adm', ['SYSTEM_ADMIN']);
const costing = user('cos', ['COSTING_MANAGER'], { costingPricing: true });
const sales = user('sal', ['SALES_REPRESENTATIVE'], { salesQuotations: true });

const API = '/api/quotation-flow';
const pathOf = (url: string) => url.split('?')[0];
const q = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const sentActions = (calls: FetchCall[], inquiryId = 'inq-7') => calls.filter((c) => c.method === 'POST' && pathOf(c.url) === `${API}/quotations/${inquiryId}/actions`);
const docButton = (label: string | RegExp) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => (typeof label === 'string' ? b.textContent?.trim() === label : label.test(b.textContent || '')));

type Ui = Awaited<ReturnType<typeof mount>>;

/** Types into an input or textarea the way a person does (React reads the native value setter). */
async function typeInto(ui: Ui, el: Element, value: string) {
  const { act } = await import('react');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await ui.waitFor(() => true);
}

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

const counters = {
  totalWorkingDays: 1,
  technicalOfficeWorkingDays: 1,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'DONE',
  departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 },
  holdWorkingDays: 0,
};

const EVENT = {
  id: 'ev1',
  versionNo: 1,
  action: 'return_to_box',
  actionLabel: 'Return to box',
  department: 'TECHNICAL_OFFICE',
  fromStage: 'TECHNICAL_OFFICE',
  toStage: 'TECHNICAL_OFFICE',
  toStatus: 'IN_BOX',
  actorName: 'Mona Manager',
  targetName: null,
  fromName: 'Eng One',
  ownerFrom: 'Technical Office',
  ownerTo: 'Technical Office',
  rejectReason: null,
  comment: 'Back to the box for Africa team',
  answer: null,
  createdAt: '2026-12-16T09:00:00.000Z',
};

const detail = (availableActions: FlowAction[], over: Record<string, unknown> = {}) =>
  ({
    inquiryId: 'inq-7',
    inquiryNumber: 'QUO26-00007',
    versionNo: 1,
    isCurrent: true,
    customerName: 'Nile Contracting',
    projectName: 'Substation 4',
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
    salesUserName: 'Sara Sales',
    lastComment: null,
    stageEnteredAt: '2026-12-15T08:00:00.000Z',
    counters,
    availableActions,
    containerStudyShownByDefault: false,
    sentToTechnicalOfficeAt: '2026-12-14T08:00:00.000Z',
    onTechnicalOfficePath: true,
    created: { at: '2026-12-14T08:00:00.000Z', byName: 'Sara Sales', byEmail: 'sara@test.local' },
    technicalSummary: { cables: 2, cablesWithDrums: 2, drums: 3, containers: null, containerTypeCode: null, containerTypeSelected: false },
    versions: [],
    events: [EVENT],
    ...over,
  }) as unknown as QuotationFlowDetail;

const ENGINEERS = [
  { id: 'e1', name: 'Eng One', isManager: false, teamName: 'Europe team', marketRegion: 'EXPORT_EUROPE' },
  { id: 'e2', name: 'Eng Two', isManager: false, teamName: 'Africa team', marketRegion: 'EXPORT_AFRICA' },
];
const REASONS = [
  { code: 'OUTSIDE_MANUFACTURING_RANGE', label: 'Cable outside our manufacturing range', requiresComment: false },
  { code: 'OTHER', label: 'Other', requiresComment: true },
];

// ---------------------------------------------------------------------------------------------------
// Technical Office page: the Decisions panel
// ---------------------------------------------------------------------------------------------------

describe('R13-3 Technical Office page: Decisions buttons', { skip }, () => {
  const server = () =>
    installDom(manager, (call: FetchCall) => {
      const p = pathOf(call.url);
      if (p === `${API}/reject-reasons`) return { body: { reasons: REASONS } };
      if (p === `${API}/engineers`) return { body: { engineers: ENGINEERS } };
      if (p === `${API}/quotations/inq-7/actions`) return { body: { ok: true } };
      return undefined;
    });
  const tds = { done: 2, total: 2, complete: true };

  async function decisions(actions: FlowAction[], progress = tds) {
    const dom = server();
    restore = dom.restore;
    const changed: Array<FlowAction | null> = [];
    const ui = await mount(
      <TechQuoteDecisions token="tok" detail={detail(actions, { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: 'eng' })} tds={progress} onChanged={(a) => changed.push(a)} />,
      '/internal/technical-office/quotations/inq-7'
    );
    return { dom, ui, changed };
  }

  it('Reject: the manager sees it; the reason and the comment are both required before it can be pressed', async () => {
    const { dom, ui, changed } = await decisions(['assign', 'return_to_box', 'reject']);
    await ui.click(q('techquote-action-reject')!);
    await ui.waitFor(() => Boolean(q('flow-reject-reason')) && q<HTMLSelectElement>('flow-reject-reason')!.options.length > 1, 'the reasons');
    const confirm = () => q<HTMLButtonElement>('flow-action-confirm')!;
    assert.equal(confirm().disabled, true, 'nothing chosen yet');
    await ui.change(q<HTMLSelectElement>('flow-reject-reason')!, 'OUTSIDE_MANUFACTURING_RANGE');
    assert.equal(confirm().disabled, true, 'a reason alone is not enough: a comment is required too');
    await typeInto(ui, document.querySelector('[role="dialog"] textarea')!, 'We do not make this cable');
    assert.equal(confirm().disabled, false);
    await ui.click(confirm());
    await ui.waitFor(() => sentActions(dom.calls).length === 1, 'the Reject request');
    assert.deepEqual(sentActions(dom.calls)[0].body, { action: 'reject', comment: 'We do not make this cable', rejectReasonCode: 'OUTSIDE_MANUFACTURING_RANGE' });
    assert.deepEqual(changed.filter(Boolean), ['reject']);
    await ui.unmount();
  });

  it('Reject: the holder engineer and the administrator are never offered it (the server lists the steps)', async () => {
    const eng = await decisions(['release', 'delegate', 'return_to_box', 'hold', 'send_to_procurement', 'return_to_sales']);
    assert.equal(q('techquote-action-reject'), null, 'engineer: no Reject button');
    assert.ok(q('techquote-action-release'), 'but the engineer keeps Release');
    await eng.ui.unmount();
    restore?.();
    const adm = await decisions([]);
    assert.equal(q('techquote-action-reject'), null, 'administrator: no Reject button');
    assert.match(adm.ui.text(), /No step is open to you on this quotation right now/);
    await adm.ui.unmount();
  });

  it('Reassign (Assign): the manager must pick an engineer; the request carries that engineer', async () => {
    const { dom, ui } = await decisions(['assign', 'return_to_box', 'reject']);
    await ui.click(q('techquote-action-assign')!);
    await ui.waitFor(() => document.querySelectorAll('optgroup option').length > 0, 'the engineer list');
    const confirm = () => q<HTMLButtonElement>('flow-action-confirm')!;
    assert.equal(confirm().disabled, true, 'no engineer chosen');
    const pick = document.querySelector<HTMLSelectElement>('select')!;
    await ui.change(pick, 'e2');
    assert.equal(confirm().disabled, false);
    await ui.click(confirm());
    await ui.waitFor(() => sentActions(dom.calls).length === 1, 'the Assign request');
    assert.deepEqual(sentActions(dom.calls)[0].body, { action: 'assign', targetUserId: 'e2' });
    await ui.unmount();
  });

  it('Return to box: a comment is required, and it goes with the request', async () => {
    const { dom, ui } = await decisions(['assign', 'return_to_box', 'reject']);
    await ui.click(q('techquote-action-return_to_box')!);
    const confirm = () => q<HTMLButtonElement>('flow-action-confirm')!;
    assert.equal(confirm().disabled, true, 'no comment yet');
    await typeInto(ui, document.querySelector('[role="dialog"] textarea')!, 'Wrong team, Africa please');
    await ui.click(confirm());
    await ui.waitFor(() => sentActions(dom.calls).length === 1, 'the Return to box request');
    assert.deepEqual(sentActions(dom.calls)[0].body, { action: 'return_to_box', comment: 'Wrong team, Africa please' });
    await ui.unmount();
  });

  it('Release: a missing TDS is said and does not hold the step', async () => {
    const waiting = await decisions(['release'], { done: 1, total: 2, complete: false });
    const release = q<HTMLButtonElement>('techquote-action-release')!;
    assert.equal(release.disabled, false);
    assert.match(waiting.ui.text(), /No technical offer \(TDS\) on 1 of 2 cables/);
    await waiting.ui.unmount();
    restore?.();
    const ready = await decisions(['release']);
    const go = q<HTMLButtonElement>('techquote-action-release')!;
    assert.equal(go.disabled, false);
    await ready.ui.click(go);
    await ready.ui.click(q('flow-action-confirm')!);
    await ready.ui.waitFor(() => sentActions(ready.dom.calls).length === 1, 'the Release request');
    assert.equal((sentActions(ready.dom.calls)[0].body as { action: string }).action, 'release');
    await ready.ui.unmount();
  });
});

describe('R13-3 incoming list: Assign and Reassign buttons', { skip }, () => {
  const row = (assigneeId: string | null) => ({ key: 'S:r1', number: 'QUO26-00001', assigneeId }) as unknown as React.ComponentProps<typeof IncomingRowActions>['row'];

  it('a taken quotation offers Reassign, an unassigned one offers Assign; pressing it hands the row over', async () => {
    const dom = installDom(manager, () => undefined);
    restore = dom.restore;
    const assigned: string[] = [];
    const ui = await mount(
      <>
        <IncomingRowActions row={row('eng')} actions={['assign']} canOpen={false} busy={false} onOpen={() => undefined} onTake={() => undefined} onAssign={(r) => assigned.push(`re:${r.key}`)} onDelegate={() => undefined} />
        <IncomingRowActions row={row(null)} actions={['assign']} canOpen={false} busy={false} onOpen={() => undefined} onTake={() => undefined} onAssign={(r) => assigned.push(`as:${r.key}`)} onDelegate={() => undefined} />
      </>,
      '/internal/technical-office'
    );
    const buttons = ui.all('button').map((b) => b.textContent?.trim());
    assert.deepEqual(buttons, ['Reassign', 'Assign']);
    await ui.click(ui.button('Reassign'));
    await ui.click(ui.button('Assign'));
    assert.deepEqual(assigned, ['re:S:r1', 'as:S:r1']);
    await ui.unmount();
  });

  it('a user the server gives no assign step sees neither button', async () => {
    const dom = installDom(engineer, () => undefined);
    restore = dom.restore;
    const ui = await mount(
      <IncomingRowActions row={row('eng')} actions={['take']} canOpen={false} busy={false} onOpen={() => undefined} onTake={() => undefined} onAssign={() => undefined} onDelegate={() => undefined} />,
      '/internal/technical-office'
    );
    assert.deepEqual(ui.all('button').map((b) => b.textContent?.trim()), ['Take']);
    await ui.unmount();
  });
});

// ---------------------------------------------------------------------------------------------------
// Costing box
// ---------------------------------------------------------------------------------------------------

describe('R13-3 Costing box: Return to Technical Office, banner and history', { skip }, () => {
  const server = (who: TestUser, available: FlowAction[], over: Record<string, unknown> = {}) =>
    installDom(who, (call: FetchCall) => {
      const p = pathOf(call.url);
      if (p === `${API}/departments/costing/quotations`) return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
      if (p === `${API}/quotations/inq-7`) return { body: detail(available, over) };
      if (p === `${API}/quotations/inq-7/technical`) return { body: { inquiryId: 'inq-7', lines: [] } };
      if (p === `${API}/quotations/inq-7/files`) return { body: { files: [] } };
      if (p === `${API}/quotations/inq-7/actions`) return { body: detail([]) };
      // The page works the cost out as it opens (R13-14.4); this suite is about the buttons beside it.
      if (p === `${API}/quotations/inq-7/cost-preview`) return { status: 409, body: { error: 'Not in this suite.' } };
      if (p.startsWith(`${API}/`)) return { body: {} };
      return undefined;
    });

  it('Costing sees Return to Technical Office beside Reply to Sales; the comment is required; the request carries it', async () => {
    const dom = server(costing, ['costing_reply', 'costing_return_to_technical_office', 'costing_complete']);
    restore = dom.restore;
    const ui = await mount(<DepartmentQuotationBox department="costing" selectedId="inq-7" onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
    await ui.waitFor(() => Boolean(docButton('Return to Technical Office')), 'the Return to Technical Office button');
    assert.ok(docButton('Reply to Sales'));
    await ui.click(docButton('Return to Technical Office')!);
    const confirm = () => q<HTMLButtonElement>('flow-action-confirm')!;
    assert.equal(confirm().disabled, true, 'a comment is required');
    await typeInto(ui, document.querySelector('[role="dialog"] textarea')!, 'Cable 2 has no drums');
    assert.equal(confirm().disabled, false);
    await ui.click(confirm());
    await ui.waitFor(() => sentActions(dom.calls).length === 1, 'the return request');
    assert.deepEqual(sentActions(dom.calls)[0].body, { action: 'costing_return_to_technical_office', comment: 'Cable 2 has no drums' });
    await ui.unmount();
  });

  it('a user the server gives no Costing step (Sales, Planning, the Technical Office) sees no Return button; the banner and the history show', async () => {
    const dom = server(sales, [], { readOnlyBanner: 'Read only. Costing owns this quotation now.' });
    restore = dom.restore;
    const ui = await mount(<DepartmentQuotationBox department="costing" selectedId="inq-7" onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
    await ui.waitFor(() => Boolean(q('flow-readonly-banner')), 'the banner');
    assert.equal(docButton('Return to Technical Office'), undefined);
    assert.equal(docButton('Reply to Sales'), undefined);
    assert.match(q('flow-readonly-banner')!.textContent ?? '', /Costing owns this quotation now/);
    assert.equal(document.querySelectorAll('[data-testid="flow-history-item"]').length, 1, 'the history lists the event');
    assert.match(q('flow-history')!.textContent ?? '', /Return to box · from Eng One/);
    assert.match(q('flow-history')!.textContent ?? '', /Back to the box for Africa team/);
    await ui.unmount();
  });
});

// ---------------------------------------------------------------------------------------------------
// Shared Box and Tracking
// ---------------------------------------------------------------------------------------------------

describe('R13-3 Shared Box and Tracking: tabs and filters', { skip }, () => {
  const LIST = `${API}/technical-office/quotations`;
  const row = (over: Record<string, unknown> = {}) => ({
    inquiryId: 'q1',
    inquiryNumber: 'QUO26-00001',
    versionNo: 1,
    classification: 'Export',
    classificationSubLabel: 'Europe',
    toStatus: 'IN_BOX',
    toStatusLabel: 'In the box',
    stage: 'TECHNICAL_OFFICE',
    stageLabel: 'Technical Office',
    owner: { department: 'TECHNICAL_OFFICE', label: 'Technical Office' },
    engineerName: null,
    timeInStage: { workingDays: 1, clockHours: 30 },
    ...over,
  });
  const lastList = (calls: FetchCall[]) => new URL(calls.filter((c) => pathOf(c.url) === LIST).pop()!.url, 'http://x').searchParams;

  async function open() {
    const dom = installDom(manager, (call: FetchCall) => {
      const p = pathOf(call.url);
      if (p === LIST) return { body: { page: 1, pageSize: 20, total: 1, rows: [row()] } };
      if (p === `${API}/technical-office/filter-options`) return { body: { engineers: [{ id: 'e1', name: 'Eng One' }], regions: [], customers: [] } };
      return undefined;
    });
    restore = dom.restore;
    const ui = await mount(<SharedBoxTracking />, '/internal/technical-office?tab=quotations');
    await ui.waitFor(() => Boolean(q('shared-box-row')), 'the first row');
    return { dom, ui };
  }
  const selectOf = (ui: Ui, label: string) => {
    const lab = ui.all('label').find((l) => l.textContent?.trim().startsWith(label));
    const sel = lab?.querySelector('select');
    if (!sel) throw new Error(`No filter "${label}". Labels: ${ui.all('label').map((l) => l.textContent?.trim()).join(' | ')}`);
    return sel as HTMLSelectElement;
  };

  it('the Shared Box lists everything the Technical Office owns (scope all); Tracking switches to scope tracking', async () => {
    const { dom, ui } = await open();
    assert.equal(lastList(dom.calls).get('scope'), 'all');
    assert.match(q('shared-box-row')!.textContent ?? '', /Export \/ Europe/);
    await ui.click(q('shared-tab-tracking')!);
    await ui.waitFor(() => lastList(dom.calls).get('scope') === 'tracking', 'the Tracking read');
    assert.equal(q('shared-tab-tracking')!.getAttribute('aria-selected'), 'true');
    await ui.click(q('shared-tab-shared')!);
    await ui.waitFor(() => lastList(dom.calls).get('scope') === 'all', 'the Shared Box read');
    await ui.unmount();
  });

  it('Classification offers Local, Export, Export Europe, Export Africa and Region not set; each choice is sent to the server', async () => {
    const { dom, ui } = await open();
    const sel = selectOf(ui, 'Classification');
    assert.deepEqual(Array.from(sel.options).map((o) => o.textContent), ['All', 'Local', 'Export', 'Export Europe', 'Export Africa', 'Region not set']);
    for (const value of ['EXPORT_EUROPE', 'EXPORT_AFRICA', 'LOCAL', 'EXPORT', 'NOT_SET']) {
      await ui.change(sel, value);
      await ui.waitFor(() => lastList(dom.calls).get('classification') === value, `the ${value} read`);
    }
    await ui.unmount();
  });

  it('Status, Owning department (Tracking only), Engineer and Include closed are sent; Tracking hides rejected rows until asked', async () => {
    const { dom, ui } = await open();
    await ui.change(selectOf(ui, 'Status'), 'ON_HOLD');
    await ui.waitFor(() => lastList(dom.calls).get('status') === 'ON_HOLD', 'the status read');
    await ui.change(selectOf(ui, 'Engineer'), 'none');
    await ui.waitFor(() => lastList(dom.calls).get('engineerId') === 'none', 'the engineer read');
    assert.ok(!ui.all('label').some((l) => l.textContent?.trim().startsWith('Owning department')), 'Shared Box has no owning-department filter');
    await ui.click(q('shared-tab-tracking')!);
    await ui.change(selectOf(ui, 'Owning department'), 'COSTING');
    await ui.waitFor(() => lastList(dom.calls).get('owningDepartment') === 'COSTING', 'the owning-department read');
    assert.equal(lastList(dom.calls).get('includeClosed'), null, 'closed rows are not asked for');
    const closed = ui.all('input[type="checkbox"]')[0] as HTMLInputElement;
    await ui.click(closed);
    await ui.waitFor(() => lastList(dom.calls).get('includeClosed') === 'true', 'the include-closed read');
    await ui.unmount();
  });

  it('pressing a row opens that quotation (read-only if someone else owns it)', async () => {
    const { ui } = await open();
    await ui.click(q('shared-box-row')!);
    assert.equal(ui.where.path, '/internal/technical-office/quotations/q1');
    await ui.unmount();
  });
});

// ---------------------------------------------------------------------------------------------------
// Sales quotation page
// ---------------------------------------------------------------------------------------------------

describe('R13-3 Sales quotation page: read-only banner and history', { skip }, () => {
  const server = () =>
    installDom(sales, (call: FetchCall) => {
      const p = pathOf(call.url);
      if (/\/chat$/.test(p)) return { body: { messages: [], available: true, reason: null, ownerDepartment: 'COSTING', canRequestReturn: false, canResolve: false } };
      return undefined;
    });

  it('Sales sees who owns the quotation now, and the history of every step with who, when and the comment', async () => {
    const dom = server();
    restore = dom.restore;
    const flow = detail([], {
      stage: 'TECHNICAL_OFFICE',
      toStatus: 'IN_PROGRESS',
      readOnlyBanner: 'Read only. The Technical Office owns this quotation now.',
      events: [{ ...EVENT, action: 'reject', actionLabel: 'Reject', rejectReason: 'Cable outside our manufacturing range', comment: 'We do not make this cable' }],
    });
    const ui = await mount(<SalesTechnicalCostingSection token="tok" flow={flow} files={[]} filesError={null} onOpenVersion={() => undefined} />, '/internal/quotations/inq-7');
    assert.match(q('flow-readonly-banner')!.textContent ?? '', /The Technical Office owns this quotation now/);
    const history = q('sales-flow-history')!;
    assert.match(history.textContent ?? '', /Reject/);
    assert.match(history.textContent ?? '', /Reason: Cable outside our manufacturing range/);
    assert.match(history.textContent ?? '', /We do not make this cable/);
    assert.match(history.textContent ?? '', /Mona Manager/);
    await ui.unmount();
  });

  it('Sales lists the files the Technical Office shared, with who added them and a Download button for each', async () => {
    const dom = server();
    restore = dom.restore;
    const files = [
      { id: 'f1', fileName: 'Drum-layout.pdf', visibility: 'SALES_AND_CUSTOMER', uploadedByDepartment: 'TECHNICAL_OFFICE', createdAt: '2026-12-22T08:00:00.000Z' },
      { id: 'f2', fileName: 'Costing-note.pdf', visibility: 'SALES_AND_CUSTOMER', uploadedByDepartment: 'COSTING', createdAt: '2026-12-22T09:00:00.000Z' },
    ];
    const ui = await mount(<SalesTechnicalCostingSection token="tok" flow={detail([], { stage: 'SALES', readOnlyBanner: null, events: [] })} files={files} filesError={null} onOpenVersion={() => undefined} />, '/internal/quotations/inq-7');
    const rows = Array.from(document.querySelectorAll('[data-testid="sales-file-row"]'));
    assert.equal(rows.length, 2);
    assert.match(rows[0].textContent ?? '', /Drum-layout\.pdf/);
    assert.match(rows[0].textContent ?? '', /Added by the Technical Office/);
    assert.match(rows[1].textContent ?? '', /Added by Costing/);
    await ui.click(rows[0].querySelector('[data-testid="sales-file-download"]') as HTMLElement);
    await ui.waitFor(() => dom.calls.some((c) => c.method === 'GET' && pathOf(c.url) === `${API}/quotations/inq-7/files/f1`));
    await ui.unmount();
  });

  it('with no shared file the Sales page says so, and offers no Download', async () => {
    const dom = server();
    restore = dom.restore;
    const ui = await mount(<SalesTechnicalCostingSection token="tok" flow={detail([], { stage: 'SALES', readOnlyBanner: null, events: [] })} files={[]} filesError={null} onOpenVersion={() => undefined} />, '/internal/quotations/inq-7');
    assert.match(document.body.textContent ?? '', /No files are saved on this quotation/);
    assert.equal(document.querySelectorAll('[data-testid="sales-file-download"]').length, 0);
    await ui.unmount();
  });

  it('no banner when Sales owns the quotation (the server sends none)', async () => {
    const dom = server();
    restore = dom.restore;
    const ui = await mount(<SalesTechnicalCostingSection token="tok" flow={detail([], { stage: 'SALES', readOnlyBanner: null, events: [] })} files={[]} filesError={null} onOpenVersion={() => undefined} />, '/internal/quotations/inq-7');
    assert.equal(q('flow-readonly-banner'), null);
    assert.match(q('sales-flow-history')!.textContent ?? '', /Nothing has happened to this quotation yet/);
    await ui.unmount();
  });
});

// ---------------------------------------------------------------------------------------------------
// Administration > Workflows
// ---------------------------------------------------------------------------------------------------

describe('R13-3 Administration > Workflows: reject reasons', { skip }, () => {
  const reason = (code: string, label: string, over: Record<string, unknown> = {}) => ({ code, label, requiresComment: false, sortOrder: 10, isActive: true, ...over });

  function adminServer(initial = [reason('A_REASON', 'A reason'), reason('OLD_REASON', 'Old reason', { sortOrder: 20, isActive: false })]) {
    const store = [...initial];
    return installDom(admin, (call: FetchCall) => {
      if (pathOf(call.url) !== `${API}/reject-reasons`) return undefined;
      if (call.method === 'PUT') {
        const input = call.body as Record<string, unknown>;
        const at = store.findIndex((r) => r.code === String(input.code).toUpperCase());
        const next = { ...(at >= 0 ? store[at] : reason(String(input.code).toUpperCase(), String(input.label), { sortOrder: Number(input.sortOrder ?? 99) })), ...input, code: String(input.code).toUpperCase() };
        if (at >= 0) store[at] = next as (typeof store)[number];
        else store.push(next as (typeof store)[number]);
        return { body: { reason: next } };
      }
      return { body: { reasons: store } };
    });
  }
  const puts = (calls: FetchCall[]) => calls.filter((c) => c.method === 'PUT' && pathOf(c.url) === `${API}/reject-reasons`).map((c) => c.body as Record<string, unknown>);

  it('lists every reason, the switched-off ones too, and has no Delete button', async () => {
    const dom = adminServer();
    restore = dom.restore;
    const ui = await mount(<WorkflowRejectReasonsAdmin token="tok" />, '/internal/administration?tab=workflows');
    await ui.waitFor(() => Boolean(q('reject-reason-OLD_REASON')), 'the list');
    assert.ok(dom.calls.some((c) => c.url.includes('reject-reasons?all=true')), 'asks for the whole list');
    assert.match(q('reject-reason-OLD_REASON')!.textContent ?? '', /No/, 'offered: No');
    assert.equal(ui.all('button').some((b) => /delete|remove/i.test(b.textContent ?? '')), false, 'reasons are never deleted');
    await ui.unmount();
  });

  it('Add reason sends the new code and name; the list shows it', async () => {
    const dom = adminServer();
    restore = dom.restore;
    const ui = await mount(<WorkflowRejectReasonsAdmin token="tok" />, '/internal/administration?tab=workflows');
    await ui.waitFor(() => Boolean(q('reject-reason-A_REASON')), 'the list');
    assert.equal(q<HTMLButtonElement>('reject-reason-add')!.disabled, true, 'a code and a name are needed');
    await typeInto(ui, q('reject-reason-new-code')!, 'customer_withdrew');
    await typeInto(ui, q('reject-reason-new-label')!, 'Customer withdrew');
    await ui.click(q('reject-reason-add')!);
    await ui.waitFor(() => Boolean(q('reject-reason-CUSTOMER_WITHDREW')), 'the new reason in the list');
    assert.deepEqual(puts(dom.calls)[0], { code: 'customer_withdrew', label: 'Customer withdrew', requiresComment: false, sortOrder: 30 });
    await ui.unmount();
  });

  it('Rename keeps the code and saves the new name; Cancel changes nothing', async () => {
    const dom = adminServer();
    restore = dom.restore;
    const ui = await mount(<WorkflowRejectReasonsAdmin token="tok" />, '/internal/administration?tab=workflows');
    await ui.waitFor(() => Boolean(q('reject-reason-A_REASON')), 'the list');
    const row = () => q('reject-reason-A_REASON')!;
    await ui.click(ui.button('Rename') && Array.from(row().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Rename')!);
    await ui.click(Array.from(row().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Cancel')!);
    assert.equal(puts(dom.calls).length, 0);
    await ui.click(Array.from(row().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Rename')!);
    await typeInto(ui, row().querySelector('input')!, 'A better name');
    await ui.click(Array.from(row().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Save name')!);
    await ui.waitFor(() => puts(dom.calls).length === 1, 'the rename request');
    assert.deepEqual(puts(dom.calls)[0], { code: 'A_REASON', label: 'A better name' });
    await ui.unmount();
  });

  it('Deactivate switches a reason off and Reactivate offers it again; Needs a comment is saved too', async () => {
    const dom = adminServer();
    restore = dom.restore;
    const ui = await mount(<WorkflowRejectReasonsAdmin token="tok" />, '/internal/administration?tab=workflows');
    await ui.waitFor(() => Boolean(q('reject-reason-A_REASON')), 'the list');
    const inRow = (code: string, text: string) => Array.from(q(`reject-reason-${code}`)!.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)!;
    await ui.click(inRow('A_REASON', 'Deactivate'));
    await ui.waitFor(() => puts(dom.calls).length === 1, 'the deactivate request');
    assert.deepEqual(puts(dom.calls)[0], { code: 'A_REASON', label: 'A reason', isActive: false });
    await ui.waitFor(() => Boolean(inRow('A_REASON', 'Reactivate')), 'Reactivate after the reload');
    await ui.click(inRow('OLD_REASON', 'Reactivate'));
    await ui.waitFor(() => puts(dom.calls).length === 2, 'the reactivate request');
    assert.deepEqual(puts(dom.calls)[1], { code: 'OLD_REASON', label: 'Old reason', isActive: true });
    await ui.click(q('reject-reason-A_REASON')!.querySelector<HTMLElement>('input[type="checkbox"]')!);
    await ui.waitFor(() => puts(dom.calls).length === 3, 'the needs-a-comment request');
    assert.deepEqual(puts(dom.calls)[2], { code: 'A_REASON', label: 'A reason', requiresComment: true });
    await ui.unmount();
  });

  it('a refusal from the server is shown and nothing in the list changes', async () => {
    const dom = installDom(admin, (call: FetchCall) => {
      if (pathOf(call.url) !== `${API}/reject-reasons`) return undefined;
      if (call.method === 'PUT') return { status: 403, body: { error: 'Only an administrator edits the reject reasons.', code: 'FORBIDDEN' } };
      return { body: { reasons: [reason('A_REASON', 'A reason')] } };
    });
    restore = dom.restore;
    const ui = await mount(<WorkflowRejectReasonsAdmin token="tok" />, '/internal/administration?tab=workflows');
    await ui.waitFor(() => Boolean(q('reject-reason-A_REASON')), 'the list');
    await ui.click(Array.from(q('reject-reason-A_REASON')!.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Deactivate')!);
    await ui.waitFor(() => Boolean(document.querySelector('[role="alert"]')), 'the refusal');
    assert.match(document.querySelector('[role="alert"]')!.textContent ?? '', /Only an administrator/);
    await ui.unmount();
  });
});

describe('R13-3 Administration > Workflows: notification switches', { skip }, () => {
  const SETTINGS = `${API}/notification-settings`;

  function switchServer(saved: Array<{ eventCode: string; channel: string; enabled: boolean }>) {
    const store = [...saved];
    return installDom(admin, (call: FetchCall) => {
      if (pathOf(call.url) !== SETTINGS) return undefined;
      if (call.method === 'PUT') {
        const input = call.body as { eventCode: string; channel: string; enabled: boolean };
        const at = store.findIndex((s) => s.eventCode === input.eventCode && s.channel === input.channel);
        if (at >= 0) store[at] = input;
        else store.push(input);
        return { body: input };
      }
      return { body: { settings: store } };
    });
  }
  const box = (name: string) => {
    const el = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find((c) => c.getAttribute('aria-label') === name);
    if (!el) throw new Error(`No switch "${name}"`);
    return el;
  };

  it('one switch per step and channel; a channel with no saved setting is on; a saved off shows off', async () => {
    const dom = switchServer([{ eventCode: 'QUOTATION_FLOW_REJECT', channel: 'EMAIL', enabled: false }]);
    restore = dom.restore;
    const ui = await mount(<WorkflowNotificationSwitches token="tok" />, '/internal/administration?tab=workflows');
    await ui.waitFor(() => Boolean(q('notification-event-QUOTATION_FLOW_REJECT')), 'the table');
    assert.equal(box('Reject: Bell').checked, true, 'no saved setting means on');
    assert.equal(box('Reject: Email').checked, false, 'saved off');
    assert.equal(box('Reject: WhatsApp').checked, true);
    assert.ok(box('Release: Email'), 'every step has its switches');
    assert.ok(q('notification-event-QUOTATION_FLOW_COSTING_RETURN_TO_TECHNICAL_OFFICE'), "Costing's return has its own row");
    await ui.unmount();
  });

  it('switching Email off for one step sends that step and channel only, and the switch stays off after the reload; switching back on works', async () => {
    const dom = switchServer([]);
    restore = dom.restore;
    const ui = await mount(<WorkflowNotificationSwitches token="tok" />, '/internal/administration?tab=workflows');
    await ui.waitFor(() => Boolean(q('notification-event-QUOTATION_FLOW_RELEASE')), 'the table');
    await ui.click(box('Release: Email'));
    const puts = () => dom.calls.filter((c) => c.method === 'PUT').map((c) => c.body);
    await ui.waitFor(() => puts().length === 1, 'the PUT');
    assert.deepEqual(puts()[0], { eventCode: 'QUOTATION_FLOW_RELEASE', channel: 'EMAIL', enabled: false });
    await ui.waitFor(() => box('Release: Email').checked === false, 'the switch to stay off after the reload');
    assert.equal(box('Release: Bell').checked, true, 'other channels of the step stay on');
    assert.equal(box('Reject: Email').checked, true, 'other steps stay on');
    await ui.click(box('Release: Email'));
    await ui.waitFor(() => puts().length === 2, 'the second PUT');
    assert.deepEqual(puts()[1], { eventCode: 'QUOTATION_FLOW_RELEASE', channel: 'EMAIL', enabled: true });
    await ui.unmount();
  });

  it('a refusal (not an administrator) is shown', async () => {
    const dom = installDom(admin, (call: FetchCall) => {
      if (pathOf(call.url) !== SETTINGS) return undefined;
      if (call.method === 'PUT') return { status: 403, body: { error: 'Only an administrator changes notification settings.', code: 'FORBIDDEN' } };
      return { body: { settings: [] } };
    });
    restore = dom.restore;
    const ui = await mount(<WorkflowNotificationSwitches token="tok" />, '/internal/administration?tab=workflows');
    await ui.waitFor(() => Boolean(q('notification-event-QUOTATION_FLOW_REJECT')), 'the table');
    await ui.click(box('Reject: Bell'));
    await ui.waitFor(() => Boolean(document.querySelector('[role="alert"]')), 'the refusal');
    assert.match(document.querySelector('[role="alert"]')!.textContent ?? '', /Only an administrator/);
    await ui.unmount();
  });
});
