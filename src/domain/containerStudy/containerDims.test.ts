import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { allContainerDims, containerDims, isPlannable } from './containerDims';
import { seededSpecs } from './containerStudyFixtures';

const at = new Date('2026-12-22');

describe('R13-8A container sizes come from the verified specification', () => {
  it('the seeded values of the code: width 2350, payload 26000, length 5900 / 12000, height 2390 / 2700; all four are plannable', () => {
    const d = allContainerDims(seededSpecs().versions, at);
    assert.deepEqual(['20STD', '40STD', '40HQ', '40OT'].map((t) => [d[t as '20STD'].lengthMm, d[t as '20STD'].widthMm, d[t as '20STD'].heightMm, d[t as '20STD'].payloadKg]), [
      [5900, 2350, 2390, 26000],
      [12000, 2350, 2390, 26000],
      [12000, 2350, 2700, 26000],
      [12000, 2350, 2390, 26000],
    ]);
    assert.ok(Object.values(d).every(isPlannable), '40OT included');
  });
  it('a type with no verified version is not planned and says so; nothing is borrowed from another type', () => {
    const d = containerDims('40OT', seededSpecs({ '40OT': null }).versions['40OT'], at);
    assert.equal(isPlannable(d), false);
    assert.deepEqual(d.unplannable, ['40OT: no verified specification']);
    assert.equal(d.lengthMm, null, 'no 40 ft value is used');
  });
  it('a draft or retired version does not count', () => {
    for (const status of ['DRAFT', 'RETIRED'] as const) assert.equal(isPlannable(containerDims('40HQ', seededSpecs({ '40HQ': { status } }).versions['40HQ'], at)), false, status);
  });
  it('the highest verified version counts, and a value it lacks makes the type unplannable (named)', () => {
    const versions = [...seededSpecs().versions['40OT'], { ...seededSpecs().versions['40OT'][0], versionNo: 2, payloadKg: 25000, internalLengthMm: null }];
    const d = containerDims('40OT', versions, at);
    assert.equal(isPlannable(d), false);
    assert.deepEqual(d.unplannable, ['40OT: internal length is missing in its verified specification']);
    assert.equal(d.payloadKg, 25000);
  });
});
