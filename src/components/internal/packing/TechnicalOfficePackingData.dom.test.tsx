/**
 * R13-7A review: a Technical Office engineer has a screen for the packing list and the drum and container safety data.
 * The Technical Office page has a "Packing data" tab; pressing it and its three sections shows the data, and an engineer (who
 * may read but not change) is shown no change button anywhere. The server is a mocked fetch.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../dashboard/domTestHarness';
import { TechnicalOffice } from '../TechnicalOffice';

const engineer: TestUser = { id: 'u-eng', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE_ENGINEER'], permissions: { technicalOffice: true } };

const item = { id: 'pi1', code: 'PWD02', itemType: 'PLYWOOD_SPOOL', label: 'PWD02', outerDiameterMm: 300, barrelMm: 145, heightMm: 150, emptyWeightKg: null };
const MASTER = {
  access: { canRead: true, canEdit: false },
  canApproveFootprint: false,
  rules: [
    {
      id: 'po1', sourceTable: 1, sequence: 1, family: null, construction: null, sizeLabel: '1x2.5', minConductorSizeMm2: null, maxConductorSizeMm2: null, minDiameterMm: null, maxDiameterMm: null,
      packingKind: 'COIL', coilType: 'PLYWOOD_SPOOL', drumCode: null, item, pieceLengthM: 500, piecesPerPallet: 48, maxLengthM: null, maxWeightKg: null, isDefault: false, validFrom: '2020-01-01T00:00:00.000Z', validTo: null,
    },
  ],
  items: [item],
  pallet: { versionNo: 1, maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800, footprintStatus: 'PENDING_APPROVAL', emptyWeightKg: null, ownHeightMm: null, maxPayloadKg: null, validFrom: '2026-01-01T00:00:00.000Z', validTo: null },
  palletHistory: [{ versionNo: 1 }],
  drums: [],
};
const DRUM_VERSION = {
  id: 'v1', versionNo: 1, status: 'VERIFIED', manufacturer: 'Maker', manufacturerModel: null, stackingInstructionRef: 'DOC-1 rev A', stackingPermitted: true, maxVerticalLoadKg: 900, supportArrangement: null,
  permittedOrientations: ['ON_SIDE'], maxTiers: 2, canBeStackedOn: null, approvedSecuringMethod: null, verifiedBy: 'u-mona', verifiedByName: 'Mona Manager', verifiedAt: '2026-12-01T00:00:00.000Z', createdBy: 'u', createdAt: '2026-11-30T00:00:00.000Z', validFrom: null, validTo: null,
};
const CONTAINER_VERSION = {
  id: 'c1', versionNo: 1, status: 'VERIFIED', payloadKg: 25000, sourceRef: 'SPEC rev 1', verifiedBy: 'u-mona', verifiedByName: 'Mona Manager', verifiedAt: '2026-12-01T00:00:00.000Z', createdBy: 'u', createdAt: '2026-11-30T00:00:00.000Z',
};

const path = (c: FetchCall) => c.url.split('?')[0];
function route(call: FetchCall) {
  const p = path(call);
  if (p === '/api/org/me') return { body: { isSupervisor: false } };
  if (p === '/api/packing/master') return { body: MASTER };
  if (p === '/api/packing/drum-safety') {
    return { body: { access: { canRead: true, canEdit: false }, drums: [{ drumCode: 'EWD630', drumType: 'Wood Reel', description: null, flangeMm: 800, outerWidthMm: 500, versions: [DRUM_VERSION] }] } };
  }
  if (p === '/api/packing/container-safety') {
    return { body: { access: { canRead: true, canEdit: false }, containers: ['20STD', '40STD', '40HQ', '40OT'].map((typeCode) => ({ typeCode, versions: typeCode === '40OT' ? [CONTAINER_VERSION] : [] })) } };
  }
  return undefined;
}

type Page = Awaited<ReturnType<typeof mount>>;

describe('R13-7A review: Technical Office > Packing data (an engineer reads, nothing to change)', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = env = null;
  });
  const open = async (url: string) => {
    env = installDom(engineer, route);
    ui = await mount(<TechnicalOffice />, url);
    return ui;
  };
  const writes = () => env!.calls.filter((c) => c.method !== 'GET' && path(c).startsWith('/api/packing/'));

  it('the tab bar of an engineer has "Packing data"; pressing it opens the packing list, then Drum and Container safety data', async () => {
    const page = await open('/internal/technical-office');
    await page.waitFor(() => Boolean(page.button(/^Packing data$/)), 'the Packing data tab');
    await page.click(page.button(/^Packing data$/));
    await page.waitFor(() => page.all('[data-testid="packing-options-panel"]').length === 1, 'the packing list');
    assert.match(page.text(), /You can read the packing rules/);
    assert.equal(page.all('[data-testid="packing-rule-row"]').length, 1);
    assert.match(page.byTestId('packing-pallet').textContent ?? '', /1200 x 800 mm\s*Waiting for approval/);
    for (const id of ['packing-pallet-edit', 'packing-item-add', 'packing-rule-add']) assert.equal(page.all(`[data-testid="${id}"]`).length, 0, `${id}: no change button for a reader`);

    await page.click(page.button(/^Drum safety data$/));
    await page.waitFor(() => page.all('[data-testid="drum-safety-panel"]').length === 1, 'the drum safety panel');
    await page.click(page.button(/^Drum EWD630/));
    assert.match(page.byTestId('drum-safety-version').textContent ?? '', /Verified/);
    assert.match(page.byTestId('drum-safety-version').textContent ?? '', /by Mona Manager/);
    assert.equal(page.all('[data-testid="drum-safety-add"]').length, 0);
    assert.equal(page.all('button[aria-label^="Retire version"], button[aria-label^="Verify version"], button[aria-label^="Edit draft version"]').length, 0);

    await page.click(page.button(/^Container safety data$/));
    await page.waitFor(() => page.all('[data-testid="container-safety-panel"]').length === 1, 'the container safety panel');
    await page.click(page.all('[data-testid="container-safety-type"]')[3]);
    assert.match(page.byTestId('container-safety-version').textContent ?? '', /payload 25000 kg/);
    assert.equal(page.all('[data-testid="container-safety-add"]').length, 0);

    assert.deepEqual(writes(), [], 'reading sent nothing but reads');
  });

  it('?tab=packing-data opens it straight away', async () => {
    const page = await open('/internal/technical-office?tab=packing-data');
    await page.waitFor(() => page.all('[data-testid="to-packing-data"]').length === 1, 'the Packing data page');
    await page.waitFor(() => page.all('[data-testid="packing-options-panel"]').length === 1, 'the packing list');
  });
});
