import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowCounters, QuotationFlowDetail, TechnicalLine, TechnicalQuotation } from '../../services/quotationFlowApiService';
import {
  blankPanelRow,
  drumRowsSignature,
  hasCompleteRow,
  panelEngineering,
  panelRowsFromLine,
  panelRowsProblem,
  scheduleFromPanelRows,
} from './TechQuoteCuttingModel';
import { bestContainerType, containerPlanNeedsRecording, containerStudyInputs, containerStudyTotals, containerTypePlans } from './TechQuoteContainerModel';
import { neededBy, sentToOffice, techQuoteHeaderFacts, workingDaysUntil } from './TechQuoteHeaderModel';
import { TechQuoteHeader } from './TechQuoteHeader';

const tol = { plusPercent: 2, minusPercent: 0.5 };

const line = (over: Partial<TechnicalLine> = {}): TechnicalLine =>
  ({
    id: 'l1',
    lineNumber: 1,
    materialNumber: '10009487',
    itemCode: null,
    customerCode: null,
    description: 'Cu / XLPE / PVC 0.6/1 kV 4X95',
    description2: null,
    voltage: null,
    conductorMaterial: null,
    size: null,
    cores: null,
    colorCoding: null,
    diameterMm: 35,
    weightKgPerKm: 4200,
    requestedQuantity: 1,
    quantityUom: 'M',
    requestedLengthMeters: 1000,
    cuttingLengthMeters: null,
    drumType: null,
    cableTolerancePercent: 1,
    drumSchedule: null,
    notes: null,
    technicalOffer: null,
    ...over,
  }) as TechnicalLine;

describe('Cutting & Drums popup rules', () => {
  it('starts an empty drum line with the line tolerance', () => {
    const row = blankPanelRow(tol);
    assert.equal(row.drumCode, '');
    assert.equal(row.drumTolerancePositivePercent, '2');
    assert.equal(row.drumToleranceNegativePercent, '0.5');
  });

  it('reads the saved drums and says what stops Save', () => {
    const rows = panelRowsFromLine(
      line({ drumSchedule: { cableTolerancePercent: 1, rows: [{ drumCode: 'EWD630', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 1 }] } })
    );
    assert.equal(rows.length, 1);
    assert.equal(hasCompleteRow(rows), true);
    assert.equal(panelRowsProblem(rows), null);
    assert.equal(panelRowsProblem([{ ...blankPanelRow(tol), cuttingLengthM: 100 }]), 'Drum line 1: choose a drum.');
    assert.equal(panelRowsProblem([{ ...blankPanelRow(tol), drumCode: 'EWD630' }]), 'Drum line 1: enter the cutting length.');
    assert.match(panelRowsProblem([{ ...blankPanelRow(tol), drumCode: 'EWD630', cuttingLengthM: 100, noOfDrums: 1.5 }]) ?? '', /whole number/);
    assert.equal(panelRowsProblem([blankPanelRow(tol)]), null, 'an empty drum line is left out');
  });

  it('saves AUTO only when the drums are the automatic ones, always with the line tolerance', () => {
    const rows = [{ ...blankPanelRow(tol), drumCode: 'EWD630', noOfDrums: 2, cuttingLengthM: 500 }, blankPanelRow(tol)];
    const signature = drumRowsSignature(rows);
    assert.equal(signature, 'EWD630x2@500');
    const auto = scheduleFromPanelRows(rows, tol, signature);
    assert.equal(auto?.source, 'AUTO');
    assert.equal(auto?.rows.length, 1);
    assert.deepEqual(
      [auto?.rows[0].drumTolerancePercent, auto?.rows[0].drumTolerancePositivePercent, auto?.rows[0].drumToleranceNegativePercent],
      [2, 2, 0.5]
    );
    const edited = scheduleFromPanelRows([{ ...rows[0], cuttingLengthM: 450 }], tol, signature);
    assert.equal(edited?.source, 'MANUAL');
    assert.equal(scheduleFromPanelRows([blankPanelRow(tol)], tol, null), null);
  });

  it('says when the diameter and weight are estimated, from the cable itself or missing', () => {
    assert.equal(panelEngineering(line()).note, null);
    assert.match(panelEngineering(line({ engineering: { diameterMm: 30, weightKgPerKm: 2000, source: 'ESTIMATE' } })).note ?? '', /estimated/);
    assert.match(panelEngineering(line({ engineering: { diameterMm: 30, weightKgPerKm: 2000, source: 'LINE' } })).note ?? '', /not in the Cable Master/);
    const none = panelEngineering(line({ diameterMm: null, weightKgPerKm: null, engineering: { diameterMm: null, weightKgPerKm: null, source: null } }));
    assert.deepEqual([none.diameterMm, none.weightKgPerKm], [0, 0]);
    assert.match(none.note ?? '', /by hand/);
  });
});

describe('Container study in the browser', () => {
  const lines = [
    line({ drumSchedule: { cableTolerancePercent: 1, rows: [{ drumCode: 'EWD1400', noOfDrums: 4, cuttingLengthM: 500, drumTolerancePercent: 1 }] } }),
    line({ id: 'l2', lineNumber: 2, weightKgPerKm: null, engineering: undefined, drumSchedule: { cableTolerancePercent: 1, rows: [{ drumCode: 'EWD800', noOfDrums: 2, cuttingLengthM: 300, drumTolerancePercent: 1 }] } }),
    line({ id: 'l3', lineNumber: 3 }),
  ];

  it('reads the drums on every cable, and says which have no drums or no weight', () => {
    const inputs = containerStudyInputs(lines, { EWD1400: { drumType: 'EWD1400', description: null, emptyWeightKg: 300, flangeMm: 1400, widthMm: 900 } });
    assert.deepEqual(inputs.linesWithoutDrums, [3]);
    assert.deepEqual(inputs.linesWithoutWeight, [2]);
    assert.equal(inputs.drums.length, 2);
    const big = inputs.drums[0];
    assert.equal(big.sizeEstimated, false);
    assert.equal(big.cableKg, 2100);
    assert.equal(big.grossWeightKg, 2400, 'gross = empty drum + cable');
    assert.equal(inputs.drums[1].sizeEstimated, true);

    const totals = containerStudyTotals(inputs.drums);
    assert.equal(totals.drums, 6);
    assert.equal(totals.cableLengthM, 2600);
    assert.equal(totals.netWeightKg, null, 'net weight is unknown while a cable has no weight');
    assert.ok(totals.grossWeightKg > 4 * 2400);
    assert.ok(totals.drumVolumeM3 > 4 * 1.4 * 1.4 * 0.9 - 0.01, 'the drum volume is worked out, not "Not Available"');
  });

  it('plans every fixed container size and picks the one needing the fewest containers', () => {
    const inputs = containerStudyInputs(lines.slice(0, 1), undefined);
    const plans = containerTypePlans(inputs.drums, 'Rolling');
    assert.deepEqual(
      plans.map((p) => p.type),
      ['20STD', '40STD', '40HQ', '40OT']
    );
    for (const p of plans) assert.ok(p.containers >= 1, `${p.type} carries the drums`);
    const best = bestContainerType(plans);
    const fewest = Math.min(...plans.map((p) => p.containers));
    assert.equal(plans.find((p) => p.type === best)?.containers, fewest);
    assert.equal(bestContainerType([]), null);
  });
});

const counters: FlowCounters = {
  totalWorkingDays: 1,
  technicalOfficeWorkingDays: 1,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'ON_TIME',
  departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 },
  holdWorkingDays: 0,
};

const detail = (over: Partial<QuotationFlowDetail> = {}): QuotationFlowDetail =>
  ({
    inquiryId: 'q2',
    inquiryNumber: 'QT-7',
    versionNo: 2,
    isCurrent: true,
    customerName: 'Nile Contracting',
    projectName: 'Aswan substation',
    marketRegion: 'EXPORT_AFRICA',
    marketRegionLabel: 'Export Africa',
    priority: 'URGENT',
    stage: 'TECHNICAL_OFFICE',
    stageLabel: 'Technical Office',
    toStatus: 'IN_PROGRESS',
    toStatusLabel: 'In progress',
    whereNow: 'Technical Office · Engineer One',
    holderUserId: 'u1',
    holderName: 'Engineer One',
    salesUserName: 'Owner Sales',
    lastComment: null,
    stageEnteredAt: null,
    counters,
    availableActions: [],
    containerStudyShownByDefault: true,
    sentToTechnicalOfficeAt: '2026-12-10T08:00:00.000Z',
    onTechnicalOfficePath: true,
    versions: [
      { id: 'q1', inquiryNumber: 'QT-7', versionNo: 1, isCurrent: false, createdAt: '2026-12-01T08:00:00.000Z', stage: 'CLOSED', toStatus: 'RETURNED' },
      { id: 'q2', inquiryNumber: 'QT-7', versionNo: 2, isCurrent: true, createdAt: '2026-12-09T08:00:00.000Z', stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS' },
    ],
    events: [
      { id: 'e1', versionNo: 1, action: 'send_to_technical_office', actionLabel: 'Sent', department: 'SALES', fromStage: 'SALES', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', actorName: 'First Sender', targetName: null, comment: null, answer: null, createdAt: '2026-12-02T08:00:00.000Z' },
      { id: 'e2', versionNo: 2, action: 'send_to_technical_office', actionLabel: 'Sent', department: 'SALES', fromStage: 'SALES', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', actorName: 'Second Sender', targetName: null, comment: null, answer: null, createdAt: '2026-12-14T07:30:00.000Z' },
      { id: 'e3', versionNo: 2, action: 'take', actionLabel: 'Taken', department: 'TECHNICAL_OFFICE', fromStage: 'TECHNICAL_OFFICE', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', actorName: 'Engineer One', targetName: null, comment: null, answer: null, createdAt: '2026-12-14T09:00:00.000Z' },
    ],
    ...over,
  }) as QuotationFlowDetail;

const technical = (over: Partial<TechnicalQuotation> = {}): TechnicalQuotation => ({
  inquiryId: 'q2',
  inquiryNumber: 'QT-7',
  versionNo: 2,
  isCurrent: true,
  customerName: 'Nile Contracting',
  contactPerson: 'Mona Adel',
  projectName: 'Aswan substation',
  customerReference: 'RFQ-2291',
  requestedDeliveryDate: '2026-12-24T00:00:00.000Z',
  salesNotes: 'Customer wants wooden drums only.',
  marketRegion: 'EXPORT_AFRICA',
  priority: 'URGENT',
  canEdit: true,
  lockedReason: null,
  adverseConnected: false,
  lines: [line(), line({ id: 'l2', lineNumber: 2 })],
  ...over,
});

describe('Recording the container plan', () => {
  const plan = { containerTypeCode: '40HQ', containers: 2, selected: false };
  const stamp = { calculatedAt: '2026-12-17T08:00:00Z', calculatedBy: 'Eng', stale: false, plan };
  it('records when nothing is recorded, the record is out of date, or the plan differs', () => {
    assert.equal(containerPlanNeedsRecording(null, plan), true);
    assert.equal(containerPlanNeedsRecording({ ...stamp, plan: null }, plan), true);
    assert.equal(containerPlanNeedsRecording({ ...stamp, stale: true }, plan), true);
    assert.equal(containerPlanNeedsRecording(stamp, { ...plan, containerTypeCode: '20STD' }), true);
    assert.equal(containerPlanNeedsRecording(stamp, { ...plan, containers: 3 }), true);
    assert.equal(containerPlanNeedsRecording(stamp, { ...plan, selected: true }), true);
  });
  it('does not record the same plan again', () => {
    assert.equal(containerPlanNeedsRecording(stamp, { ...plan }), false);
  });
});

describe('Sales quotation header for the Technical Office', () => {
  // Thursday 17 December 2026, 10:00 Cairo.
  const now = new Date('2026-12-17T08:00:00.000Z');

  it('takes the Sales person and time from the latest send of this version', () => {
    assert.deepEqual(sentToOffice(detail()), { byName: 'Second Sender', at: '2026-12-14T07:30:00.000Z' });
    assert.deepEqual(sentToOffice(detail({ events: [] })), { byName: 'Owner Sales', at: '2026-12-10T08:00:00.000Z' });
  });

  it('counts the working days to the needed-by date, Sunday to Thursday', () => {
    // From Thursday 17th to Thursday 24th: Sun 20, Mon 21, Tue 22, Wed 23, Thu 24.
    assert.equal(workingDaysUntil('2026-12-24', '2026-12-17'), 5);
    assert.equal(workingDaysUntil('2026-12-19', '2026-12-17'), 0, 'Friday and Saturday are not working days');
    assert.equal(workingDaysUntil('2026-12-15', '2026-12-17'), -2);
    assert.deepEqual(neededBy('2026-12-24T00:00:00.000Z', now), { date: '2026-12-24', workingDays: 5, tone: 'normal', hint: '5 working days left' });
    assert.equal(neededBy('2026-12-20', now)?.tone, 'attention');
    assert.equal(neededBy('2026-12-17', now)?.hint, 'Due today');
    assert.deepEqual(neededBy('2026-12-15', now), { date: '2026-12-15', workingDays: -2, tone: 'late', hint: '2 working days late' });
    assert.equal(neededBy(null, now), null);
  });

  it('gathers every fact the engineer needs first', () => {
    const facts = techQuoteHeaderFacts(detail(), technical(), now);
    assert.equal(facts.customer, 'Nile Contracting');
    assert.equal(facts.contactPerson, 'Mona Adel');
    assert.equal(facts.destination, 'Export Africa');
    assert.equal(facts.priority, 'URGENT');
    assert.equal(facts.customerReference, 'RFQ-2291');
    assert.equal(facts.project, 'Aswan substation');
    assert.equal(facts.version, 'V2 of 2');
    assert.equal(facts.cables, 2);
    assert.equal(facts.engineer, 'Engineer One');
    assert.equal(facts.salesNotes, 'Customer wants wooden drums only.');
    assert.equal(techQuoteHeaderFacts(detail({ versionNo: 1, versions: [] }), technical({ versionNo: 1 }), now).version, 'V1');
  });

  it('shows the header with the key facts, the Sales notes and the attachment count', () => {
    const html = renderToStaticMarkup(
      <TechQuoteHeader detail={detail()} technical={technical()} attachments={3} onOpenAttachments={() => undefined} onOpenBox={() => undefined} now={now} />
    );
    for (const text of ['Sent by Sales', 'Second Sender', 'Nile Contracting', 'Contact: Mona Adel', 'Export Africa', 'Needed by', '5 working days left', 'Urgent', 'RFQ-2291', 'Aswan substation', 'V2 of 2', 'Engineer One', 'Customer wants wooden drums only.', '3 attachments']) {
      assert.ok(html.includes(text), `header shows ${text}`);
    }
    assert.ok(html.includes('data-testid="techquote-key-facts"'));
    const bare = renderToStaticMarkup(
      <TechQuoteHeader
        detail={detail({ events: [], sentToTechnicalOfficeAt: null, salesUserName: null, holderName: null })}
        technical={technical({ requestedDeliveryDate: null, customerReference: null, salesNotes: null })}
        attachments={null}
        onOpenAttachments={() => undefined}
        onOpenBox={() => undefined}
        now={now}
      />
    );
    assert.ok(bare.includes('No date given'));
    assert.ok(bare.includes('Not taken yet'));
    assert.ok(bare.includes('Not sent yet'));
    assert.ok(!bare.includes('techquote-sales-notes'));
  });
});
