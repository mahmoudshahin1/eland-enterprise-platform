/**
 * R13 6L review (items 6 and 7): the one Late mark on the screens the first tests did not press: Tracking, the Sales quotation
 * page header, the request tracker and the pilot quotation header. Each shows the word Late (with the department in its
 * title and the limit read from the domain) only for a quotation the server marked late, and nothing for one it did not.
 * The follow-up "In the box" card shows the server's number, equal to the list it opens.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { followUpAttention } from '../dashboard/attentionModels';
import { DEPARTMENT_DUE_WORKING_DAYS } from '../../domain/quotationFlow';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { FlowTracker } from './FlowTracker';
import { SharedBoxTracking } from './SharedBoxTracking';
import { SalesQuotationHeader } from '../sales-quotation/SalesQuotationHeader';
import { TechnicalOfficeQuotationPilot } from './TechnicalOfficeQuotationPilot';
import { lateTitle } from './LateBadge';

const manager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true, masterData: true } };
const engineer: TestUser = { id: 'u-eng', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE'], permissions: { technicalOffice: true } };
const mark = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[data-testid="late-badge"]'));
const pathOf = (url: string) => url.split('?')[0];

const counters = {
  totalWorkingDays: 9,
  technicalOfficeWorkingDays: 1,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'DONE',
  departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 8, COSTING: 0 },
  holdWorkingDays: 0,
};

const detail = (over: Record<string, unknown> = {}): QuotationFlowDetail =>
  ({
    inquiryId: 'q1',
    recordNoun: 'Quotation',
    inquiryNumber: 'INQ-2026-100',
    versionNo: 1,
    isCurrent: true,
    customerName: 'Nile Power',
    projectName: 'Port Said Grid',
    marketRegion: 'LOCAL',
    marketRegionLabel: 'Local',
    priority: 'NORMAL',
    stage: 'PROCUREMENT',
    stageLabel: 'Procurement',
    toStatus: 'AT_PROCUREMENT',
    toStatusLabel: 'At Procurement',
    whereNow: 'Procurement',
    holderUserId: 'u-eng',
    holderName: 'Omar Engineer',
    owner: { department: 'PROCUREMENT', label: 'Procurement', userId: null },
    readOnlyBanner: null,
    salesUserName: 'Sara Sales',
    lastComment: null,
    stageEnteredAt: '2026-12-01T08:00:00.000Z',
    counters,
    availableActions: [],
    containerStudyShownByDefault: false,
    sentToTechnicalOfficeAt: '2026-12-01T08:00:00.000Z',
    onTechnicalOfficePath: true,
    versions: [],
    events: [],
    ...over,
  }) as unknown as QuotationFlowDetail;

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

describe('R13 6L review: the Late mark on Tracking, the Sales page header, the tracker and the pilot header', { skip }, () => {
  it('the mark\'s title names the department and reads the limit from the domain', () => {
    for (const department of ['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'SALES'] as const) {
      assert.match(lateTitle(department), new RegExp(`over ${DEPARTMENT_DUE_WORKING_DAYS[department]} working days`));
    }
    assert.match(lateTitle('PROCUREMENT'), /^Late at Procurement:/);
    assert.match(lateTitle(null), /^Late: over \d+ working days/);
  });

  it('Tracking: a quotation late at Procurement shows Late (titled Procurement) and a tint; the on-time one shows nothing', async () => {
    const row = (over: Record<string, unknown>) => ({
      inquiryId: 'x',
      inquiryNumber: 'Q26-1',
      versionNo: 1,
      classification: 'Local',
      classificationSubLabel: null,
      toStatusLabel: 'At Procurement',
      stage: 'PROCUREMENT',
      stageLabel: 'Procurement',
      owner: { department: 'PROCUREMENT', label: 'Procurement' },
      engineerName: 'Omar',
      timeInStage: { workingDays: 5, clockHours: 140 },
      ...over,
    });
    const dom = installDom(manager, (call: FetchCall) => {
      const p = pathOf(call.url);
      if (p === '/api/quotation-flow/technical-office/quotations') {
        return { body: { page: 1, pageSize: 20, total: 2, rows: [row({ inquiryId: 'a', inquiryNumber: 'Q26-LATE', late: true, lateDepartment: 'PROCUREMENT' }), row({ inquiryId: 'b', inquiryNumber: 'Q26-OK', late: false })] } };
      }
      if (p === '/api/quotation-flow/technical-office/filter-options') return { body: { engineers: [], regions: [], customers: [] } };
      return undefined;
    });
    restore = dom.restore;
    const ui = await mount(<SharedBoxTracking />, '/internal/technical-office?tab=quotations');
    await ui.waitFor(() => ui.all('[data-testid="shared-box-row"]').length === 2, 'the rows');
    await ui.click(ui.byTestId('shared-tab-tracking'));
    await ui.waitFor(() => ui.all('[data-testid="shared-box-row"]').length === 2, 'the Tracking rows');
    const rows = ui.all('[data-testid="shared-box-row"]');
    const late = rows.find((r) => r.textContent?.includes('Q26-LATE'))!;
    const ok = rows.find((r) => r.textContent?.includes('Q26-OK'))!;
    assert.equal(mark(late).length, 1);
    assert.match(mark(late)[0].getAttribute('title') ?? '', /Late at Procurement/);
    assert.equal(late.getAttribute('data-late'), 'true');
    assert.equal(mark(ok).length, 0);
    assert.equal(ok.getAttribute('data-late'), null);
    await ui.unmount();
  });

  it('the request tracker: the Late word beside where the quotation is, only when the server says late', async () => {
    const dom = installDom(manager, () => undefined);
    restore = dom.restore;
    const late = await mount(<FlowTracker flow={detail({ late: true, lateDepartment: 'PROCUREMENT' })} />, '/x');
    assert.equal(mark(late.byTestId('flow-tracker')).length, 1);
    assert.match(mark(late.host)[0].getAttribute('title') ?? '', /Late at Procurement/);
    await late.unmount();
    const ok = await mount(<FlowTracker flow={detail({ late: false })} />, '/x');
    assert.equal(mark(ok.host).length, 0);
    await ok.unmount();
  });

  it('the Sales quotation page header: Late beside where the quotation is now, only when late', async () => {
    const dom = installDom(manager, () => undefined);
    restore = dom.restore;
    const steps = { primary: null, others: [], note: null } as never;
    const props = { steps, busy: false, onStep: () => undefined };
    const late = await mount(<SalesQuotationHeader flow={detail({ late: true, lateDepartment: 'SALES', stage: 'SALES', whereNow: 'Sales' })} {...props} />, '/x');
    assert.equal(mark(late.byTestId('sales-quotation-where-now')).length, 1);
    assert.match(mark(late.host)[0].getAttribute('title') ?? '', /Late at Sales/);
    await late.unmount();
    const ok = await mount(<SalesQuotationHeader flow={detail({ late: false })} {...props} />, '/x');
    assert.equal(mark(ok.host).length, 0);
    await ok.unmount();
  });

  it('the pilot quotation header: one Late mark (the shared one) titled with the department that has it', async () => {
    const technical = {
      inquiryId: 'q1', inquiryNumber: 'INQ-2026-100', versionNo: 1, isCurrent: true, customerName: 'Nile Power', projectName: 'Port Said Grid', customerReference: null, requestedDeliveryDate: null,
      salesNotes: null, marketRegion: 'LOCAL', priority: 'NORMAL', canEdit: false, lockedReason: null, adverseConnected: false, canUseCableLibrary: false, lines: [], containerStudyShownByDefault: false, drums: {},
    };
    let flow = detail({ late: true, lateDepartment: 'PROCUREMENT' });
    const dom = installDom(engineer, (call: FetchCall) => {
      const p = pathOf(call.url);
      if (p === '/api/admin/platform/ui-pilot-r13') return { body: { enabled: true, mine: null, default: true } };
      if (p === '/api/quotation-flow/quotations/q1') return { body: flow };
      if (p === '/api/quotation-flow/quotations/q1/technical') return { body: technical };
      if (p === '/api/quotation-flow/quotations/q1/files') return { body: { files: [] } };
      if (p === '/api/quotation-flow/quotations/q1/urgent') return { body: { request: null, canRequest: false, cannotRequestReason: null, canDecide: false } };
      if (p === '/api/master/drums') return { body: { drums: [] } };
      return undefined;
    });
    restore = dom.restore;
    const ui = await mount(<TechnicalOfficeQuotationPilot inquiryId="q1" />, '/internal/technical-office/quotations/q1');
    await ui.waitFor(() => mark(ui.host).length === 1, 'the Late mark');
    assert.match(mark(ui.host)[0].getAttribute('title') ?? '', /Late at Procurement: over 3 working days/);
    assert.equal(mark(ui.host).length, 1, 'exactly one mark, the shared one');
    await ui.unmount();
    flow = detail({ late: false });
    const again = await mount(<TechnicalOfficeQuotationPilot inquiryId="q1" />, '/internal/technical-office/quotations/q1');
    await again.waitFor(() => again.all('[data-testid="techquote-pilot-status"]').length === 1, 'the header');
    assert.equal(mark(again.host).length, 0);
    await again.unmount();
  });

  it('the follow-up "In the box" card shows the server\'s number, the same as the list it opens (no figure is worked out here)', () => {
    const now = { inBox: 5, late: 2, nearLimit: 1, vipOpen: 0, lateInBox: 2 } as never;
    const items = followUpAttention({ scope: 'office', now });
    const box = items.find((i) => i.key === 'inBox');
    assert.equal(box?.count, 5, 'the whole box, as the list it opens');
    assert.equal(box?.target, 'inBox');
    assert.equal(items.find((i) => i.key === 'late')?.count, 2);
  });
});
