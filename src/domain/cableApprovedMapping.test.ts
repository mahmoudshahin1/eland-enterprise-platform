import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { overlayApprovedMapping, type EngineeringAttributes } from './cableApprovedMapping';

const master: EngineeringAttributes = {
  family: 'NYY',
  voltage: '0.6/1 kV',
  conductor: 'Cu',
  conductorSize: '4x16',
  cores: '4',
  insulation: 'PVC',
  screen: null,
  armour: 'SWA',
  sheath: 'PVC',
  sheathColour: 'Black',
  coreColour: 'Standard',
};

describe('overlayApprovedMapping', () => {
  it('keeps the cable master values when there is no approved mapping', () => {
    assert.deepEqual(overlayApprovedMapping(master, null), master);
  });

  it('keeps master values for attributes the approved mapping leaves null', () => {
    const result = overlayApprovedMapping(master, {
      family: null,
      voltage: null,
      conductor: 'Al',
      conductorSize: null,
    });
    assert.equal(result.family, 'NYY');
    assert.equal(result.voltage, '0.6/1 kV');
    assert.equal(result.conductorSize, '4x16');
    assert.equal(result.conductor, 'Al');
  });

  it('lets non-null approved values override the master row', () => {
    const result = overlayApprovedMapping(master, { family: 'N2XY', armour: 'STA' });
    assert.equal(result.family, 'N2XY');
    assert.equal(result.armour, 'STA');
    assert.equal(result.insulation, 'PVC');
  });

  it('never produces undefined', () => {
    const result = overlayApprovedMapping(master, {});
    for (const value of Object.values(result)) assert.notEqual(value, undefined);
    assert.equal(result.screen, null);
  });
});
