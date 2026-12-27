/**
 * R13-6 on the screen: the cutting lengths and drums of a cable are edited in a row under it (no popup). jsdom with a
 * mocked fetch: the buttons are pressed and the requests they send are checked. Cutting and drums open in a window from the cable's button;
 * Done and Cancel belong to one cable, unsaved changes are flagged and asked about before the window closes, and a holder
 * who may not edit sees the row read-only with the server's reason.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import React, { act, useState } from 'react';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import type { TechnicalLine, TechnicalQuotation } from '../../services/quotationFlowApiService';
import { TechQuoteCableGrid } from './TechQuoteCableGrid';
import { TechQuoteCuttingRow, savedCuttingKey } from './TechQuoteCuttingRow';
import type { DrumMasterRecord } from '../../types';

const drum = (code: string, flange: number): DrumMasterRecord => ({
  id: code,
  drumCode: code,
  drumType: 'Wooden',
  description: code,
  flange,
  barrel: Math.round(flange / 2),
  innerWidth: 400,
  outerWidth: 480,
  capacity: 2000,
  maxWeight: 2500,
  clearanceMm: 50,
  emptyDrumNetWeightKg: 60,
  dimensionUnitNote: 'SOURCE_UNIT_NOT_IN_FILE',
  capacityUom: 'CONFIGURATION_REQUIRED',
  status: 'ACTIVE',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});
const DRUM_MASTER = [drum('EWD630', 630), drum('EWD800', 800)];

const line = (over: Partial<TechnicalLine> = {}): TechnicalLine => ({
  id: 'l1',
  lineNumber: 1,
  materialNumber: '10009487',
  itemCode: 'IC-16',
  customerCode: null,
  description: 'Cu / XLPE / PVC 0.6/1 kV 1X16',
  description2: null,
  voltage: '0.6/1 kV',
  conductorMaterial: 'Cu',
  size: '16',
  cores: 1,
  colorCoding: null,
  diameterMm: 12.5,
  weightKgPerKm: 210,
  requestedQuantity: 1,
  quantityUom: 'M',
  requestedLengthMeters: 1000,
  cuttingLengthMeters: null,
  drumType: null,
  cableTolerancePercent: 1,
  drumSchedule: {
    cableTolerancePercent: 1,
    rows: [
      { drumCode: 'EWD630', noOfDrums: 2, cuttingLengthM: 400, drumTolerancePercent: 1 },
      { drumCode: 'EWD800', noOfDrums: 1, cuttingLengthM: 200, drumTolerancePercent: 1 },
    ],
    source: 'MANUAL',
  },
  notes: null,
  technicalOffer: null,
  ...over,
});

const view = (lines: TechnicalLine[]): TechnicalQuotation => ({ inquiryId: 'q1', lines } as unknown as TechnicalQuotation);

let calls: FetchCall[] = [];
let answer: (call: FetchCall) => { status?: number; body: unknown } | undefined = () => undefined;
let lines: TechnicalLine[] = [];

function route(call: FetchCall) {
  const custom = answer(call);
  if (custom) return custom;
  if (call.method === 'GET' && /\/api\/master\/drums$/.test(call.url)) return { body: { drums: [] } };
  // The drum panel's own evaluations are not what these tests are about.
  if (/\/drums\/optimize$/.test(call.url)) return { status: 503, body: { error: 'Not available in this test.' } };
  if (call.method === 'PATCH' && /\/technical\/lines\/[^/]+$/.test(call.url)) {
    const id = call.url.split('/').pop()!;
    const patch = call.body as Partial<TechnicalLine>;
    lines = lines.map((l) => (l.id === id ? { ...l, ...patch } : l));
    return { body: view(lines) };
  }
  return undefined;
}

const patches = () => calls.filter((c) => c.method === 'PATCH');
const cutInputs = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLInputElement>('input[placeholder="e.g. 1000"]'));
const countInputs = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLInputElement>('input[aria-label^="Number of drums for row"]'));
const rowOf = (host: HTMLElement, lineId: string) => host.querySelector<HTMLElement>(`[data-testid="techquote-cutting-row"][data-line-id="${lineId}"]`);
const within = (el: HTMLElement | null, id: string) => el?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null;

describe('R13-6 cutting row (one cable)', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    const dom = installDom(route);
    calls = dom.calls;
    restore = dom.restore;
  });
  after(() => restore());

  const props = (over: Partial<React.ComponentProps<typeof TechQuoteCuttingRow>> = {}) => ({
    token: 'tok',
    inquiryId: 'q1',
    line: line(),
    drumMaster: DRUM_MASTER,
    canEdit: true,
    onUpdated: () => undefined,
    onDirtyChange: () => undefined,
    onRequestClose: () => undefined,
    ...over,
  });

  it('shows the saved drums, the required length and the tolerance, with nothing unsaved', async () => {
    const dirt: boolean[] = [];
    const page = await mount(<TechQuoteCuttingRow {...props({ onDirtyChange: (_id, d) => dirt.push(d) })} />);
    assert.equal((page.byTestId('techquote-cutting-required') as HTMLInputElement).value, '1000');
    assert.match(page.text(), /Cutting Length and Drum Selection/);
    assert.match(page.text(), /tolerance \+1 % \/ −1 %/);
    assert.deepEqual(cutInputs(page.host).map((i) => i.value), ['400', '200'], 'one cutting length per drum line');
    assert.equal(page.all('[data-testid="techquote-cutting-unsaved"]').length, 0);
    assert.ok(!dirt.includes(true), 'opening a saved cable is not a change');
    for (const id of ['techquote-save-cutting', 'techquote-suggest', 'techquote-cutting-cancel']) assert.ok(page.byTestId(id), id);
    await page.unmount();
  });

  it('editing the number of drums flags the row unsaved; Done sends this cable only, and asks to close the window', async () => {
    lines = [line(), line({ id: 'l2', lineNumber: 2 })];
    const dirt: Array<[string, boolean]> = [];
    let updated: TechnicalQuotation | null = null;
    let closed = 0;
    const page = await mount(<TechQuoteCuttingRow {...props({ onDirtyChange: (id, d) => dirt.push([id, d]), onUpdated: (n) => (updated = n), onRequestClose: () => (closed += 1) })} />);
    // 2 × 400 m + 1 × 200 m becomes 1 × 400 m + 3 × 200 m: still the required 1000 m.
    const [first, second] = countInputs(page.host);
    await page.type(first, '1');
    assert.ok(page.byTestId('techquote-cutting-unsaved'), 'the row is flagged');
    assert.deepEqual(dirt.at(-1), ['l1', true]);
    await page.type(second, '3');
    calls.length = 0;
    await page.click(page.byTestId('techquote-save-cutting'));
    assert.equal(patches().length, 1);
    assert.ok(/\/technical\/lines\/l1$/.test(patches()[0].url), 'the PATCH is for this cable only');
    const body = patches()[0].body as { requestedLengthMeters: number; drumSchedule: { source: string; rows: Array<{ drumCode: string; noOfDrums: number; cuttingLengthM: number }> } };
    assert.equal(body.requestedLengthMeters, 1000);
    assert.equal(body.drumSchedule.source, 'MANUAL');
    assert.deepEqual(body.drumSchedule.rows.map((r) => [r.drumCode, r.noOfDrums, r.cuttingLengthM]), [['EWD630', 1, 400], ['EWD800', 3, 200]]);
    assert.ok(updated, 'the page gets the server view');
    assert.equal(page.all('[data-testid="techquote-cutting-unsaved"]').length, 0, 'nothing unsaved after Save');
    assert.ok(page.byTestId('techquote-cutting-saved'));
    assert.deepEqual(dirt.at(-1), ['l1', false]);
    assert.equal(closed, 1, 'Done closes the window');
    await page.unmount();
  });

  it('says the longest piece production makes, marks a longer one, and asks the server for drums within it', async () => {
    lines = [line({ productionLimitM: 300 })];
    calls.length = 0;
    const page = await mount(<TechQuoteCuttingRow {...props({ line: lines[0] })} />);
    assert.match(page.byTestId('techquote-cutting-production-limit').textContent ?? '', /longest piece made: 300 m/);
    assert.match(page.byTestId('techquote-cutting-too-long').textContent ?? '', /^400 m: longer than production makes of this cable in one piece \(300 m\)/);
    await page.type(cutInputs(page.host)[0], '300');
    assert.equal(page.all('[data-testid="techquote-cutting-too-long"]').length, 0);
    await page.click(page.byTestId('techquote-suggest'));
    const asked = calls.filter((c) => /\/drums\/optimize$/.test(c.url)).map((c) => c.body as { maxPieceM?: number });
    assert.ok(asked.length > 0 && asked.every((b) => b.maxPieceM === 300), JSON.stringify(asked));
    await page.unmount();
  });

  it('negative: Save checks the drums against the required length first; nothing is sent until the engineer fixes it', async () => {
    lines = [line()];
    const page = await mount(<TechQuoteCuttingRow {...props()} />);
    // 1 × 400 m + 1 × 200 m = 600 m of the 1000 m required.
    await page.type(countInputs(page.host)[0], '1');
    calls.length = 0;
    await page.click(page.byTestId('techquote-save-cutting'));
    assert.equal(patches().length, 0, 'nothing is sent');
    assert.match(page.byTestId('drum-mismatch').textContent ?? '', /400 m of cable is not on a drum yet/);
    await page.click(page.button('Keep editing'));
    assert.equal(patches().length, 0);
    assert.ok(page.byTestId('techquote-cutting-unsaved'), 'the edit is still there');
    await page.unmount();
  });

  it('negative: when the server refuses the save, its words show in the row and the changes stay unsaved', async () => {
    lines = [line()];
    answer = (call) => (call.method === 'PATCH' ? { status: 422, body: { error: 'A cutting length is above the ordered length.' } } : undefined);
    let updated = 0;
    let closed = 0;
    const page = await mount(<TechQuoteCuttingRow {...props({ onUpdated: () => (updated += 1), onRequestClose: () => (closed += 1) })} />);
    const [first, second] = countInputs(page.host);
    await page.type(first, '1');
    await page.type(second, '3');
    await page.click(page.byTestId('techquote-save-cutting'));
    assert.match(page.byTestId('techquote-cutting-error').textContent ?? '', /above the ordered length/);
    assert.equal(updated, 0, 'nothing was saved');
    assert.equal(closed, 0, 'the window stays with its words');
    assert.ok(page.byTestId('techquote-cutting-unsaved'), 'still unsaved');
    assert.equal(page.all('[data-testid="techquote-cutting-saved"]').length, 0);
    answer = () => undefined;
    await page.unmount();
  });

  it('negative: a holder who may not edit sees the server\'s reason and no way to change anything', async () => {
    const reason = 'Read only — owned by Costing';
    const page = await mount(<TechQuoteCuttingRow {...props({ canEdit: false, readOnlyReason: reason })} />);
    assert.equal(page.byTestId('techquote-cutting-readonly').textContent, reason);
    assert.equal((page.byTestId('techquote-cutting-required') as HTMLInputElement).disabled, true);
    assert.ok(cutInputs(page.host).every((i) => i.disabled), 'the drum lines are locked');
    for (const id of ['techquote-save-cutting', 'techquote-suggest']) assert.equal(page.all(`[data-testid="${id}"]`).length, 0, `${id} is not offered`);
    assert.equal(page.byTestId('techquote-cutting-cancel').textContent, 'Close');
    calls.length = 0;
    assert.equal(patches().length, 0);
    await page.unmount();
  });

  it('Cancel asks the grid to close the window; there is no Auto / Manual selection in it', async () => {
    let closed = 0;
    const page = await mount(<TechQuoteCuttingRow {...props({ onRequestClose: () => (closed += 1) })} />);
    assert.equal(page.all('[data-testid="techquote-cutting-choices"]').length, 0);
    assert.ok(!/Automatic Optimization|Manual Selection|Suitable drums/.test(page.text()));
    await page.click(page.byTestId('techquote-cutting-cancel'));
    assert.equal(closed, 1);
    await page.unmount();
  });

  const notSaved = '[data-testid="techquote-cutting-not-saved"]';

  it('drums the page suggested say they are not saved; saved drums and a read-only holder get no such line', async () => {
    const proposed = line({ drumSchedule: null, approvedDrum: { drumCode: 'EWD800', lengthM: 400 } });
    lines = [proposed];
    const page = await mount(<TechQuoteCuttingRow {...props({ line: proposed })} />);
    assert.equal(page.host.querySelector(notSaved)?.textContent, 'These drums are suggested and not saved yet. Done saves them.');
    await page.click(page.byTestId('techquote-save-cutting'));
    assert.equal(page.all(notSaved).length, 0, 'saved now');
    await page.unmount();
    for (const over of [{ line: line() }, { line: line({ approvedDrum: { drumCode: 'EWD800', lengthM: 500 } }) }, { line: proposed, canEdit: false }]) {
      const other = await mount(<TechQuoteCuttingRow {...props(over)} />);
      assert.equal(other.all(notSaved).length, 0);
      await other.unmount();
    }
    // Set by hand, it is the engineer's own unsaved change, not a suggestion.
    const byHand = await mount(<TechQuoteCuttingRow {...props({ line: proposed })} />);
    await byHand.type(countInputs(byHand.host)[0], '7');
    assert.equal(byHand.all(notSaved).length, 0);
    assert.ok(byHand.byTestId('techquote-cutting-unsaved'));
    await byHand.unmount();
  });

  it('Done on saved drums left as they are sends nothing; the line tolerance applied to them is a change and is sent', async () => {
    const saved = line({ cableTolerancePercent: 2 });
    lines = [saved];
    let closed = 0;
    const page = await mount(<TechQuoteCuttingRow {...props({ line: saved, onRequestClose: () => (closed += 1) })} />);
    calls.length = 0;
    await page.click(page.byTestId('techquote-save-cutting'));
    assert.equal(patches().length, 0, 'drums saved with another tolerance are not rewritten by opening and Done');
    assert.equal(closed, 1);
    await page.click(page.button(/Apply line tolerance/));
    assert.ok(page.byTestId('techquote-cutting-unsaved'));
    await page.click(page.byTestId('techquote-save-cutting'));
    assert.equal(patches().length, 1);
    const sent = (patches()[0].body as { drumSchedule: { rows: Array<{ drumTolerancePercent: number }> } }).drumSchedule.rows;
    assert.deepEqual(sent.map((r) => r.drumTolerancePercent), [2, 2]);
    await page.unmount();
  });

  it('a saved drum that holds the length only stays and Done writes nothing; typing the length again takes one that holds the tolerance', async () => {
    // Saved before the rule: 1800 m on a drum that holds 1800 m, though +2 % needs 1836 m.
    const saved = line({
      requestedLengthMeters: 1800,
      cableTolerancePercent: 2,
      drumSchedule: { cableTolerancePercent: 2, source: 'MANUAL', rows: [{ drumCode: 'EWD630', noOfDrums: 1, cuttingLengthM: 1800, drumTolerancePercent: 2 }] },
    });
    lines = [saved];
    const candidate = (code: string, usableM: number) => ({ drum: drum(code, 800), capacity: { maximumUsableLengthMeters: usableM }, evaluationStatus: 'SUITABLE', lengthUtilizationPercent: 90, loadUtilizationPercent: 50 });
    answer = (call) => (call.url.includes('/drums/candidates') ? { body: { suitable: [candidate('EWD630', 1800), candidate('EWD800', 2000)], incomplete: [], unsuitable: [] } } : undefined);
    calls.length = 0;
    let closed = 0;
    const open = await mount(<TechQuoteCuttingRow {...props({ line: saved, onRequestClose: () => (closed += 1) })} />);
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    await open.click(open.byTestId('techquote-save-cutting'));
    assert.equal(patches().length, 0, 'opening and Done writes nothing');
    assert.equal(closed, 1);
    await open.unmount();

    const edit = await mount(<TechQuoteCuttingRow {...props({ line: saved })} />);
    await edit.type(cutInputs(edit.host)[0], '1700');
    await edit.type(cutInputs(edit.host)[0], '1800');
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    await edit.click(edit.byTestId('techquote-save-cutting'));
    const body = patches().at(-1)!.body as { drumSchedule: { rows: Array<{ drumCode: string; cuttingLengthM: number }> } };
    assert.deepEqual(body.drumSchedule.rows.map((r) => [r.drumCode, r.cuttingLengthM]), [['EWD800', 1800]]);
    answer = () => undefined;
    await edit.unmount();
  });

  it('a saved change by someone else shows in an unchanged row, and never overwrites an edited one', async () => {
    const Host: React.FC = () => {
      const [l, setL] = useState(line());
      return (
        <div>
          <button type="button" data-testid="other-user" onClick={() => setL(line({ drumSchedule: { cableTolerancePercent: 1, source: 'MANUAL', rows: [{ drumCode: 'EWD630', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 1 }] } }))}>other</button>
          <TechQuoteCuttingRow {...props({ line: l })} />
        </div>
      );
    };
    const page = await mount(<Host />);
    await page.click(page.byTestId('other-user'));
    assert.deepEqual(cutInputs(page.host).map((i) => i.value), ['500'], 'unchanged row follows what is saved');
    await page.type(countInputs(page.host)[0], '3');
    await page.click(page.byTestId('other-user'));
    assert.equal(savedCuttingKey(line()).includes('EWD630x2@400'), true);
    assert.deepEqual(countInputs(page.host).map((i) => i.value), ['3'], 'an edited row keeps what the engineer typed');
    await page.unmount();
  });

  /* R13-14.6: the cable's approved default drum is offered when nothing is entered. */

  const nothingEntered = (over: Partial<TechnicalLine> = {}) => line({ drumSchedule: null, approvedDrum: { drumCode: 'EWD800', lengthM: 400 }, ...over });
  const approvedNote = '[data-testid="techquote-cutting-approved-drum"]';
  const savedRows = () => (patches()[0].body as { drumSchedule: { source: string; rows: Array<{ drumCode: string; noOfDrums: number; cuttingLengthM: number }> } }).drumSchedule;

  it('R13-14.6: nothing entered: the drums are filled in from the cable\'s approved drum and said to be; no automatic choice runs', async () => {
    lines = [nothingEntered()];
    calls.length = 0;
    const page = await mount(<TechQuoteCuttingRow {...props({ line: nothingEntered() })} />);
    assert.deepEqual(cutInputs(page.host).map((i) => i.value), ['400', '200']);
    assert.deepEqual(countInputs(page.host).map((i) => i.value), ['2', '1']);
    assert.match(page.host.querySelector(approvedNote)!.textContent ?? '', /Suggested from the cable's approved drums: EWD800, 400 m per drum\. Change it freely\./);
    assert.equal(page.all('[data-testid="techquote-cutting-unsaved"]').length, 0, 'a suggestion is not an edit');
    assert.equal(calls.filter((c) => /\/drums\/optimize$/.test(c.url)).length, 0);
    await page.click(page.byTestId('techquote-save-cutting'));
    assert.equal(savedRows().source, 'AUTO');
    assert.deepEqual(savedRows().rows.map((r) => [r.drumCode, r.noOfDrums, r.cuttingLengthM]), [['EWD800', 2, 400], ['EWD800', 1, 200]]);
    await page.unmount();
  });

  it('R13-14.6: the engineer changes the suggestion freely: the note goes and it is saved as set by hand', async () => {
    lines = [nothingEntered()];
    const page = await mount(<TechQuoteCuttingRow {...props({ line: nothingEntered() })} />);
    const [first, second] = countInputs(page.host);
    await page.type(first, '1');
    await page.type(second, '3');
    assert.equal(page.all(approvedNote).length, 0);
    calls.length = 0;
    await page.click(page.byTestId('techquote-save-cutting'));
    assert.equal(savedRows().source, 'MANUAL');
    await page.unmount();
  });

  it('R13-14.6: saved drums are never replaced by the suggestion, and a read-only holder gets none', async () => {
    const saved = await mount(<TechQuoteCuttingRow {...props({ line: line({ approvedDrum: { drumCode: 'EWD800', lengthM: 500 } }) })} />);
    assert.deepEqual(cutInputs(saved.host).map((i) => i.value), ['400', '200']);
    assert.equal(saved.all(approvedNote).length, 0);
    await saved.unmount();
    const reader = await mount(<TechQuoteCuttingRow {...props({ line: nothingEntered(), canEdit: false })} />);
    assert.equal(reader.all(approvedNote).length, 0);
    assert.ok(cutInputs(reader.host).every((i) => !i.value));
    await reader.unmount();
  });

  it('R13-14.6: untouched suggested drums follow a new required length; "Choose drums automatically" offers the approved drum first', async () => {
    lines = [nothingEntered()];
    const page = await mount(<TechQuoteCuttingRow {...props({ line: nothingEntered({ requestedLengthMeters: null }) })} />);
    assert.deepEqual(cutInputs(page.host).map((i) => i.value), ['400'], 'one drum of the approved length until a length is required');
    const required = page.byTestId('techquote-cutting-required');
    await page.type(required, '800');
    await act(async () => {
      required.dispatchEvent(new (required.ownerDocument.defaultView as unknown as { FocusEvent: typeof FocusEvent }).FocusEvent('focusout', { bubbles: true }));
    });
    assert.deepEqual(countInputs(page.host).map((i) => i.value), ['2']);
    await page.type(countInputs(page.host)[0], '9');
    calls.length = 0;
    await page.click(page.byTestId('techquote-suggest'));
    assert.deepEqual(countInputs(page.host).map((i) => i.value), ['2']);
    assert.ok(page.host.querySelector(approvedNote));
    assert.equal(calls.filter((c) => /\/drums\/optimize$/.test(c.url)).length, 0);
    await page.unmount();
  });

  const misfitAlert = '[data-testid="techquote-cutting-approved-drum-misfit"]';
  const optimizeCalls = () => calls.filter((c) => /\/drums\/optimize$/.test(c.url)).length;
  /** The approved drum takes at most 300 m, with the tolerance, on one drum. */
  const tooShort = (over: Partial<TechnicalLine> = {}) => nothingEntered({ approvedDrum: { drumCode: 'EWD800', lengthM: 400, capacity: { usableM: 300, reasons: [] } }, ...over });
  const commit = async (el: HTMLElement) => {
    await act(async () => {
      el.dispatchEvent(new (el.ownerDocument.defaultView as unknown as { FocusEvent: typeof FocusEvent }).FocusEvent('focusout', { bubbles: true }));
    });
  };

  it('R13-14.6: an approved drum that cannot hold the length is not filled in: the best fit is chosen as before, and the rule\'s words are shown', async () => {
    lines = [tooShort()];
    calls.length = 0;
    const page = await mount(<TechQuoteCuttingRow {...props({ line: tooShort() })} />);
    assert.equal(page.host.querySelector(misfitAlert)!.textContent, 'Approved drum EWD800 cannot hold 400 m: Maximum usable length is 300 m, while the required maximum length is 404 m.');
    assert.equal(page.all(approvedNote).length, 0);
    assert.ok(optimizeCalls() > 0, 'the automatic choice runs');
    assert.ok(cutInputs(page.host).every((i) => i.value !== '400'));
    assert.equal(page.all('[data-testid="techquote-cutting-unsaved"]').length, 0);
    await page.unmount();
  });

  it('R13-14.6: a required length short enough gets the approved drum; a longer one takes it away again', async () => {
    lines = [tooShort()];
    const page = await mount(<TechQuoteCuttingRow {...props({ line: tooShort({ requestedLengthMeters: null }) })} />);
    const required = page.byTestId('techquote-cutting-required');
    assert.match(page.host.querySelector(misfitAlert)!.textContent ?? '', /cannot hold 400 m/);
    await page.type(required, '250');
    await commit(required);
    assert.equal(page.all(misfitAlert).length, 0);
    assert.deepEqual(cutInputs(page.host).map((i) => i.value), ['250']);
    assert.ok(page.host.querySelector(approvedNote));
    calls.length = 0;
    await page.type(required, '900');
    await commit(required);
    assert.match(page.host.querySelector(misfitAlert)!.textContent ?? '', /cannot hold 400 m/);
    assert.equal(page.all(approvedNote).length, 0);
    assert.ok(optimizeCalls() > 0);
    await page.unmount();
  });

  it('R13-14.6: "Choose drums automatically" takes the best fit, and says why, when the approved drum cannot hold the length', async () => {
    lines = [line()];
    const page = await mount(<TechQuoteCuttingRow {...props({ line: line({ approvedDrum: { drumCode: 'EWD800', lengthM: 400, capacity: { usableM: 300, reasons: [] } } }) })} />);
    assert.equal(page.all(misfitAlert).length, 0, 'saved drums: nothing is offered');
    calls.length = 0;
    await page.click(page.byTestId('techquote-suggest'));
    assert.match(page.host.querySelector(misfitAlert)!.textContent ?? '', /cannot hold 400 m/);
    assert.equal(page.all(approvedNote).length, 0);
    assert.ok(optimizeCalls() > 0);
    await page.unmount();
  });

  it('R13-14.6: a new line tolerance or a changed approved drum checks the untouched suggestion again', async () => {
    const approved = (usableM: number) => ({ drumCode: 'EWD800', lengthM: 500, capacity: { usableM, reasons: [] } });
    const Host: React.FC = () => {
      const [l, setL] = useState(nothingEntered({ requestedLengthMeters: 440, approvedDrum: approved(450) }));
      return (
        <div>
          <button type="button" data-testid="tolerance-5" onClick={() => setL({ ...l, cableTolerancePercent: 5 })}>5</button>
          <button type="button" data-testid="tolerance-1" onClick={() => setL({ ...l, cableTolerancePercent: 1 })}>1</button>
          <button type="button" data-testid="drum-holds-less" onClick={() => setL({ ...l, approvedDrum: approved(400) })}>less</button>
          <TechQuoteCuttingRow {...props({ line: l })} />
        </div>
      );
    };
    lines = [nothingEntered()];
    const page = await mount(<Host />);
    const suggested = () => page.all(approvedNote).length === 1 && cutInputs(page.host).map((i) => i.value).join() === '440';
    assert.ok(suggested(), '440 m with 1 % is 444.4 m');
    calls.length = 0;
    await page.click(page.byTestId('tolerance-5'));
    assert.match(page.host.querySelector(misfitAlert)!.textContent ?? '', /cannot hold 440 m: .*required maximum length is 462 m\./);
    assert.equal(page.all(approvedNote).length, 0);
    assert.ok(cutInputs(page.host).every((i) => i.value !== '440'), 'the lines that no longer fit are gone');
    assert.ok(optimizeCalls() > 0);
    await page.click(page.byTestId('tolerance-1'));
    assert.ok(suggested(), 'it fits again');
    assert.equal(page.all(misfitAlert).length, 0);
    assert.equal(page.all('[data-testid="techquote-cutting-unsaved"]').length, 0, 'a proposal is still not an edit');
    await page.click(page.byTestId('drum-holds-less'));
    assert.match(page.host.querySelector(misfitAlert)!.textContent ?? '', /Maximum usable length is 400 m/);
    assert.equal(page.all(approvedNote).length, 0);
    await page.unmount();
  });

  it('R13-14.6: a length typed on a line with no drum yet is never refilled over', async () => {
    lines = [nothingEntered()];
    // A new line on the suggested ones: a length, no drum yet.
    const offered = await mount(<TechQuoteCuttingRow {...props({ line: nothingEntered() })} />);
    await offered.click(offered.button(/Add Drum Line/));
    await offered.type(cutInputs(offered.host)[2], '100');
    const box = offered.byTestId('techquote-cutting-required');
    await offered.type(box, '800');
    await commit(box);
    assert.deepEqual(cutInputs(offered.host).map((i) => i.value), ['400', '200', '100']);
    await offered.unmount();
    // The one blank line left when the approved drum was passed over (the automatic choice fails in this test).
    const passedOver = await mount(<TechQuoteCuttingRow {...props({ line: tooShort() })} />);
    await passedOver.type(cutInputs(passedOver.host)[0], '150');
    const required = passedOver.byTestId('techquote-cutting-required');
    await passedOver.type(required, '250');
    await commit(required);
    assert.deepEqual(cutInputs(passedOver.host).map((i) => i.value), ['150']);
    assert.equal(passedOver.all(misfitAlert).length, 0, 'the drum holds 250 m: the old message goes');
    await passedOver.unmount();
  });

  it('R13-14.6: after the panel works out the best fit again, a later length the approved drum holds is offered it again', async () => {
    let asked = 0;
    const planned = (drums: number, lengthM: number) => ({
      drumId: 'EWD630', drumCode: 'EWD630', numberOfDrums: drums, cuttingLengthM: lengthM, nominalCuttingLengthM: lengthM, cableTolerancePercent: 0, drumTolerancePercent: 0,
      minimumAllowedLengthM: lengthM, maximumAllowedLengthM: lengthM, maximumUsableLengthM: 1000, lengthUtilizationPercent: 50, loadUtilizationPercent: 50,
      cableWeightKg: 100, emptyDrumNetWeightKg: 60, grossLoadedDrumWeightKg: 160, validationStatus: 'VALID', validationReasons: [],
    });
    answer = (call) => {
      if (!/\/drums\/optimize$/.test(call.url)) return undefined;
      asked += 1;
      const lineOfPlan = asked === 1 ? planned(2, 500) : planned(4, 250);
      return { body: { plan: { method: 'AUTOMATIC', selectionMethod: 'AUTOMATIC', cableTolerancePercent: 0, totalLengthM: 1000, lines: [lineOfPlan], isValid: true, blockingReasons: [], rankingNotes: [] } } };
    };
    lines = [tooShort()];
    const page = await mount(<TechQuoteCuttingRow {...props({ line: tooShort() })} />);
    assert.deepEqual(cutInputs(page.host).map((i) => i.value), ['500']);
    await page.click(page.button(/^Recalculate$/));
    assert.deepEqual(cutInputs(page.host).map((i) => i.value), ['250'], 'the panel worked it out again');
    const required = page.byTestId('techquote-cutting-required');
    await page.type(required, '260');
    await commit(required);
    assert.deepEqual(cutInputs(page.host).map((i) => i.value), ['260']);
    assert.equal(page.all(misfitAlert).length, 0);
    assert.ok(page.host.querySelector(approvedNote));
    answer = () => undefined;
    await page.unmount();
  });
});

describe('R13-6 cable grid: rows, default open, unsaved changes', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    const dom = installDom(route);
    calls = dom.calls;
    restore = dom.restore;
  });
  after(() => restore());

  const Grid: React.FC<{ unsaved: boolean[]; canEdit?: boolean }> = ({ unsaved, canEdit = true }) => {
    const [current, setCurrent] = useState<TechnicalLine[]>(lines);
    return (
      <TechQuoteCableGrid
        lines={current}
        canEdit={canEdit}
        busyLineId={null}
        onSaveDescription2={() => undefined}
        onSaveRequiredLength={() => undefined}
        onUploadTds={() => undefined}
        onDownloadTds={() => undefined}
        onRemoveTds={() => undefined}
        onDelete={() => undefined}
        cutting={{
          token: 'tok',
          inquiryId: 'q1',
          drumMaster: DRUM_MASTER,
          readOnlyReason: canEdit ? null : 'Read only — owned by Costing',
          onUpdated: (next) => setCurrent(next.lines),
          onUnsavedChange: (u) => unsaved.push(u),
        }}
      />
    );
  };

  /** Cutting and drums are a window now: the "Cutting & Drums" button of the cable opens it. */
  const openCutting = (page: Awaited<ReturnType<typeof mount>>, n = 0) => page.click(page.all('[data-testid="techquote-open-cutting"]')[n]);

  it('no cutting window at first; each cable\'s Cutting & Drums button opens its own', async () => {
    lines = [line(), line({ id: 'l2', lineNumber: 2 })];
    const page = await mount(<Grid unsaved={[]} />);
    assert.equal(page.all('[data-testid="techquote-cutting-row"]').length, 0);
    await openCutting(page);
    assert.ok(rowOf(page.host, 'l1'));
    await page.click(page.byTestId('techquote-cutting-cancel'));
    assert.equal(rowOf(page.host, 'l1'), null);
    await openCutting(page, 1);
    assert.ok(rowOf(page.host, 'l2'), 'the button opens that cable');
    assert.equal(page.all('[data-testid="techquote-cutting-row"]').length, 1);
    await page.unmount();
  });

  it('a grid that goes away (its tab is left) tells the page it holds nothing unsaved', async () => {
    lines = [line(), line({ id: 'l2', lineNumber: 2 })];
    const unsaved: boolean[] = [];
    const page = await mount(<Grid unsaved={unsaved} />);
    await openCutting(page);
    await page.type(countInputs(page.host)[0], '1');
    assert.equal(unsaved.at(-1), true, 'the page is told about the edit');
    await page.unmount();
    assert.equal(unsaved.at(-1), false, 'and told it is gone, so it stops counting the page as unsaved');
  });

  it('closing the window with unsaved changes asks first; Keep editing keeps them, Discard closes it', async () => {
    lines = [line(), line({ id: 'l2', lineNumber: 2 })];
    const unsaved: boolean[] = [];
    const page = await mount(<Grid unsaved={unsaved} />);
    await openCutting(page);
    await page.type(countInputs(page.host)[0], '1');
    assert.equal(unsaved.at(-1), true, 'the page is told');
    await page.click(page.byTestId('techquote-cutting-cancel'));
    assert.match(page.byTestId('techquote-discard-message').textContent ?? '', /Line 1 has cutting lengths or drums that are not saved/);
    await page.click(page.byTestId('techquote-discard-keep'));
    assert.ok(rowOf(page.host, 'l1'), 'Keep editing leaves the window open');
    assert.equal(countInputs(page.host)[0].value, '1', 'with what was typed');
    await page.click(page.byTestId('techquote-cutting-cancel'));
    await page.click(page.byTestId('techquote-discard-confirm'));
    assert.equal(rowOf(page.host, 'l1'), null, 'Discard closes the window');
    assert.equal(unsaved.at(-1), false, 'and nothing is unsaved any more');
    // Opened again it starts from what is saved.
    await openCutting(page);
    assert.equal(countInputs(page.host)[0].value, '2', 'the saved count is back');
    await page.unmount();
  });

  it('a clean window closes without a question', async () => {
    lines = [line()];
    const page = await mount(<Grid unsaved={[]} />);
    await openCutting(page);
    await page.click(page.byTestId('techquote-cutting-cancel'));
    assert.equal(page.all('[data-testid="techquote-discard-message"]').length, 0);
    assert.equal(rowOf(page.host, 'l1'), null);
    await page.unmount();
  });

  it('Done in the window sends that cable only, and the window closes', async () => {
    lines = [line(), line({ id: 'l2', lineNumber: 2 })];
    const page = await mount(<Grid unsaved={[]} />);
    await openCutting(page);
    const a = rowOf(page.host, 'l1')!;
    await page.type(countInputs(page.host)[0], '1');
    await page.type(countInputs(page.host)[1], '3');
    calls.length = 0;
    await page.click(within(a, 'techquote-save-cutting')!);
    assert.equal(patches().length, 1);
    assert.ok(/\/lines\/l1$/.test(patches()[0].url));
    assert.equal(rowOf(page.host, 'l1'), null, 'the window closes');
    assert.equal(rowOf(page.host, 'l2'), null, 'and no other one opens');
    assert.equal(page.all('[data-testid="techquote-discard-message"]').length, 0, 'with nothing to ask about');
    await page.unmount();
  });

  it('negative: a read-only holder opens the same window, read-only, with the reason, and cannot save', async () => {
    lines = [line()];
    const page = await mount(<Grid unsaved={[]} canEdit={false} />);
    await openCutting(page);
    const row = rowOf(page.host, 'l1')!;
    assert.match(within(row, 'techquote-cutting-readonly')?.textContent ?? '', /Read only — owned by Costing/);
    assert.equal(within(row, 'techquote-save-cutting'), null);
    assert.ok(Array.from(row.querySelectorAll<HTMLInputElement>('input[placeholder="e.g. 1000"]')).every((i) => i.disabled));
    await page.unmount();
  });

  it('Costing\'s grid (no cutting row) keeps its read-only drums button', async () => {
    lines = [line()];
    let opened = 0;
    const page = await mount(
      <TechQuoteCableGrid
        lines={lines}
        canEdit={false}
        busyLineId={null}
        onSaveDescription2={() => undefined}
        onSaveRequiredLength={() => undefined}
        onOpenCutting={() => (opened += 1)}
        onUploadTds={() => undefined}
        onDownloadTds={() => undefined}
        onRemoveTds={() => undefined}
        onDelete={() => undefined}
      />
    );
    assert.equal(page.all('[data-testid="techquote-cutting-row"]').length, 0);
    await page.click(page.byTestId('techquote-open-cutting'));
    assert.equal(opened, 1);
    await page.unmount();
  });
});
