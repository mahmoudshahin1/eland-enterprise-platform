import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import type { FlowCounters, FlowEvent, QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { AuthContext } from '../../context/AuthContext';
import { buildTrackerSteps } from './FlowTrackerModel';
import { buildWorkflowRoute, buildWorkflowView } from './WorkflowModel';
import { WorkflowPanel } from './WorkflowPanel';
import { WorkflowButton } from './WorkflowButton';
import { OlderVersionBanner, newestOf } from './OlderVersionBanner';
import { InquiryVersionBanner } from '../inquiry-quotation/InquiryVersionBanner';
import type { InquiryVersionView } from '../inquiry-quotation/inquiryVersionPresentation';

const counters: FlowCounters = {
  totalWorkingDays: 3,
  technicalOfficeWorkingDays: 2,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'DONE',
  departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 2, PROCUREMENT: 0, COSTING: 1 },
  holdWorkingDays: 0,
};

const event = (over: Partial<FlowEvent>): FlowEvent => ({
  id: 'e',
  versionNo: 1,
  action: 'take',
  actionLabel: 'Taken',
  department: 'TECHNICAL_OFFICE',
  fromStage: 'TECHNICAL_OFFICE',
  toStage: 'TECHNICAL_OFFICE',
  toStatus: 'IN_PROGRESS',
  actorName: 'Eng One',
  actorEmail: 'eng1@energya.test',
  targetName: null,
  comment: null,
  answer: null,
  createdAt: '2026-12-13T11:10:00.000Z',
  ...over,
});

// Sunday 13 December 2026, Cairo (UTC+2). Newest first, as the server sends them.
const events: FlowEvent[] = [
  event({ id: 'e3', action: 'release', actionLabel: 'Released', toStage: 'COSTING', toStatus: 'RELEASED', createdAt: '2026-12-15T11:10:00.000Z' }),
  event({ id: 'e2', action: 'take', actionLabel: 'Taken', createdAt: '2026-12-13T11:10:00.000Z' }),
  event({
    id: 'e1',
    action: 'send_to_technical_office',
    actionLabel: 'Sent to the Technical Office',
    department: 'SALES',
    fromStage: 'SALES',
    toStatus: 'IN_BOX',
    actorName: 'Sara Sales',
    createdAt: '2026-12-13T08:40:00.000Z',
  }),
];

const flow = (over: Partial<QuotationFlowDetail> = {}): QuotationFlowDetail =>
  ({
    inquiryId: 'q1',
    inquiryNumber: 'QUO-26-0042',
    versionNo: 1,
    isCurrent: true,
    customerName: 'Nile Contracting',
    projectName: 'Substation 4',
    marketRegion: 'EXPORT_AFRICA',
    marketRegionLabel: 'Export Africa',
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
    stageEnteredAt: '2026-12-15T11:10:00.000Z',
    counters,
    availableActions: [],
    containerStudyShownByDefault: true,
    sentToTechnicalOfficeAt: '2026-12-13T08:40:00.000Z',
    onTechnicalOfficePath: true,
    created: { at: '2026-12-13T08:00:00.000Z', byName: 'Sara Sales', byEmail: 'sara@energya.test' },
    technicalSummary: { cables: 1, cablesWithDrums: 1, drums: 3, containers: 2, containerTypeCode: '40HC', containerTypeSelected: true },
    versions: [{ id: 'q1', inquiryNumber: 'QUO-26-0042', versionNo: 1, isCurrent: true, createdAt: '2026-12-13T08:00:00.000Z', stage: 'COSTING', toStatus: 'RELEASED' }],
    events,
    ...over,
  }) as QuotationFlowDetail;

// Wednesday 16 December 2026, 11:10 Cairo: 22 working hours after the release (Tuesday 13:10).
const now = new Date('2026-12-16T09:10:00.000Z');

describe('Workflow: where it came from, where it went, how long each step took', () => {
  it('each step says where it went and how long the quotation stayed there', () => {
    const steps = buildTrackerSteps(flow(), now);
    assert.deepEqual(
      steps.map((s) => [s.fromDepartment, s.toDepartment]),
      [
        [null, 'Sales'],
        ['Sales', 'Technical Office'],
        ['Technical Office', 'Technical Office'],
        ['Technical Office', 'Costing'],
      ]
    );
    // Stayed = working time until the next step; the last step is still open, counted to now.
    assert.deepEqual(
      steps.map((s) => s.heldFor),
      ['40 min', '2.5 h', '2 d', '22 h']
    );
    assert.deepEqual(
      steps.map((s) => s.ongoing),
      [false, false, false, true]
    );
  });

  it('a closed quotation has no open time on its last step', () => {
    const steps = buildTrackerSteps(flow({ stage: 'CLOSED', toStatus: 'REJECTED' }), now);
    assert.equal(steps[steps.length - 1].heldFor, '');
    assert.equal(steps[steps.length - 1].ongoing, false);
  });

  it('the route lists departments in order, counts a second visit and marks where it is now', () => {
    const steps = buildTrackerSteps(flow(), now);
    assert.deepEqual(buildWorkflowRoute(steps, false), [
      { department: 'Sales', visit: 1, current: false },
      { department: 'Technical Office', visit: 1, current: false },
      { department: 'Costing', visit: 1, current: true },
    ]);
    const back = [
      event({ id: 'e5', action: 'send_to_technical_office', department: 'SALES', fromStage: 'SALES', toStage: 'TECHNICAL_OFFICE', createdAt: '2026-12-16T08:00:00.000Z' }),
      event({ id: 'e4', action: 'return_to_sales', actionLabel: 'Returned to Sales', toStage: 'SALES', toStatus: 'RETURNED_TO_SALES', createdAt: '2026-12-15T08:00:00.000Z' }),
      ...events.slice(1),
    ];
    const route = buildWorkflowRoute(buildTrackerSteps(flow({ events: back, stage: 'TECHNICAL_OFFICE' }), now), false);
    assert.deepEqual(
      route.map((r) => `${r.department}${r.visit > 1 ? ` (${r.visit})` : ''}`),
      ['Sales', 'Technical Office', 'Sales (2)', 'Technical Office (2)']
    );
    assert.equal(buildWorkflowRoute(buildTrackerSteps(flow({ stage: 'CLOSED' }), now), true).some((r) => r.current), false);
  });

  it('the summary: created by Sales, who has it now and for how long, total working days', () => {
    const view = buildWorkflowView(flow({ stage: 'TECHNICAL_OFFICE', whereNow: 'With Eng One', holderName: 'Eng One' }), now);
    assert.deepEqual(view.origin, { label: 'Created by Sales', byName: 'Sara Sales', at: '2026-12-13T08:00:00.000Z' });
    assert.equal(view.now.department, 'Technical Office');
    assert.equal(view.now.holderName, 'Eng One');
    assert.equal(view.now.workingFor, '22 h');
    assert.equal(view.totalWorkingDays, 3);
    const closed = buildWorkflowView(flow({ stage: 'CLOSED' }), now);
    assert.equal(closed.now.closed, true);
    assert.equal(closed.now.workingFor, null);
  });

  it('the panel draws the summary, the route and every step with where it went and its time', () => {
    const html = renderToString(<WorkflowPanel flow={flow()} now={now} />);
    assert.match(html, /data-testid="workflow-origin"[^>]*>Created by Sales(<!-- -->)? · Sara Sales/);
    assert.match(html, /Who has it now/);
    assert.match(html, /aria-current="step"[^>]*>Costing/);
    assert.match(html, /Sales(<!-- -->)? → <span[^>]*>Technical Office<\/span>/);
    assert.match(html, /Stayed 2 d/);
    assert.match(html, /There 22 h so far/);
    assert.equal((html.match(/data-testid="flow-tracker-step"/g) || []).length, 4);
  });

  it('the Workflow button renders without a session and opens nothing until pressed', () => {
    const html = renderToString(<WorkflowButton inquiryId="q1" />);
    assert.match(html, /data-testid="workflow-button"/);
    assert.match(html, /Workflow/);
    assert.doesNotMatch(html, /role="dialog"/);
  });
});

describe('Older version banner (16 Dec decision)', () => {
  const auth = { jwtToken: 't' } as React.ContextType<typeof AuthContext>;
  const older = flow({
    isCurrent: false,
    newestVersion: { id: 'q4', versionNo: 4 },
    versionNo: 2,
    canCopyToNewVersion: true,
    copyBlockedReason: null,
  });
  const render = (detail: QuotationFlowDetail, onCopied?: (id: string) => void) =>
    renderToString(
      <AuthContext.Provider value={auth}>
        <OlderVersionBanner detail={detail} onOpenVersion={() => undefined} onCopied={onCopied} />
      </AuthContext.Provider>
    );

  it('says which version is open and which is the newest, with Open and Copy to new version', () => {
    const html = render(older, () => undefined);
    assert.match(html, /You(&#x27;|')re viewing V<!-- -->2<!-- -->; V4 is the newest\./);
    assert.match(html, /read-only/);
    assert.match(html, /Open V<!-- -->4/);
    assert.match(html, /data-testid="copy-to-new-version"/);
    assert.doesNotMatch(html, /data-testid="copy-to-new-version"[^>]*disabled/);
  });

  it('no banner on the current version; no copy for those not allowed; a blocked copy is disabled with its reason', () => {
    assert.equal(render(flow(), () => undefined), '');
    assert.doesNotMatch(render({ ...older, canCopyToNewVersion: false }, () => undefined), /copy-to-new-version/);
    assert.doesNotMatch(render(older), /copy-to-new-version/, 'a page without a copy handler shows none');
    const blocked = render({ ...older, copyBlockedReason: 'V4 of this inquiry is still a draft.' }, () => undefined);
    assert.match(blocked, /disabled=""[^>]*data-testid="copy-to-new-version"|data-testid="copy-to-new-version"[^>]*disabled/);
    assert.match(blocked, /V4 of this inquiry is still a draft\./);
  });

  it('the newest version falls back to the current row of the versions list', () => {
    const versions = [
      { id: 'a', inquiryNumber: 'Q', versionNo: 1, isCurrent: false, createdAt: '', stage: 'CLOSED', toStatus: 'NOT_SENT' },
      { id: 'b', inquiryNumber: 'Q', versionNo: 2, isCurrent: true, createdAt: '', stage: 'SALES', toStatus: 'NOT_SENT' },
    ] as QuotationFlowDetail['versions'];
    assert.deepEqual(newestOf({ ...older, newestVersion: undefined, versions }), { id: 'b', versionNo: 2 });
  });

  it('staff inquiry pages use the same wording and offer Copy; the customer (VIP) wording is unchanged', () => {
    const view = { isSuperseded: true, versionNo: 2, currentVersion: { id: 'c', versionNo: 4 }, state: 'SUPERSEDED' } as unknown as InquiryVersionView;
    const row = { id: 'x', versionNo: 2, isCurrent: false } as never;
    const staff = renderToString(<InquiryVersionBanner inquiry={row} view={view} staff={{ onCopy: () => undefined, copyDisabledReason: null }} />);
    assert.match(staff, /You(&#x27;|')re viewing V<!-- -->2<!-- -->; V<!-- -->4<!-- --> is the newest\./);
    assert.match(staff, /data-testid="inquiry-version-banner-copy"/);
    const customer = renderToString(<InquiryVersionBanner inquiry={row} view={view} />);
    assert.match(customer, /This is an earlier version and is read-only\./);
    assert.doesNotMatch(customer, /newest|Copy to new version/);
  });
});
