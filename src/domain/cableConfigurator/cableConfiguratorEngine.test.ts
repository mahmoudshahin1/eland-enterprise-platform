import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applySelection, applySelectionPruned, optionsFor, visibleOptionsFor } from './cableConfiguratorEngine';
import type { ConfiguratorSelections } from './cableConfiguratorFields';


describe('visibleOptionsFor (phase 4)', () => {
  it('optionsForHidesIncompatibleAndClearsSelection', () => {
    // Rule: MV and above cannot use PVC or LSHF insulation (IEC 60502-2 / IEC 60840).
    const mv = { voltageClass: 'MV' } as ConfiguratorSelections;
    assert.equal(visibleOptionsFor('insulation', mv).includes('PVC'), false);
    assert.equal(visibleOptionsFor('insulation', mv).includes('XLPE'), true);
    // The full option list (used by clean / server validation) is unchanged.
    assert.equal(optionsFor('insulation', mv).includes('PVC'), true);
    // Choosing MV while PVC is selected clears the now impossible insulation.
    const { selections, cleared } = applySelectionPruned({ voltageClass: 'LV', insulation: 'PVC' } as ConfiguratorSelections, 'voltageClass', 'MV');
    assert.equal(selections.insulation, undefined);
    assert.ok(cleared.includes('insulation'));
  });
  it('the legacy cascade still keeps conflicts (parity)', () => {
    const { selections } = applySelection({ voltageClass: 'LV', insulation: 'PVC' } as ConfiguratorSelections, 'voltageClass', 'MV');
    assert.equal(selections.insulation, 'PVC');
  });
  it('low voltage keeps every insulation option', () => {
    const lv = { voltageClass: 'LV' } as ConfiguratorSelections;
    assert.equal(visibleOptionsFor('insulation', lv).includes('PVC'), true);
  });
});
