import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateConfiguratorSelections, type ConfiguratorEvaluationDeps } from './configuratorEvaluationService';
import type { ConfiguratorCatalogFilter } from '../domain/cableConfigurator/cableConfiguratorCatalog';

const VALID = {
  family: 'UGC Power Cable', voltageClass: 'LV', voltage: '600/1000 V (0.6/1 kV)', standard: 'IEC 60502-1',
  conductorMaterial: 'Aluminium (Al)', conductorClass: 'Class 2 — Stranded', conductorSize: '185', cores: '4',
  coreColors: ['Brown', 'Black', 'Grey', 'Blue'], insulation: 'XLPE', armour: 'SWA', sheathing: 'PVC',
};

function deps(matches: number) {
  const calls: Array<{ filter: ConfiguratorCatalogFilter; scope: unknown }> = [];
  const d: ConfiguratorEvaluationDeps = {
    findMatches: async (filter, scope) => {
      calls.push({ filter, scope });
      return Array.from({ length: matches }, (_, i) => ({ materialNumber: `M${i}`, description: 'x', weightKgKm: 1, outerDiameterMm: 1 }));
    },
    countCatalog: async () => 437,
  };
  return { d, calls };
}

describe('configurator evaluation (POST /api/cables/evaluate with selections)', () => {
  it('returns per-field validation and never VALID when a core colour is missing', async () => {
    const { d } = deps(0);
    const result = await evaluateConfiguratorSelections({ ...VALID, coreColors: ['Brown', '', 'Grey', 'Blue'] }, { customerMasterIds: ['cust-1'] }, d);
    assert.equal(result.verdict, 'INCOMPLETE');
    assert.equal(result.validation.errors['coreColors.2'], 'Core 2 colour is required for a 4-core construction.');
    assert.equal(result.catalogTotal, 437);
  });

  it('valid + no match → VALID_NEW_DESIGN; valid + match → EXISTING_MATCH (customer scope passed through)', async () => {
    const none = await evaluateConfiguratorSelections(VALID, { customerMasterIds: ['cust-1'] }, deps(0).d);
    assert.equal(none.verdict, 'VALID_NEW_DESIGN');
    assert.equal(none.construction, 'Al / XLPE/SWA / PVC 0.6/1 kV 4X185 mm2 IEC 60502-1');
    const { d, calls } = deps(25);
    const some = await evaluateConfiguratorSelections(VALID, { customerMasterIds: ['cust-1'] }, d);
    assert.equal(some.verdict, 'EXISTING_MATCH');
    assert.equal(some.matchTotal, 25);
    assert.equal(some.matches.length, 20);
    assert.deepEqual(calls[0].scope, { customerMasterIds: ['cust-1'] });
    assert.deepEqual(calls[0].filter, { conductor: 'Aluminium', conductorSize: '185', cores: '4', voltage: '0.6/1 kV', insulation: 'XLPE', armour: 'SWA', sheath: 'PVC' });
  });

  it('does not search the catalog before conductor, cores and size are stated', async () => {
    const { d, calls } = deps(3);
    const result = await evaluateConfiguratorSelections({ family: 'UGC Power Cable' }, { customerMasterIds: null }, d);
    assert.equal(calls.length, 0);
    assert.equal(result.matchTotal, 0);
    assert.equal(result.verdict, 'INCOMPLETE');
  });
});
