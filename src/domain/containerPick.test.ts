import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { containerChoiceAfterCalculate, containerRefusal, containerRefusalForLines, containersNeeded, pickCheapestContainer } from './containerPick';

const master = [
  { drumCode: 'SMALL', flange: 1200, outerWidth: 700, emptyDrumNetWeightKg: 100 },
  { drumCode: 'TALL', flange: 2400, outerWidth: 1400, emptyDrumNetWeightKg: 400 },
  { drumCode: 'GIANT', flange: 2800, outerWidth: 1600, emptyDrumNetWeightKg: 600 },
];
const weights = { C1: 1000 };
const line = (drumCode: string, noOfDrums: number, cuttingLengthM = 500) => ({ lineNumber: 1, materialNumber: 'C1', drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode, noOfDrums, cuttingLengthM, drumTolerancePercent: 5 }] } });
const rotterdam = { deliveryDestination: 'NETHERLANDS - CIF - ROTTERDAM' };
const choose = (meta: Record<string, unknown>, lines: ReturnType<typeof line>[]) => containerChoiceAfterCalculate(meta, lines, master, weights);
const drum = (flangeMm: number, quantity: number, grossWeightKg = 600) => [{ drumCode: 'X', flangeMm, widthMm: 700, grossWeightKg, quantity }];

describe('the container of a calculated request', () => {
  it('no pick: the cheapest that holds the load', () => {
    assert.deepEqual(choose(rotterdam, [line('SMALL', 1)]), { preferredContainerType: '20STD', preferredContainerCount: 1, containerPickedBy: 'AUTO', containerNotice: null });
  });

  it('a drum too tall for a 20 ft or standard 40 ft box goes to a high cube, a taller one to an open top', () => {
    assert.equal(choose(rotterdam, [line('TALL', 1)]).preferredContainerType, '40HQ');
    assert.equal(choose(rotterdam, [line('GIANT', 1)]).preferredContainerType, '40OT');
  });

  it('several containers: the total of them is compared, not the price of one box', () => {
    const drums = drum(1200, 40);
    const best = pickCheapestContainer(drums, 'Rotterdam')!;
    const small = containersNeeded('20STD', drums)!;
    const large = containersNeeded('40STD', drums)!;
    assert.ok(small > large, `${small} small against ${large} large`);
    assert.equal(best.total, Math.min(small * 1800, large * 2000));
    assert.ok(best.count > 1);
  });

  it('an automatic pick is worked out again when the load changes', () => {
    const next = choose({ ...rotterdam, preferredContainerType: '20STD', preferredContainerCount: 1, containerPickedBy: 'AUTO' }, [line('TALL', 1)]);
    assert.deepEqual([next.preferredContainerType, next.containerPickedBy], ['40HQ', 'AUTO']);
  });

  it("the customer's pick stays, also when a cheaper one would do", () => {
    const next = choose({ ...rotterdam, preferredContainerType: '40STD', containerPickedBy: 'CUSTOMER' }, [line('SMALL', 1)]);
    assert.deepEqual(next, { preferredContainerType: '40STD', preferredContainerCount: 1, containerPickedBy: 'CUSTOMER', containerNotice: null });
  });

  it("a load that no longer goes into the customer's pick: kept, and said", () => {
    const next = choose({ ...rotterdam, preferredContainerType: '20STD', containerPickedBy: 'CUSTOMER' }, [line('TALL', 1)]);
    assert.equal(next.preferredContainerType, '20STD');
    assert.match(next.containerNotice!, /does not go into your 20STD/);
  });

  it("a load that needs more of the customer's type: the type is kept, the count follows, and it is said", () => {
    const next = choose({ ...rotterdam, preferredContainerType: '20STD', preferredContainerCount: 1, containerPickedBy: 'CUSTOMER' }, [line('SMALL', 30)]);
    assert.equal(next.preferredContainerType, '20STD');
    assert.ok(next.preferredContainerCount! > 1);
    assert.match(next.containerNotice!, /The load needs \d+ × 20STD/);
  });

  it('a container saved before this rule counts as the customer’s', () => {
    assert.equal(choose({ ...rotterdam, preferredContainerType: '40HQ' }, [line('SMALL', 1)]).preferredContainerType, '40HQ');
  });

  it('no container price for the destination: none picked, and said', () => {
    const next = choose({ deliveryDestination: 'Hamburg' }, [line('SMALL', 1)]);
    assert.equal(next.preferredContainerType, null);
    assert.match(next.containerNotice!, /No container price is set for this destination.*general estimate for one 40HQ/);
  });

  it('no drum or weight data: none picked, and said', () => {
    for (const lines of [[line('UNKNOWN', 1)], [{ ...line('SMALL', 1), materialNumber: 'NOWEIGHT' }]]) {
      const next = choose(rotterdam, lines);
      assert.equal(next.preferredContainerType, null);
      assert.match(next.containerNotice!, /weight of line 1 is not known/);
    }
  });
});

describe('a type that cannot take one of the drums', () => {
  it('says why, and needs no number of containers', () => {
    assert.match(containerRefusal('20STD', drum(2400, 1))!, /2,400 mm.*door/);
    assert.equal(containersNeeded('20STD', drum(2400, 1)), null);
    assert.equal(containerRefusal('40HQ', drum(2400, 1)), null);
    assert.match(containerRefusal('40HQ', drum(1200, 1, 27000))!, /27,000 kg/);
    assert.match(containerRefusal('40OT', [{ drumCode: 'X', flangeMm: 1200, widthMm: 2400, grossWeightKg: 500, quantity: 1 }])!, /2,400 mm wide/);
  });

  it('is judged from the lines of a request, and not at all when a drum is not known', () => {
    assert.match(containerRefusalForLines('20STD', [line('TALL', 1)], master, weights)!, /door/);
    assert.equal(containerRefusalForLines('40HQ', [line('TALL', 1)], master, weights), null);
    assert.equal(containerRefusalForLines('20STD', [line('UNKNOWN', 1)], master, weights), null);
  });
});
