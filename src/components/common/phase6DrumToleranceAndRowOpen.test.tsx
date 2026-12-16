import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DrumSelectionWorkflowPanel } from './DrumSelectionWorkflowPanel';
import { DrumCuttingScheduleTable, LOCKED_DRUM_TOLERANCE_TITLE } from './DrumCuttingScheduleTable';
import { lineToleranceCommitAction } from '../inquiry-quotation/LineToleranceCell';
import {
  OFFER_TOLERANCE_PER_LINE_TEXT,
  offerToleranceClauseText,
  offerTolerancePercent,
  resolveCommercialOfferDisplayDocument,
  withOfferLineTolerance,
} from '../../domain/commercialOfferDocument';
import { splitDescription } from '../../server/commercialOfferPdfLayout';
import {
  applyLineToleranceToDrumRows,
  lineToleranceLocksDrumTolerance,
  resolveLineTolerance,
} from '../../domain/drumScheduleSummary';

const here = dirname(fileURLToPath(import.meta.url));
const src = (rel: string) => readFileSync(join(here, '..', '..', rel), 'utf8');

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  drumCode: 'D1',
  noOfDrums: 1,
  cuttingLengthM: '500',
  drumTolerancePercent: '0',
  drumTolerancePositivePercent: '0',
  drumToleranceNegativePercent: '0',
  ...extra,
});

describe('Phase 6: the line tolerance is every drum line tolerance', () => {
  it('locks only when the line has a tolerance set', () => {
    assert.equal(lineToleranceLocksDrumTolerance(null), false);
    assert.equal(lineToleranceLocksDrumTolerance({ plusPercent: null, minusPercent: null }), false);
    assert.equal(lineToleranceLocksDrumTolerance({ plusPercent: 0, minusPercent: 0 }), true);
    assert.equal(lineToleranceLocksDrumTolerance(resolveLineTolerance({ cableTolerancePercent: 2 })), true);
    assert.equal(lineToleranceLocksDrumTolerance(resolveLineTolerance({ cableTolerancePercent: null })), false);
  });

  it('copies the line + and − tolerance into every drum line', () => {
    const rows = [row('a'), row('b', { drumTolerancePositivePercent: '5', drumToleranceNegativePercent: '1' })];
    const next = applyLineToleranceToDrumRows(rows, { plusPercent: 3, minusPercent: 2 });
    for (const r of next) {
      assert.equal(r.drumTolerancePositivePercent, '3');
      assert.equal(r.drumToleranceNegativePercent, '2');
      assert.equal(r.drumTolerancePercent, '3');
    }
    // A symmetric line tolerance (only + stored) gives the same value both ways.
    const sym = applyLineToleranceToDrumRows([row('c')], resolveLineTolerance({ cableTolerancePercent: 4 }));
    assert.equal(sym[0].drumTolerancePositivePercent, '4');
    assert.equal(sym[0].drumToleranceNegativePercent, '4');
    // Only − stored: + reads as 0, matching what the modal shows (+0% / −1.5%).
    const minusOnly = applyLineToleranceToDrumRows([row('d')], { plusPercent: null, minusPercent: 1.5 });
    assert.equal(minusOnly[0].drumTolerancePositivePercent, '0');
    assert.equal(minusOnly[0].drumToleranceNegativePercent, '1.5');
  });

  it('leaves rows untouched when nothing changes or no line tolerance is set', () => {
    const rows = [row('a', { drumTolerancePercent: '3', drumTolerancePositivePercent: '3', drumToleranceNegativePercent: '2' })];
    assert.equal(applyLineToleranceToDrumRows(rows, { plusPercent: 3, minusPercent: 2 }), rows);
    // The same number written differently ("4.0" against 4) is not a mismatch.
    const written = [row('a', { drumTolerancePercent: '4.0', drumTolerancePositivePercent: '4.00', drumToleranceNegativePercent: '4' })];
    assert.equal(applyLineToleranceToDrumRows(written, { plusPercent: 4, minusPercent: 4 }), written);
    // An old row without the +/- fields reads them from the single tolerance, like the plan signature.
    const old = [{ id: 'old', drumTolerancePercent: '4' }];
    assert.equal(applyLineToleranceToDrumRows(old, { plusPercent: 4, minusPercent: 4 }), old);
    assert.notEqual(applyLineToleranceToDrumRows(old, { plusPercent: 4, minusPercent: 2 }), old);
    // An empty value still counts as different.
    const blank = [row('a', { drumTolerancePercent: '4', drumTolerancePositivePercent: '', drumToleranceNegativePercent: '4' })];
    assert.notEqual(applyLineToleranceToDrumRows(blank, { plusPercent: 4, minusPercent: 4 }), blank);
    const free = [row('a', { drumTolerancePositivePercent: '7' })];
    assert.equal(applyLineToleranceToDrumRows(free, null), free);
  });

  it('the panel sends drum lines it creates with the line tolerance', () => {
    let emitted: Array<Record<string, unknown>> | null = null;
    const controlRef: { current: { distributeRest: () => void } | null } = { current: null };
    renderToStaticMarkup(
      React.createElement(DrumSelectionWorkflowPanel, {
        cableCode: '10009487',
        cableDescription: 'Test cable',
        cableDiameterMm: 10.9,
        approxWeightKgKm: 268,
        drums: [],
        rows: [row('r1', { cuttingLengthM: '400' })],
        cableTolerancePercent: '0',
        onCableToleranceChange: () => undefined,
        onRowsChange: (next: Array<Record<string, unknown>>) => {
          emitted = next;
        },
        onPlanValidityChange: () => undefined,
        error: null,
        compact: true,
        initialTotalRequiredM: 1000,
        tolerance: { plusPercent: 2.5, minusPercent: 1 },
        controlRef: controlRef as never,
      } as never)
    );
    controlRef.current!.distributeRest();
    assert.ok(emitted, 'rows were emitted');
    const out = emitted as unknown as Array<Record<string, unknown>>;
    assert.ok(out.length >= 2, 'the rest became a new drum line');
    for (const r of out) {
      assert.equal(r.drumTolerancePositivePercent, '2.5');
      assert.equal(r.drumToleranceNegativePercent, '1');
    }
  });

  it('the panel keeps a hand-picked drum tolerance when the line has none', () => {
    let emitted: Array<Record<string, unknown>> | null = null;
    const controlRef: { current: { distributeRest: () => void } | null } = { current: null };
    renderToStaticMarkup(
      React.createElement(DrumSelectionWorkflowPanel, {
        cableCode: '10009487',
        cableDescription: 'Test cable',
        cableDiameterMm: 10.9,
        approxWeightKgKm: 268,
        drums: [],
        rows: [row('r1', { cuttingLengthM: '400', drumTolerancePositivePercent: '6', drumToleranceNegativePercent: '6', drumTolerancePercent: '6' })],
        cableTolerancePercent: '0',
        onCableToleranceChange: () => undefined,
        onRowsChange: (next: Array<Record<string, unknown>>) => {
          emitted = next;
        },
        onPlanValidityChange: () => undefined,
        error: null,
        compact: true,
        initialTotalRequiredM: 1000,
        tolerance: { plusPercent: null, minusPercent: null },
        controlRef: controlRef as never,
      } as never)
    );
    controlRef.current!.distributeRest();
    const out = emitted as unknown as Array<Record<string, unknown>>;
    assert.equal(out[0].drumTolerancePositivePercent, '6');
  });

  it('the drum tolerance inputs are read-only when the line tolerance is set', () => {
    const render = (locked: boolean) =>
      renderToStaticMarkup(
        React.createElement(DrumCuttingScheduleTable, {
          rows: [row('a')],
          drums: [],
          approxWeightKgKm: 268,
          cableTolerancePercent: 0,
          onCableToleranceChange: () => undefined,
          showCableTolerance: false,
          asymmetricDrumTolerance: true,
          drumToleranceLocked: locked,
          compact: true,
          onUpdateRow: () => undefined,
          onAddRow: () => undefined,
          onRemoveRow: () => undefined,
        })
      );
    const locked = render(true);
    const inputs = locked.match(/<input[^>]*drum tolerance for row 1[^>]*>/g) || [];
    assert.equal(inputs.length, 2);
    for (const input of inputs) {
      assert.match(input, /readOnly=""|readonly=""/);
      assert.ok(input.includes(LOCKED_DRUM_TOLERANCE_TITLE.replace(/&/g, '&amp;')));
    }
    const free = render(false);
    for (const input of free.match(/<input[^>]*drum tolerance for row 1[^>]*>/g) || []) {
      assert.doesNotMatch(input, /readOnly=""|readonly=""/);
    }
  });

  it('emptying both tolerance boxes clears the line tolerance, so the drum lines are free again', () => {
    const set = { plusPercent: 0, minusPercent: 0 };
    assert.deepEqual(lineToleranceCommitAction('', '', set), { kind: 'clear' });
    assert.deepEqual(lineToleranceCommitAction('', '', { plusPercent: null, minusPercent: null }), { kind: 'none' });
    assert.deepEqual(lineToleranceCommitAction('abc', '', set), { kind: 'none' });
    assert.deepEqual(lineToleranceCommitAction('2', '', set), { kind: 'save', plusPercent: 2, minusPercent: 2 });
    assert.deepEqual(lineToleranceCommitAction('0', '0', set), { kind: 'none' });
  });

  it('a confirmed plan is not rewritten on open; it offers to apply the line tolerance instead', () => {
    const render = (lifecycle: string) =>
      renderToStaticMarkup(
        React.createElement(DrumSelectionWorkflowPanel, {
          cableCode: '10009487',
          cableDescription: 'Test cable',
          cableDiameterMm: 10.9,
          approxWeightKgKm: 268,
          drums: [],
          rows: [row('r1', { drumTolerancePositivePercent: '4', drumToleranceNegativePercent: '4', drumTolerancePercent: '4' })],
          cableTolerancePercent: '0',
          onCableToleranceChange: () => undefined,
          onRowsChange: () => undefined,
          onPlanValidityChange: () => undefined,
          error: null,
          compact: true,
          inquiryId: 'inq-1',
          lineId: 'line-1',
          initialLifecycleStatus: lifecycle,
          tolerance: { plusPercent: 0, minusPercent: 0 },
        } as never)
      );
    const confirmed = render('CONFIRMED');
    assert.match(confirmed, /data-testid="drum-tolerance-mismatch"/);
    assert.match(confirmed, /Apply line tolerance to all drum lines/);
    assert.doesNotMatch(render('DRAFT'), /drum-tolerance-mismatch/);
  });

  it('the inquiry modal passes the line tolerance to the panel', () => {
    assert.match(src('components/inquiry-quotation/InquiryDrumPlanWorkflow.tsx'), /tolerance=\{resolveLineTolerance\(line\)\}/);
  });
});

describe('Offer tolerance clause (owner decision: no tolerance prints 0%)', () => {
  it('lines without a tolerance count as 0%', () => {
    assert.equal(offerTolerancePercent([{ cableTolerancePercent: null }, { cableTolerancePercent: undefined }]), 0);
    assert.equal(offerTolerancePercent([{ cableTolerancePercent: 2 }, { cableTolerancePercent: '2' }]), 2);
    // Lines that disagree fall back to the template text, as before.
    assert.equal(offerTolerancePercent([{ cableTolerancePercent: 2 }, { cableTolerancePercent: null }]), null);
    assert.equal(offerTolerancePercent([]), null);
  });

  it('the draft offer prints 0% when no line has a tolerance, and the line value when one does', () => {
    const draftDoc = (tolerances: Array<number | null>, minus: Array<number | null> = []) =>
      resolveCommercialOfferDisplayDocument({
        inquiry: {
          id: 'inq-tol',
          inquiryNumber: 'INQ-TOL',
          customerName: 'Tolerance Test',
          commercialMetadata: {},
          lines: tolerances.map((t, i) => ({
            id: `l-${i}`,
            lineNumber: i + 1,
            materialNumber: `MAT-${i}`,
            cableDescription: 'Test cable',
            requestedQuantity: 1,
            requestedLengthMeters: 100,
            cableTolerancePercent: t,
            configurationPayload: minus[i] != null ? { cableToleranceNegativePercent: minus[i] } : {},
            commercialLineTotal: 100,
          })),
        },
        quotation: null,
      } as unknown as Parameters<typeof resolveCommercialOfferDisplayDocument>[0]).document;
    const draftTerms = (tolerances: Array<number | null>) =>
      JSON.stringify(
        resolveCommercialOfferDisplayDocument({
          inquiry: {
            id: 'inq-tol',
            inquiryNumber: 'INQ-TOL',
            customerName: 'Tolerance Test',
            commercialMetadata: {},
            lines: tolerances.map((t, i) => ({
              id: `l-${i}`,
              lineNumber: i + 1,
              materialNumber: `MAT-${i}`,
              cableDescription: 'Test cable',
              requestedQuantity: 1,
              requestedLengthMeters: 100,
              cableTolerancePercent: t,
              commercialLineTotal: 100,
            })),
          },
          quotation: null,
        } as unknown as Parameters<typeof resolveCommercialOfferDisplayDocument>[0]).document
      );
    assert.match(draftTerms([null, null]), /\+\/- 0% per drum\./);
    assert.match(draftTerms([3, 3]), /\+\/- 3% per drum\./);
    // Owner decision 2 (b): lines that differ each state their own tolerance in the table.
    const mixed = draftDoc([2, null]);
    const clause = mixed.terms.find((t) => t.code === 'TOLERANCE');
    assert.equal(clause?.text, OFFER_TOLERANCE_PER_LINE_TEXT);
    assert.match(mixed.lines[0].itemDescription, /\nCode: MAT-0.* · Tolerance \+\/- 2% per drum$/);
    assert.match(mixed.lines[0].itemDescription, /Tolerance \+\/- 2% per drum$/);
    assert.match(mixed.lines[1].itemDescription, /Tolerance \+\/- 0% per drum$/);
    // The PDF prints the tolerance on the muted sub-line.
    assert.match(splitDescription(mixed.lines[0].itemDescription).code, /Tolerance \+\/- 2% per drum/);
    // Lines that agree print no per-line tolerance.
    assert.doesNotMatch(draftDoc([3, 3]).lines[0].itemDescription, /Tolerance/);
    // One asymmetric tolerance on every line: the clause states both sides.
    assert.equal(offerToleranceClauseText([
      { cableTolerancePercent: 2, configurationPayload: { cableToleranceNegativePercent: 1 } },
      { cableTolerancePercent: '2', configurationPayload: { cableToleranceNegativePercent: '1' } },
    ]), '+2% / -1% per drum.');
    assert.match(JSON.stringify(draftDoc([2, 2], [1, 0])), /As stated for each line/);
    // A description with no sub-line gets the tolerance as its own sub-line, which the PDF reads as muted.
    const alone = withOfferLineTolerance('Bare cable', 'Tolerance +/- 1% per drum');
    assert.equal(alone, 'Bare cable\nTolerance +/- 1% per drum');
    assert.deepEqual(splitDescription(alone), { main: 'Bare cable', code: 'Tolerance +/- 1% per drum' });
    // A two-line description whose last line is not the code line keeps that line as main text and gets
    // the tolerance as a muted line of its own.
    const twoLines = withOfferLineTolerance('Main cable\nArmoured, LSZH', 'Tolerance +/- 1% per drum');
    assert.equal(twoLines, 'Main cable\nArmoured, LSZH\nTolerance +/- 1% per drum');
    assert.equal(splitDescription(twoLines).code, 'Tolerance +/- 1% per drum');
    assert.equal(offerToleranceClauseText([]), null);
    // The issued offer reads the inquiry line each quotation line prints, and labels only matched lines.
    const repo = readFileSync('src/server/v2QuotationRepository.ts', 'utf8');
    assert.match(repo, /const perLineTolerance = offerTolerancesDiffer\(offerToleranceLines\)/);
    assert.match(repo, /const toleranceLine = perLineTolerance \? toleranceLineFor\(line\) : undefined;\s*if \(toleranceLine\)/);
  });
});

describe('Phase 6: inquiry list columns and rows that open on click', () => {
  // The customer register was split into files in its folder (item 10.6); read all of them.
  const customerList = [
    'CustomerInquiryList.tsx',
    'useCustomerInquiryList.ts',
    'CustomerInquiryTable.tsx',
    'CustomerInquiryCards.tsx',
    'CustomerQuotationListViews.tsx',
  ]
    .map((file) => src(`components/customer/${file}`))
    .join('\n');

  it('the customer inquiry table has no Cable Type or Application column', () => {
    assert.doesNotMatch(customerList, /<th[^>]*>\s*Cable Type\s*<\/th>/);
    assert.doesNotMatch(customerList, /<th[^>]*>\s*Application\s*<\/th>/);
  });

  it('the customer list shows one row per inquiry (no earlier versions as their own rows)', () => {
    assert.doesNotMatch(customerList, /includeVersions/);
  });

  it('inquiry and quotation rows open on a click outside their controls', () => {
    for (const testId of ['customer-inquiry-row', 'customer-quotation-row']) {
      const at = customerList.indexOf(`data-testid="${testId}"`);
      assert.ok(at > 0, testId);
      const tag = customerList.slice(customerList.lastIndexOf('<tr', at), customerList.indexOf('>\n', at + 200));
      assert.match(tag, /shouldOpenOnRowClick\(event\)/, testId);
    }
    for (const rel of [
      'components/inquiry-quotation/CommercialInquiryList.tsx',
      'components/inquiry-quotation/InquiryVersionRows.tsx',
      'components/v2/customer/V2CustomerQuotationsPage.tsx',
      'components/v2/customer/V2CustomerInquiryListView.tsx',
    ]) {
      assert.match(src(rel), /if \(shouldOpenOnRowClick\(event\)\)/, rel);
    }
  });
});
