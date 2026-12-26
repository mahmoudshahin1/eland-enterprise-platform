import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bomDifference, designDifference, isSameBom, lineToUpdate, suggestSalesItems, type SalesItem } from './cableUploadReview';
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

describe('a cable that is on a line already', () => {
  const design = { bom: [L('CR01', 60)], weightKgKm: 84, diameterMm: 24.5 };
  it('what the later file does not state is no difference', () => {
    assert.equal(designDifference(design, { bom: [], weightKgKm: null, diameterMm: null }), null);
    assert.deepEqual(designDifference(design, { bom: [], weightKgKm: 90, diameterMm: 24.5 }), { added: [], removed: [], changed: [], weight: { from: 84, to: 90 }, diameter: null });
    assert.deepEqual(designDifference(design, { bom: [L('CR01', 61)], weightKgKm: 84, diameterMm: 25 })!.diameter, { from: 24.5, to: 25 });
  });
  it('the line is chosen for the engineer only when it is the only one', () => {
    assert.deepEqual([lineToUpdate([]), lineToUpdate([{ lineId: 'a' }]), lineToUpdate([{ lineId: 'a' }, { lineId: 'b' }])], [null, { lineId: 'a' }, null]);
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
