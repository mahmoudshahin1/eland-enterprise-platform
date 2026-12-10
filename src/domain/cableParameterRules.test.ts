import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeCableConstruction,
  shortVoltageOf,
  standardCodeOf,
  validateCableParameters,
  REQUIRED_CABLE_PARAMETERS,
  type CableParameterSelections,
} from './cableParameterRules';

/** Same new MV design the legacy CostSheet tests (v430.js) use. */
const MV: CableParameterSelections = {
  family: 'UGC Power Cable',
  voltageClass: 'MV',
  voltage: '6/10 kV',
  standard: 'IEC 60502-2',
  conductorMaterial: 'Copper (Cu)',
  conductorClass: 'Class 2 — Stranded',
  conductorShape: 'Compacted Round (rm)',
  conductorSize: '120',
  cores: '1',
  insulation: 'XLPE',
  outerSemiConductor: 'Extruded Bonded Semi-Conductor',
  screenType: 'Copper Wire',
  screenCSA: '16 mm²',
  armour: 'None',
  sheathing: 'MDPE',
};

describe('cableParameterRules — legacy parity (cablecfg.js validate/describe)', () => {
  it('accepts the valid MV design and describes it exactly like the legacy configurator', () => {
    const v = validateCableParameters(MV);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.equal(describeCableConstruction(MV), 'Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2');
  });

  it('has exactly 10 required parameters (empty selection → 10 errors)', () => {
    assert.equal(REQUIRED_CABLE_PARAMETERS.length, 10);
    const v = validateCableParameters({});
    assert.equal(Object.keys(v.errors).length, 10, Object.keys(v.errors).join(','));
  });

  it('refuses PVC and LSHF insulation on MV and above', () => {
    assert.match(validateCableParameters({ ...MV, insulation: 'PVC' }).errors.insulation, /not approved/);
    assert.match(validateCableParameters({ ...MV, insulation: 'LSHF' }).errors.insulation, /XLPE or EPR/);
    assert.equal(validateCableParameters({ ...MV, insulation: 'EPR' }).errors.insulation, undefined);
  });

  it('MV needs a metallic screen and an outer semi-conductor', () => {
    assert.ok(validateCableParameters({ ...MV, screenType: 'None', screenCSA: 'None' }).errors.screenType);
    assert.ok(validateCableParameters({ ...MV, outerSemiConductor: 'Not Applicable (LV)' }).errors.outerSemiConductor);
  });

  it('refuses magnetic steel armour on a single-core AC cable but allows AWA / ATA and Signal & Control', () => {
    assert.match(validateCableParameters({ ...MV, armour: 'SWA' }).errors.armour, /magnetic/);
    assert.match(validateCableParameters({ ...MV, armour: 'GSWB (Galvanised Steel Wire Braid)' }).errors.armour, /magnetic/);
    assert.equal(validateCableParameters({ ...MV, armour: 'AWA' }).errors.armour, undefined);
    assert.equal(validateCableParameters({ ...MV, armour: 'ATA' }).errors.armour, undefined);
    assert.equal(validateCableParameters({ ...MV, armour: 'SWA', family: 'Signal & Control' }).errors.armour, undefined);
    assert.equal(validateCableParameters({ ...MV, armour: 'SWA', cores: '3' }).errors.armour, undefined);
  });

  it('Class 1 solid is refused above 35 mm²', () => {
    assert.ok(validateCableParameters({ ...MV, conductorClass: 'Class 1 — Solid' }).errors.conductorClass);
    assert.equal(
      validateCableParameters({ ...MV, conductorClass: 'Class 1 — Solid', conductorSize: '35' }).errors.conductorClass,
      undefined
    );
  });

  it('pairs standards with voltage class (also with Eland descriptive standard labels)', () => {
    assert.ok(validateCableParameters({ ...MV, standard: 'IEC 60502-1' }).errors.standard);
    assert.ok(validateCableParameters({ ...MV, standard: 'IEC 60502-1 (0.6/1 kV to 1.8/3 kV)' }).errors.standard);
    assert.ok(
      validateCableParameters({ ...MV, voltageClass: 'LV', voltage: '600/1000 V (0.6/1 kV)', standard: 'IEC 60502-2 (6 kV to 30 kV)', outerSemiConductor: 'Not Applicable (LV)', screenType: 'None', screenCSA: 'None' }).errors.standard
    );
    assert.ok(validateCableParameters({ ...MV, voltageClass: 'HV', voltage: '64/110 kV', standard: 'BS 5467' }).errors.standard);
    const hv62067 = validateCableParameters({ ...MV, voltageClass: 'HV', voltage: '64/110 kV', standard: 'IEC 62067' });
    assert.equal(hv62067.errors.standard, undefined);
    assert.match(hv62067.warnings.standard, /150 kV/);
  });

  it('screen cross-section must agree with the screen type', () => {
    assert.ok(validateCableParameters({ ...MV, screenType: 'None', screenCSA: '16 mm²', voltageClass: 'LV', voltage: '600/1000 V (0.6/1 kV)', standard: 'IEC 60502-1', insulation: 'PVC', outerSemiConductor: 'Not Applicable (LV)' }).errors.screenCSA);
    assert.ok(validateCableParameters({ ...MV, screenCSA: 'None' }).errors.screenCSA);
    assert.equal(validateCableParameters({ ...MV, screenType: 'Lead Sheath', screenCSA: 'None' }).errors.screenCSA, undefined);
  });

  it('armour water tightness needs armour', () => {
    assert.ok(validateCableParameters({ ...MV, armour: 'None', armourWaterTight: 'Yes' }).errors.armourWaterTight);
    assert.equal(validateCableParameters({ ...MV, armour: 'AWA', armourWaterTight: 'Yes' }).errors.armourWaterTight, undefined);
  });

  it('LV with a semi-conductor is only a warning', () => {
    const lv = validateCableParameters({
      ...MV,
      voltageClass: 'LV',
      voltage: '600/1000 V (0.6/1 kV)',
      standard: 'IEC 60502-1',
      conductorSize: '50',
      insulation: 'XLPE',
      sheathing: 'PVC',
      screenType: 'None',
      screenCSA: 'None',
    });
    assert.equal(lv.ok, true, JSON.stringify(lv.errors));
    assert.ok(lv.warnings.outerSemiConductor);
  });

  it('per-core colours are only required when asked for', () => {
    assert.equal(validateCableParameters({ ...MV, cores: '3', armour: 'SWA' }).errors['coreColors.2'], undefined);
    const strict = validateCableParameters({ ...MV, cores: '3', armour: 'SWA', coreColors: ['Brown', ''] }, { requireCoreColors: true });
    assert.ok(strict.errors['coreColors.2'] && strict.errors['coreColors.3']);
    assert.equal(strict.errors['coreColors.1'], undefined);
  });

  it('normalises voltage and standard labels', () => {
    assert.equal(shortVoltageOf('600/1000 V (0.6/1 kV)'), '0.6/1');
    assert.equal(shortVoltageOf('6/10 kV (6.35/11 kV)'), '6/10');
    assert.equal(shortVoltageOf('300/500 V'), '0.3/0.5');
    assert.equal(shortVoltageOf('3.6/6 kV'), '3.6/6');
    assert.equal(shortVoltageOf(''), '');
    assert.equal(standardCodeOf('IEC 60502-2 (6 kV to 30 kV)'), 'IEC 60502-2');
    assert.equal(standardCodeOf('Saudi Aramco 15-SAMSS-502'), 'Saudi Aramco 15-SAMSS-502');
  });

  it('describes armour with its own token and tape screens as CTS (not collapsed to another armour)', () => {
    assert.equal(
      describeCableConstruction({ ...MV, cores: '3', screenType: 'Copper Tape', screenCSA: '25 mm²', armour: 'GSWB (Galvanised Steel Wire Braid)', conductorMaterial: 'AL' }),
      'Al / XLPE/CTS/GSWB / MDPE 6/10 kV 3X120/25 mm2 IEC 60502-2'
    );
    assert.equal(
      describeCableConstruction({ ...MV, screenType: 'Aluminium Tape', armour: 'ATA' }),
      'Cu / XLPE/Aluminium Tape/ATA / MDPE 6/10 kV 1X120/16 mm2 IEC 60502-2'
    );
  });
});

describe('cableParameterRules — Eland wording fixes', () => {
  it('reads the size number from "120 mm²" so the Class 1 > 35 mm² check runs', () => {
    const result = validateCableParameters({ ...MV, conductorClass: 'Class 1 — Solid', conductorSize: '120 mm²' });
    assert.match(result.errors.conductorClass, /selected 120 mm²/);
  });

  it('treats the Eland CONTROL family code as Signal & Control (single-core SWA allowed)', () => {
    const control = validateCableParameters({ ...MV, family: 'CONTROL', voltageClass: 'LV', voltage: '600/1000 V (0.6/1 kV)', standard: 'IEC 60502-1', outerSemiConductor: '', screenType: 'None', screenCSA: '', armour: 'SWA' });
    assert.equal(control.errors.armour, undefined);
    const power = validateCableParameters({ ...MV, family: 'UGC', voltageClass: 'LV', voltage: '600/1000 V (0.6/1 kV)', standard: 'IEC 60502-1', outerSemiConductor: '', screenType: 'None', screenCSA: '', armour: 'SWA' });
    assert.match(power.errors.armour, /eddy-current/);
  });
});
