import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { COMMENT_REQUIRED, type FlowCounters, type FlowEvent, type FlowListRow, type QuotationFlowDetail, type TechnicalLine, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { buildTrackerSteps, formatWorkingDuration, stepStatus } from './FlowTrackerModel';
import { FlowTracker } from './FlowTracker';
import { CostingTechnicalPanel } from './CostingTechnicalView';
import { costingSourceLabel, departmentDaysHere, latestEvent, DEPT_SHOWS_TECHNICAL_VIEW } from './DeptBoxModel';
import { ToFlowTable } from './ToFlowParts';
import { ONE_CLICK_ACTIONS } from './TechQuoteHelpers';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const noop = () => undefined;

const counters: FlowCounters = {
  totalWorkingDays: 2,
  technicalOfficeWorkingDays: 2,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'DONE',
  departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 2, PROCUREMENT: 0, COSTING: 0 },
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
  event({ id: 'e3', action: 'release', actionLabel: 'Released', toStage: 'COSTING', toStatus: 'RELEASED', comment: 'Drums checked, 2 x 40HC', createdAt: '2026-12-15T11:10:00.000Z' }),
  event({ id: 'e2', action: 'take', actionLabel: 'Taken', createdAt: '2026-12-13T11:10:00.000Z', targetName: 'Eng One' }),
  event({
    id: 'e1',
    action: 'send_to_technical_office',
    actionLabel: 'Sent to the Technical Office',
    department: 'SALES',
    fromStage: 'SALES',
    toStatus: 'IN_BOX',
    actorName: 'Sara Sales',
    actorEmail: 'sara@energya.test',
    createdAt: '2026-12-13T08:40:00.000Z',
  }),
];

const detail = (over: Partial<QuotationFlowDetail> = {}): QuotationFlowDetail => ({
  inquiryId: 'q1',
  inquiryNumber: 'QT-26-0042',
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
  lastComment: 'Drums checked, 2 x 40HC',
  stageEnteredAt: '2026-12-15T11:10:00.000Z',
  counters,
  availableActions: ['costing_complete'],
  containerStudyShownByDefault: true,
  sentToTechnicalOfficeAt: '2026-12-13T08:40:00.000Z',
  onTechnicalOfficePath: true,
  created: { at: '2026-12-13T08:00:00.000Z', byName: 'Sara Sales', byEmail: 'sara@energya.test' },
  technicalSummary: { cables: 1, cablesWithDrums: 1, drums: 3, containers: 2, containerTypeCode: '40HC', containerTypeSelected: true },
  versions: [{ id: 'q1', inquiryNumber: 'QT-26-0042', versionNo: 1, isCurrent: true, createdAt: '2026-12-13T08:00:00.000Z', stage: 'COSTING', toStatus: 'RELEASED' }],
  events,
  ...over,
});

const line: TechnicalLine = {
  id: 'l1',
  lineNumber: 1,
  materialNumber: '10009487',
  itemCode: 'IC-16',
  customerCode: null,
  description: 'Cu / XLPE / PVC 0.6/1 kV 1X16',
  description2: 'Armoured',
  voltage: '0.6/1 kV',
  conductorMaterial: 'Cu',
  size: '16',
  cores: 1,
  colorCoding: 'Black',
  diameterMm: 12.5,
  weightKgPerKm: 210,
  requestedQuantity: 1,
  quantityUom: 'M',
  requestedLengthMeters: 1000,
  cuttingLengthMeters: null,
  drumType: null,
  cableTolerancePercent: 1,
  drumSchedule: { cableTolerancePercent: 1, rows: [{ drumCode: 'EWD630', noOfDrums: 3, cuttingLengthM: 334, drumTolerancePercent: 1 }], source: 'MANUAL' },
  notes: null,
  technicalOffer: { id: 'f1', fileName: 'TDS-16.pdf' },
};

const technical: TechnicalQuotation = {
  inquiryId: 'q1',
  inquiryNumber: 'QT-26-0042',
  versionNo: 1,
  isCurrent: true,
  customerName: 'Nile Contracting',
  projectName: 'Substation 4',
  customerReference: 'PO-77',
  requestedDeliveryDate: null,
  marketRegion: 'EXPORT_AFRICA',
  priority: 'NORMAL',
  // The server says Costing may edit at its stage; the Costing box still shows it read-only.
  canEdit: true,
  lockedReason: null,
  adverseConnected: false,
  lines: [line],
};

describe('request tracker (plan screen 9)', () => {
  it('starts at Created and runs oldest first, with the working time between steps', () => {
    const steps = buildTrackerSteps(detail());
    assert.deepEqual(
      steps.map((s) => s.label),
      ['Created', 'Sent to the Technical Office', 'Taken', 'Released']
    );
    assert.deepEqual(
      steps.map((s) => s.sincePrevious),
      [null, '40 min', '2.5 h', '2 d']
    );
    assert.equal(steps[0].actorEmail, 'sara@energya.test');
    assert.equal(steps[1].department, 'Sales');
    assert.equal(steps[2].department, 'Technical Office');
    assert.deepEqual(steps[3].status, { label: 'Released to Costing', tone: 'success' });
  });

  it('without the creator from the server, Created comes from the oldest version', () => {
    const steps = buildTrackerSteps(detail({ created: undefined }));
    assert.equal(steps[0].label, 'Created');
    assert.equal(steps[0].at, '2026-12-13T08:00:00.000Z');
    assert.equal(steps[0].actorName, null);
  });

  it('a weekend between two steps is not counted', () => {
    // Thursday 17:00 to Sunday 09:00, Cairo: 7 h on Thursday and 9 h on Sunday.
    const steps = buildTrackerSteps(
      detail({ created: { at: '2026-12-10T15:00:00.000Z', byName: null, byEmail: null }, events: [event({ id: 'x', createdAt: '2026-12-13T07:00:00.000Z' })] })
    );
    assert.equal(steps[1].sincePrevious, '16 h');
  });

  it('labels each step by where it left the quotation', () => {
    assert.deepEqual(stepStatus('SALES', 'RETURNED_TO_SALES'), { label: 'Returned to Sales', tone: 'warning' });
    assert.deepEqual(stepStatus('CLOSED', 'REJECTED'), { label: 'Rejected', tone: 'error' });
    assert.equal(stepStatus('TECHNICAL_OFFICE', 'ON_HOLD').label, 'On hold');
    assert.equal(stepStatus('COSTING_QUESTION', 'NOT_SENT').label, 'Question at Costing');
    assert.equal(formatWorkingDuration(0), '0 min');
    assert.equal(formatWorkingDuration(90 * 60 * 1000), '1.5 h');
  });

  it('draws every step with department, person (email when pointing at it), badge and one duration', () => {
    const html = renderToString(<FlowTracker flow={detail()} />);
    const created = html.indexOf('Created');
    const released = html.indexOf('Released to Costing');
    assert.ok(created > 0 && released > created, 'Created comes before the release');
    assert.match(html, /title="sara@energya\.test"/);
    assert.match(html, /title="eng1@energya\.test"/);
    assert.doesNotMatch(html, />sara@energya\.test</, 'the email is not printed next to the name');
    assert.doesNotMatch(html, /\+2\.5 h/, 'no second duration beside each step');
    assert.match(html, /Stayed 2\.5 h/);
    assert.equal((html.match(/data-testid="flow-tracker-step"/g) || []).length, 4);
  });
});

describe('Costing box (plan screen 10)', () => {
  it('shows the drums, containers, engineer comment, cables and files, read-only', () => {
    const html = renderToString(<CostingTechnicalPanel flow={detail()} technical={technical} files={[{ id: 'a1', fileName: 'customer-boq.xlsx', byteSize: 20480 }]} />);
    assert.match(html, /Engineer comment/);
    assert.match(html, /Drums checked, 2 x 40HC/);
    assert.match(html, /data-testid="costing-technical-summary"/);
    assert.match(html, />3</);
    assert.match(html, /40HC/);
    assert.match(html, /data-testid="techquote-cable-grid"/);
    assert.match(html, /Cutting &amp; Drums/);
    assert.match(html, /customer-boq\.xlsx/);
    assert.match(html, /20 KB/);
    // Nothing to change from the Costing box.
    assert.doesNotMatch(html, /Upload TDS|Replace TDS|Remove TDS|Delete line/);
    assert.doesNotMatch(html, /Question from Sales/);
  });

  it('a question from Sales shows on top, with how to answer', () => {
    const question = event({ id: 'q', action: 'send_to_costing', actionLabel: 'Question sent to Costing', department: 'SALES', toStage: 'COSTING_QUESTION', comment: 'Copper basis for this week?', actorName: 'Sara Sales', createdAt: '2026-12-16T08:00:00.000Z' });
    const html = renderToString(
      <CostingTechnicalPanel flow={detail({ stage: 'COSTING_QUESTION', events: [question], technicalSummary: { cables: 1, cablesWithDrums: 0, drums: 0, containers: null, containerTypeCode: null, containerTypeSelected: false } })} technical={technical} files={[]} />
    );
    assert.match(html, /Question from Sales/);
    assert.match(html, /Copper basis for this week\?/);
    assert.match(html, /Reply to Sales/);
    assert.match(html, /No container study/);
    assert.match(html, /Sales attached no files/);
    assert.doesNotMatch(html, /Engineer comment/);
  });

  it('says where the quotation came from and counts the days since it arrived', () => {
    assert.equal(costingSourceLabel('COSTING'), 'Technical Office release');
    assert.equal(costingSourceLabel('COSTING_QUESTION'), 'Question from Sales');
    // Friday 00:00 to Sunday 10:00, Cairo: only Sunday's 10 hours count.
    assert.equal(departmentDaysHere('2026-12-10T22:00:00.000Z', new Date('2026-12-13T08:00:00.000Z')), 0.4);
    assert.equal(departmentDaysHere(null), null);
    assert.equal(latestEvent(events, 'release')?.id, 'e3');
    assert.equal(latestEvent(events, 'reject'), null);
    assert.equal(DEPT_SHOWS_TECHNICAL_VIEW.costing, true);
    assert.equal(DEPT_SHOWS_TECHNICAL_VIEW.procurement, false);
  });

  it('the Costing list has the From and Days here columns', () => {
    const row = {
      inquiryId: 'q1',
      inquiryNumber: 'QT-26-0042',
      versionNo: 1,
      isUpdate: false,
      customerName: 'Nile Contracting',
      projectName: null,
      customerReference: null,
      lineCount: 1,
      marketRegion: 'LOCAL',
      marketRegionLabel: 'Local',
      priority: 'NORMAL',
      stage: 'COSTING_QUESTION',
      stageLabel: 'Costing (question from Sales)',
      toStatus: 'NOT_SENT',
      toStatusLabel: 'Not sent',
      whereNow: 'Costing (question from Sales)',
      holderUserId: null,
      holderName: null,
      salesUserName: 'Sara',
      stageEnteredAt: new Date().toISOString(),
      lastComment: null,
      lastAction: 'send_to_costing',
      lastActionAt: null,
      releasedAt: null,
      counters,
    } as FlowListRow;
    const html = renderToString(<ToFlowTable caption="Costing box" columns={['quotation', 'from', 'deptDays']} rows={[row]} emptyText="none" onOpen={noop} />);
    assert.match(html, />From</);
    assert.match(html, />Days here</);
    assert.match(html, /Question from Sales/);
    assert.match(html, /0 d/);
    assert.match(read('src/components/quotation-flow/DepartmentQuotationBox.tsx'), /costing: \['quotation', 'customer', 'region', 'priority', 'from', 'deptDays'/);
  });
});

describe('decision buttons (plan screen 8)', () => {
  it('Return to box asks for a reason in the dialog instead of running on one click', () => {
    assert.equal(COMMENT_REQUIRED.return_to_box, true);
    assert.equal(ONE_CLICK_ACTIONS.has('return_to_box'), false);
  });
});
