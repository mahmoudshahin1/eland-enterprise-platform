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

const user = { id: 'u', fullName: 'U', roles: ['TECHNICAL_OFFICE'], permissions: {} };
const drum = { id: 'd1', drumCode: 'D1', description: 'Drum 1', flange: 800, barrel: 400, innerWidth: 600, outerWidth: 760, capacity: 1000, maxWeight: 1000, clearanceMm: 50 };
const answer = { suitable: [{ drum, capacity: { maximumUsableLengthMeters: 500 }, evaluationStatus: 'SUITABLE', lengthUtilizationPercent: 2, loadUtilizationPercent: 2 }], incomplete: [], unsuitable: [] };
const start: DrumScheduleRow[] = [{ id: 'r1', drumCode: '', noOfDrums: 2, cuttingLengthM: '10', drumTolerancePercent: '0' }];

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
