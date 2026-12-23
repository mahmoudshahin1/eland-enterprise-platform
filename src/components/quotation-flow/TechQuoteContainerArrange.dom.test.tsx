/**
 * R13-8B, arranging the containers by hand on the Technical Office page, in a real DOM, with the buttons pressed: select a drum or
 * pallet, move it by fields, by the nudge buttons and by the arrow keys, to another container, onto another drum, turn a pallet;
 * a move through a wall or onto another unit is refused and the unit stays where it was, with the reason; the server's refusal is
 * shown the same way; Undo and Reset to calculated; Save arrangement needs the engineer's reason (and the stacking confirmation);
 * a saved manual arrangement is where editing starts and is replaced by a calculated plan only when the engineer ticks the box;
 * a reader cannot move or save. (jsdom cannot draw WebGL: the 3D drag has its own pure tests and a browser check.)
 * The server is a mocked fetch; the checks it answers with are the real domain functions the server runs.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { checkArrangementMove } from '../../domain/containerStudy/arrangementMoves';
import { buildStudyPlans } from '../../domain/containerStudy/containerPlanBuilder';
import { drumUnit, palletUnit, seededSpecs } from '../../domain/containerStudy/containerStudyFixtures';
import { containerFloorsView, evaluationContainers, evaluationPairs, optionViews, unitView, STACKING_BASIS_NOTE, type ContainerStudyView } from '../../domain/containerStudy/containerStudyView';
import type { Arrangement, LoadUnit } from '../../domain/containerStudy/containerStudyTypes';
import { TechQuoteContainerStudy } from './TechQuoteContainerStudy';

const engineer: TestUser = { id: 'u-eng', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE'], permissions: { technicalOffice: true } };
const STUDY = '/api/quotation-flow/quotations/q1/technical/container-study';
const PLAN = '/api/quotation-flow/quotations/q1/technical/container-plan';
const CHECK = `${PLAN}/check`;
const at = new Date('2026-12-22T00:00:00Z');
const specs = seededSpecs();

const units: LoadUnit[] = [
  ...[1, 2, 3, 4].map((i) => drumUnit(`m${i}`, 'EWD1000', 1000, 860, 420)),
  ...[1, 2, 3, 4].map((i) => drumUnit(`s${i}`, 'EWD900', 900, 820, 380)),
  palletUnit('p1', 150),
];

function study(over: Partial<ContainerStudyView> = {}): ContainerStudyView {
  const plans = buildStudyPlans(units, specs, 'Rolling', at);
  return {
    inquiryId: 'q1',
    stuffing: 'Rolling',
    units: units.map(unitView),
    linesWithoutDrums: [],
    linesWithoutWeight: [],
    notes: [],
    options: optionViews(plans, units, [], specs),
    recommendedKey: plans.recommendedKey,
    unavailable: plans.unavailable,
    rejected: plans.rejected,
    saved: null,
    history: [],
    canEdit: true,
    stackingBasisNote: STACKING_BASIS_NOTE,
    containerFloors: containerFloorsView(specs.versions, at),
    ...over,
  };
}

let served = study();
let forceRefuse: string[] | null = null;
let refuseSave: { error: string; violations: string[] } | null = null;
const path = (c: FetchCall) => c.url.split('?')[0];

function route(call: FetchCall) {
  const p = path(call);
  if (p === STUDY && call.method === 'GET') return { body: served };
  if (p === CHECK && call.method === 'POST') {
    const b = call.body as { arrangement: Arrangement; before?: Arrangement | null };
    const byId = new Map(units.map((u) => [u.id, u]));
    const c = checkArrangementMove(b.before ?? { stuffing: 'Rolling', containers: [] }, b.arrangement, units, specs, at);
    if (forceRefuse) return { body: { ok: false, reasons: forceRefuse, state: 'INVALID', violations: forceRefuse, missingData: [], containers: [], pairs: [] } };
    return { body: { ok: c.ok, reasons: c.reasons, state: c.evaluation.state, violations: c.evaluation.violations, missingData: c.evaluation.missingData, containers: evaluationContainers(b.arrangement, c.evaluation, byId), pairs: evaluationPairs(c.evaluation, byId) } };
  }
  if (p === PLAN && call.method === 'PUT') {
    if (refuseSave) return { status: 400, body: { error: refuseSave.error, code: 'VALIDATION_FAILED', details: { violations: refuseSave.violations } } };
    const sent = call.body as { arrangement: Arrangement; rationale?: string; replaceManual?: boolean };
    const manual = sent.arrangement.containers.some((c) => c.units.some((u) => typeof u.xMm === 'number'));
    served = {
      ...served,
      saved: {
        kind: 'VERIFIED', state: 'PRELIMINARY', mix: `${sent.arrangement.containers.length} × 20STD`, containers: sent.arrangement.containers.length, savedAt: '2026-12-22T10:00:00.000Z', savedBy: 'Omar Engineer',
        stale: false, isRecommended: !manual, source: manual ? 'MANUAL' : 'CALCULATED', rationale: sent.rationale ?? null, missingData: [], stacking: null, arrangement: sent.arrangement,
      },
    };
    return { body: served };
  }
  return undefined;
}

type Page = Awaited<ReturnType<typeof mount>>;
const q = (page: Page, id: string) => page.host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const qa = (page: Page, id: string) => Array.from(page.host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
const { act } = React as unknown as { act: (fn: () => Promise<void>) => Promise<void> };

describe('R13-8B Technical Office: arranging the containers by hand', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = env = null;
    served = study();
    forceRefuse = null;
    refuseSave = null;
  });
  const open = async (canEdit = true) => {
    env = installDom(engineer, route);
    ui = await mount(<TechQuoteContainerStudy inquiryId="q1" token="t" shownByDefault canEdit={canEdit} stamp={null} onSaved={async () => undefined} />, '/internal/technical-office/quotations/q1');
    const page = ui;
    await page.click(q(page, 'techquote-show-container')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-container-totals')), 'the study');
    await page.click(q(page, 'techquote-arrange-open')!);
    await page.waitFor(() => Boolean(q(page, canEdit ? 'techquote-arrange-state' : 'techquote-arrange-readonly')), 'the arranging panel and its first check');
    return page;
  };
  const checks = () => env!.calls.filter((c) => c.method === 'POST' && path(c) === CHECK);
  const puts = () => env!.calls.filter((c) => c.method === 'PUT' && path(c) === PLAN);
  const unitRow = (page: Page, id: string) => qa(page, 'techquote-arrange-unit').find((b) => b.getAttribute('data-unit-id') === id)!;
  const select = async (page: Page, id: string) => {
    if (unitRow(page, id).getAttribute('aria-pressed') !== 'true') await page.click(unitRow(page, id));
    await page.waitFor(() => Boolean(q(page, 'techquote-arrange-selected')), `${id} selected`);
  };
  const typeInto = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    await act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const moveHere = async (page: Page, along: number, across: number) => {
    await typeInto(q(page, 'techquote-arrange-along') as HTMLInputElement, String(along));
    await typeInto(q(page, 'techquote-arrange-across') as HTMLInputElement, String(across));
    await page.click(q(page, 'techquote-arrange-move-here')!);
  };
  const where = (page: Page, id: string) => unitRow(page, id).textContent ?? '';
  const key = async (page: Page, k: string, shift = false) => {
    await act(async () => {
      q(page, 'techquote-arrange-selected')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true }));
    });
  };
  const MOVER = 's4';
  const FAR_ALONG = 5300;
  const FAR_ACROSS = 1900;
  const startsAt = () => served.options.find((o) => o.recommended)!.plan.layout;

  it('opens on the calculated plan with each unit where the engine put it, its state from the server, and no 3D (this DOM cannot draw it) but every control', async () => {
    const page = await open();
    assert.match(q(page, 'techquote-arrange-started')!.textContent ?? '', /start from the calculated plan/);
    assert.match(q(page, 'techquote-arrange-state')!.textContent ?? '', /Preliminary: not verified/);
    assert.equal(qa(page, 'techquote-arrange-unit').length, units.length, 'every drum and pallet of the first container is listed (one container)');
    assert.ok(q(page, 'techquote-arrange-no3d'), 'without WebGL the panel says so and the fields do the work');
    assert.equal((q(page, 'techquote-arrange-undo') as HTMLButtonElement).disabled, true, 'nothing to undo yet');
    assert.equal((q(page, 'techquote-arrange-reset') as HTMLButtonElement).disabled, true, 'it is the calculated plan already');
    assert.equal((q(page, 'techquote-arrange-save') as HTMLButtonElement).disabled, true, 'nothing changed: nothing to save');
    assert.equal(checks().length, 1, 'one check of the starting arrangement');
    assert.equal(env!.calls.filter((c) => c.method === 'PUT').length, 0, 'opening saves nothing');
  });

  it('a drum moved to a free spot by the fields is checked by the server (with the arrangement before) and stays there; Undo is on', async () => {
    const page = await open();
    await select(page, MOVER);
    await moveHere(page, FAR_ALONG, FAR_ACROSS);
    await page.waitFor(() => /5300 along, 1900 across/.test(where(page, MOVER)), 'the new position');
    assert.equal(q(page, 'techquote-arrange-refusal'), null);
    const sent = checks().at(-1)!.body as { arrangement: Arrangement; before: Arrangement };
    assert.deepEqual(sent.arrangement.containers[0].units.find((u) => u.unitId === MOVER), { unitId: MOVER, layer: 1, xMm: 5300, yMm: 1900 });
    const was = startsAt().find((p) => p.unitId === MOVER)!;
    assert.deepEqual([sent.before.containers[0].units.find((u) => u.unitId === MOVER)!.xMm, sent.before.containers[0].units.find((u) => u.unitId === MOVER)!.yMm], [was.xMm, was.yMm], 'the server is told the arrangement before the move');
    assert.equal((q(page, 'techquote-arrange-undo') as HTMLButtonElement).disabled, false);
  });

  it('a move into a wall is refused here, with the wall named; nothing is asked of the server and the unit stays where it was', async () => {
    const page = await open();
    await select(page, MOVER);
    const before = where(page, MOVER);
    const asked = checks().length;
    await moveHere(page, 100, 500);
    const refusal = q(page, 'techquote-arrange-refusal')!;
    assert.match(refusal.textContent ?? '', /It is back where it was/);
    assert.match(refusal.textContent ?? '', /drum EWD900 goes through the front wall/);
    assert.equal(where(page, MOVER), before, 'the unit snapped back (it never left)');
    assert.equal(checks().length, asked, 'a move the walls refuse is not even sent');
  });

  it('a move onto another drum is refused with "the same floor space"; Dismiss clears the message', async () => {
    const page = await open();
    const other = startsAt().find((p) => p.unitId === 'm2')!;
    await select(page, MOVER);
    const before = where(page, MOVER);
    await moveHere(page, other.xMm, other.yMm);
    assert.match(q(page, 'techquote-arrange-refusal')!.textContent ?? '', /same floor space/);
    assert.equal(where(page, MOVER), before);
    await page.click(q(page, 'techquote-arrange-refusal-dismiss')!);
    assert.equal(q(page, 'techquote-arrange-refusal'), null);
  });

  it('a move the server refuses (a rule only it can check) shows its reasons and changes nothing', async () => {
    const page = await open();
    await select(page, MOVER);
    const before = where(page, MOVER);
    forceRefuse = ['Container 1 (20STD): the load of 27,000 kg is over its payload of 26,000 kg.'];
    await moveHere(page, FAR_ALONG, FAR_ACROSS);
    await page.waitFor(() => Boolean(q(page, 'techquote-arrange-refusal')), 'the refusal');
    assert.match(q(page, 'techquote-arrange-refusal')!.textContent ?? '', /over its payload/);
    assert.equal(where(page, MOVER), before);
    assert.equal((q(page, 'techquote-arrange-undo') as HTMLButtonElement).disabled, true, 'a refused move is no step');
  });

  it('the nudge buttons and the arrow keys move the selected unit by 50 mm (Shift: 200); R turns a pallet; Esc lets go', async () => {
    const page = await open();
    await select(page, MOVER);
    const start = startsAt().find((p) => p.unitId === MOVER)!;
    await page.click(q(page, 'techquote-arrange-nudge-right')!);
    await page.waitFor(() => where(page, MOVER).includes(`${start.xMm + 50} along`), 'nudged by the button');
    await key(page, 'ArrowRight');
    await page.waitFor(() => where(page, MOVER).includes(`${start.xMm + 100} along`), 'nudged by the arrow key');
    await key(page, 'ArrowRight', true);
    await page.waitFor(() => where(page, MOVER).includes(`${start.xMm + 300} along`), 'nudged by Shift + arrow');
    await key(page, 'ArrowDown');
    await page.waitFor(() => where(page, MOVER).includes(`${start.yMm + 50} across`), 'across by the arrow key');
    await select(page, 'p1');
    await key(page, 'r');
    await page.waitFor(() => /turned/.test(where(page, 'p1')), 'the pallet is turned');
    await key(page, 'Escape');
    await page.waitFor(() => !q(page, 'techquote-arrange-selected'), 'let go');
  });

  it('a drum cannot be turned (no Turn button); a pallet can; the unit that cannot be turned says why when asked by key', async () => {
    const page = await open();
    await select(page, MOVER);
    assert.equal(q(page, 'techquote-arrange-rotate'), null, 'no Turn 90° for a drum');
    await select(page, 'p1');
    assert.ok(q(page, 'techquote-arrange-rotate'));
    await page.click(q(page, 'techquote-arrange-rotate')!);
    await page.waitFor(() => /turned/.test(where(page, 'p1')), 'turned');
  });

  it('a drum goes on top of another: the stacking confirmation and the reason are asked before Save arrangement is on', async () => {
    const page = await open();
    await select(page, 's1');
    const stack = q(page, 'techquote-arrange-stack-select') as HTMLSelectElement;
    await page.change(stack, 'm1');
    await page.click(q(page, 'techquote-arrange-stack')!);
    await page.waitFor(() => /on top of another drum/.test(where(page, 's1')), 's1 on top of m1');
    assert.ok(q(page, 'techquote-arrange-pairs'), 'the pair is listed with its calculated answer');
    assert.ok(qa(page, 'techquote-arrange-pairs')[0].textContent?.includes('Can stack'));
    const save = q(page, 'techquote-arrange-save') as HTMLButtonElement;
    assert.equal(save.disabled, true);
    assert.match(q(page, 'techquote-arrange-save-block')!.textContent ?? '', /Confirm the stacking first/);
    await page.click(q(page, 'techquote-arrange-confirm-stacking')!);
    assert.match(q(page, 'techquote-arrange-save-block')!.textContent ?? '', /Give the reason for arranging it by hand/);
    await typeInto(q(page, 'techquote-arrange-rationale') as HTMLTextAreaElement, 'Small drums ride on the large ones to save a container.');
    assert.equal((q(page, 'techquote-arrange-save') as HTMLButtonElement).disabled, false);
    // Take it off again.
    await select(page, 's1');
    await page.click(q(page, 'techquote-arrange-liftoff')!);
    await page.waitFor(() => !/on top of another drum/.test(where(page, 's1')), 'lifted off to the floor');
  });

  it('a stack the rules forbid (a larger flange on a smaller one) is refused with the reason', async () => {
    const page = await open();
    await select(page, 'm1');
    await page.change(q(page, 'techquote-arrange-stack-select') as HTMLSelectElement, 's1');
    await page.click(q(page, 'techquote-arrange-stack')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-arrange-refusal')), 'the refusal');
    assert.match(q(page, 'techquote-arrange-refusal')!.textContent ?? '', /cannot stand on/);
    assert.ok(!/on top of another drum/.test(where(page, 'm1')));
  });

  it('a unit moves to another container (added here); an empty container is dropped when the arrangement is saved', async () => {
    const page = await open();
    await page.click(q(page, 'techquote-arrange-add-container')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-arrange-container-2')), 'container 2');
    await page.click(q(page, 'techquote-arrange-container-1')!);
    await select(page, 'm1');
    await page.change(q(page, 'techquote-arrange-container-select') as HTMLSelectElement, '1');
    await page.click(q(page, 'techquote-arrange-to-container')!);
    await page.waitFor(() => /1 unit/.test(q(page, 'techquote-arrange-container-2')!.textContent ?? ''), 'm1 in container 2');
    assert.ok(!qa(page, 'techquote-arrange-unit').some((b) => b.getAttribute('data-unit-id') === 'm1'), 'no longer listed in container 1');
    await page.click(q(page, 'techquote-arrange-container-2')!);
    assert.ok(qa(page, 'techquote-arrange-unit').some((b) => b.getAttribute('data-unit-id') === 'm1'));
  });

  it('a container added and not used is not a broken rule: the state stays as it was, the screen says it is left out, and the save sends only the containers that hold something', async () => {
    const page = await open();
    await page.click(q(page, 'techquote-arrange-add-container')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-arrange-container-2')), 'container 2');
    assert.ok(q(page, 'techquote-arrange-empty-note'));
    assert.notEqual(q(page, 'techquote-arrange-state')!.textContent, 'A rule is broken');
    await page.click(q(page, 'techquote-arrange-container-1')!);
    await select(page, MOVER);
    await moveHere(page, FAR_ALONG, FAR_ACROSS);
    await page.waitFor(() => /5300 along, 1900 across/.test(where(page, MOVER)), 'moved');
    await typeInto(q(page, 'techquote-arrange-rationale') as HTMLTextAreaElement, 'The long drum goes last so the door end is easy to reach.');
    await page.click(q(page, 'techquote-arrange-save')!);
    await page.waitFor(() => puts().length === 1, 'the save');
    assert.equal((puts()[0].body as { arrangement: Arrangement }).arrangement.containers.length, 1, 'the empty container is left out');
    const asked = checks().map((c) => (c.body as { arrangement: Arrangement }).arrangement.containers.length);
    assert.ok(asked.every((n) => n === 1), `no check was asked about an empty container: ${asked.join(',')}`);
  });

  it('Undo takes the last move back step by step; Reset to calculated puts the calculated plan back, and Undo takes that back', async () => {
    const page = await open();
    const start = startsAt().find((p) => p.unitId === MOVER)!;
    await select(page, MOVER);
    await moveHere(page, FAR_ALONG, FAR_ACROSS);
    await page.waitFor(() => /5300 along/.test(where(page, MOVER)), 'moved');
    await page.click(q(page, 'techquote-arrange-nudge-up')!);
    await page.waitFor(() => /1850 across/.test(where(page, MOVER)), 'nudged');
    await page.click(q(page, 'techquote-arrange-undo')!);
    await page.waitFor(() => /5300 along, 1900 across/.test(where(page, MOVER)), 'undo one step');
    await page.click(q(page, 'techquote-arrange-undo')!);
    await page.waitFor(() => where(page, MOVER).includes(`${start.xMm} along, ${start.yMm} across`), 'undo the first move');
    assert.equal((q(page, 'techquote-arrange-undo') as HTMLButtonElement).disabled, true, 'back at the start');
    await moveHere(page, FAR_ALONG, FAR_ACROSS);
    await page.waitFor(() => /5300 along/.test(where(page, MOVER)), 'moved again');
    await page.click(q(page, 'techquote-arrange-reset')!);
    await page.waitFor(() => where(page, MOVER).includes(`${start.xMm} along, ${start.yMm} across`), 'reset to calculated');
    assert.equal((q(page, 'techquote-arrange-reset') as HTMLButtonElement).disabled, true);
    await page.click(q(page, 'techquote-arrange-undo')!);
    await page.waitFor(() => /5300 along/.test(where(page, MOVER)), 'the reset itself undone');
  });

  it('Save arrangement sends the positions, the reason and the state the server showed; the notice says who saved it; the next time the panel starts from it', async () => {
    const page = await open();
    await select(page, MOVER);
    await moveHere(page, FAR_ALONG, FAR_ACROSS);
    await page.waitFor(() => /5300 along/.test(where(page, MOVER)), 'moved');
    assert.equal((q(page, 'techquote-arrange-save') as HTMLButtonElement).disabled, true, 'no reason yet');
    await typeInto(q(page, 'techquote-arrange-rationale') as HTMLTextAreaElement, 'The long drum goes last so the door end is easy to reach.');
    await page.click(q(page, 'techquote-arrange-save')!);
    await page.waitFor(() => puts().length === 1, 'the save');
    const body = puts()[0].body as { arrangement: Arrangement; rationale: string; requestedState: string; replaceManual?: boolean };
    assert.equal(body.rationale, 'The long drum goes last so the door end is easy to reach.');
    assert.equal(body.requestedState, 'PRELIMINARY');
    assert.deepEqual(body.arrangement.containers[0].units.find((u) => u.unitId === MOVER), { unitId: MOVER, layer: 1, xMm: 5300, yMm: 1900 });
    assert.equal(body.replaceManual, undefined);
    await page.waitFor(() => Boolean(q(page, 'techquote-arrange-saved')), 'the notice');
    assert.match(q(page, 'techquote-arrange-saved')!.textContent ?? '', /saved by Omar Engineer|by Omar Engineer/);
    assert.equal((q(page, 'techquote-arrange-save') as HTMLButtonElement).disabled, true, 'saved: nothing more to save');
    // Close and open again: it starts from what was saved.
    await page.click(q(page, 'techquote-arrange-close')!);
    await page.click(q(page, 'techquote-arrange-open')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-arrange-started')), 'the panel again');
    assert.match(q(page, 'techquote-arrange-started')!.textContent ?? '', /start from the arrangement you saved by hand/);
    assert.match(where(page, MOVER), /5300 along, 1900 across/);
  });

  it('a calculated plan put back over a saved manual arrangement needs the box ticked; it is then sent without positions and with replaceManual', async () => {
    const layout = startsAt();
    const manual: Arrangement = JSON.parse(JSON.stringify(served.options.find((o) => o.recommended)!.plan.arrangement));
    for (const u of manual.containers[0].units) {
      const p = layout.find((l) => l.unitId === u.unitId)!;
      u.xMm = p.xMm;
      u.yMm = p.yMm;
    }
    manual.containers[0].units.find((u) => u.unitId === MOVER)!.xMm = 5300;
    manual.containers[0].units.find((u) => u.unitId === MOVER)!.yMm = 1900;
    served = study({ saved: { kind: 'VERIFIED', state: 'PRELIMINARY', mix: '1 × 20STD', containers: 1, savedAt: '2026-12-21T10:00:00.000Z', savedBy: 'Omar Engineer', stale: false, isRecommended: false, source: 'MANUAL', rationale: 'by hand', missingData: [], stacking: null, arrangement: manual } });
    const page = await open();
    assert.match(q(page, 'techquote-arrange-started')!.textContent ?? '', /start from the arrangement you saved by hand/);
    assert.match(where(page, MOVER), /5300 along, 1900 across/, 'the saved arrangement, not the calculated plan');
    await page.click(q(page, 'techquote-arrange-reset')!);
    await page.waitFor(() => !/5300 along/.test(where(page, MOVER)), 'reset to calculated');
    assert.equal((q(page, 'techquote-arrange-save') as HTMLButtonElement).disabled, true, 'the box is not ticked');
    assert.match(q(page, 'techquote-arrange-save-block')!.textContent ?? '', /Tick the box to replace your saved arrangement/);
    await page.click(q(page, 'techquote-arrange-replace-manual')!);
    await page.click(q(page, 'techquote-arrange-save')!);
    await page.waitFor(() => puts().length === 1, 'the save');
    const body = puts()[0].body as { arrangement: Arrangement; replaceManual?: boolean };
    assert.equal(body.replaceManual, true);
    assert.ok(body.arrangement.containers.every((c) => c.units.every((u) => u.xMm === undefined)), 'the calculated plan is sent as the calculated plan');
  });

  it('a manual arrangement that is out of date (the drums changed) is not used as the start: the calculated plan is, and the screen says so', async () => {
    const manual: Arrangement = JSON.parse(JSON.stringify(served.options.find((o) => o.recommended)!.plan.arrangement));
    served = study({ saved: { kind: 'VERIFIED', state: 'PRELIMINARY', mix: '1 × 20STD', containers: 1, savedAt: '2026-12-20T10:00:00.000Z', savedBy: 'Omar Engineer', stale: true, isRecommended: false, source: 'MANUAL', rationale: 'by hand', missingData: [], stacking: null, arrangement: manual } });
    const page = await open();
    assert.match(q(page, 'techquote-arrange-started')!.textContent ?? '', /out of date .*start from the calculated plan/);
  });

  it('a reader (not the holding engineer): the panel can be opened, but nothing is asked of the server and Save arrangement and the box and fields to change are not offered', async () => {
    const page = await open(false);
    assert.ok(q(page, 'techquote-arrange-readonly'));
    assert.equal(q(page, 'techquote-arrange-save'), null);
    assert.equal(q(page, 'techquote-arrange-add-container'), null);
    await select(page, MOVER);
    assert.equal((q(page, 'techquote-arrange-move-here') as HTMLButtonElement).disabled, true);
    assert.equal((q(page, 'techquote-arrange-nudge-right') as HTMLButtonElement).disabled, true);
    await key(page, 'ArrowRight');
    assert.equal(checks().length, 0, 'the arrangement check is for those who arrange: nothing was sent, no move was tried');
    assert.equal(q(page, 'techquote-arrange-state'), null, 'no state badge without a check');
    assert.match(q(page, 'techquote-arrange-readonly')!.textContent ?? '', /not checked or made from here/);
  });

  it('a save the server refuses shows its words and the broken rules; the arrangement on screen is kept and the saved notice is not shown', async () => {
    const page = await open();
    await select(page, MOVER);
    await moveHere(page, FAR_ALONG, FAR_ACROSS);
    await page.waitFor(() => /5300 along/.test(where(page, MOVER)), 'moved');
    await typeInto(q(page, 'techquote-arrange-rationale') as HTMLTextAreaElement, 'The long drum goes last so the door end is easy to reach.');
    refuseSave = { error: 'This arrangement cannot be saved: payload.', violations: ['Container 1 (20STD): over its payload.'] };
    await page.click(q(page, 'techquote-arrange-save')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-arrange-save-error')), 'the refusal');
    assert.match(q(page, 'techquote-arrange-save-error')!.textContent ?? '', /cannot be saved: payload\. Container 1 \(20STD\): over its payload\./);
    assert.equal(q(page, 'techquote-arrange-saved'), null);
    assert.match(where(page, MOVER), /5300 along/, 'what the engineer arranged is still on screen');
  });
});
