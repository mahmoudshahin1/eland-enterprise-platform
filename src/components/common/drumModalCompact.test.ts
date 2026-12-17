import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NOT_SUITABLE_SUFFIX, orphanDrumOptionLabel } from './DrumMasterSelect';

const read = (...parts: string[]) => readFileSync(join(process.cwd(), 'src', 'components', ...parts), 'utf8');

describe('Drum modal: orphan drum label', () => {
  it('says "not suitable" only when capacity was evaluated', () => {
    assert.equal(
      orphanDrumOptionLabel('EWD2600-T26S', NOT_SUITABLE_SUFFIX),
      'EWD2600-T26S — not suitable for current cutting length'
    );
  });

  it('shows just the drum code while capacity is not evaluated (loading or cable weight missing)', () => {
    assert.equal(orphanDrumOptionLabel('EWD2600-T26S', null), 'EWD2600-T26S');
  });

  it('the panel passes a neutral suffix until diameter and weight are known and the evaluation finished', () => {
    const panel = read('common', 'DrumSelectionWorkflowPanel.tsx');
    assert.match(panel, /capacityEvaluated\s*=\s*\n?\s*evaluationComplete && !busy && !fetchFailureKind && cableDiameterMm > 0 && approxWeightKgKm > 0/);
    assert.match(panel, /orphanDrumSuffix=\{mode === 'MANUAL' \? \(capacityEvaluated \? NOT_SUITABLE_SUFFIX : null\)/);
  });
});

describe('Drum modal: compact layout and reconciliation', () => {
  it('compact schedule table no longer forces a 1000px+ minimum width or a nested scroller', () => {
    const table = read('common', 'DrumCuttingScheduleTable.tsx');
    assert.doesNotMatch(table, /compact \? 'min-w-\[1080px\]'/);
    assert.match(table, /compact \? 'min-w-0 /);
    assert.match(table, /compact \? 'min-w-\[300px\]'/);
    assert.doesNotMatch(read('common', 'DrumDimensionTable.tsx'), /min-w-\[28rem\]/);
  });

  it('the modal shows the summary strip (no Required/Allocated strip) and persists the total without touching rows', () => {
    const panel = read('common', 'DrumSelectionWorkflowPanel.tsx');
    assert.doesNotMatch(panel, /<DrumRemainingIndicator/);
    assert.match(panel, /data-testid="drum-schedule-summary-strip"/);
    for (const label of ['Scheduled Length', 'Total Drums', 'Gross Wt', 'Net Wt', 'Qty Variance']) {
      assert.ok(panel.includes(`'${label}'`) || panel.includes(`>${label}<`), label);
    }
    assert.match(panel, /onBlur=\{\(\) => void commitTotalRequired\(\)\}/);
    assert.match(panel, /await commitTotalRequired\(\);\s*\n\s*const result = await autoConfirmInquiryDrumPlanFromSchedule/);
    const wrapper = read('inquiry-quotation', 'InquiryDrumPlanWorkflow.tsx');
    assert.match(wrapper, /\{ requestedLengthMeters: totalM \}/);
    assert.doesNotMatch(wrapper, /drumSchedule: null/);
  });

  it('keeps sparkle icons and Arabic text out of the drum modal files', () => {
    for (const [dir, file] of [
      ['common', 'DrumSelectionWorkflowPanel.tsx'],
      ['common', 'DrumCuttingScheduleTable.tsx'],
      ['inquiry-quotation', 'InquiryCuttingDrumSelectionModal.tsx'],
    ]) {
      const src = read(dir, file);
      assert.doesNotMatch(src, /Sparkles/, `${file} still uses Sparkles`);
      assert.doesNotMatch(src, /[\u0600-\u06FF]/, `${file} contains Arabic`);
    }
  });
});

describe('Drum modal: honest status and capacity-aware reconcile', () => {
  it('the status card is not CONFIRMED while the schedule does not match the required total', () => {
    const panel = read('common', 'DrumSelectionWorkflowPanel.tsx');
    assert.match(panel, /const displayConfirmed = planConfirmed && !totalMismatch;/);
    assert.match(panel, /data-drum-plan-status=\{displayConfirmed \?/);
    assert.match(panel, /The drum schedule does not match the required total length\./);
  });

  it('the summary strip uses the shared schedule summary and the line tolerance, and Automatic is the default', () => {
    const panel = read('common', 'DrumSelectionWorkflowPanel.tsx');
    assert.match(panel, /summarizeDrumSchedule\(\{ rows, drums, approxWeightKgKm, requiredM: targetTotalM, tolerance \}\)/);
    assert.match(panel, /setMode\('AUTOMATIC'\);\s*\n\s*setAutoRetryToken/);
    assert.match(read('common', 'DrumCuttingScheduleTable.tsx'), /maxFeasibleSingleDrumLength\(drums,/);
  });

  it('the footnote keeps a space between its two sentences', () => {
    const table = read('common', 'DrumCuttingScheduleTable.tsx');
    assert.match(table, /maximum load\)\."\}\{' '\}/);
    // Staff no longer read the developer note; the customer view keeps its wording.
    assert.match(table, /customerView\s*\?\s*'Length \/ load utilization use native drum capacity \(geo \+ MaxLoad\), not Excel Capacity UOM\.'/);
  });
});
