import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDependentCatalogFacets,
  canonicalCatalogValue,
  canonicalVoltage,
  catalogRowFacetValues,
  catalogRowMatches,
} from './customerCatalogFacetFilter';

const lv = catalogRowFacetValues({ family: 'LV Power Cable', description: 'Cu / XLPE / PVC 0.6/1 kV 4X16 mm2 IEC 60502-1' });
const lvBare = catalogRowFacetValues({ family: 'LV', voltage: '600/1000V', cores: '1C', conductor: 'CU', conductorSize: '240', description: 'x' });
const mv = catalogRowFacetValues({ family: 'MV', voltage: '12/20 kV', description: 'Al / XLPE / MDPE 12/20 kV CWS 1X150 mm2 IEC 60502-2' });
const ugc = catalogRowFacetValues({ family: 'UGC', voltage: 'LV', armour: 'NONE', description: 'Cu / XLPE / PVC 3X25 mm2' });

describe('customer catalog filters on normalized values', () => {
  it('folds spelling variants into one value per meaning', () => {
    assert.equal(canonicalVoltage('600/1000V'), '0.6/1 kV');
    assert.equal(canonicalVoltage('LV'), null);
    assert.equal(canonicalCatalogValue('cores', '1C'), '1');
    assert.equal(canonicalCatalogValue('conductor', 'CU'), 'Copper');
    assert.equal(canonicalCatalogValue('conductor', 'Aluminuim'), 'Aluminium');
    assert.equal(canonicalCatalogValue('armour', 'unarmoured'), canonicalCatalogValue('armour', 'None'));
  });

  it('classifies every LV cable as LV, whatever the family spelling', () => {
    assert.deepEqual([lv.voltageClass, lvBare.voltageClass, ugc.voltageClass, mv.voltageClass], ['LV', 'LV', 'LV', 'MV']);
    assert.equal(lvBare.voltage, '0.6/1 kV');
  });

  it('matches exactly (Cores 1 does not match 11 or a "1" in the description)', () => {
    assert.equal(catalogRowMatches(lvBare, { cores: '1' }), true);
    assert.equal(catalogRowMatches(lv, { cores: '1' }), false);
  });

  it('limits each filter to values that still return rows, with numeric order and no class words in Voltage', () => {
    const rows = [lv, lvBare, mv, ugc];
    const all = buildDependentCatalogFacets(rows, {});
    assert.deepEqual(all.voltageClass, ['LV', 'MV']);
    assert.equal(all.voltage.includes('LV'), false);
    assert.deepEqual(all.cores, ['1', '3', '4']);
    assert.deepEqual(all.conductorSize, ['16', '25', '150', '240']);
    const mvOnly = buildDependentCatalogFacets(rows, { voltageClass: 'MV' });
    assert.deepEqual(mvOnly.conductor, ['Aluminium']);
    assert.deepEqual(mvOnly.voltageClass, ['LV', 'MV'], 'the selected filter keeps its own alternatives');
  });
});
