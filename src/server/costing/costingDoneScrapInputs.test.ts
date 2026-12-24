/**
 * Costing done compares Costing's scrap choices and drum standard lengths of each line between the costing and the
 * save (under the lock): a change in between is a conflict. Pure: the prepared step and the fresh metadata are passed in.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { COSTING_INPUTS_CHANGED_MESSAGE, CostingDoneChangedError, costingDoneMetadataPatch, type PreparedCostingDone } from '../quotationFlowCostingDone';
import { BOM_SCRAP_META_KEY, costSheetScrapInputsKey } from '../../domain/costing/costSheetBomScrap';
import { DRUM_STANDARD_LENGTH_META_KEY } from '../../domain/costing/costSheetDrumStandardLength';

const usedMeta = {
  notes: 'header',
  [BOM_SCRAP_META_KEY]: { L1: { SH1: { rule: 'SHEATH', drum: true } }, L2: { AL1: { rule: null, drum: false } } },
  [DRUM_STANDARD_LENGTH_META_KEY]: { L1: { 'D-1400|1000': 1030 } },
};

const prepared = (meta: Record<string, unknown>) =>
  ({
    inquiryId: 'i',
    inquiryNumber: 'n',
    metal: null,
    lines: [
      { lineId: 'L1', costing: { request: { commercialMetadata: meta } } },
      { lineId: 'L2', costing: { request: { commercialMetadata: meta } } },
    ],
  }) as unknown as PreparedCostingDone;

const withEntry = (key: string, line: string, value: unknown) => ({
  ...usedMeta,
  [key]: { ...(usedMeta[key as keyof typeof usedMeta] as Record<string, unknown>), [line]: value },
});

test('nothing changed (or only other keys / other quotation lines): no conflict', () => {
  assert.deepEqual(costingDoneMetadataPatch(prepared(usedMeta), { ...usedMeta, notes: 'edited' }), {});
  // A line that is not part of this step.
  assert.deepEqual(costingDoneMetadataPatch(prepared(usedMeta), withEntry(BOM_SCRAP_META_KEY, 'L9', { SH1: { rule: '', drum: false } })), {});
  // Same choices written in another key order / case.
  const reordered = { ...usedMeta, [BOM_SCRAP_META_KEY]: { L2: { al1: { drum: false, rule: null } }, L1: { sh1: { drum: true, rule: 'SHEATH' } } } };
  assert.deepEqual(costingDoneMetadataPatch(prepared(usedMeta), reordered), {});
});

test('a scrap choice changed since the costing: conflict', () => {
  const fresh = withEntry(BOM_SCRAP_META_KEY, 'L2', { AL1: { rule: 'OTHER', drum: false } });
  assert.throws(() => costingDoneMetadataPatch(prepared(usedMeta), fresh), (err: unknown) => {
    assert.ok(err instanceof CostingDoneChangedError);
    assert.equal((err as Error).message, COSTING_INPUTS_CHANGED_MESSAGE);
    return true;
  });
  // A choice removed (back to automatic) is a change too.
  const removed = { ...usedMeta, [BOM_SCRAP_META_KEY]: { L1: usedMeta[BOM_SCRAP_META_KEY].L1 } };
  assert.throws(() => costingDoneMetadataPatch(prepared(usedMeta), removed), CostingDoneChangedError);
});

test('a drum standard length set, changed or cleared since the costing: conflict', () => {
  assert.throws(() => costingDoneMetadataPatch(prepared(usedMeta), withEntry(DRUM_STANDARD_LENGTH_META_KEY, 'L1', { 'D-1400|1000': 1050 })), CostingDoneChangedError);
  assert.throws(() => costingDoneMetadataPatch(prepared(usedMeta), withEntry(DRUM_STANDARD_LENGTH_META_KEY, 'L2', { 'D-1800|500': 520 })), CostingDoneChangedError);
  assert.throws(() => costingDoneMetadataPatch(prepared(usedMeta), { ...usedMeta, [DRUM_STANDARD_LENGTH_META_KEY]: {} }), CostingDoneChangedError);
});

test('the key reads only what the costing reads', () => {
  assert.equal(costSheetScrapInputsKey({}, 'L1'), costSheetScrapInputsKey(null, 'L1'));
  assert.notEqual(costSheetScrapInputsKey(usedMeta, 'L1'), costSheetScrapInputsKey(usedMeta, 'L2'));
  // A length the costing ignores (not a positive number) is ignored here too.
  assert.equal(
    costSheetScrapInputsKey(withEntry(DRUM_STANDARD_LENGTH_META_KEY, 'L2', { 'D-1|1': 0 }), 'L2'),
    costSheetScrapInputsKey(usedMeta, 'L2')
  );
});
