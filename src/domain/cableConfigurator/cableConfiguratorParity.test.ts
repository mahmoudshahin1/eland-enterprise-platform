import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CONFIGURATOR_FIELDS,
  CONFIGURATOR_SECTIONS,
  REQUIRED_CONFIGURATOR_FIELDS,
  type ConfiguratorSelections,
} from './cableConfiguratorFields';
import {
  applySelection,
  configuratorVerdict,
  describeConfiguration,
  fieldApplicability,
  sectionStatus,
  summarizeConfiguration,
  validateConfiguration,
} from './cableConfiguratorEngine';
import { catalogFilterOf, isCatalogSearchable, toCatalogValue } from './cableConfiguratorCatalog';

/** Expected values below are written by hand from the legacy OneFlow cablecfg.js rules. */

const VALID_MV: ConfiguratorSelections = {
  family: 'UGC Power Cable',
  voltageClass: 'MV',
  voltage: '6/10 kV',
  standard: 'IEC 60502-2',
  conductorMaterial: 'Copper (Cu)',
  conductorClass: 'Class 2 — Stranded',
  conductorSize: '120',
  cores: '1',
  coreColors: ['Black'],
  insulation: 'XLPE',
  outerSemiConductor: 'Extruded Cold Strippable (Easy-Strip)',
  screenType: 'Copper Wire',
  screenCSA: '16 mm²',
  armour: 'None',
  sheathing: 'MDPE',
};

const VALID_LV_4C: ConfiguratorSelections = {
  family: 'UGC Power Cable',
  voltageClass: 'LV',
  voltage: '600/1000 V (0.6/1 kV)',
  standard: 'IEC 60502-1',
  conductorMaterial: 'Aluminium (Al)',
  conductorClass: 'Class 2 — Stranded',
  conductorSize: '185',
  cores: '4',
  coreColors: ['Brown', 'Black', 'Grey', 'Blue'],
  insulation: 'XLPE',
  armour: 'SWA',
  sheathing: 'PVC',
};

describe('cable configurator — legacy parity', () => {
  it('has the 28 legacy parameters in 7 sections', () => {
    assert.equal(CONFIGURATOR_FIELDS.length, 28);
    assert.equal(CONFIGURATOR_SECTIONS.length, 7);
    assert.deepEqual(
      CONFIGURATOR_FIELDS.map((f) => f.no),
      Array.from({ length: 28 }, (_, i) => i + 1)
    );
  });

  it('requiredSet_matchesLegacy', () => {
    assert.deepEqual([...REQUIRED_CONFIGURATOR_FIELDS], [
      'family', 'voltageClass', 'voltage', 'standard', 'conductorMaterial', 'conductorClass', 'conductorSize', 'cores',
      'insulation', 'sheathing',
    ]);
    const empty = validateConfiguration({});
    assert.equal(empty.ok, false);
    assert.deepEqual(Object.keys(empty.errors).sort(), [...REQUIRED_CONFIGURATOR_FIELDS].sort());
    assert.equal(empty.errors.conductorSize, 'Conductor Size (mm²) is required.');
  });

  it('valid configurations pass', () => {
    assert.deepEqual(validateConfiguration(VALID_MV).errors, {});
    assert.deepEqual(validateConfiguration(VALID_LV_4C).errors, {});
  });

  it('conductorShapeAndInsulationColor_optional', () => {
    const v = validateConfiguration(VALID_MV);
    assert.equal(v.ok, true);
    assert.equal(VALID_MV.conductorShape, undefined);
    assert.equal(VALID_MV.insulationColor, undefined);
    assert.equal(fieldApplicability('conductorShape', VALID_MV), 'optional');
    assert.equal(fieldApplicability('insulationColor', VALID_MV), 'optional');
  });

  it('missingConductorSize_fails', () => {
    const { conductorSize: _size, ...rest } = VALID_MV;
    const v = validateConfiguration(rest);
    assert.equal(v.ok, false);
    assert.equal(v.errors.conductorSize, 'Conductor Size (mm²) is required.');
  });

  it('missingCoreColour_fails', () => {
    const v = validateConfiguration({ ...VALID_LV_4C, coreColors: ['Brown', 'Black', '', 'Blue'] });
    assert.equal(v.ok, false);
    assert.equal(v.errors['coreColors.3'], 'Core 3 colour is required for a 4-core construction.');
  });

  it('unknown option values are dropped like legacy clean()', () => {
    const v = validateConfiguration({ ...VALID_MV, family: 'UGC', conductorMaterial: 'CU' });
    assert.equal(v.errors.family, 'Cable Family is required.');
    assert.equal(v.errors.conductorMaterial, 'Conductor Material is required.');
  });

  it('applySelection_classChangeClearsVoltage', () => {
    const { selections, cleared } = applySelection(VALID_MV, 'voltageClass', 'LV');
    assert.equal(selections.voltage, undefined);
    assert.deepEqual(cleared, ['voltage']);
    assert.doesNotMatch(describeConfiguration(selections), /6\/10/);
    const same = applySelection(VALID_MV, 'voltageClass', 'MV');
    assert.equal(same.selections.voltage, '6/10 kV');
  });

  it('coresChange_resizesAndPrefillsCoreColours', () => {
    const three = applySelection({ ...VALID_MV, coreColors: [] }, 'cores', '3').selections;
    assert.deepEqual(three.coreColors, ['Brown', 'Black', 'Grey']);
    const kept = applySelection({ ...three, coreColors: ['Red', 'Black', 'Grey'] }, 'cores', '5').selections;
    assert.deepEqual(kept.coreColors, ['Red', 'Black', 'Grey', 'Blue', 'Green/Yellow']);
    const twelve = applySelection(kept, 'cores', '12').selections;
    assert.equal(twelve.coreColors?.length, 8);
    assert.deepEqual(twelve.coreColors?.slice(5), ['', '', '']);
    const one = applySelection(twelve, 'cores', '1').selections;
    assert.deepEqual(one.coreColors, ['Red']);
  });

  it('mvRequiresXlpeOrEpr (conflict kept and flagged, not cleared)', () => {
    const { selections } = applySelection(VALID_MV, 'insulation', 'PVC');
    assert.equal(selections.insulation, 'PVC');
    const v = validateConfiguration(selections);
    assert.equal(v.errors.insulation, 'PVC is not approved for 6/10 kV. XLPE or EPR is required (IEC 60502-2 / IEC 60840).');
  });

  it('mvRequiresMetallicScreen', () => {
    const v = validateConfiguration({ ...VALID_MV, screenType: 'None', screenCSA: 'None' });
    assert.equal(v.errors.screenType, '6/10 kV needs a metallic screen (copper wire, copper tape or another metallic screen).');
  });

  it('mvRequiresOuterSemiConductor', () => {
    const v = validateConfiguration({ ...VALID_MV, outerSemiConductor: 'Not Applicable (LV)' });
    assert.equal(v.errors.outerSemiConductor, 'Medium and high voltage cables need an extruded outer semi-conducting layer.');
  });

  it('classOneOver35_fails', () => {
    const v = validateConfiguration({ ...VALID_LV_4C, conductorClass: 'Class 1 — Solid' });
    assert.equal(v.errors.conductorClass, 'Class 1 solid conductor is not approved above 35 mm² (selected 185 mm²). Use Class 2 Stranded.');
    const small = validateConfiguration({ ...VALID_LV_4C, conductorClass: 'Class 1 — Solid', conductorSize: '35' });
    assert.equal(small.errors.conductorClass, undefined);
  });

  it('singleCoreControl_allowsSwa', () => {
    const power = validateConfiguration({ ...VALID_LV_4C, cores: '1', coreColors: ['Black'], armour: 'SWA' });
    assert.match(power.errors.armour, /single-core AC power cable cannot use magnetic steel armour/);
    const control = validateConfiguration({ ...VALID_LV_4C, family: 'Signal & Control', cores: '1', coreColors: ['Black'], armour: 'SWA' });
    assert.equal(control.errors.armour, undefined);
  });

  it('standard must fit the voltage class', () => {
    assert.equal(
      validateConfiguration({ ...VALID_MV, standard: 'IEC 60502-1' }).errors.standard,
      'IEC 60502-1 is for 1 kV to 3 kV. Medium voltage needs IEC 60502-2.'
    );
    assert.equal(
      validateConfiguration({ ...VALID_LV_4C, standard: 'IEC 60502-2' }).errors.standard,
      'IEC 60502-2 is for 6 kV to 30 kV. Low voltage needs IEC 60502-1.'
    );
  });

  it('not-applicable fields are fixed to their None value', () => {
    const noScreen = applySelection({ ...VALID_LV_4C, screenCSA: '16 mm²' }, 'screenType', 'None').selections;
    assert.equal(noScreen.screenCSA, 'None');
    assert.equal(fieldApplicability('screenCSA', noScreen), 'not_applicable');
    const noArmour = applySelection({ ...VALID_LV_4C, armourWaterTight: 'Yes' }, 'armour', 'None').selections;
    assert.equal(noArmour.armourWaterTight, 'No');
    const screened = applySelection(noScreen, 'screenType', 'Copper Wire').selections;
    assert.equal(screened.screenCSA, undefined);
    assert.equal(validateConfiguration(screened).errors.screenCSA, 'Choose the screen cross-section.');
  });

  it('sectionIncomplete_whenRequiredMissing', () => {
    const { conductorSize: _s, ...rest } = VALID_MV;
    const status = sectionStatus(rest);
    assert.deepEqual(status.find((s) => s.section === 'cd'), { section: 'cd', complete: false, hasError: true });
    assert.equal(status.find((s) => s.section === 'fv')?.complete, true);
    const colours = sectionStatus({ ...VALID_LV_4C, coreColors: ['Brown', '', 'Grey', 'Blue'] });
    assert.equal(colours.find((s) => s.section === 'ci')?.complete, false);
    assert.ok(sectionStatus(VALID_MV).every((s) => s.complete));
  });

  it('verdictNeverValid_whenIncomplete', () => {
    assert.equal(configuratorVerdict(validateConfiguration({}), 0), 'INCOMPLETE');
    assert.equal(configuratorVerdict(validateConfiguration({ ...VALID_MV, conductorSize: '' }), 3), 'INCOMPLETE');
    assert.equal(configuratorVerdict(validateConfiguration({ ...VALID_MV, insulation: 'PVC' }), 0), 'INVALID');
    assert.equal(configuratorVerdict(validateConfiguration(VALID_MV), 0), 'VALID_NEW_DESIGN');
    assert.equal(configuratorVerdict(validateConfiguration(VALID_MV), 2), 'EXISTING_MATCH');
  });

  it('describe_omitsUnselectedParts', () => {
    assert.equal(describeConfiguration(VALID_MV), 'Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2');
    assert.equal(describeConfiguration(VALID_LV_4C), 'Al / XLPE/SWA / PVC 0.6/1 kV 4X185 mm2 IEC 60502-1');
    const partial = describeConfiguration({ conductorMaterial: 'Copper (Cu)', insulation: 'XLPE' });
    assert.equal(partial, 'Cu / XLPE');
    assert.doesNotMatch(partial, /120|6\/10/);
    assert.equal(describeConfiguration({}), '');
  });

  it('summary lists every filled parameter and the core colours', () => {
    const lines = summarizeConfiguration(VALID_LV_4C);
    assert.deepEqual(lines[0], { no: 1, label: 'Cable Family', value: 'UGC Power Cable' });
    assert.deepEqual(lines.at(-1), { no: null, label: 'Core colours', value: '1: Brown, 2: Black, 3: Grey, 4: Blue' });
  });

  it('catalog filter follows legacy catalogFilters (no family, catalog wording)', () => {
    assert.deepEqual(catalogFilterOf(VALID_MV), {
      conductor: 'Copper',
      conductorSize: '120',
      cores: '1',
      voltage: '6/10 kV',
      insulation: 'XLPE',
      screen: 'CWS',
      armour: 'unarmoured',
      sheath: 'MDPE',
    });
    assert.equal(catalogFilterOf({ ...VALID_LV_4C, armour: 'DSTA' }).armour, undefined);
    assert.equal(toCatalogValue('family', 'Signal & Control'), 'CONTROL');
    assert.equal(toCatalogValue('voltage', '600/1000 V (0.6/1 kV)'), '0.6/1 kV');
    assert.equal(isCatalogSearchable(catalogFilterOf({ conductorMaterial: 'Copper (Cu)', cores: '3' })), false);
  });
});

describe('cable configurator — section ticks on an empty form', () => {
  it('an optional-only section is not ticked before anything is chosen', () => {
    const empty = sectionStatus({});
    assert.ok(empty.every((s) => !s.complete), JSON.stringify(empty));
    const started = sectionStatus({ armour: 'SWA' });
    assert.equal(started.find((s) => s.section === 'sa')?.complete, true);
    assert.equal(started.find((s) => s.section === 'sp')?.complete, false);
  });
});
