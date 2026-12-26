import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bomDifference, isSameBom, suggestSalesItems, type SalesItem } from './cableUploadReview';
import { readCableParameters } from './cableParameters';

const L = (code: string, quantity: number, uom = 'kg') => ({ code, quantity, uom });

describe('a cable read from a file beside the master', () => {
  it('the same materials are the same BOM whatever their order, case, or layers', () => {
    assert.equal(isSameBom(bomDifference([L('CR01', 60), L('VI14', 10), L('vi14', 22.4)], [L('VI14', 32.4), L('CR01', 60, 'KG')])), true);
  });
  it('one changed quantity, an added and a dropped material are each said', () => {
    assert.deepEqual(bomDifference([L('CR01', 60), L('PT01', 1)], [L('CR01', 60.5), L('WS03', 35, 'm2')]), { added: [L('WS03', 35, 'm2')], removed: [L('PT01', 1)], changed: [{ code: 'CR01', uom: 'kg', from: 60, to: 60.5 }] });
    assert.equal(bomDifference([L('WS03', 35, 'm2')], [L('WS03', 35)]).changed.length, 0, 'another unit is another line, not a change');
  });
});

describe('the item of the Sales list each cable is for', () => {
  const item = (id: string, text: string, materialNumber: string | null = null): SalesItem => ({ id, text, materialNumber, params: readCableParameters(text) });
  const cable = (materialNumber: string, description: string) => ({ materialNumber, description });
  it('the number wins, then the one item that fits; each item once', () => {
    const got = suggestSalesItems(
      [cable('10000001', 'Cu / XLPE / PVC 0.6/1 kV 4x16 mm2'), cable('10000002', 'Cu / XLPE / PVC 0.6/1 kV 4x25 mm2'), cable('10000003', 'Cu / XLPE / PVC 0.6/1 kV 4x35 mm2')],
      [item('a', '4x25 mm2 Cu XLPE PVC 0.6/1 kV'), item('b', 'Cable 10000001 as before'), item('c', '4x50 mm2 Cu XLPE PVC 0.6/1 kV')]
    );
    assert.deepEqual([...got], [['10000001', 'b'], ['10000002', 'a']]);
  });
  it('a doubt suggests nothing: two items fit, two cables fit, or the conductor differs', () => {
    const c = cable('10000001', 'Cu / XLPE / PVC 0.6/1 kV 4x16 mm2');
    assert.equal(suggestSalesItems([c], [item('a', '4x16 mm2 Cu'), item('b', '4x16 mm2 Cu XLPE')]).size, 0);
    assert.equal(suggestSalesItems([c, cable('10000002', 'Cu / PVC / PVC 0.6/1 kV 4x16 mm2')], [item('a', '4x16 mm2 Cu')]).size, 0);
    assert.equal(suggestSalesItems([c], [item('a', '4x16 mm2 Al XLPE')]).size, 0);
  });
});
