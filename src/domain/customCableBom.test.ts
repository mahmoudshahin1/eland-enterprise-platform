import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateCustomCableBom } from './customCableBom';

describe('validateCustomCableBom', () => {
  it('same material in two stages is allowed', () => {
    assert.deepEqual(
      validateCustomCableBom([
        { rawMaterialCode: 'PVC01', consumption: 40, uom: 'kg', stage: 'BEDDING' },
        { rawMaterialCode: 'PVC01', consumption: 95, uom: 'kg', stage: 'SHEATH' },
      ]),
      { ok: true }
    );
  });
  it('same material twice in one stage is refused', () => {
    const r = validateCustomCableBom([
      { rawMaterialCode: 'PVC01', consumption: 40, uom: 'kg', stage: 'SHEATH' },
      { rawMaterialCode: 'pvc01', consumption: 5, uom: 'kg', stage: 'SHEATH' },
    ]);
    assert.deepEqual(r, { ok: false, message: 'Raw material pvc01 appears twice in stage SHEATH.' });
  });
  it('lines without a stage count as OTHER', () => {
    const r = validateCustomCableBom([
      { rawMaterialCode: 'CU01', consumption: 1, uom: 'kg' },
      { rawMaterialCode: 'CU01', consumption: 2, uom: 'kg' },
    ]);
    assert.equal(r.ok, false);
  });
  it('SCREEN is an approved stage; unknown stages and bad lines are refused', () => {
    assert.equal(validateCustomCableBom([{ rawMaterialCode: 'CU01', consumption: 1, uom: 'kg', stage: 'SCREEN' }]).ok, true);
    assert.equal(validateCustomCableBom([{ rawMaterialCode: 'CU01', consumption: 1, uom: 'kg', stage: 'WELDING' }]).ok, false);
    assert.equal(validateCustomCableBom([{ rawMaterialCode: 'CU01', consumption: 0, uom: 'kg' }]).ok, false);
    assert.equal(validateCustomCableBom([]).ok, false);
  });
});
