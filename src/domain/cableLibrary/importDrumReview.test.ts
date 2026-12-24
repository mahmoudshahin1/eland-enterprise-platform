import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DrumMasterRecord } from '../../types';
import { compareImportDrum, drumChangeOf, drumLengthWarnings, drumRowBlockers, pairCableDrums } from './importDrumReview';

const values = (over: Record<string, string> = {}) => ({ 'Drum Code': 'D-1', Flange: '1000', Barrel: '500', 'Inner Width': '600', 'Outer Width': '700', Capacity: '2000', ...over });
const drum = (over: Partial<DrumMasterRecord> = {}) =>
  ({ id: 'x', drumCode: 'D-1', description: 'Old drum', flange: 1000, barrel: 500, innerWidth: 600, outerWidth: 700, capacity: 2000, maxWeight: 2000, clearanceMm: 50, emptyDrumNetWeightKg: 80, status: 'ACTIVE', ...over }) as DrumMasterRecord;
const field = (fields: ReturnType<typeof compareImportDrum>['fields'], label: string) => fields.find((f) => f.label === label)!;

describe('one drum as the approver reads it', () => {
  it('a new drum: what the file gives is New; what the system fills in is said to be filled, an empty weight stays not given', () => {
    const { fields } = compareImportDrum(values(), null);
    assert.equal(fields.length, 13, 'every column');
    assert.equal(field(fields, 'Flange').state, 'NEW');
    assert.deepEqual([field(fields, 'Clearance Mm').state, field(fields, 'Clearance Mm').filled], ['FILLED', '50']);
    assert.deepEqual([field(fields, 'Max Load Kg').state, field(fields, 'Max Load Kg').filled], ['FILLED', '2000']);
    assert.equal(field(fields, 'Description').state, 'FILLED');
    assert.match(field(fields, 'Description').filled!, /F1000 x B500/);
    assert.deepEqual([field(fields, 'Empty Drum Net Weight Kg').state, field(fields, 'Empty Drum Net Weight Kg').filled], ['NOT_GIVEN', null]);
    assert.equal(field(fields, 'Lagged Outer Width Mm').state, 'NOT_GIVEN');
  });

  it('a changed drum: Changed, Same and Not given; an empty cell keeps the stored value', () => {
    const { fields, classified } = compareImportDrum(values({ Flange: '1100', 'Empty Drum Net Weight Kg': '' }), drum());
    assert.deepEqual([field(fields, 'Flange').state, field(fields, 'Flange').current], ['CHANGED', '1000']);
    assert.equal(field(fields, 'Barrel').state, 'SAME');
    assert.deepEqual([field(fields, 'Empty Drum Net Weight Kg').state, field(fields, 'Empty Drum Net Weight Kg').current, field(fields, 'Empty Drum Net Weight Kg').filled], ['NOT_GIVEN', '80', null]);
    assert.equal(field(fields, 'Description').state, 'NOT_GIVEN');
    assert.equal(classified.uploaded!.emptyDrumNetWeightKg, 80);
    assert.deepEqual(drumChangeOf(fields), { Flange: { from: '1000', to: '1100' } });
  });

  it('a max load that follows the capacity is shown as filled in by the system', () => {
    const { fields } = compareImportDrum(values({ Capacity: '2500' }), drum());
    assert.deepEqual([field(fields, 'Max Load Kg').state, field(fields, 'Max Load Kg').filled], ['FILLED', '2500']);
    assert.equal(field(compareImportDrum(values({ Capacity: '2500' }), drum({ maxWeight: 1800 })).fields, 'Max Load Kg').state, 'NOT_GIVEN');
  });

  it('blocks a drum that entered or left the Drum Master since the upload, and one the rules now refuse', () => {
    assert.match(drumRowBlockers({ drumCode: 'D-1', existingDrum: false, values: values() }, drum())[0], /entered the Drum Master after/);
    assert.match(drumRowBlockers({ drumCode: 'D-1', existingDrum: true, values: values() }, null)[0], /no longer in the Drum Master/);
    assert.match(drumRowBlockers({ drumCode: 'D-1', existingDrum: true, values: values({ Barrel: '900', Flange: '' }) }, drum({ flange: 800 }))[0], /Barrel is greater than or equal to Flange/);
    assert.deepEqual(drumRowBlockers({ drumCode: 'D-1', existingDrum: true, values: values() }, drum()), []);
  });
});

describe('a cable\'s drum list', () => {
  it('pairs on drum and length: Added, Same, Changed (the default) and Removed', () => {
    const lines = pairCableDrums(
      [{ drumCode: 'd-1', lengthM: 500, isDefault: false }, { drumCode: 'D-2', lengthM: 1000, isDefault: true }],
      [{ drumCode: 'D-1', lengthM: 500, isDefault: true }, { drumCode: 'D-1', lengthM: 250, isDefault: false }]
    );
    assert.deepEqual(lines.map((l) => [l.drumCode, l.lengthM, l.state]), [['d-1', 500, 'CHANGED'], ['D-2', 1000, 'ADDED'], ['D-1', 250, 'REMOVED']]);
    assert.equal(pairCableDrums([{ drumCode: 'D-1', lengthM: 500, isDefault: true }], [{ drumCode: 'D-1', lengthM: 500, isDefault: true }])[0].state, 'SAME');
  });

  it('warns, in the capacity rule\'s words, of a length the drum cannot hold; says when it could not check', () => {
    const cable = { diameterMm: 24, weightKgKm: 1200 };
    assert.deepEqual(drumLengthWarnings(drum(), cable, 100), []);
    assert.match(drumLengthWarnings(drum(), cable, 100000)[0], /Maximum usable length is \d+ m, while the required maximum length is 100000 m\./);
    assert.match(drumLengthWarnings(drum(), { diameterMm: null, weightKgKm: 1200 }, 100)[0], /not checked: the cable has no outer diameter or weight/);
    assert.match(drumLengthWarnings(drum({ status: 'INACTIVE' }), cable, 100)[0], /inactive/);
  });
});
