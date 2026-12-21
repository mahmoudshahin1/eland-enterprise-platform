/**
 * D12 pricing-alarm vocabulary and helpers (R13-0 rules 1, 5, 6): the single list of alarm codes, their
 * hard-block/approval-required classification, and the pure helpers used to compute and match an alarm approval.
 * No database: every function here is pure.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALARM_BOM_UNIT_NOT_KG,
  ALARM_DRUM_PRICE_MISSING,
  ALARM_FALLBACK_0PCT_MARGIN,
  ALARM_FX_NOT_CONFIGURED,
  ALARM_LME_NOT_PUBLISHED,
  ALARM_UNPRICED_RAW_MATERIAL,
  ALARM_ZERO_MATERIAL_COST,
  ALARM_ZERO_SELLING_PRICE,
  alarmApprovalMatches,
  approvalRequiredAlarms,
  approvalRequiredLineSnapshot,
  asAlarmApprovalLineCodes,
  asAlarmCodeArray,
  buildPricingAlarmView,
  hasHardBlockAlarm,
  isPricingAlarmApprovalRequired,
  isPricingAlarmHardBlock,
  mergeAlarmCodes,
  pricingAlarmLabel,
  pricingAlarmsFromCostGates,
} from './pricingAlarms';

test('hard-block vs approval-required classification is exhaustive and exclusive', () => {
  assert.equal(isPricingAlarmHardBlock(ALARM_ZERO_MATERIAL_COST), true);
  assert.equal(isPricingAlarmHardBlock(ALARM_ZERO_SELLING_PRICE), true);
  assert.equal(isPricingAlarmApprovalRequired(ALARM_ZERO_MATERIAL_COST), false);
  for (const code of [
    ALARM_FALLBACK_0PCT_MARGIN,
    ALARM_UNPRICED_RAW_MATERIAL,
    ALARM_DRUM_PRICE_MISSING,
    ALARM_BOM_UNIT_NOT_KG,
    ALARM_FX_NOT_CONFIGURED,
    ALARM_LME_NOT_PUBLISHED,
  ]) {
    assert.equal(isPricingAlarmApprovalRequired(code), true, code);
    assert.equal(isPricingAlarmHardBlock(code), false, code);
  }
  assert.equal(isPricingAlarmHardBlock('NOT_A_REAL_CODE'), false);
  assert.equal(isPricingAlarmApprovalRequired('NOT_A_REAL_CODE'), false);
});

test('hasHardBlockAlarm', () => {
  assert.equal(hasHardBlockAlarm([ALARM_FALLBACK_0PCT_MARGIN]), false);
  assert.equal(hasHardBlockAlarm([ALARM_FALLBACK_0PCT_MARGIN, ALARM_ZERO_SELLING_PRICE]), true);
  assert.equal(hasHardBlockAlarm(null), false);
  assert.equal(hasHardBlockAlarm(undefined), false);
  assert.equal(hasHardBlockAlarm([]), false);
});

test('approvalRequiredAlarms dedupes and drops hard-block/unknown codes', () => {
  assert.deepEqual(
    approvalRequiredAlarms([ALARM_ZERO_MATERIAL_COST, ALARM_FX_NOT_CONFIGURED, ALARM_FX_NOT_CONFIGURED, 'UNKNOWN']),
    [ALARM_FX_NOT_CONFIGURED]
  );
  assert.deepEqual(approvalRequiredAlarms(null), []);
});

test('pricingAlarmLabel returns plain words for every known code, and the code itself otherwise', () => {
  for (const code of [
    ALARM_ZERO_MATERIAL_COST,
    ALARM_ZERO_SELLING_PRICE,
    ALARM_FALLBACK_0PCT_MARGIN,
    ALARM_UNPRICED_RAW_MATERIAL,
    ALARM_DRUM_PRICE_MISSING,
    ALARM_BOM_UNIT_NOT_KG,
    ALARM_FX_NOT_CONFIGURED,
    ALARM_LME_NOT_PUBLISHED,
  ]) {
    const label = pricingAlarmLabel(code);
    assert.notEqual(label, code);
    assert.equal(typeof label, 'string');
    assert.ok(label.length > 0);
  }
  assert.equal(pricingAlarmLabel('SOME_UNKNOWN_CODE'), 'SOME_UNKNOWN_CODE');
});

test('mergeAlarmCodes dedupes across lists, preserving first-seen order', () => {
  assert.deepEqual(
    mergeAlarmCodes([ALARM_ZERO_MATERIAL_COST, ALARM_FX_NOT_CONFIGURED], null, [ALARM_FX_NOT_CONFIGURED, ALARM_LME_NOT_PUBLISHED]),
    [ALARM_ZERO_MATERIAL_COST, ALARM_FX_NOT_CONFIGURED, ALARM_LME_NOT_PUBLISHED]
  );
  assert.deepEqual(mergeAlarmCodes(), []);
});

test('pricingAlarmsFromCostGates maps only the 6 known gate codes, ignores the rest, dedupes', () => {
  const gates = [
    { codes: ['MISSING_PRICE', 'NO_DRUMS'] },
    { codes: ['MISSING_LME'] },
    { codes: ['FIXED_METAL_BASE_MISSING'] },
    { codes: ['FX_NOT_CONFIGURED', 'MISSING_PRICE'] },
    { codes: ['DRUM_PRICE_MISSING', 'MATERIAL_NOT_FOUND'] },
    { codes: ['BOM_UNIT_NOT_KG'] },
    { codes: null },
  ];
  assert.deepEqual(pricingAlarmsFromCostGates(gates), [
    ALARM_UNPRICED_RAW_MATERIAL,
    ALARM_LME_NOT_PUBLISHED,
    ALARM_FX_NOT_CONFIGURED,
    ALARM_DRUM_PRICE_MISSING,
    ALARM_BOM_UNIT_NOT_KG,
  ]);
  assert.deepEqual(pricingAlarmsFromCostGates(null), []);
  assert.deepEqual(pricingAlarmsFromCostGates([{ codes: ['NO_DRUMS', 'INVALID_BOM_LINE'] }]), []);
});

test('asAlarmCodeArray only keeps a real string array', () => {
  assert.deepEqual(asAlarmCodeArray(['a', 'b']), ['a', 'b']);
  assert.deepEqual(asAlarmCodeArray(['a', 1, null, 'b']), ['a', 'b']);
  assert.deepEqual(asAlarmCodeArray(null), []);
  assert.deepEqual(asAlarmCodeArray('not-an-array'), []);
});

test('approvalRequiredLineSnapshot: only lines with approval-required codes, sorted by lineId, codes sorted', () => {
  const snapshot = approvalRequiredLineSnapshot([
    { id: 'line-b', alarmCodes: [ALARM_LME_NOT_PUBLISHED, ALARM_FX_NOT_CONFIGURED] },
    { id: 'line-a', alarmCodes: [ALARM_ZERO_MATERIAL_COST] }, // hard block only — not approval-required
    { id: 'line-c', alarmCodes: [] },
  ]);
  assert.deepEqual(snapshot, [{ lineId: 'line-b', codes: [ALARM_FX_NOT_CONFIGURED, ALARM_LME_NOT_PUBLISHED].sort() }]);
});

test('asAlarmApprovalLineCodes reads back a { lineId, codes }[] Json value, dropping malformed entries', () => {
  assert.deepEqual(asAlarmApprovalLineCodes(null), []);
  assert.deepEqual(asAlarmApprovalLineCodes('not-an-array'), []);
  assert.deepEqual(
    asAlarmApprovalLineCodes([
      { lineId: 'l1', codes: [ALARM_FX_NOT_CONFIGURED, 1, null] },
      { codes: [ALARM_LME_NOT_PUBLISHED] }, // no lineId — dropped
      'not-an-object',
    ]),
    [{ lineId: 'l1', codes: [ALARM_FX_NOT_CONFIGURED] }]
  );
});

test('alarmApprovalMatches: no alarms needs no stored approval', () => {
  assert.equal(alarmApprovalMatches(null, []), true);
  assert.equal(alarmApprovalMatches([], []), true);
});

test('alarmApprovalMatches: stored approval must match the current per-line codes exactly', () => {
  const current = [{ lineId: 'l1', codes: [ALARM_FX_NOT_CONFIGURED] }];
  assert.equal(alarmApprovalMatches(null, current), false, 'no stored approval at all');
  assert.equal(
    alarmApprovalMatches([{ lineId: 'l1', codes: [ALARM_FX_NOT_CONFIGURED] }], current),
    true,
    'exact match approves'
  );
  assert.equal(
    alarmApprovalMatches([{ lineId: 'l1', codes: [ALARM_FX_NOT_CONFIGURED] }, { lineId: 'l2', codes: [ALARM_LME_NOT_PUBLISHED] }], current),
    false,
    'an extra approved line no longer matches (a re-cost that changed the line set clears the approval)'
  );
  assert.equal(
    alarmApprovalMatches([{ lineId: 'l1', codes: [ALARM_LME_NOT_PUBLISHED] }], current),
    false,
    'a different alarm code on the same line no longer matches (a re-cost that changed the alarm set clears it)'
  );
  assert.equal(
    alarmApprovalMatches(
      [
        { lineId: 'l1', codes: [ALARM_FX_NOT_CONFIGURED] },
        { lineId: 'l2', codes: [ALARM_LME_NOT_PUBLISHED] },
      ],
      [
        { lineId: 'l2', codes: [ALARM_LME_NOT_PUBLISHED] },
        { lineId: 'l1', codes: [ALARM_FX_NOT_CONFIGURED] },
      ]
    ),
    true,
    'storage/current order does not matter — both are normalized before comparing'
  );
  assert.equal(
    alarmApprovalMatches(
      [{ lineId: 'l1', codes: [ALARM_FX_NOT_CONFIGURED] }],
      [{ lineId: 'l2', codes: [ALARM_FX_NOT_CONFIGURED] }]
    ),
    false,
    'the same code moved to a different line is not a match — matched per line, never as one merged set'
  );
});

test('buildPricingAlarmView: applies=false short-circuits to an approved, empty view (VIP isolation, rule 3)', () => {
  const view = buildPricingAlarmView(false, [{ id: 'l1', lineNumber: 1, alarmCodes: [ALARM_ZERO_MATERIAL_COST] }], null);
  assert.deepEqual(view, { applies: false, hardBlockedLines: [], approvalRequiredLines: [], approved: true });
});

test('buildPricingAlarmView: separates hard-blocked lines from approval-required lines, by line number', () => {
  const view = buildPricingAlarmView(
    true,
    [
      { id: 'l1', lineNumber: 1, alarmCodes: [ALARM_ZERO_MATERIAL_COST] },
      { id: 'l2', lineNumber: 2, alarmCodes: [ALARM_FX_NOT_CONFIGURED] },
      { id: 'l3', lineNumber: 3, alarmCodes: [] },
    ],
    null
  );
  assert.deepEqual(view.hardBlockedLines, [{ lineNumber: 1, codes: [ALARM_ZERO_MATERIAL_COST] }]);
  assert.deepEqual(view.approvalRequiredLines, [{ lineNumber: 2, codes: [ALARM_FX_NOT_CONFIGURED] }]);
  assert.equal(view.approved, false);
});

test('buildPricingAlarmView: approved reflects a matching stored approval', () => {
  const lines = [{ id: 'l2', lineNumber: 2, alarmCodes: [ALARM_FX_NOT_CONFIGURED] }];
  const matching = buildPricingAlarmView(true, lines, [{ lineId: 'l2', codes: [ALARM_FX_NOT_CONFIGURED] }]);
  assert.equal(matching.approved, true);
  const stale = buildPricingAlarmView(true, lines, [{ lineId: 'l2', codes: [ALARM_LME_NOT_PUBLISHED] }]);
  assert.equal(stale.approved, false);
});
