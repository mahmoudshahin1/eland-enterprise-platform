import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowCounters, QuotationFlowDetail, TechnicalLine } from '../../services/quotationFlowApiService';
import {
  blankCuttingRow,
  cuttingRowsProblem,
  cuttingSummary,
  currentVersionOf,
  groupDecisions,
  lengthDifference,
  manualScheduleFromRows,
  releaseBlockedReason,
  rowsFromSchedule,
  scheduleTotalM,
  tdsProgress,
} from './TechQuoteHelpers';
import { TechQuoteCableGrid } from './TechQuoteCableGrid';
import { TechQuoteDecisions } from './TechQuoteDecisions';
import { TechQuoteContainerStudy } from './TechQuoteContainerStudy';

const line = (over: Partial<TechnicalLine> = {}): TechnicalLine => ({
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
  drumSchedule: {
    cableTolerancePercent: 1,
    rows: [
      { drumCode: 'EWD630', noOfDrums: 2, cuttingLengthM: 400, drumTolerancePercent: 1 },
      { drumCode: 'EWD800', noOfDrums: 1, cuttingLengthM: 250, drumTolerancePercent: 1 },
    ],
    source: 'MANUAL',
  },
  notes: null,
  technicalOffer: null,
  ...over,
});

const counters: FlowCounters = {
  totalWorkingDays: 1,
  technicalOfficeWorkingDays: 1,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'ON_TIME',
  departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 },
  holdWorkingDays: 0,
};

const detail = (over: Partial<QuotationFlowDetail> = {}): QuotationFlowDetail => ({
  inquiryId: 'q2',
  inquiryNumber: 'QT-1',
  versionNo: 2,
  isCurrent: true,
  customerName: 'Customer',
  projectName: 'Project',
  marketRegion: 'LOCAL',
  marketRegionLabel: 'Local',
  priority: 'NORMAL',
  stage: 'TECHNICAL_OFFICE',
  stageLabel: 'Technical Office',
  toStatus: 'IN_PROGRESS',
  toStatusLabel: 'In progress',
  whereNow: 'Technical Office',
  holderUserId: 'u1',
  holderName: 'Engineer',
  salesUserName: 'Sales',
  lastComment: null,
  stageEnteredAt: null,
  counters,
  availableActions: [],
  containerStudyShownByDefault: false,
  sentToTechnicalOfficeAt: null,
  onTechnicalOfficePath: true,
  versions: [],
  events: [],
  ...over,
});

const noop = () => undefined;

describe('TechQuote helpers: drums against the required length', () => {
  it('totals drums × cutting length over every row', () => {
    assert.equal(scheduleTotalM([{ noOfDrums: 2, cuttingLengthM: 400 }, { noOfDrums: '1', cuttingLengthM: '250' }]), 1050);
    assert.equal(scheduleTotalM([{ noOfDrums: '', cuttingLengthM: 400 }]), 0);
  });

  it('shows over (+), under (−) and exact against the required length', () => {
    assert.deepEqual(lengthDifference(1050, 1000), { diffM: 50, tone: 'over', label: '+50 m' });
    assert.deepEqual(lengthDifference(900, 1000), { diffM: -100, tone: 'under', label: '−100 m' });
    assert.equal(lengthDifference(1000.001, 1000).tone, 'exact');
    assert.equal(lengthDifference(500, null).tone, 'unknown');
    assert.equal(lengthDifference(1234.5, 1000).label, '+234.5 m');
  });

  it('checks the manual rows before Save and writes a MANUAL schedule', () => {
    const rows = [{ ...blankCuttingRow(1), drumCode: 'EWD630', cuttingLengthM: '500' }];
    assert.equal(cuttingRowsProblem(rows, '1'), null);
    assert.match(String(cuttingRowsProblem([{ ...rows[0], drumCode: '' }], '1')), /drum code/);
    assert.match(String(cuttingRowsProblem([{ ...rows[0], noOfDrums: '1.5' }], '1')), /whole number/);
    assert.match(String(cuttingRowsProblem([{ ...rows[0], cuttingLengthM: '0' }], '1')), /cutting length/);
    assert.match(String(cuttingRowsProblem(rows, '-1')), /cable tolerance/);
    assert.deepEqual(manualScheduleFromRows(rows, '1'), {
      cableTolerancePercent: 1,
      rows: [{ drumCode: 'EWD630', noOfDrums: 1, cuttingLengthM: 500, drumTolerancePercent: 1 }],
      source: 'MANUAL',
    });
    assert.equal(manualScheduleFromRows([], '1'), null, 'no rows clears the drums');
  });

  it('reads a saved schedule into editable rows and a summary', () => {
    const rows = rowsFromSchedule(line().drumSchedule);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].noOfDrums, '2');
    assert.equal(cuttingSummary(line().drumSchedule), '3 drums · 1,050 m');
    assert.equal(cuttingSummary(null), 'Not set');
  });
});

describe('TechQuote helpers: release and decisions', () => {
  it('counts TDS files and blocks release until every cable has one', () => {
    const p = tdsProgress([line(), line({ id: 'l2', technicalOffer: { id: 'a', fileName: 'tds.pdf' } })]);
    assert.deepEqual(p, { done: 1, total: 2, complete: false });
    assert.match(String(releaseBlockedReason(p)), /1 of 2/);
    assert.equal(releaseBlockedReason(tdsProgress([line({ technicalOffer: { id: 'a', fileName: 'tds.pdf' } })])), null);
    assert.match(String(releaseBlockedReason(tdsProgress([]))), /at least one cable/);
  });

  it('builds the buttons only from availableActions, Take first and Reject apart', () => {
    assert.deepEqual(groupDecisions(['take', 'assign']), { primary: 'take', secondary: ['assign'], reject: false });
    assert.deepEqual(groupDecisions(['release', 'hold', 'reject', 'return_to_sales', 'send_to_costing']), {
      primary: 'release',
      secondary: ['hold', 'return_to_sales'],
      reject: true,
    });
    assert.deepEqual(groupDecisions([]), { primary: null, secondary: [], reject: false });
  });

  it('points an earlier version to the current one', () => {
    const versions = [
      { id: 'q3', inquiryNumber: 'QT-1', versionNo: 3, isCurrent: true, createdAt: '2026-12-01', stage: 'SALES' as const, toStatus: 'NOT_SENT' as const },
    ];
    assert.equal(currentVersionOf(detail({ isCurrent: false, versions }))?.id, 'q3');
    assert.equal(currentVersionOf(detail({ isCurrent: true, versions })), null);
  });
});

describe('TechQuote components', () => {
  const gridProps = {
    busyLineId: null,
    onSaveDescription2: noop,
    onSaveRequiredLength: noop,
    onOpenCutting: noop,
    onUploadTds: noop,
    onDownloadTds: noop,
    onRemoveTds: noop,
    onDelete: noop,
  };

  it('shows one row per cable with the technical columns and no prices', () => {
    const html = renderToStaticMarkup(<TechQuoteCableGrid lines={[line()]} canEdit={false} {...gridProps} />);
    for (const col of ['Item Code', 'Description 2', 'Voltage', 'Conductor Material', 'Size', 'Cores', 'Color Coding', 'Diameter', 'Weight', 'Required length', 'Cutting length', 'TDS']) {
      assert.ok(html.includes(col), col);
    }
    assert.equal((html.match(/data-testid="techquote-cable-row"/g) || []).length, 1);
    assert.ok(!/price|cost|currency/i.test(html));
    assert.ok(html.includes('+50 m'), 'over the required length');
    assert.ok(html.includes('Missing'));
    assert.ok(!html.includes('Upload TDS'), 'read-only until the engineer takes it');
    assert.ok(!html.includes('<input'), 'no inline editing when read-only');
  });

  it('lets the holder edit Description 2 and upload the TDS', () => {
    const html = renderToStaticMarkup(<TechQuoteCableGrid lines={[line()]} canEdit {...gridProps} />);
    assert.ok(html.includes('aria-label="Description 2 of line 1"'));
    assert.ok(html.includes('Upload TDS'));
    assert.ok(html.includes('Cutting length'));
  });

  it('disables Release until every cable has its TDS and keeps Reject apart', () => {
    const html = renderToStaticMarkup(
      <TechQuoteDecisions token="t" detail={detail({ availableActions: ['release', 'hold', 'reject'] })} tds={{ done: 1, total: 2, complete: false }} onChanged={noop} />
    );
    assert.match(html, /<button[^>]*disabled=""[^>]*data-testid="techquote-action-release"/);
    assert.ok(html.includes('TDS 1 of 2'));
    assert.ok(html.includes('techquote-action-reject'));
    assert.ok(!html.includes('techquote-action-take'));
  });

  it('hides the container study for Local until asked, shows it for export', () => {
    const local = renderToStaticMarkup(<TechQuoteContainerStudy inquiryId="q" shownByDefault={false} regionLabel="Local" />);
    assert.ok(local.includes('Show container study'));
    assert.ok(!local.includes('techquote-open-container'));
    const exportHtml = renderToStaticMarkup(<TechQuoteContainerStudy inquiryId="q" shownByDefault regionLabel="Export Europe" />);
    assert.ok(exportHtml.includes('techquote-open-container'));
  });

  it('never calls a commercial endpoint and never auto-optimizes on open', () => {
    const dir = 'src/components/quotation-flow/';
    for (const file of ['TechnicalOfficeQuotationPage.tsx', 'TechQuoteCableGrid.tsx', 'TechQuoteCuttingDialog.tsx', 'TechQuoteAddCable.tsx', 'TechQuoteDecisions.tsx']) {
      const src = readFileSync(dir + file, 'utf8');
      assert.ok(!/commercialInquiryApiService|autoOptimize|\/api\/commercial/.test(src), file);
    }
    const dialog = readFileSync(`${dir}TechQuoteCuttingDialog.tsx`, 'utf8');
    assert.equal((dialog.match(/recalculateLine\(/g) || []).length, 1, 'one Recalculate call');
    assert.ok(!/useEffect\([^)]*recalculate/s.test(dialog.split('const recalculate')[0]), 'Recalculate is not run from an effect');
  });
});
