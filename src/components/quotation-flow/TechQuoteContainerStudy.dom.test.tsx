/**
 * R13-8A, the container study on the Technical Office page in a real DOM, with its buttons pressed: Show container study works the
 * study out on the server (a read); every plan is labelled PRELIMINARY or FINAL as the server says; each drum shows CAN STACK,
 * CANNOT STACK or NOT CHECKED; the engineer may look at the stacked plan and confirm it (never over CANNOT STACK) and Save plan sends
 * the arrangement; a plan that is not the recommended one asks for a reason; a refusal shows the server's words and the missing data;
 * a reader sees no Save plan. The server is a mocked fetch; the study it sends is made by the real domain code.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { buildStudyPlans } from '../../domain/containerStudy/containerPlanBuilder';
import { drumUnit, fullSpecs, palletUnit, seededSpecs } from '../../domain/containerStudy/containerStudyFixtures';
import { containerFloorsView, optionViews, unitView, STACKING_BASIS_NOTE, type ContainerStudyView } from '../../domain/containerStudy/containerStudyView';
import type { ContainerSpecs, LoadUnit } from '../../domain/containerStudy/containerStudyTypes';
import type { TechnicalContainerStudyStamp } from '../../services/quotationFlowApiService';
import { TechQuoteContainerStudy } from './TechQuoteContainerStudy';

const engineer: TestUser = { id: 'u-eng', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE'], permissions: { technicalOffice: true } };
const STUDY = '/api/quotation-flow/quotations/q1/technical/container-study';
const PLAN = '/api/quotation-flow/quotations/q1/technical/container-plan';
const at = new Date('2026-12-22T00:00:00Z');

function study(units: LoadUnit[], specs: ContainerSpecs = seededSpecs(), over: Partial<ContainerStudyView> = {}): ContainerStudyView {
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

const eight = [
  ...[1, 2, 3, 4].map((i) => drumUnit(`m${i}`, 'EWD1000', 1000, 860, 420)),
  ...[1, 2, 3, 4].map((i) => drumUnit(`s${i}`, 'EWD900', 900, 820, 380)),
];

let served: ContainerStudyView = study(eight);
let refuse: { status: number; error: string; details?: Record<string, unknown> } | null = null;

const path = (c: FetchCall) => c.url.split('?')[0];
function route(call: FetchCall) {
  const p = path(call);
  if (p === STUDY && call.method === 'GET') return { body: served };
  if (p === PLAN && call.method === 'PUT') {
    if (refuse) return { status: refuse.status, body: { error: refuse.error, code: 'VALIDATION_FAILED', ...(refuse.details ? { details: refuse.details } : {}) } };
    const sent = call.body as { arrangement: ContainerStudyView['options'][0]['plan']['arrangement'] };
    return { body: { ...served, saved: { kind: 'VERIFIED', state: 'PRELIMINARY', mix: '1 × 40STD', containers: sent.arrangement.containers.length, savedAt: '2026-12-22T10:00:00.000Z', savedBy: 'Omar Engineer', stale: false, isRecommended: true, rationale: null, missingData: [], stacking: null, arrangement: sent.arrangement } } };
  }
  return undefined;
}

type Page = Awaited<ReturnType<typeof mount>>;
const q = (page: Page, id: string) => page.host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const qa = (page: Page, id: string) => Array.from(page.host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
const { act } = React as unknown as { act: (fn: () => Promise<void>) => Promise<void> };

describe('R13-8A Technical Office: the container study screen', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  let saved = 0;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = env = null;
    served = study(eight);
    refuse = null;
    saved = 0;
  });
  const open = async (props: Partial<React.ComponentProps<typeof TechQuoteContainerStudy>> = {}) => {
    env = installDom(engineer, route);
    ui = await mount(<TechQuoteContainerStudy inquiryId="q1" token="t" shownByDefault canEdit stamp={null} onSaved={async () => void (saved += 1)} {...props} />, '/internal/technical-office/quotations/q1');
    return ui;
  };
  const show = async (page: Page) => {
    await page.click(q(page, 'techquote-show-container')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-container-totals')), 'the study');
  };
  const puts = () => env!.calls.filter((c) => c.method === 'PUT' && path(c) === PLAN);
  const typeInto = async (el: HTMLTextAreaElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    await act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('nothing is worked out until the button is pressed; pressing it reads the study and labels the plan "Preliminary: not verified"', async () => {
    const page = await open();
    assert.equal(env!.calls.filter((c) => path(c) === STUDY).length, 0, 'no request before the button');
    await show(page);
    assert.equal(env!.calls.filter((c) => path(c) === STUDY).length, 1);
    assert.equal(env!.calls.filter((c) => c.method !== 'GET').length, 0, 'showing the study saves nothing');
    assert.match(q(page, 'techquote-container-state')!.textContent ?? '', /Preliminary: not verified/);
    assert.ok(q(page, 'techquote-container-3d'));
    assert.match(q(page, 'techquote-container-totals')!.textContent ?? '', /Drums\s*8/);
    assert.ok(qa(page, 'techquote-container-unit-stacking').some((c) => /CAN STACK/.test(c.textContent ?? '')), 'with every weight known, a drum can be shown as CAN STACK');
    for (const t of ['MIXED', '20STD', '40STD', '40HQ', '40OT']) assert.ok(q(page, `techquote-container-type-${t}`), `${t} card`);
    assert.match(page.text(), /Recommended/);
    assert.match(q(page, 'techquote-container-missing')!.textContent ?? '', /Door width/);
    assert.equal(/freight|USD|EGP|price/i.test(q(page, 'techquote-container-plan')!.textContent ?? ''), false, 'no prices for the Technical Office');
  });

  it('every drum shows its stacking answer (CAN STACK, CANNOT STACK or NOT CHECKED), calculated from size and weight', async () => {
    served = study([...eight, drumUnit('big', 'EWD1900', 1900, 1000, 900), drumUnit('noweight', 'EWD800', 800, 700, null)]);
    const page = await open();
    await show(page);
    const words = qa(page, 'techquote-container-unit-stacking').map((c) => c.textContent ?? '');
    // Equal drums are one row with a count (the owner's word of 28 Dec), so the counts make up the ten drums.
    assert.equal(qa(page, 'techquote-container-unit-count').reduce((sum, c) => sum + Number(c.textContent), 0), 10);
    assert.equal(q(page, 'techquote-container-units')!.hasAttribute('open'), false, 'the table is closed until a person opens it');
    assert.ok(words.some((w) => /CANNOT STACK/.test(w)), 'the 1900 mm drum cannot stand on anything here');
    assert.ok(words.some((w) => /NOT CHECKED/.test(w)), 'with a drum of no known weight in the container, the payload cannot be checked: not checked, never a guess');
    assert.ok(!words.some((w) => /CAN STACK/.test(w)), 'nothing is called CAN STACK while a value is missing');
    assert.match(q(page, 'techquote-container-stacking-note')!.textContent ?? '', /Calculated from size and weight; no manufacturer load rating/);
  });

  it('Show it stacked, Confirm stacking and Save plan: the stacked plan is saved only after the confirmation, with confirmStacking in the request', async () => {
    const page = await open();
    await show(page);
    await page.click(q(page, 'techquote-container-stack-toggle')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-container-pairs')), 'the pairs');
    assert.ok(qa(page, 'techquote-container-pairs')[0].textContent?.includes('CAN STACK'));
    const save = q(page, 'techquote-container-save-plan') as HTMLButtonElement;
    assert.equal(save.disabled, true, 'not before the stacking is confirmed');
    assert.match(q(page, 'techquote-container-save')!.textContent ?? '', /Confirm the stacking first/);
    await page.click(q(page, 'techquote-container-confirm-stacking')!);
    assert.equal((q(page, 'techquote-container-save-plan') as HTMLButtonElement).disabled, false);
    await page.click(q(page, 'techquote-container-save-plan')!);
    await page.waitFor(() => puts().length === 1, 'the save');
    const body = puts()[0].body as { arrangement: { containers: Array<{ units: Array<{ layer: number }> }> }; confirmStacking: boolean; requestedState: string };
    assert.equal(body.confirmStacking, true);
    assert.equal(body.requestedState, 'PRELIMINARY', 'the state asked for is the one the server showed');
    assert.ok(body.arrangement.containers.some((c) => c.units.some((u) => u.layer === 2)));
    await page.waitFor(() => Boolean(q(page, 'techquote-container-saved')), 'the saved notice');
    assert.equal(saved, 1, 'the page is told to read the quotation again');
  });

  it('Confirm stacking is off while any pair cannot stack: nobody can confirm it', async () => {
    const o = study(eight);
    const rec = o.options.find((x) => x.recommended)!;
    // The server says one pair of the stacked plan CANNOT STACK.
    rec.stacked = { ...rec.stacked!, pairs: rec.stacked!.pairs.map((p, i) => (i === 0 ? { ...p, result: 'CANNOT_STACK' as const, reasons: ['The flange of drum A is larger than the flange of drum B.'] } : p)) };
    served = o;
    const page = await open();
    await show(page);
    await page.click(q(page, 'techquote-container-stack-toggle')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-container-confirm-stacking')), 'the button');
    assert.equal((q(page, 'techquote-container-confirm-stacking') as HTMLButtonElement).disabled, true);
    assert.match(q(page, 'techquote-container-pairs')!.textContent ?? '', /CANNOT STACK.*flange of drum A is larger/);
  });

  it('a plan that is not the recommended one asks for the reason (10 characters) before Save plan, and sends it', async () => {
    const page = await open();
    await show(page);
    const rec = served.options.find((o) => o.recommended)!;
    const other = served.options.find((o) => !o.recommended && o.plan.mix !== rec.plan.mix)!;
    await page.click(q(page, `techquote-container-type-${other.mixed ? 'MIXED' : other.key.replace('SINGLE-', '')}`)!);
    await page.waitFor(() => Boolean(q(page, 'techquote-container-rationale')), 'the reason box');
    assert.equal((q(page, 'techquote-container-save-plan') as HTMLButtonElement).disabled, true);
    await typeInto(q(page, 'techquote-container-rationale') as HTMLTextAreaElement, 'The customer wants one type only.');
    await page.click(q(page, 'techquote-container-save-plan')!);
    await page.waitFor(() => puts().length === 1, 'the save');
    assert.equal((puts()[0].body as { rationale: string }).rationale, 'The customer wants one type only.');
  });

  it('a refusal shows the server’s words and the missing data it listed; nothing is shown as saved', async () => {
    refuse = { status: 422, error: 'A FINAL plan needs every value and every check: 2 items are missing.', details: { missingData: ['Container 1 (40HQ): Door width (container 40HQ)', 'Container 1 (40HQ): Floor uniform load rating (container 40HQ)'] } };
    const page = await open();
    await show(page);
    await page.click(q(page, 'techquote-container-save-plan')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-container-save-error')), 'the refusal');
    const text = q(page, 'techquote-container-save-error')!.textContent ?? '';
    assert.match(text, /A FINAL plan needs every value/);
    assert.match(text, /Door width \(container 40HQ\)/);
    assert.equal(q(page, 'techquote-container-saved'), null);
    assert.equal(saved, 0);
  });

  it('a FINAL plan is labelled "Final: verified" and its Save plan asks the server for FINAL', async () => {
    served = study([drumUnit('a', 'EWD1000', 1000, 860, 420), palletUnit('p', 300)], fullSpecs());
    const page = await open();
    await show(page);
    assert.match(q(page, 'techquote-container-state')!.textContent ?? '', /Final: verified/);
    await page.click(q(page, 'techquote-container-save-plan')!);
    await page.waitFor(() => puts().length === 1, 'the save');
    assert.equal((puts()[0].body as { requestedState: string }).requestedState, 'FINAL');
    assert.ok(qa(page, 'techquote-container-unit').some((r) => r.getAttribute('data-kind') === 'PALLET'), 'a pallet is in the table beside the drum');
    assert.match(page.text(), /Pallets are not stacked/);
  });

  it('a reader sees the study and no Save plan or Confirm stacking; the type that cannot be planned is listed with why', async () => {
    served = study(eight, seededSpecs({ '40OT': null }), { canEdit: false });
    const page = await open({ canEdit: false });
    await show(page);
    assert.equal(q(page, 'techquote-container-save-plan'), null);
    assert.equal(q(page, 'techquote-container-confirm-stacking'), null);
    assert.ok(q(page, 'techquote-container-readonly'));
    assert.match(q(page, 'techquote-container-unavailable')!.textContent ?? '', /40OT is not planned: 40OT: no verified specification/);
    assert.equal(q(page, 'techquote-container-type-40OT'), null);
  });

  it('the saved plan on the page is shown with its state; a plan saved before the checks reads "Legacy plan, not verified"; an out-of-date one says so', async () => {
    const stamp = (over: Partial<TechnicalContainerStudyStamp>): TechnicalContainerStudyStamp => ({ calculatedAt: '2026-12-20T08:00:00.000Z', calculatedBy: 'Omar Engineer', stale: false, plan: { containerTypeCode: '40HQ', containers: 2, selected: false }, ...over });
    const legacy = await open({ stamp: stamp({ legacy: true, state: null, mix: '2 × 40HQ' }) });
    assert.match(q(legacy, 'techquote-container-saved-line')!.textContent ?? '', /Legacy plan, not verified.*2 × 40HQ/);
    await ui!.unmount();
    env!.restore();
    const fin = await open({ stamp: stamp({ state: 'FINAL', mix: '1 × 40HQ + 1 × 20STD' }) });
    assert.match(q(fin, 'techquote-container-saved-line')!.textContent ?? '', /Final: verified.*1 × 40HQ \+ 1 × 20STD/);
    await ui!.unmount();
    env!.restore();
    const stale = await open({ stamp: stamp({ stale: true, state: 'PRELIMINARY' }) });
    assert.ok(q(stale, 'techquote-container-stale'));
  });

  it('no drums on the quotation: the screen says so and offers nothing to save', async () => {
    served = study([], seededSpecs(), { linesWithoutDrums: [1, 2] });
    const page = await open();
    await page.click(q(page, 'techquote-show-container')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-container-empty')), 'the empty note');
    assert.ok(q(page, 'techquote-container-empty'));
    assert.equal(q(page, 'techquote-container-save-plan'), null);
    assert.match(page.text(), /Lines 1, 2 have no drums yet/);
  });

  it('review fix 3: drums exist but no plan passes the checks: the refused plans are listed with their reasons, and "No drums yet" is not said', async () => {
    served = study([drumUnit('wide', 'EWD-WIDE', 1000, 3000, 500)]);
    assert.equal(served.options.length, 0, 'no plan is valid: the drum is wider than any container');
    const page = await open();
    await page.click(q(page, 'techquote-show-container')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-container-rejected')), 'the refused plans');
    assert.equal(q(page, 'techquote-container-empty'), null, 'not "No drums yet": there is a drum');
    assert.match(q(page, 'techquote-container-no-plan')!.textContent ?? '', /No plan passes the checks/);
    const reasons = qa(page, 'techquote-container-rejected-plan').map((x) => x.textContent ?? '');
    assert.ok(reasons.length >= 4, `every plan the engine made is listed: ${reasons.length}`);
    assert.ok(reasons.every((r) => /wider than the container|roof opening/.test(r)), reasons.join(' | '));
    assert.equal(q(page, 'techquote-container-save-plan'), null, 'nothing to save');
  });

  it('review fix 3: a plan is on offer and another was refused: the refused one is still listed with its reason', async () => {
    served = study([drumUnit('tall', 'EWD2600', 2600, 1000, 1200)], fullSpecs());
    assert.ok(served.options.length > 0 && served.rejected.length > 0);
    const page = await open();
    await page.click(q(page, 'techquote-show-container')!);
    await page.waitFor(() => Boolean(q(page, 'techquote-container-rejected')), 'the refused plans');
    assert.ok(q(page, 'techquote-container-totals'), 'the 40OT plan is on offer');
    assert.equal(q(page, 'techquote-container-no-plan'), null);
    assert.match(q(page, 'techquote-container-rejected')!.textContent ?? '', /higher than the container/);
  });
});

