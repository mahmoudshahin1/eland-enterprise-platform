/**
 * R13-7A, the Master Data tabs in a real DOM, with their buttons pressed: Packing Options (the pallet, the spools and coils, the
 * rules), Drum Safety Data and Container Safety Data. A reader sees them without any change button; a changer adds, edits a
 * draft, verifies, retires; a refusal shows the server's words.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../dashboard/domTestHarness';
import { ContainerSafetyPanel } from './ContainerSafetyPanel';
import { DrumSafetyPanel } from './DrumSafetyPanel';
import { PackingOptionsPanel } from './PackingOptionsPanel';

const manager: TestUser = { id: 'u-mgr', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true, masterData: true } };

let canEdit = true;
let canApprove = true;
let footprintApproved = false;
let refuse: string | null = null;
let drumVersions: Array<Record<string, unknown>> = [];
let containerVersions: Array<Record<string, unknown>> = [];

const rule = (n: number, over: Record<string, unknown> = {}) => ({
  id: `po${n}`,
  sourceTable: 1,
  sequence: n,
  family: null,
  construction: null,
  sizeLabel: '1x2.5',
  minConductorSizeMm2: null,
  maxConductorSizeMm2: null,
  minDiameterMm: null,
  maxDiameterMm: null,
  packingKind: 'COIL',
  coilType: 'PLYWOOD_SPOOL',
  drumCode: null,
  item: { id: 'pi1', code: 'PWD02', itemType: 'PLYWOOD_SPOOL', label: 'PWD02', outerDiameterMm: 300, barrelMm: 145, heightMm: 150, emptyWeightKg: null },
  pieceLengthM: 500,
  piecesPerPallet: 48,
  maxLengthM: null,
  maxWeightKg: null,
  isDefault: false,
  validFrom: '2020-01-01T00:00:00.000Z',
  validTo: null,
  ...over,
});

const master = () => ({
  access: { canRead: true, canEdit },
  canApproveFootprint: canApprove,
  rules: [rule(1), rule(2, { id: 'po2', sizeLabel: '1x4', validTo: '2021-01-01T00:00:00.000Z' })],
  items: [
    { id: 'pi1', code: 'PWD02', itemType: 'PLYWOOD_SPOOL', label: 'PWD02', outerDiameterMm: 300, barrelMm: 145, heightMm: 150, emptyWeightKg: null },
    { id: 'pi2', code: 'AIR-230x40', itemType: 'AIR_COIL', label: 'Air coil 230 x 40', outerDiameterMm: 230, barrelMm: null, heightMm: 40, emptyWeightKg: null },
  ],
  pallet: { versionNo: 1, maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800, footprintStatus: footprintApproved ? 'APPROVED' : 'PENDING_APPROVAL', emptyWeightKg: null, ownHeightMm: null, maxPayloadKg: null },
  palletHistory: [{ versionNo: 1 }],
  drums: canEdit ? [{ drumCode: 'EWD630', drumType: 'Wood Reel', description: null }] : [],
});

const path = (c: FetchCall) => c.url.split('?')[0];

function route(call: FetchCall) {
  const p = path(call);
  const write = call.method !== 'GET';
  if (write && refuse) return { status: 422, body: { error: refuse, code: 'VALIDATION_FAILED' } };
  if (p === '/api/packing/master') return { body: master() };
  if (p.startsWith('/api/packing/options') || p === '/api/packing/items' || p.startsWith('/api/packing/items/') || p === '/api/packing/pallet') return { body: {} };
  if (p === '/api/packing/drum-safety') {
    return { body: { access: { canRead: true, canEdit }, drums: [{ drumCode: 'EWD630', drumType: 'Wood Reel', description: null, flangeMm: 800, outerWidthMm: 500, versions: drumVersions }, { drumCode: 'EWD800', drumType: 'Wood Reel', description: null, flangeMm: 900, outerWidthMm: 520, versions: [] }] } };
  }
  if (p.startsWith('/api/packing/drum-safety/')) {
    if (/\/versions$/.test(p) && call.method === 'POST') drumVersions = [{ id: 'v1', versionNo: 1, status: 'DRAFT', ...(call.body as object), verifiedBy: null, verifiedAt: null, createdBy: 'u', createdAt: '2026-12-22T00:00:00.000Z', validFrom: null, validTo: null }];
    if (/\/verify$/.test(p)) drumVersions = drumVersions.map((v) => ({ ...v, status: 'VERIFIED', verifiedBy: 'u-mona', verifiedByName: 'Mona Manager', verifiedAt: '2026-12-22T00:00:00.000Z' }));
    if (/\/retire$/.test(p)) drumVersions = drumVersions.map((v) => ({ ...v, status: 'RETIRED' }));
    return { body: {} };
  }
  if (p === '/api/packing/container-safety') {
    return { body: { access: { canRead: true, canEdit }, containers: ['20STD', '40STD', '40HQ', '40OT'].map((typeCode) => ({ typeCode, versions: typeCode === '40OT' ? containerVersions : [] })) } };
  }
  if (p.startsWith('/api/packing/container-safety/')) {
    if (/\/versions$/.test(p) && call.method === 'POST') containerVersions = [{ id: 'c1', versionNo: 1, status: 'DRAFT', ...(call.body as object), verifiedBy: null, verifiedAt: null, createdBy: 'u', createdAt: '2026-12-22T00:00:00.000Z', validFrom: null, validTo: null }];
    if (/\/verify$/.test(p)) containerVersions = containerVersions.map((v) => ({ ...v, status: 'VERIFIED', verifiedBy: 'u-mona', verifiedByName: 'Mona Manager', verifiedAt: '2026-12-22T00:00:00.000Z' }));
    return { body: {} };
  }
  return undefined;
}

type Page = Awaited<ReturnType<typeof mount>>;
const { act } = React as unknown as { act: (fn: () => Promise<void>) => Promise<void> };

describe('R13-7A Master Data: Packing Options, Drum Safety Data, Container Safety Data', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = env = null;
    canEdit = true;
    canApprove = true;
    footprintApproved = false;
    refuse = null;
    drumVersions = [];
    containerVersions = [];
  });
  const open = async (element: React.ReactElement, ready: string) => {
    env = installDom(manager, route);
    ui = await mount(element, '/internal/master-data');
    const page = ui;
    await page.waitFor(() => page.all(`[data-testid="${ready}"]`).length === 1, ready);
    return page;
  };
  const writes = () => env!.calls.filter((c) => c.method !== 'GET' && path(c).startsWith('/api/packing/'));
  const typeInto = async (el: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    await act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const field = (page: Page, label: string) => page.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;

  describe('Packing Options', () => {
    it('shows the pallet (footprint waiting for approval, height and weight not set), the spools and coils and the open rules', async () => {
      const page = await open(<PackingOptionsPanel />, 'packing-options-panel');
      assert.match(page.byTestId('packing-pallet').textContent ?? '', /1200 x 800 mm\s*Waiting for approval/);
      assert.match(page.byTestId('packing-pallet').textContent ?? '', /Pallet height\s*not set/);
      assert.equal(page.all('[data-testid="packing-item-row"]').length, 2);
      assert.equal(page.all('[data-testid="packing-rule-row"]').length, 1, 'the closed rule is hidden until asked for');
      await page.click(page.host.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
      assert.equal(page.all('[data-testid="packing-rule-row"]').length, 2);
    });

    it('a reader sees no change button at all', async () => {
      canEdit = false;
      canApprove = false;
      const page = await open(<PackingOptionsPanel />, 'packing-options-panel');
      assert.match(page.text(), /You can read the packing rules/);
      for (const id of ['packing-pallet-edit', 'packing-item-add', 'packing-rule-add']) assert.equal(page.all(`[data-testid="${id}"]`).length, 0, id);
      assert.equal(page.all('button[aria-label^="Close rule"]').length + page.all('button[aria-label^="Save weight"]').length, 0);
    });

    it('the pallet: enter the height and weight, approve the footprint (a manager), Save', async () => {
      const page = await open(<PackingOptionsPanel />, 'packing-options-panel');
      await page.click(page.byTestId('packing-pallet-edit'));
      await typeInto(field(page, 'Pallet height (mm)'), '144');
      await typeInto(field(page, 'Pallet empty weight (kg)'), '25');
      await page.click(page.byTestId('packing-pallet-approve'));
      await page.click(page.byTestId('packing-pallet-save'));
      await page.waitFor(() => writes().length === 1, 'the save');
      assert.equal(writes()[0].method, 'PUT');
      assert.deepEqual(writes()[0].body, { maxStackHeightMm: '1000', footprintLengthMm: '1200', footprintWidthMm: '800', footprintStatus: 'APPROVED', emptyWeightKg: '25', ownHeightMm: '144', maxPayloadKg: null });
    });

    it('someone who may not approve is told a manager does, and is not offered the approve box', async () => {
      canApprove = false;
      const page = await open(<PackingOptionsPanel />, 'packing-options-panel');
      await page.click(page.byTestId('packing-pallet-edit'));
      assert.equal(page.all('[data-testid="packing-pallet-approve"]').length, 0);
      assert.match(page.byTestId('packing-pallet-form').textContent ?? '', /A Technical Office manager approves the footprint/);
    });

    it('someone who may not approve can still save the height of a pallet whose footprint is approved: the save never asks for approval', async () => {
      canApprove = false;
      footprintApproved = true;
      const page = await open(<PackingOptionsPanel />, 'packing-options-panel');
      await page.click(page.byTestId('packing-pallet-edit'));
      assert.equal(page.all('[data-testid="packing-pallet-approve"]').length, 0);
      assert.match(page.byTestId('packing-pallet-form').textContent ?? '', /footprint is approved/);
      await typeInto(field(page, 'Pallet height (mm)'), '150');
      await page.click(page.byTestId('packing-pallet-save'));
      await page.waitFor(() => writes().length === 1, 'the save');
      assert.equal((writes()[0].body as Record<string, unknown>).footprintStatus, 'PENDING_APPROVAL', 'the server keeps an approved footprint approved while it is unchanged');
      assert.equal((writes()[0].body as Record<string, unknown>).ownHeightMm, '150');
    });

    it('a spool\'s empty weight is saved; a new spool is added; a rule is added, closed and changed', async () => {
      const page = await open(<PackingOptionsPanel />, 'packing-options-panel');
      await typeInto(field(page, 'Empty weight of PWD02'), '2.4');
      await page.click(page.button('Save weight', page.host.querySelector<HTMLElement>('[data-testid="packing-items"]')!));
      await page.waitFor(() => writes().length === 1, 'the weight save');
      assert.deepEqual(writes()[0].body, { code: 'PWD02', itemType: 'PLYWOOD_SPOOL', label: 'PWD02', outerDiameterMm: 300, barrelMm: 145, heightMm: 150, emptyWeightKg: '2.4' });
      await page.click(page.byTestId('packing-item-add'));
      await typeInto(field(page, 'Code'), 'PWD09');
      await typeInto(field(page, 'Outer diameter (mm)'), '320');
      await typeInto(field(page, 'Height (mm)'), '120');
      await page.click(page.byTestId('packing-item-save'));
      await page.waitFor(() => writes().length === 2, 'the item');
      assert.deepEqual(writes()[1].body, { code: 'PWD09', itemType: 'PLYWOOD_SPOOL', outerDiameterMm: '320', barrelMm: null, heightMm: '120', emptyWeightKg: null });

      await page.click(page.byTestId('packing-rule-add'));
      const form = page.byTestId('packing-rule-form');
      await page.change(form.querySelector<HTMLSelectElement>('select[aria-label="Spool or coil"]')!, 'PWD02');
      await typeInto(field(page, 'Size (cores x conductor size)'), '1x35');
      await typeInto(field(page, 'Piece length (m)'), '250');
      await page.click(page.byTestId('packing-rule-save'));
      await page.waitFor(() => writes().length === 3, 'the rule');
      assert.equal(writes()[2].method, 'POST');
      assert.deepEqual(writes()[2].body, { packingKind: 'COIL', coilType: 'PLYWOOD_SPOOL', itemCode: 'PWD02', drumCode: null, sizeLabel: '1x35', family: null, construction: null, pieceLengthM: '250', piecesPerPallet: null, note: null });

      await page.click(page.button(/^Close rule 1x2\.5/));
      await page.waitFor(() => writes().length === 4, 'the close');
      assert.equal(path(writes()[3]), '/api/packing/options/po1/close');
      await page.click(page.button(/^Change rule 1x2\.5/));
      await typeInto(field(page, 'Pieces per pallet'), '40');
      await page.click(page.byTestId('packing-rule-save'));
      await page.waitFor(() => writes().length === 5, 'the change');
      assert.equal(writes()[4].method, 'PUT');
      assert.equal(path(writes()[4]), '/api/packing/options/po1');
      assert.ok(!writes().some((c) => c.method === 'DELETE'), 'nothing is deleted');
    });

    it('a refusal shows the server\'s own words', async () => {
      refuse = 'The spool or coil NOPE is not in the list. Add it first.';
      const page = await open(<PackingOptionsPanel />, 'packing-options-panel');
      await page.click(page.byTestId('packing-rule-add'));
      await page.click(page.byTestId('packing-rule-save'));
      await page.waitFor(() => /not in the list/.test(page.text()), 'the refusal');
    });
  });

  describe('Drum Safety Data', () => {
    it('starts with no verified data; add a version, verify it, retire it; the words say a missing value is "unknown"', async () => {
      const page = await open(<DrumSafetyPanel />, 'drum-safety-panel');
      assert.match(page.text(), /where a value is missing the result is "unknown", never "can stack"/);
      assert.equal(page.all('[data-testid="drum-safety-list"] li').length, 2);
      assert.match(page.byTestId('drum-safety-list').textContent ?? '', /no verified data/);
      await page.click(page.button(/^Drum EWD630/));
      assert.match(page.text(), /No safety data for this drum yet/);
      await page.click(page.byTestId('drum-safety-add'));
      await typeInto(field(page, 'Manufacturer'), 'Test Maker');
      await typeInto(field(page, 'Stacking instruction (document and revision)'), 'DOC-1 rev A');
      await typeInto(field(page, 'Maximum vertical load (kg)'), '900');
      await page.click(page.host.querySelector<HTMLInputElement>('input[aria-label="On side"]')!);
      await page.click(page.byTestId('drum-safety-save'));
      await page.waitFor(() => writes().length === 1, 'the save');
      assert.equal(path(writes()[0]), '/api/packing/drum-safety/EWD630/versions');
      assert.deepEqual(writes()[0].body, {
        manufacturer: 'Test Maker', manufacturerModel: '', stackingInstructionRef: 'DOC-1 rev A', stackingPermitted: null, maxVerticalLoadKg: '900', supportArrangement: '',
        permittedOrientations: ['ON_SIDE'], maxTiers: null, canBeStackedOn: null, approvedSecuringMethod: '', validFrom: null, validTo: null,
      });
      await page.waitFor(() => page.all('[data-testid="drum-safety-version"]').length === 1, 'the version');
      assert.match(page.byTestId('drum-safety-version').textContent ?? '', /Draft/);
      await page.click(page.button(/^Verify version 1/));
      await page.waitFor(() => /Verified/.test(page.byTestId('drum-safety-version').textContent ?? ''), 'verified');
      assert.match(page.byTestId('drum-safety-version').textContent ?? '', /by Mona Manager/);
      assert.equal(page.all('button[aria-label^="Edit draft version 1"]').length, 0, 'a verified version is not edited');
      await page.click(page.button(/^Retire version 1/));
      await page.waitFor(() => /Retired/.test(page.byTestId('drum-safety-version').textContent ?? ''), 'retired');
      assert.deepEqual(writes().map((c) => path(c).split('/').slice(-1)[0]), ['versions', 'verify', 'retire']);
    });

    it('a reader sees the data and no change button', async () => {
      canEdit = false;
      drumVersions = [{ id: 'v1', versionNo: 1, status: 'VERIFIED', manufacturer: 'M', stackingInstructionRef: 'D', verifiedBy: 'u-x', verifiedByName: 'X', verifiedAt: '2026-12-01T00:00:00.000Z', permittedOrientations: null, validFrom: null, validTo: null }];
      const page = await open(<DrumSafetyPanel />, 'drum-safety-panel');
      await page.click(page.button(/^Drum EWD630/));
      assert.equal(page.all('[data-testid="drum-safety-add"]').length, 0);
      assert.equal(page.all('button[aria-label^="Retire version"]').length, 0);
      assert.match(page.byTestId('drum-safety-version').textContent ?? '', /Verified/);
    });

    it('a refusal (for example verifying without the document) shows the server\'s words', async () => {
      drumVersions = [{ id: 'v1', versionNo: 1, status: 'DRAFT', manufacturer: null, permittedOrientations: null, validFrom: null, validTo: null }];
      const page = await open(<DrumSafetyPanel />, 'drum-safety-panel');
      await page.click(page.button(/^Drum EWD630/));
      refuse = "The manufacturer's stacking instruction reference is required to verify.";
      await page.click(page.button(/^Verify version 1/));
      await page.waitFor(() => /stacking instruction reference is required/.test(page.text()), 'the refusal');
    });
  });

  describe('Container Safety Data', () => {
    it('lists the four container types, each on its own; add a 40OT version, verify it', async () => {
      const page = await open(<ContainerSafetyPanel />, 'container-safety-panel');
      assert.deepEqual(page.all('[data-testid="container-safety-type"]').map((b) => (b.textContent ?? '').split(' ')[0]), ['20STD', '40STD', '40HQ', '40OT']);
      await page.click(page.all('[data-testid="container-safety-type"]')[3]);
      assert.match(page.text(), /No safety data for this container type yet/);
      await page.click(page.byTestId('container-safety-add'));
      await typeInto(field(page, 'Payload (kg)'), '25000');
      await typeInto(field(page, 'Source (document and revision)'), 'TEST-SPEC rev 1');
      await page.click(page.byTestId('container-safety-save'));
      await page.waitFor(() => writes().length === 1, 'the save');
      assert.equal(path(writes()[0]), '/api/packing/container-safety/40OT/versions');
      assert.equal((writes()[0].body as Record<string, unknown>).payloadKg, '25000');
      assert.equal((writes()[0].body as Record<string, unknown>).internalHeightMm, null, 'what was not entered stays empty');
      await page.waitFor(() => page.all('[data-testid="container-safety-version"]').length === 1, 'the version');
      await page.click(page.button(/^Verify version 1 of container 40OT/));
      await page.waitFor(() => /Verified/.test(page.byTestId('container-safety-version').textContent ?? ''), 'verified');
      assert.match(page.byTestId('container-safety-version').textContent ?? '', /payload 25000 kg/);
    });
  });
});
