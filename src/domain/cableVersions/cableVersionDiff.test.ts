import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CABLE_VERSION_FIELDS, cableVersionLabel, describeDifference, diffCableSnapshots, normalisedSnapshotValue, readCableSnapshot } from './cableVersionDiff';

describe('R13-10A cable version comparison (pure)', () => {
  const v1 = { description: '4x240 Cu XLPE', weight: '9000.000000000000000000000000000000', diameter: 50, sheath: 'PVC', screen: null };

  it('a changed weight is the one difference, with the database\'s trailing zeros ignored', () => {
    const v2 = { ...v1, weight: 9500 };
    const diff = diffCableSnapshots(v1, v2);
    assert.deepEqual(diff.map((d) => [d.key, d.from, d.to]), [['weight', 9000, 9500]]);
    assert.equal(describeDifference(diff[0]), 'Weight (kg/km): 9000 to 9500');
  });

  it('the same weight written with other decimals is no difference; blank and none are the same', () => {
    assert.deepEqual(diffCableSnapshots(v1, { ...v1, weight: 9000, screen: '  ' }), []);
    assert.equal(normalisedSnapshotValue('   '), null);
    assert.equal(normalisedSnapshotValue(undefined), null);
    assert.equal(normalisedSnapshotValue('12.50', true), 12.5);
  });

  it('every field of the list is compared, in screen order, and an unknown key in a snapshot is ignored', () => {
    const all = Object.fromEntries(CABLE_VERSION_FIELDS.map((f) => [f.key, f.numeric ? 1 : 'a']));
    const changed = Object.fromEntries(CABLE_VERSION_FIELDS.map((f) => [f.key, f.numeric ? 2 : 'b']));
    const diff = diffCableSnapshots({ ...all, extra: 'x' }, { ...changed, extra: 'y' });
    assert.deepEqual(diff.map((d) => d.key), CABLE_VERSION_FIELDS.map((f) => f.key));
    assert.equal(Object.keys(readCableSnapshot({ ...all, extra: 'x' })).length, CABLE_VERSION_FIELDS.length);
  });

  it('a missing version compares as none', () => {
    assert.equal(diffCableSnapshots({}, { weight: 5 }).length, 1);
    assert.equal(cableVersionLabel(3), 'Version 3');
  });

  it('the list of fields is the one the database keeps (the snapshot function of the migration names every key and no other)', () => {
    const sql = fs.readFileSync(path.join(process.cwd(), 'prisma/migrations/20261225100000_r13_cable_versions/migration.sql'), 'utf8');
    const fn = sql.slice(sql.indexOf('CREATE FUNCTION r13_cable_snapshot'), sql.indexOf('CREATE FUNCTION r13_cable_version_on_insert'));
    const keys = [...fn.matchAll(/'([A-Za-z0-9]+)', c\./g)].map((m) => m[1]);
    assert.deepEqual([...keys].sort(), CABLE_VERSION_FIELDS.map((f) => f.key).sort());
  });
});
