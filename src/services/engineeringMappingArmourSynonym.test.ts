import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  INITIAL_ARMOURS,
  INITIAL_CABLE_FAMILIES,
  INITIAL_CABLE_STANDARDS,
  INITIAL_CONDUCTOR_MATERIALS,
  INITIAL_INSULATIONS,
  INITIAL_SCREEN_TYPES,
  INITIAL_SHEATHING_COLORS,
  INITIAL_SHEATHINGS,
  INITIAL_VOLTAGES,
} from '../data/cableParameterMasters';
import { withCableConstructionFill } from '../domain/cableConstructionFill';
import { isNoArmourSynonym, validateEngineeringParameters } from './engineeringMapping';

// The parameter masters and VOLTAGE↔FAMILY rules exactly as prisma/seed.ts writes them.
type MasterRow = { code: string; description?: string; name?: string; active?: boolean };
const masters: Array<[string, readonly MasterRow[]]> = [
  ['FAMILY', INITIAL_CABLE_FAMILIES],
  ['VOLTAGE', INITIAL_VOLTAGES],
  ['CONDUCTOR', INITIAL_CONDUCTOR_MATERIALS],
  ['INSULATION', INITIAL_INSULATIONS],
  ['SCREEN', INITIAL_SCREEN_TYPES],
  ['ARMOUR', INITIAL_ARMOURS],
  ['SHEATH', INITIAL_SHEATHINGS],
  ['CORE_COLOUR', INITIAL_SHEATHING_COLORS],
  ['STANDARD', INITIAL_CABLE_STANDARDS],
];
const parameters = masters.flatMap(([kind, rows]) =>
  rows.filter((r) => r.code).map((r) => ({ kind, code: r.code, name: r.description || r.name || r.code, status: r.active === false ? 'INACTIVE' : 'ACTIVE' }))
);
const compatibility = INITIAL_VOLTAGES.flatMap((v) =>
  (v.applicableFamilies || []).map((family) => ({ fromKind: 'VOLTAGE', fromCode: v.code, toKind: 'FAMILY', toCode: family, relation: 'ALLOWED' }))
);
const armourErrors = (armour: string) =>
  validateEngineeringParameters({ armour }, { parameters, compatibility }).errors.filter((e) => e.field === 'armour');

describe('ARMOUR: "Unarmoured" is the master code NONE', () => {
  it('accepts the spellings of no armour', () => {
    for (const value of ['Unarmoured', 'UNARMOURED', 'unarmored', 'Non-armoured', 'Non armored', 'No Armour', 'NONE', 'None']) {
      assert.deepEqual(armourErrors(value), [], value);
    }
  });

  it('still refuses an armour that is not in the master', () => {
    assert.equal(armourErrors('Lead Sheath Armour').length, 1);
    assert.equal(isNoArmourSynonym('ARMOURED'), false);
  });

  it('needs NONE to be active in the ARMOUR master', () => {
    const withoutNone = parameters.filter((p) => !(p.kind === 'ARMOUR' && p.code === 'NONE'));
    assert.equal(validateEngineeringParameters({ armour: 'Unarmoured' }, { parameters: withoutNone, compatibility }).valid, false);
  });

  it('a mapping draft over a cable filled from its description validates (increment10 Test 3 cable)', () => {
    const cable = withCableConstructionFill({ description: 'Cu / XLPE / LSHF 0.6/1 kV 1X16 mm2 Increment 10 Test Cable', conductor: 'Copper', cores: '1C' });
    assert.equal(cable.armour, 'Unarmoured', 'the stored value stays Unarmoured');
    const result = validateEngineeringParameters(
      { family: 'LV', voltage: '600/1000V', conductor: 'Copper', insulation: 'XLPE', screen: cable.screen, armour: cable.armour, sheath: cable.sheath, standard: 'IEC 60502-1' },
      { parameters, compatibility }
    );
    assert.deepEqual(result.errors, []);
  });
});
