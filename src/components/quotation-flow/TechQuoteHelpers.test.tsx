import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowCounters, QuotationFlowDetail, TechnicalDrumInfo, TechnicalLine } from '../../services/quotationFlowApiService';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import {
  blankCuttingRow,
  certifiedContainerKey,
  containerDrumInputs,
  containerDrumsRefreshToken,
  cuttingProgress,
  cuttingRowsProblem,
  flowStageSteps,
  lineDrumCount,
  lineTolerancePercent,
  physicalDrumRows,
  rowsFromSuggestion,
  rowsMatchSuggestion,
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
import { TechQuoteDrumRows } from './TechQuoteCableGrid';
import { TechQuoteCuttingProgress } from './TechQuoteCuttingDialog';
import { TechQuoteAddCable } from './TechQuoteAddCable';
import { TechQuoteStageStrip, activityRows } from './TechQuotePanels';
import { attachmentCount } from './TechnicalOfficeQuotationPage';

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
    for (const col of ['Item Code', 'Description 2', 'Voltage', 'Conductor Material', 'Size', 'Cores', 'Color Coding', 'Diameter', 'Weight', 'Required length', 'Tolerance', 'No. of drums', 'Cutting', 'TDS']) {
      assert.ok(html.includes(col), col);
    }
    assert.equal((html.match(/data-testid="techquote-cable-row"/g) || []).length, 1);
    assert.ok(!/price|cost|currency/i.test(html));
    assert.ok(html.includes('50 m over'), 'over the required length');
    assert.match(html, /data-testid="techquote-drum-count"[^>]*>3</, 'two rows of 2 and 1 drums = 3 drums');
    assert.match(html, /data-testid="techquote-tolerance"[^>]*>1 ?%/);
    assert.ok(html.includes('Cutting &amp; Drums'), 'the button reads Cutting & Drums even read-only');
    assert.ok(html.includes('Missing'));
    assert.ok(!html.includes('Upload TDS'), 'read-only until the engineer takes it');
    assert.ok(!html.includes('<input'), 'no inline editing when read-only');
  });

  it('lets the holder edit Description 2 and upload the TDS', () => {
    const html = renderToStaticMarkup(<TechQuoteCableGrid lines={[line()]} canEdit {...gridProps} />);
    assert.ok(html.includes('aria-label="Description 2 of line 1"'));
    assert.ok(html.includes('Upload TDS'));
    assert.ok(html.includes('Cutting &amp; Drums'));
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

  it('hides the container study for Local and Ex-Works until asked, shows it for export', () => {
    const props = { inquiryId: 'q', canEdit: true, lines: [line()], drums: {}, onCalculated: noop };
    const local = renderToStaticMarkup(<TechQuoteContainerStudy {...props} shownByDefault={false} hiddenReason="LOCAL" marketRegion="LOCAL" stamp={null} />);
    assert.ok(local.includes('Show container study'));
    assert.ok(local.includes('Local quotation'));
    assert.ok(!local.includes('techquote-container-panel'));
    const exw = renderToStaticMarkup(<TechQuoteContainerStudy {...props} shownByDefault={false} hiddenReason="EX_WORKS" marketRegion="EXPORT_EUROPE" stamp={null} />);
    assert.ok(exw.includes('Ex-Works'));
    const exportHtml = renderToStaticMarkup(
      <MemoryRouter>
        <AuthProvider>
          <TechQuoteContainerStudy {...props} shownByDefault hiddenReason={null} marketRegion="EXPORT_EUROPE" stamp={{ calculatedAt: '2026-01-01T10:00:00Z', calculatedBy: 'Eng', stale: true }} />
        </AuthProvider>
      </MemoryRouter>
    );
    assert.ok(!exportHtml.includes('Show container study'));
    assert.ok(exportHtml.includes('Out of date - Recalculate'), 'stale marker after the drums changed');
    assert.ok(exportHtml.includes('Recalculate containers'));
    assert.ok(!/shipping cost/i.test(exportHtml), 'no shipping cost for the Technical Office');
  });

  it('never calls a commercial endpoint and never auto-optimizes on open', () => {
    const dir = 'src/components/quotation-flow/';
    for (const file of ['TechnicalOfficeQuotationPage.tsx', 'TechQuoteCableGrid.tsx', 'TechQuoteCuttingDialog.tsx', 'TechQuoteAddCable.tsx', 'TechQuoteDecisions.tsx']) {
      const src = readFileSync(dir + file, 'utf8');
      assert.ok(!/commercialInquiryApiService|autoOptimize|\/api\/commercial/.test(src), file);
    }
    const dialog = readFileSync(`${dir}TechQuoteCuttingDialog.tsx`, 'utf8');
    assert.equal((dialog.match(/recalculateLine\(/g) || []).length, 0, 'the popup never saves an optimizer result by itself');
    assert.equal((dialog.match(/suggestDrums\(/g) || []).length, 1, 'one Suggest call');
    for (const effect of dialog.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[/g) ?? []) {
      assert.ok(!/suggestDrums|updateLine|recalculate/i.test(effect), 'Suggest and Save never run from an effect');
    }
  });
});

const drumInfo: Record<string, TechnicalDrumInfo> = {
  EWD630: { drumType: 'Wooden', description: 'Drum 630', emptyWeightKg: 40, flangeMm: 630, widthMm: 400 },
  EWD800: { drumType: 'Wooden', description: 'Drum 800', emptyWeightKg: 70, flangeMm: 800, widthMm: 500 },
};

describe('TechQuote page helpers', () => {
  it('lights the current stage in Sales · Technical Office · Costing · Sales', () => {
    const states = (stage: string, toStatus: string) => flowStageSteps({ stage, toStatus }).map((s) => s.state);
    assert.deepEqual(states('SALES', 'NOT_SENT'), ['current', 'todo', 'todo', 'todo']);
    assert.deepEqual(states('TECHNICAL_OFFICE', 'IN_PROGRESS'), ['done', 'current', 'todo', 'todo']);
    assert.deepEqual(states('PROCUREMENT', 'IN_PROGRESS'), ['done', 'current', 'todo', 'todo']);
    assert.deepEqual(states('COSTING_QUESTION', 'RELEASED'), ['done', 'done', 'current', 'todo']);
    assert.deepEqual(states('SALES', 'RELEASED'), ['done', 'done', 'done', 'current']);
    assert.deepEqual(states('CLOSED', 'REJECTED'), ['done', 'stopped', 'todo', 'todo']);
    const html = renderToStaticMarkup(<TechQuoteStageStrip stage="TECHNICAL_OFFICE" toStatus="IN_PROGRESS" />);
    assert.match(html, /aria-current="step"[^>]*>.*Technical Office/s);
  });

  it('shows cut X of Y and what is left or over', () => {
    assert.deepEqual(
      [cuttingProgress(600, 1000).tone, cuttingProgress(600, 1000).label, cuttingProgress(600, 1000).percent],
      ['left', '400 m left', 60]
    );
    assert.equal(cuttingProgress(1000, 1000).label, 'Complete');
    assert.equal(cuttingProgress(1100, 1000).label, '100 m over');
    assert.equal(cuttingProgress(0, 1000).tone, 'unset');
    assert.equal(cuttingProgress(500, null).requiredM, null);
    const html = renderToStaticMarkup(<TechQuoteCuttingProgress cutM={600} requiredM={1000} />);
    assert.ok(html.includes('400 m left'));
    assert.ok(html.includes('techquote-cutting-progress'));
    const over = renderToStaticMarkup(<TechQuoteCuttingProgress cutM={1100} requiredM={1000} />);
    assert.ok(over.includes('100 m over'));
  });

  it('lists every physical drum with its weight (empty drum + cable)', () => {
    const l = line();
    assert.equal(lineDrumCount(l), 3);
    assert.equal(lineTolerancePercent(l), 1);
    const { rows, total } = physicalDrumRows(l, drumInfo);
    assert.equal(total, 3);
    assert.deepEqual(
      rows.map((r) => [r.drumNo, r.drumCode, r.lengthM]),
      [
        [1, 'EWD630', 400],
        [2, 'EWD630', 400],
        [3, 'EWD800', 250],
      ]
    );
    // 40 kg drum + 210 kg/km × 0.4 km = 124 kg
    assert.equal(rows[0].weightKg, 124);
    assert.equal(rows[2].weightKg, 123, "70 kg drum + 52.5 kg cable, rounded");
    const html = renderToStaticMarkup(<TechQuoteDrumRows line={l} drums={drumInfo} />);
    assert.equal((html.match(/data-testid="techquote-drum-row"/g) || []).length, 3);
    assert.ok(html.includes('Wooden'));
    assert.ok(!/price|cost/i.test(html));
  });

  it('marks rows that still match the suggestion so Save keeps them automatic', () => {
    const suggestion = {
      lineId: 'l1',
      totalLengthM: 1000,
      cableTolerancePercent: 1,
      rows: [{ drumCode: 'EWD630', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 1 }],
      summary: { drumCount: 2, totalLengthM: 1000, expression: '2 × 500 m' },
      warnings: [],
    };
    const rows = rowsFromSuggestion(suggestion.rows);
    assert.ok(rowsMatchSuggestion(rows, suggestion.rows));
    rows[0].cuttingLengthM = '450';
    assert.ok(!rowsMatchSuggestion(rows, suggestion.rows));
    assert.ok(!rowsMatchSuggestion(rows, null));
  });

  it('feeds the 3D view from the drums and their sizes', () => {
    assert.equal(certifiedContainerKey('40HC'), '40HQ');
    assert.equal(certifiedContainerKey('20GP'), '20STD');
    const { inputs, missingSize } = containerDrumInputs([line()], drumInfo);
    assert.equal(missingSize, 0);
    assert.equal(inputs.reduce((n, i) => n + i.quantity, 0), 3);
    const missing = containerDrumInputs([line()], {});
    assert.ok(missing.missingSize > 0);
  });

  it('reloads the container study when the drums are saved', () => {
    const before = containerDrumsRefreshToken([line({ drumSchedule: null })]);
    const after = containerDrumsRefreshToken([line()]);
    assert.notEqual(before, after, 'saving drums changes the token');
    assert.equal(after, containerDrumsRefreshToken([line()]), 'same drums, same token: no extra reload');
    const src = readFileSync(new URL('./TechQuoteContainerStudy.tsx', import.meta.url), 'utf8');
    assert.match(src, /refreshToken=\{drumsToken\}/, 'the panel gets the token');
  });

  it('offers Build via Parameters and Upload design file when nothing matches', () => {
    const html = renderToStaticMarkup(<TechQuoteAddCable token="t" inquiryId="q" adverseConnected={false} onClose={noop} onAdded={noop} />);
    assert.ok(html.includes('techquote-not-in-master'));
    assert.ok(html.includes('Build via Parameters'));
    assert.ok(html.includes('Upload design file'));
    assert.ok(!/price|cost/i.test(html));
  });

  it('counts Sales files and the cable files together', () => {
    const withFiles = [line({ technicalOffer: { id: 'a', fileName: 'tds.pdf' } }), line({ id: 'l2', designFile: { id: 'b', fileName: 'd.pdf' } })];
    assert.equal(attachmentCount([{ id: 'f', fileName: 'x.pdf' }], withFiles), 3);
    assert.equal(attachmentCount(null, []), 0);
  });

  it('merges the path steps and the technical changes, newest first', () => {
    const rows = activityRows(
      [
        {
          id: 'e1',
          versionNo: 1,
          action: 'take',
          actionLabel: 'Taken',
          department: 'TECHNICAL_OFFICE',
          fromStage: 'TECHNICAL_OFFICE',
          toStage: 'TECHNICAL_OFFICE',
          toStatus: 'IN_PROGRESS',
          actorName: 'Eng',
          targetName: null,
          comment: null,
          answer: null,
          createdAt: '2026-01-01T09:00:00.000Z',
        },
      ],
      [{ id: 'a1', at: '2026-01-01T10:00:00.000Z', versionNo: 1, actorName: 'Eng', action: 'DRUMS_SAVED', message: 'Line 1 drums saved.' }]
    );
    assert.deepEqual(
      rows.map((r) => [r.kind, r.what]),
      [
        ['technical', 'Drums saved'],
        ['flow', 'Taken'],
      ]
    );
  });
});
