/**
 * The cutting window (the customer's and the Technical Office's share this panel): a drum chosen automatically for the
 * length it saw ("10") must never be written back over what has been typed since ("100"), even when the newer lines are
 * still on their way to the screen. The host here records the lines and does not re-render, which is that moment.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip } from '../dashboard/domTestHarness';
import { DrumSelectionWorkflowPanel } from './DrumSelectionWorkflowPanel';
import type { DrumScheduleRow } from './DrumCuttingScheduleTable';
import type { DrumMasterRecord } from '../../types';
import { calculateDrumCapacity } from '../../domain/drumCapacityCalculator';
import { toDrumGeometry } from '../../domain/drumOptimizationService';

const user = { id: 'u', fullName: 'U', roles: ['TECHNICAL_OFFICE'], permissions: {} };
const drum = { id: 'd1', drumCode: 'D1', description: 'Drum 1', flange: 800, barrel: 400, innerWidth: 600, outerWidth: 760, capacity: 1000, maxWeight: 1000, clearanceMm: 50 };
const answer = { suitable: [{ drum, capacity: { maximumUsableLengthMeters: 500 }, evaluationStatus: 'SUITABLE', lengthUtilizationPercent: 2, loadUtilizationPercent: 2 }], incomplete: [], unsuitable: [] };
const start: DrumScheduleRow[] = [{ id: 'r1', drumCode: '', noOfDrums: 2, cuttingLengthM: '10', drumTolerancePercent: '0' }];

/** Two drums of which the first holds 1,800 m exactly and the second 2,000 m. */
const holding = (code: string, usableM: number) => ({
  drum: { ...drum, id: code, drumCode: code },
  capacity: { maximumUsableLengthMeters: usableM },
  evaluationStatus: 'SUITABLE',
  lengthUtilizationPercent: 90,
  loadUtilizationPercent: 2,
});

describe('cutting window: a hand-typed length and the line tolerance', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    env = null;
    ui = null;
  });

  const run = async (opts: { drums: ReturnType<typeof holding>[]; tolerance?: number; drumCode?: string; length?: string; master?: DrumMasterRecord[] }) => {
    env = installDom(user, (call) =>
      call.url.includes('/drums/candidates') ? { body: { suitable: opts.drums, incomplete: [], unsuitable: [] } } : { body: {} }
    );
    const writes: DrumScheduleRow[][] = [];
    const Host: React.FC = () => {
      const [rows, setRows] = React.useState<DrumScheduleRow[]>([{ id: 'r1', drumCode: opts.drumCode ?? '', noOfDrums: 1, cuttingLengthM: opts.length ?? '1800', drumTolerancePercent: '0' }]);
      return (
        <DrumSelectionWorkflowPanel
          cableCode="C"
          cableDescription="Cable"
          cableDiameterMm={30}
          approxWeightKgKm={1000}
          drums={opts.master ?? []}
          jwtToken="tok"
          rows={rows}
          cableTolerancePercent="2"
          onCableToleranceChange={() => undefined}
          onRowsChange={(next) => {
            writes.push(next);
            setRows(next);
          }}
          onPlanValidityChange={() => undefined}
          error={null}
          compact
          headerless
          {...(opts.tolerance != null ? { automaticTolerancePercent: opts.tolerance } : {})}
        />
      );
    };
    ui = await mount(<Host />, '/');
    const { act } = await import('react');
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    return writes;
  };
  const notes = () => ui!.all('[data-testid="drum-none-holds-tolerance"]');

  it('1,800 m at +2 % takes a drum that holds 1,836 m, not the one that holds 1,800 m', async () => {
    const writes = await run({ drums: [holding('D1800', 1800), holding('D2000', 2000)], tolerance: 2 });
    assert.equal(writes.at(-1)?.[0].drumCode, 'D2000');
    assert.equal(notes().length, 0);
  });

  it('with no automatic tolerance (the customer\'s window) the drum that holds the length is taken, as before', async () => {
    const writes = await run({ drums: [holding('D1800', 1800), holding('D2000', 2000)] });
    assert.equal(writes.at(-1)?.[0].drumCode, 'D1800');
    assert.equal(notes().length, 0);
  });

  it('says so and chooses nothing when no drum holds the length with the tolerance', async () => {
    const writes = await run({ drums: [holding('D1800', 1800), holding('D1835', 1835)], tolerance: 2 });
    assert.ok(writes.every((w) => !w[0].drumCode), 'no short drum is chosen');
    assert.equal(notes().length, 1);
    assert.match(notes()[0].textContent ?? '', /Drum line 1: no drum holds 1,836 m \(1,800 m \+ 2 %\), so none was chosen/);
    assert.match(notes()[0].textContent ?? '', /Costing will not accept them/);
  });

  it('warns about a drum on the line that holds the length only, and keeps it; no warning without a tolerance or with room', async () => {
    const master = drum as unknown as DrumMasterRecord;
    const usableM = calculateDrumCapacity(toDrumGeometry(master), { cableDiameterMm: 30, approxWeightKgKm: 1000 }).maximumUsableLengthMeters!;
    assert.ok(usableM > 100, String(usableM));
    const warning = () => ui!.all('[data-testid="drum-short-of-tolerance"]');
    const again = async () => {
      await ui?.unmount();
      env?.restore();
    };

    const writes = await run({ drums: [], tolerance: 2, drumCode: 'D1', master: [master], length: String(usableM) });
    assert.equal(warning().length, 1);
    assert.match(warning()[0].textContent ?? '', /Drum line 1: D1 holds [\d,]+ m, but with the \+ 2 % it must hold [\d,]+ m\. Costing will not accept it\./);
    assert.ok(writes.every((w) => w[0].drumCode === 'D1'), 'the drum is not changed');
    await again();

    await run({ drums: [], drumCode: 'D1', master: [master], length: String(usableM) });
    assert.equal(warning().length, 0, 'the customer\'s window');
    await again();

    await run({ drums: [], tolerance: 2, drumCode: 'D1', master: [master], length: String(Math.floor(usableM / 1.02) - 1) });
    assert.equal(warning().length, 0, 'the drum holds the length with the tolerance');
  });

  it('keeps a drum already on the line, though it holds the length only', async () => {
    const writes = await run({ drums: [holding('D1800', 1800), holding('D2000', 2000)], tolerance: 2, drumCode: 'D1800' });
    assert.ok(writes.every((w) => w[0].drumCode === 'D1800'), JSON.stringify(writes));
    assert.equal(notes().length, 0);
  });
});

describe('cutting window: the automatic drum choice and typing', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    env = null;
    ui = null;
  });

  const open = async () => {
    env = installDom(user, (call) => (call.url.includes('/drums/candidates') ? { body: answer, delayMs: 300 } : { body: {} }));
    const writes: DrumScheduleRow[][] = [];
    const Host: React.FC = () => (
      <DrumSelectionWorkflowPanel
        cableCode="C"
        cableDescription="Cable"
        cableDiameterMm={30}
        approxWeightKgKm={1000}
        drums={[]}
        jwtToken="tok"
        rows={start}
        cableTolerancePercent="1"
        onCableToleranceChange={() => undefined}
        onRowsChange={(next) => writes.push(next)}
        onPlanValidityChange={() => undefined}
        error={null}
        compact
        headerless
      />
    );
    ui = await mount(<Host />, '/');
    return writes;
  };
  const answered = async () => {
    const { act } = await import('react');
    await act(async () => new Promise((r) => setTimeout(r, 500)));
  };

  it('writes the chosen drum when nothing was typed meanwhile', async () => {
    const writes = await open();
    await answered();
    assert.deepEqual(writes.at(-1)?.map((r) => [r.drumCode, r.cuttingLengthM]), [['D1', '10']]);
  });

  it('writes nothing over a length typed while the choice was being worked out', async () => {
    const writes = await open();
    const length = ui!.all('tbody input[type=number]')[1] as HTMLInputElement;
    assert.equal(length.value, '10');
    const { act } = await import('react');
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(length, '100');
      length.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await answered();
    assert.deepEqual(writes.map((w) => w[0].cuttingLengthM), ['100']);
  });
});
