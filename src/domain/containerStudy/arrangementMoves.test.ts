import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildStudyPlans } from './containerPlanBuilder';
import { evaluateArrangement } from './containerPlanEvaluation';
import { drumUnit, fullSpecs, palletUnit, seededSpecs } from './containerStudyFixtures';
import { allContainerDims } from './containerDims';
import { geometryViolations, layoutFromSummary, layoutState, rectOf } from './arrangementGeometry';
import { addContainer, checkArrangementMove, floorBoxesFor, isManualLayout, moveOnFloor, moveToContainer, rotateUnit, stackOnto, stackTargetsOf, withLayout, withoutEmptyContainers } from './arrangementMoves';
import type { Arrangement, LoadUnit } from './containerStudyTypes';

const NOW = new Date('2026-12-22T10:00:00Z');
const specs = seededSpecs();
const dims = allContainerDims(specs.versions, NOW);
const floors = { '20STD': dims['20STD'], '40STD': dims['40STD'], '40HQ': dims['40HQ'], '40OT': dims['40OT'] };

// Three drums of 1000 x 800 mm (500 kg each), one smaller drum 800 x 700 (300 kg) and one pallet 1200 x 800 (200 kg).
const D1 = drumUnit('D1', 'EWD1000', 1000, 800, 500);
const D2 = drumUnit('D2', 'EWD1000', 1000, 800, 500);
const D3 = drumUnit('D3', 'EWD1000', 1000, 800, 500);
const S1 = drumUnit('S1', 'EWD800', 800, 700, 300);
const P1 = palletUnit('P1', 200);
const units: LoadUnit[] = [D1, D2, D3, S1, P1];

/** One 20STD (5900 x 2350) laid out by hand: D1 and D2 side by side at the front, D3 behind D1, S1 and P1 further back. */
const hand = (): Arrangement => ({
  stuffing: 'Rolling',
  containers: [
    {
      typeCode: '20STD',
      units: [
        { unitId: 'D1', layer: 1, xMm: 500, yMm: 400 },
        { unitId: 'D2', layer: 1, xMm: 500, yMm: 1300 },
        { unitId: 'D3', layer: 1, xMm: 1600, yMm: 400 },
        { unitId: 'S1', layer: 1, xMm: 1500, yMm: 1300 },
        { unitId: 'P1', layer: 1, xMm: 3000, yMm: 700 },
      ],
    },
    { typeCode: '40HQ', units: [] },
  ],
});
const boxes = (a: Arrangement) => floorBoxesFor(a, floors);
const ev = (a: Arrangement, u: readonly LoadUnit[] = units, s = specs) => evaluateArrangement(a, u, s, { at: NOW, stackingConfirmed: true });

describe('R13-8B walls and floor space (geometry)', () => {
  it('a layout inside the container with no shared floor space has no violation', () => {
    const a = hand();
    const floor = a.containers[0].units.map((au) => ({ au, unit: units.find((u) => u.id === au.unitId) as LoadUnit }));
    assert.deepEqual(geometryViolations('C1', { length: 5900, width: 2350 }, floor), []);
  });
  it('a drum that goes through a wall is named with the wall', () => {
    const a = hand();
    a.containers[0].units[0] = { unitId: 'D1', layer: 1, xMm: 300, yMm: 400 };
    const floor = a.containers[0].units.map((au) => ({ au, unit: units.find((u) => u.id === au.unitId) as LoadUnit }));
    assert.match(geometryViolations('C1', { length: 5900, width: 2350 }, floor).join(' '), /drum EWD1000 goes through the front wall/);
  });
  it('touching a wall or a neighbour is allowed; one millimetre inside a neighbour is the rounding slack; two is not', () => {
    const a = hand();
    a.containers[0].units[0] = { unitId: 'D1', layer: 1, xMm: 500, yMm: 400 }; // touches the front wall (x0 = 0) and the port wall (y0 = 0)
    a.containers[0].units[1] = { unitId: 'D2', layer: 1, xMm: 500, yMm: 1200 }; // D1 ends at y = 800; D2 starts at y = 800: touching
    const floor = () => a.containers[0].units.map((au) => ({ au, unit: units.find((u) => u.id === au.unitId) as LoadUnit }));
    assert.deepEqual(geometryViolations('C1', { length: 5900, width: 2350 }, floor()), []);
    a.containers[0].units[1] = { unitId: 'D2', layer: 1, xMm: 500, yMm: 1198 };
    assert.match(geometryViolations('C1', { length: 5900, width: 2350 }, floor()).join(' '), /same floor space/);
  });
  it('a pallet turned 90 degrees swaps its footprint', () => {
    const turned = rectOf({ unitId: 'P1', layer: 1, xMm: 3000, yMm: 700, rotated: true }, P1)!;
    assert.deepEqual([turned.x1 - turned.x0, turned.y1 - turned.y0], [800, 1200]);
    const flat = rectOf({ unitId: 'P1', layer: 1, xMm: 3000, yMm: 700 }, P1)!;
    assert.deepEqual([flat.x1 - flat.x0, flat.y1 - flat.y0], [1200, 800]);
  });
  it('a drum is never turned, even if the flag is set (the footprint of a drum stays flange along, width across)', () => {
    const r = rectOf({ unitId: 'D1', layer: 1, xMm: 500, yMm: 400, rotated: true }, D1)!;
    assert.deepEqual([r.x1 - r.x0, r.y1 - r.y0], [1000, 800]);
  });
  it('the layout state: none, full, or partial (a container must be all one or the other)', () => {
    const a = hand();
    assert.equal(layoutState(a.containers[0]), 'FULL');
    delete a.containers[0].units[2].xMm;
    assert.equal(layoutState(a.containers[0]), 'PARTIAL');
    for (const u of a.containers[0].units) { delete u.xMm; delete u.yMm; }
    assert.equal(layoutState(a.containers[0]), 'NONE');
  });
});

describe('R13-8B the plan evaluation reads a layout placed by hand', () => {
  const oneContainer = (): Arrangement => ({ stuffing: 'Rolling', containers: [hand().containers[0]] });
  it('a valid hand layout is not INVALID; its length load comes from where the last unit ends', () => {
    const e = ev(oneContainer());
    assert.notEqual(e.state, 'INVALID', e.violations.join(' | '));
    assert.equal(e.containers[0].lengthLoadPct, Math.round(((3000 + 600) / 5900) * 100));
  });
  it('a unit through a wall or on shared floor space makes the plan INVALID, naming it; an empty container does too; a half-placed container too', () => {
    const wall = oneContainer();
    wall.containers[0].units[4] = { unitId: 'P1', layer: 1, xMm: 5700, yMm: 700 };
    assert.match(ev(wall).violations.join(' '), /pallet PWD02 goes through the door end wall/);
    const shared = oneContainer();
    shared.containers[0].units[2] = { unitId: 'D3', layer: 1, xMm: 700, yMm: 400 };
    assert.match(ev(shared).violations.join(' '), /same floor space/);
    assert.match(ev(hand()).violations.join(' '), /Container 2 \(40HQ\) is empty: remove it\./);
    const partial = oneContainer();
    delete partial.containers[0].units[0].xMm;
    assert.match(ev(partial).violations.join(' '), /give every drum and pallet on the floor a position, or none/);
  });
  it('without positions the packing rule decides, as before (no new violation for the plans the system proposes)', () => {
    const planned = buildStudyPlans([D1, D2, D3, S1], fullSpecs(), 'Rolling', NOW);
    for (const p of planned.plans) assert.notEqual(p.evaluation.state, 'INVALID');
  });
  it('the calculated plan, given the positions the engine put its units at, is a valid layout and gives the same verdict as before', () => {
    const planned = buildStudyPlans([D1, D2, D3, S1, P1], specs, 'Rolling', NOW);
    assert.ok(planned.plans.length > 0);
    for (const p of planned.plans) {
      const laid = withLayout(p.arrangement, layoutFromSummary(p.summary));
      assert.ok(isManualLayout(laid));
      const after = evaluateArrangement(laid, units, specs, { at: NOW, stackingConfirmed: true });
      const before = evaluateArrangement(p.arrangement, units, specs, { at: NOW, stackingConfirmed: true });
      assert.deepEqual(after.violations, before.violations, `${p.key}: positions from the engine are a valid layout`);
      assert.equal(after.state, before.state);
    }
  });
});

describe('R13-8B moves: each is allowed or refused with its reason', () => {
  it('a drum moved to a free spot of the same container is accepted', () => {
    const r = moveOnFloor(hand(), units, boxes(hand()), 'D3', { containerIndex: 0, xMm: 2600, yMm: 1700 });
    assert.ok(r.ok);
    if (r.ok) assert.deepEqual(r.arrangement.containers[0].units.find((u) => u.unitId === 'D3'), { unitId: 'D3', layer: 1, xMm: 2600, yMm: 1700 });
  });
  it('a drag into a wall is refused with the wall named, and the arrangement given back is unchanged', () => {
    const a = hand();
    const r = moveOnFloor(a, units, boxes(a), 'D3', { containerIndex: 0, xMm: 100, yMm: 400 });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /drum EWD1000 goes through the front wall/);
    assert.deepEqual(a, hand(), 'a refused move changes nothing');
  });
  it('a drag onto another drum (the same floor space) is refused with that reason', () => {
    const a = hand();
    const r = moveOnFloor(a, units, boxes(a), 'D3', { containerIndex: 0, xMm: 520, yMm: 1300 });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /same floor space/);
  });
  it('a unit moved to another container goes to its first free spot; a full container refuses', () => {
    const a = hand();
    const r = moveToContainer(a, units, boxes(a), 'D1', 1);
    assert.ok(r.ok);
    if (r.ok) {
      const moved = r.arrangement.containers[1].units[0];
      assert.deepEqual([moved.unitId, moved.layer, moved.xMm, moved.yMm], ['D1', 1, 500, 400], 'at the front corner of the empty container');
      assert.equal(r.arrangement.containers[0].units.some((u) => u.unitId === 'D1'), false);
    }
    // A container that has no floor left: a tiny box.
    const tiny = moveToContainer(a, units, [{ length: 5900, width: 2350 }, { length: 900, width: 700 }], 'D1', 1);
    assert.equal(tiny.ok, false);
    if (!tiny.ok) assert.match(tiny.reason, /no free floor space/);
  });
  it('a drum goes on a drum (second layer); the drum on top leaves the floor', () => {
    const r = stackOnto(hand(), units, 'S1', 'D1');
    assert.ok(r.ok);
    if (r.ok) {
      assert.deepEqual(r.arrangement.containers[0].units.find((u) => u.unitId === 'S1'), { unitId: 'S1', layer: 2, onUnitId: 'D1' });
    }
  });
  it('stacking refusals: a pallet on top, on a pallet, on itself, on a drum that already carries one, three high', () => {
    const a = hand();
    const first = stackOnto(a, units, 'S1', 'D1');
    assert.ok(first.ok);
    const stacked = first.ok ? first.arrangement : a;
    const why = (r: ReturnType<typeof stackOnto>) => (r.ok ? 'ok' : r.reason);
    assert.match(why(stackOnto(a, units, 'P1', 'D1')), /pallets are not stacked/);
    assert.match(why(stackOnto(a, units, 'D1', 'P1')), /only a drum goes on a drum/);
    assert.match(why(stackOnto(a, units, 'D1', 'D1')), /cannot stand on itself/);
    assert.match(why(stackOnto(stacked, units, 'D2', 'D1')), /already carries a drum: two layers at most/);
    assert.match(why(stackOnto(stacked, units, 'D2', 'S1')), /already on a second layer: two layers at most/);
    assert.match(why(stackOnto(stacked, units, 'D1', 'D2')), /carries a drum: two layers at most/);
  });
  it('moving a drum that carries another moves the pair; lifting the top drum to the floor needs a free spot', () => {
    const stacked = (stackOnto(hand(), units, 'S1', 'D1') as { ok: true; arrangement: Arrangement }).arrangement;
    const pair = moveOnFloor(stacked, units, boxes(stacked), 'D1', { containerIndex: 0, xMm: 2500, yMm: 1700 });
    assert.ok(pair.ok);
    if (pair.ok) {
      assert.deepEqual(pair.arrangement.containers[0].units.find((u) => u.unitId === 'S1'), { unitId: 'S1', layer: 2, onUnitId: 'D1' });
      assert.deepEqual(pair.arrangement.containers[0].units.find((u) => u.unitId === 'D1'), { unitId: 'D1', layer: 1, xMm: 2500, yMm: 1700 });
    }
    const down = moveOnFloor(stacked, units, boxes(stacked), 'S1', { containerIndex: 0, xMm: 2500, yMm: 1700 });
    assert.ok(down.ok);
    if (down.ok) assert.deepEqual(down.arrangement.containers[0].units.find((u) => u.unitId === 'S1'), { unitId: 'S1', layer: 1, xMm: 2500, yMm: 1700 });
    const onto = moveOnFloor(stacked, units, boxes(stacked), 'S1', { containerIndex: 0, xMm: 500, yMm: 400 });
    assert.equal(onto.ok, false, 'back on the floor space of D1: refused');
  });
  it('a pallet turns 90 degrees where there is room; a turn into a wall is refused; a drum is never turned', () => {
    const a = hand();
    const r = rotateUnit(a, units, boxes(a), 'P1');
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.arrangement.containers[0].units.find((u) => u.unitId === 'P1')?.rotated, true);
      const back = rotateUnit(r.arrangement, units, boxes(r.arrangement), 'P1');
      assert.ok(back.ok);
      if (back.ok) assert.equal('rotated' in (back.arrangement.containers[0].units.find((u) => u.unitId === 'P1') as object), false, 'turned back: nothing stored');
    }
    const wall = hand();
    wall.containers[0].units[4] = { unitId: 'P1', layer: 1, xMm: 3000, yMm: 1900 }; // y 1500..2300; turned: 1300..2500 > 2350
    const refused = rotateUnit(wall, units, boxes(wall), 'P1');
    assert.equal(refused.ok, false);
    if (!refused.ok) assert.match(refused.reason, /cannot be turned there: pallet PWD02 goes through the starboard side wall/);
    const drum = rotateUnit(a, units, boxes(a), 'D1');
    assert.equal(drum.ok, false);
    if (!drum.ok) assert.match(drum.reason, /a drum stands on its flange edge/);
  });
  it('an unknown unit, a container with no specification and a unit not in any container are refused in words', () => {
    const a = hand();
    assert.match((moveOnFloor(a, units, boxes(a), 'NOPE', { containerIndex: 0, xMm: 1, yMm: 1 }) as { reason: string }).reason, /not a drum or pallet of this quotation/);
    assert.match((moveOnFloor(a, units, [null, null], 'D1', { containerIndex: 0, xMm: 1000, yMm: 1000 }) as { reason: string }).reason, /no usable specification/);
    const lost: Arrangement = { stuffing: 'Rolling', containers: [{ typeCode: '20STD', units: [] }] };
    assert.match((moveOnFloor(lost, units, boxes(lost), 'D1', { containerIndex: 0, xMm: 1000, yMm: 1000 }) as { reason: string }).reason, /not in any container/);
  });
  it('a new container can be added and an empty one is dropped before saving', () => {
    const a = addContainer(hand(), '40STD');
    assert.equal(a.containers.length, 3);
    assert.deepEqual(withoutEmptyContainers(a).containers.map((c) => c.typeCode), ['20STD']);
  });
  it('stack targets: the drums on a floor that carry nothing yet', () => {
    const stacked = (stackOnto(hand(), units, 'S1', 'D1') as { ok: true; arrangement: Arrangement }).arrangement;
    assert.deepEqual(stackTargetsOf(hand(), units, 'S1').sort(), ['D1', 'D2', 'D3']);
    assert.deepEqual(stackTargetsOf(stacked, units, 'D3').sort(), ['D2'], 'D1 carries S1 already; S1 is on layer 2; D3 itself is excluded');
    assert.deepEqual(stackTargetsOf(hand(), units, 'P1'), [], 'a pallet is never put on a drum');
  });
});

describe('R13-8B the live check of a move: payload and stacking (what the server also runs)', () => {
  const heavy = (id: string, kg: number) => drumUnit(id, 'EWD1000', 1000, 800, kg);
  it('a move that overloads the container is refused with the payload reason; a move that is fine is accepted', () => {
    const us = [heavy('H1', 12000), heavy('H2', 12000), heavy('H3', 12000)];
    const before: Arrangement = { stuffing: 'Rolling', containers: [{ typeCode: '20STD', units: [{ unitId: 'H1', layer: 1, xMm: 500, yMm: 400 }, { unitId: 'H2', layer: 1, xMm: 500, yMm: 1300 }] }, { typeCode: '20STD', units: [{ unitId: 'H3', layer: 1, xMm: 500, yMm: 400 }] }] };
    const moved = moveToContainer(before, us, boxes(before), 'H3', 0);
    assert.ok(moved.ok);
    if (moved.ok) {
      const check = checkArrangementMove(before, moved.arrangement, us, specs, NOW);
      assert.equal(check.ok, false);
      assert.match(check.reasons.join(' '), /payload/i);
    }
    const fine = moveOnFloor(before, us, boxes(before), 'H3', { containerIndex: 1, xMm: 2000, yMm: 1200 });
    assert.ok(fine.ok);
    if (fine.ok) assert.equal(checkArrangementMove(before, fine.arrangement, us, specs, NOW).ok, true);
  });
  it('stacking a larger flange on a smaller one is refused (CANNOT STACK); a smaller on a larger is accepted', () => {
    const before = hand();
    const bigOnSmall = stackOnto(before, units, 'D1', 'S1');
    assert.ok(bigOnSmall.ok);
    if (bigOnSmall.ok) {
      const check = checkArrangementMove(before, bigOnSmall.arrangement, units, specs, NOW);
      assert.equal(check.ok, false);
      assert.match(check.reasons.join(' '), /cannot stand on/);
    }
    const smallOnBig = stackOnto(before, units, 'S1', 'D1');
    assert.ok(smallOnBig.ok);
    if (smallOnBig.ok) assert.equal(checkArrangementMove(before, smallOnBig.arrangement, units, specs, NOW).ok, true);
  });
  it('a rule the arrangement already broke before the move is not blamed on the move', () => {
    const us = [heavy('H1', 30000)];
    const before: Arrangement = { stuffing: 'Rolling', containers: [{ typeCode: '20STD', units: [{ unitId: 'H1', layer: 1, xMm: 500, yMm: 400 }] }] };
    assert.equal(ev(before, us).state, 'INVALID', 'overloaded to start with');
    const nudged = moveOnFloor(before, us, boxes(before), 'H1', { containerIndex: 0, xMm: 800, yMm: 400 });
    assert.ok(nudged.ok);
    if (nudged.ok) assert.equal(checkArrangementMove(before, nudged.arrangement, us, specs, NOW).ok, true);
  });
});
