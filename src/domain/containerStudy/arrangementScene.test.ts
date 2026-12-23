import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSceneContainer, dragCentre, insideFloor, NUDGE_MM } from './arrangementScene';
import { drumUnit, palletUnit } from './containerStudyFixtures';
import type { Arrangement } from './containerStudyTypes';

const D1 = drumUnit('D1', 'EWD1000', 1000, 800, 500);
const S1 = drumUnit('S1', 'EWD800', 800, 700, 300);
const P1 = palletUnit('P1', 200);
const arr: Arrangement = {
  stuffing: 'Rolling',
  containers: [{ typeCode: '20STD', units: [{ unitId: 'D1', layer: 1, xMm: 500, yMm: 400 }, { unitId: 'S1', layer: 2, onUnitId: 'D1' }, { unitId: 'P1', layer: 1, xMm: 2000, yMm: 700, rotated: true }] }],
};
const floor = { length: 5900, width: 2350, payloadKg: 26000 };

describe('R13-8B what the 3D scene draws for an arrangement', () => {
  it('drums become the engine\'s placed drums (a drum on layer 2 stands over the one under it); pallets become boxes, turned when rotated', () => {
    const s = buildSceneContainer(arr, 0, [D1, S1, P1], floor)!;
    assert.deepEqual(s.container.placedDrums.map((d) => [d.drumId, d.xMm, d.yMm, d.isSecondLayer === true]), [['D1', 500, 400, false], ['S1', 500, 400, true]]);
    assert.deepEqual(s.pallets.map((p) => [p.unitId, p.alongMm, p.acrossMm]), [['P1', 800, 1200]]);
    assert.deepEqual([s.container.usableLengthMm, s.container.internalWidthMm, s.container.typeCodeKey, s.container.containerType], [5900, 2350, '20STD', '20 STD']);
    assert.equal(s.container.totalGrossWeightKg, 1000, '500 + 300 + 200');
    assert.equal(s.container.usedLengthMm, 2400, 'the pallet ends at 2000 + 400');
    assert.deepEqual(s.notDrawn, []);
  });
  it('a unit with no position is not drawn and is listed; an unknown container gives nothing', () => {
    const bare: Arrangement = { stuffing: 'Rolling', containers: [{ typeCode: '20STD', units: [{ unitId: 'D1', layer: 1 }] }] };
    assert.deepEqual(buildSceneContainer(bare, 0, [D1], floor)!.notDrawn, ['Drum EWD1000']);
    assert.equal(buildSceneContainer(arr, 3, [D1, S1, P1], floor), null);
  });
  it('a pointer on the floor becomes a snapped centre less where the unit was grabbed; it is not pushed inside the walls', () => {
    assert.deepEqual(dragCentre({ xMm: 1234, yMm: 987 }, { xMm: 30, yMm: -20 }), { xMm: 1200, yMm: 1010 });
    assert.deepEqual(dragCentre({ xMm: -300, yMm: 5000 }, { xMm: 0, yMm: 0 }), { xMm: -300, yMm: 5000 }, 'outside stays outside: the drop is refused, not corrected');
    assert.equal(NUDGE_MM, 50);
  });
  it('inside the floor: touching the walls is inside, a millimetre over is the rounding slack, more is outside', () => {
    const fp = { alongMm: 1000, acrossMm: 800 };
    assert.equal(insideFloor({ length: 5900, width: 2350 }, { xMm: 500, yMm: 400 }, fp), true);
    assert.equal(insideFloor({ length: 5900, width: 2350 }, { xMm: 499, yMm: 400 }, fp), true);
    assert.equal(insideFloor({ length: 5900, width: 2350 }, { xMm: 490, yMm: 400 }, fp), false);
    assert.equal(insideFloor({ length: 5900, width: 2350 }, { xMm: 500, yMm: 2000 }, fp), false);
  });
});
