import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowCounters, QuotationFlowDetail, TechnicalDrumInfo, TechnicalLine } from '../../services/quotationFlowApiService';
import {
  flowStageSteps,
  lineDrumCount,
  lineTolerance,
  lineTolerancePercent,
  moveLineIds,
  physicalDrumRows,
  cuttingSummary,
  currentVersionOf,
  groupDecisions,
  lengthDifference,
  missingTdsNote,
  releaseBlockedReason,
  scheduleTotalM,
  tdsProgress,
} from './TechQuoteHelpers';
import { linesNotReadyForCosting } from '../../domain/linesReadyForCosting';
import { TechQuoteCableGrid } from './TechQuoteCableGrid';
import { TechQuoteDecisions } from './TechQuoteDecisions';
import { TechQuoteContainerStudy } from './TechQuoteContainerStudy';
import { TechQuoteDrumRows } from './TechQuoteCableGrid';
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

  it('sums up a saved schedule', () => {
    assert.equal(cuttingSummary(line().drumSchedule), '3 drums · 1,050 m');
    assert.equal(cuttingSummary(null), 'Not set');
  });
});

describe('TechQuote helpers: release and decisions', () => {
  it('counts TDS files; a missing one is said and never holds the release, a quotation without cables does', () => {
    const p = tdsProgress([line({ materialNumber: null }), line({ id: 'l2', technicalOffer: { id: 'a', fileName: 'tds.pdf' } })]);
    assert.deepEqual(p, { done: 1, total: 2, complete: false });
    assert.equal(releaseBlockedReason(p), null);
    assert.equal(missingTdsNote(p), 'No technical offer (TDS) on 1 of 2 cables. You can release without it.');
    assert.equal(missingTdsNote(tdsProgress([line({ technicalOffer: { id: 'a', fileName: 'tds.pdf' } })])), null);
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
  const cutting = { token: 't', inquiryId: 'q1', onUpdated: noop, drumMaster: [] };

  it('shows one row per cable with the technical columns and no prices', () => {
    const html = renderToStaticMarkup(<TechQuoteCableGrid lines={[line()]} canEdit={false} {...gridProps} />);
    // Every technical fact of the cable is still shown; six named columns group them (next test).
    for (const shown of ['10009487', 'title="Item code IC-16"', 'Cu / XLPE / PVC 0.6/1 kV 1X16', '0.6/1 kV', 'Cu', '1×16 mm²', 'Ø 12.5 mm', '210 kg/km', '1,000 m', 'Required length', 'Tolerance', 'Drums &amp; Cutting', 'TDS']) {
      assert.ok(html.includes(shown), shown);
    }
    // Description 2 and Colour coding are in the opened row.
    const opened = renderToStaticMarkup(<TechQuoteCableGrid lines={[line()]} canEdit={false} cutting={cutting} {...gridProps} />);
    for (const shown of ['Description 2', 'Armoured', 'Color Coding', 'Black']) assert.ok(opened.includes(shown), shown);
    assert.ok(!/price|cost|currency/i.test(opened.replace(/<[^>]+>/g, ' ')), 'no prices in the opened row');
    assert.ok(!opened.includes('aria-label="Description 2 of line 1"'), 'read-only when opened too');
    assert.equal((html.match(/data-testid="techquote-cable-row"/g) || []).length, 1);
    assert.ok(!/price|cost|currency/i.test(html));
    assert.ok(html.includes('50 m over'), 'over the required length');
    assert.match(html, /data-testid="techquote-drum-count"[^>]*>3 drums</, 'two rows of 2 and 1 drums = 3 drums');
    assert.match(html, /data-testid="techquote-tolerance"[^>]*><span[^>]*>±1%</, 'the line tolerance, read-only');
    assert.ok(html.includes('techquote-drum-summary'), 'the saved drums are shown under the cable');
    assert.ok(html.includes('2 × EWD630 @ 400 m'));
    assert.ok(!html.includes('techquote-move-handle'), 'no moving cables while read-only');
    assert.ok(html.includes('Cutting &amp; Drums'), 'the button reads Cutting & Drums even read-only');
    // The line was chosen from the Cable Master, so its sheet is the TDS; a line with no cable says it is missing.
    assert.ok(html.includes('TDS from Cable Master'));
    assert.ok(renderToStaticMarkup(<TechQuoteCableGrid lines={[line({ materialNumber: null })]} canEdit={false} {...gridProps} />).includes('TDS Missing'));
    assert.ok(!html.includes('Upload TDS'), 'read-only until the engineer takes it');
    assert.ok(!html.includes('<input'), 'no inline editing when read-only');
  });

  it('the compact cable grid renders its 6 named columns', () => {
    const html = renderToStaticMarkup(<TechQuoteCableGrid lines={[line()]} canEdit={false} {...gridProps} />);
    const headerRow = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
    const headers = [...headerRow.matchAll(/<th\b[^>]*>(.*?)<\/th>/g)].map((m) => m[1]);
    // The leading Expand column has no label (an icon toggle), so only the 6 named columns are text.
    const named = headers.filter((h) => h.trim().length > 0);
    assert.deepEqual(named, ['Cable &amp; Specs', 'Required length', 'Tolerance', 'Drums &amp; Cutting', 'TDS &amp; Tech Sheet', 'Actions']);
    assert.equal(named.length, 6);
  });

  it('R13-5: Costing (an approved Urgent request deferred the TDS) can upload and remove the TDS and nothing else on the cable', () => {
    const withOffer = line({ technicalOffer: { id: 'a1', fileName: 'tds.pdf', mimeType: 'application/pdf', byteSize: 10, createdAt: '2026-12-22T09:00:00.000Z', uploadedBy: 'x' } as unknown as TechnicalLine['technicalOffer'] });
    const costing = renderToStaticMarkup(<TechQuoteCableGrid lines={[withOffer]} canEdit={false} canEditTds {...gridProps} />);
    assert.ok(costing.includes('Replace TDS'), 'Costing replaces the TDS');
    assert.ok(costing.includes('Remove TDS'), 'Costing removes it');
    assert.ok(!costing.includes('aria-label="Description 2 of line 1"'), 'Costing cannot edit the cable itself');
    assert.ok(!costing.includes('<input type="text"'), 'no inline cable editing');
    const none = renderToStaticMarkup(<TechQuoteCableGrid lines={[line()]} canEdit={false} canEditTds={false} {...gridProps} />);
    assert.ok(!none.includes('Upload TDS') && !none.includes('Remove TDS'), 'no TDS buttons without the right');
  });

  it('lets the holder edit Description 2 and upload the TDS', () => {
    // With the cutting the first cable is opened, as on the Technical Office page.
    const html = renderToStaticMarkup(<TechQuoteCableGrid lines={[line()]} canEdit cutting={cutting} {...gridProps} />);
    assert.ok(html.includes('aria-label="Description 2 of line 1"'));
    assert.ok(html.includes('Upload TDS'));
    assert.ok(html.includes('Cutting &amp; Drums'));
    assert.ok(!html.includes('techquote-move-handle'), 'one cable: nothing to move');
  });

  it('lets the holder move cables and type the + / − tolerance', () => {
    const lines = [line(), line({ id: 'l2', lineNumber: 2, cableTolerancePercent: null })];
    const html = renderToStaticMarkup(
      <TechQuoteCableGrid lines={lines} canEdit {...gridProps} onReorder={noop} onSaveTolerance={async () => undefined} />
    );
    assert.equal((html.match(/data-testid="techquote-move-handle"/g) || []).length, 2);
    assert.ok(html.includes('Move line 2, position 2 of 2. Use the up and down arrow keys.'));
    assert.ok(html.includes('aria-label="Tolerance plus percent for line 2"'));
    assert.ok(html.includes('aria-label="Tolerance minus percent for line 1"'));
    assert.match(html, /aria-label="Tolerance plus percent for line 2"[^>]*value="1"|value="1"[^>]*aria-label="Tolerance plus percent for line 2"/, 'a line nobody set shows 1 %');
  });

  it('Release stays on with a TDS missing, says so, and keeps Reject apart', () => {
    const html = renderToStaticMarkup(
      <TechQuoteDecisions token="t" detail={detail({ availableActions: ['release', 'hold', 'reject'] })} tds={{ done: 1, total: 2, complete: false }} onChanged={noop} />
    );
    assert.doesNotMatch(html, /<button[^>]*disabled=""[^>]*data-testid="techquote-action-release"/);
    assert.ok(html.includes('TDS 1 of 2'));
    assert.match(html, /techquote-missing-tds-note[^>]*>\s*No technical offer \(TDS\) on 1 of 2 cables/);
    assert.ok(html.includes('techquote-action-reject'));
    assert.ok(!html.includes('techquote-action-take'));
  });

  it('names the lines Costing done would refuse: no cable chosen, no drums saved', () => {
    assert.equal(linesNotReadyForCosting([{ lineNumber: 1, materialNumber: 'A', drumRows: 1 }]), null);
    assert.equal(
      linesNotReadyForCosting([{ lineNumber: 1, materialNumber: null, drumRows: 0 }, { lineNumber: 2, materialNumber: 'A', drumRows: 0 }]),
      'Before you release: choose the cable of line 1; save the Cutting & Drums of line 2.'
    );
    const long = { lineNumber: 3, materialNumber: 'A', drumRows: 2, cuttingLengthsM: [3030, 2500, 3030] };
    assert.equal(linesNotReadyForCosting([{ ...long, productionLimitM: 2500 }]), 'Before you release: split the 3,030 m piece of line 3 (this cable is made up to 2,500 m in one piece).');
    assert.equal(linesNotReadyForCosting([{ ...long, productionLimitM: null }]), null, 'not known: Costing checks it');
    assert.match(missingTdsNote({ done: 0, total: 1, complete: false }, true) ?? '', /Urgent is approved, so Costing must upload it/);
  });

  it('Release waits for a cable to be there', () => {
    assert.match(releaseBlockedReason({ done: 0, total: 0, complete: false }) ?? '', /Add at least one cable/);
    const html = renderToStaticMarkup(
      <TechQuoteDecisions token="t" detail={detail({ availableActions: ['release', 'hold', 'reject'] })} tds={{ done: 0, total: 0, complete: false }} onChanged={noop} />
    );
    assert.match(html, /<button[^>]*disabled=""[^>]*data-testid="techquote-action-release"/);
    assert.ok(!html.includes('techquote-missing-tds-note'));
  });

  it('shows the container study only when the button is pressed, with no freight', () => {
    const props = { inquiryId: 'q', token: 't', canEdit: true, onSaved: noop };
    const local = renderToStaticMarkup(<TechQuoteContainerStudy {...props} shownByDefault={false} hiddenReason="LOCAL" stamp={null} />);
    assert.ok(local.includes('Show container study'));
    assert.ok(local.includes('Local quotation'));
    assert.ok(!local.includes('techquote-container-plan'));
    const exw = renderToStaticMarkup(<TechQuoteContainerStudy {...props} shownByDefault={false} hiddenReason="EX_WORKS" stamp={null} />);
    assert.ok(exw.includes('Ex-Works'));
    const exportHtml = renderToStaticMarkup(
      <TechQuoteContainerStudy
        {...props}
        shownByDefault
        hiddenReason={null}
        stamp={{ calculatedAt: '2026-01-01T10:00:00Z', calculatedBy: 'Eng', stale: true, plan: { containerTypeCode: '40HQ', containers: 1, selected: false } }}
      />
    );
    assert.ok(exportHtml.includes('Show container study'), 'export too: the study appears when the engineer asks');
    assert.ok(exportHtml.includes('Export quotation'));
    assert.ok(exportHtml.includes('Out of date: the drums changed'), 'stale marker after the drums changed');
    assert.ok(!/freight|shipping cost|\$/i.test(exportHtml), 'no freight or prices for the Technical Office');
  });

  it('saves only from the cutting row\'s Save button, and only through the Technical Office path', () => {
    const dir = 'src/components/quotation-flow/';
    for (const file of ['TechnicalOfficeQuotationPage.tsx', 'TechQuoteCableGrid.tsx', 'TechQuoteCuttingRow.tsx', 'TechQuoteAddCable.tsx', 'TechQuoteDecisions.tsx', 'TechQuoteContainerStudy.tsx']) {
      const src = readFileSync(dir + file, 'utf8');
      assert.ok(!/commercialInquiryApiService|autoOptimize|\/api\/commercial|\/api\/inquiries/.test(src), file);
    }
    const dialog = readFileSync(`${dir}TechQuoteCuttingRow.tsx`, 'utf8');
    assert.equal((dialog.match(/recalculateLine\(/g) || []).length, 0, 'the row never saves an optimizer result by itself');
    assert.equal((dialog.match(/updateLine\(/g) || []).length, 1, 'one Save call');
    assert.ok(!/inquiryId=\{|lineId=\{/.test(dialog.slice(dialog.indexOf('<DrumSelectionWorkflowPanel'))), 'the drum panel is an editor only: it saves nothing itself');
    for (const effect of dialog.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[/g) ?? []) {
      assert.ok(!/updateLine|recalculate/i.test(effect), 'Save never runs from an effect');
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

  it('reads the line tolerance first, 1 % when nobody set it, and moves lines', () => {
    assert.equal(lineTolerancePercent(line({ cableTolerancePercent: 3 })), 3, 'the line wins over its saved drums');
    assert.equal(lineTolerancePercent(line({ cableTolerancePercent: null })), 1, 'else the saved drums');
    assert.equal(lineTolerancePercent(line({ cableTolerancePercent: null, drumSchedule: null })), 1, 'else 1 %');
    assert.deepEqual(lineTolerance(line({ cableTolerancePercent: 2, cableToleranceNegativePercent: 0.5 })), { plusPercent: 2, minusPercent: 0.5 });
    assert.deepEqual(lineTolerance(line({ cableTolerancePercent: null, cableToleranceNegativePercent: null })), { plusPercent: 1, minusPercent: 1 });
    assert.deepEqual(moveLineIds(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
    assert.deepEqual(moveLineIds(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
    assert.deepEqual(moveLineIds(['a', 'b'], 0, 5), ['a', 'b'], 'out of range: unchanged');
  });

  it('offers Build via Parameters and Upload design file when nothing matches', () => {
    const html = renderToStaticMarkup(<TechQuoteAddCable token="t" inquiryId="q" adverseConnected={false} onClose={noop} onAdded={noop} />);
    assert.ok(html.includes('techquote-not-in-master'));
    assert.ok(html.includes('Build via Parameters'));
    assert.ok(html.includes('Upload cables and BOM file')); // owner's label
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
