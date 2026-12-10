import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bomSignature, findIdenticalBomPairs } from './bomSignature';

describe('bomSignature', () => {
  it('order and formatting do not change the signature', () => {
    assert.equal(
      bomSignature([
        { rawMaterialCode: 'cu01', consumption: '135.2300', uom: 'KG' },
        { rawMaterialCode: 'XL08', consumption: 11.92, uom: 'kg' },
      ]),
      bomSignature([
        { rawMaterialCode: 'XL08', consumption: 11.92, uom: 'kg' },
        { rawMaterialCode: 'CU01', consumption: 135.23, uom: 'kg' },
      ])
    );
  });
  it('different quantity or stage is a different BOM', () => {
    assert.notEqual(bomSignature([{ rawMaterialCode: 'CU01', consumption: 135.23, uom: 'kg' }]), bomSignature([{ rawMaterialCode: 'CU01', consumption: 135.24, uom: 'kg' }]));
    assert.notEqual(
      bomSignature([{ rawMaterialCode: 'CU01', consumption: 1, uom: 'kg', stage: 'CONDUCTOR' }]),
      bomSignature([{ rawMaterialCode: 'CU01', consumption: 1, uom: 'kg', stage: 'SHEATH' }])
    );
  });
  it('pairs are reported once', () => {
    assert.deepEqual(
      findIdenticalBomPairs([
        { materialNumber: 'B', signature: 'x' },
        { materialNumber: 'A', signature: 'x' },
        { materialNumber: 'C', signature: 'y' },
      ]),
      [{ a: 'A', b: 'B' }]
    );
  });
});
