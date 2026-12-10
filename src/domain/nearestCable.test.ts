import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareRows, pickNearest, similarity, type CableSpec } from './nearestCable';

const base: CableSpec = {
  materialNumber: 'NEW',
  description: 'Cu/XLPE/LSHF 1x400',
  attributes: { voltage: '0.6/1 kV', conductor: 'Cu', conductorSize: '400', cores: '1', insulation: 'XLPE', sheath: 'LSHF', sheathColour: 'Orange' },
  diameterMm: 30,
  weightKgKm: 4200,
  bomCodes: ['RM-CU-008', 'RM-XLPE-01', 'RM-LSHF-OR'],
};
const twin: CableSpec = { ...base, materialNumber: '10009812', attributes: { ...base.attributes, sheathColour: 'Black' }, bomCodes: ['RM-CU-008', 'RM-XLPE-01', 'RM-LSHF-BK'] };
const far: CableSpec = { ...base, materialNumber: '10000001', attributes: { voltage: '12/20 kV', conductor: 'Al', conductorSize: '150', cores: '3', insulation: 'XLPE', sheath: 'PVC' }, bomCodes: ['RM-AL-1'] };

describe('nearestCable', () => {
  it('scores an identical cable as 1 and an unrelated one low', () => {
    assert.equal(similarity(base, { ...base, materialNumber: 'X' }), 1);
    assert.ok(similarity(base, far) < 0.3);
  });

  it('picks the closest cable and skips the design itself', () => {
    const best = pickNearest(base, [base, far, twin]);
    assert.equal(best?.cable.materialNumber, '10009812');
  });

  it('returns null with no candidates', () => {
    assert.equal(pickNearest(base, [base]), null);
  });

  it('lists only the differing rows as not the same', () => {
    const rows = compareRows(base, twin);
    const differ = rows.filter((r) => !r.same).map((r) => r.label);
    assert.deepEqual(differ, ['Sheath colour', 'BOM materials']);
    assert.match(rows.find((r) => r.label === 'BOM materials')!.design, /new: RM-LSHF-OR/);
  });

  it('treats diameter within 2 % as the same', () => {
    const rows = compareRows(base, { ...twin, diameterMm: 30.5 });
    assert.equal(rows.find((r) => r.label === 'Overall diameter')!.same, true);
  });
});

describe('attributesFromDescription', () => {
  it('reads conductor, insulation, armour, sheath, cores, size, voltage and standard', async () => {
    const { attributesFromDescription } = await import('./nearestCable');
    const a = attributesFromDescription('Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2 RMC IEC 60502-1');
    assert.equal(a.conductor, 'Cu');
    assert.equal(a.insulation, 'XLPE');
    assert.equal(a.armour, 'SWA');
    assert.equal(a.sheath, 'LSHF');
    assert.equal(a.cores, '4');
    assert.equal(a.conductorSize, '16');
    assert.equal(a.voltage, '0.6/1 kV');
    assert.equal(a.standard, 'IEC 60502-1');
  });
  it('marks unarmoured cables and keeps column values first', async () => {
    const { mergedAttributes } = await import('./nearestCable');
    const m = mergedAttributes({ sheath: 'PVC', armour: null }, 'Al / XLPE / LSHF 12/20 kV 3X150 mm2');
    assert.equal(m.sheath, 'PVC');
    assert.equal(m.armour, 'None');
    assert.equal(m.conductor, 'Al');
  });
});
