/**
 * R13-7B, Master Data > Drum Master in a real DOM with the buttons pressed: the three optional lagged fields (empty weight, outer
 * diameter, outer width). Empty means "not entered"; typed values must be above zero; Save sends them (empty as null, which
 * clears); the table shows them and shows a dash where nothing was entered.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import type { DrumMasterRecord } from '../../types';
import { DrumMasterAdminPanel } from './DrumMasterAdminPanel';

const manager: TestUser = { id: 'u-mgr', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true, masterData: true } };
const drum = (over: Partial<DrumMasterRecord> = {}): DrumMasterRecord => ({
  id: 'drm-EWD630', drumCode: 'EWD630', description: 'Wooden 1400', flange: 1400, barrel: 800, innerWidth: 900, outerWidth: 1050, capacity: 2500, clearanceMm: 50, maxWeight: 2500, emptyDrumNetWeightKg: 180,
  dimensionUnitNote: 'SOURCE_UNIT_NOT_IN_FILE', capacityUom: 'CONFIGURATION_REQUIRED', status: 'ACTIVE', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z', ...over,
});

let saved: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
let refuse: string | null = null;
const route = (call: FetchCall) => {
  if (/\/api\/master\/drums\/EWD630$/.test(call.url) && call.method === 'PUT') {
    saved.push({ method: call.method, url: call.url, body: call.body as Record<string, unknown> });
    if (refuse) return { status: 422, body: { error: refuse } };
    return { body: { drum: drum() } };
  }
  return undefined;
};

type Page = Awaited<ReturnType<typeof mount>>;
describe('R13-7B Drum Master: the lagged fields', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = env = null;
    saved = [];
    refuse = null;
  });
  const open = async (d: DrumMasterRecord) => {
    env = installDom(manager, route);
    ui = await mount(<DrumMasterAdminPanel drums={[d]} jwtToken="tok" onReload={async () => undefined} onError={() => undefined} />, '/internal/master-data?tab=drums');
    return ui;
  };
  const input = (page: Page, label: string) => {
    const l = page.all('label').find((x) => (x.textContent ?? '').trim().startsWith(label));
    const el = (l as HTMLLabelElement | undefined)?.control;
    if (!el) throw new Error(`No field "${label}"`);
    return el as HTMLInputElement;
  };
  const type = async (el: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    const { act } = React as unknown as { act: (fn: () => Promise<void>) => Promise<void> };
    await act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('the table shows a dash where nothing was entered and the values where they were', async () => {
    const page = await open(drum());
    assert.match(page.byTestId('drum-lagged-values').textContent ?? '', /— \/ — \/ —/);
    await ui!.unmount();
    env!.restore();
    const filled = await open(drum({ laggedEmptyDrumNetWeightKg: 205, laggedOuterDiameterMm: 1460, laggedOuterWidthMm: 1110 }));
    assert.match(filled.byTestId('drum-lagged-values').textContent ?? '', /205 \/ 1460 \/ 1110/);
  });

  it('Edit shows the three optional fields (empty when not entered); typing values and Save sends them as numbers', async () => {
    const page = await open(drum());
    await page.click(page.button(/^Edit$/));
    assert.equal(input(page, 'Lagged Empty Drum Net Weight Kg').value, '');
    await type(input(page, 'Lagged Empty Drum Net Weight Kg'), '205');
    await type(input(page, 'Lagged Outer Diameter Mm'), '1460');
    await type(input(page, 'Lagged Outer Width Mm'), '1110');
    await page.click(page.button(/^Update Drum$/));
    await page.waitFor(() => saved.length === 1, 'the save');
    assert.equal(saved[0].method, 'PUT');
    assert.deepEqual([saved[0].body.laggedEmptyDrumNetWeightKg, saved[0].body.laggedOuterDiameterMm, saved[0].body.laggedOuterWidthMm, saved[0].body.emptyDrumNetWeightKg], [205, 1460, 1110, 180]);
  });

  it('emptying a lagged field and saving sends null (clears it back to "not entered")', async () => {
    const page = await open(drum({ laggedEmptyDrumNetWeightKg: 205, laggedOuterDiameterMm: 1460, laggedOuterWidthMm: 1110 }));
    await page.click(page.button(/^Edit$/));
    assert.equal(input(page, 'Lagged Outer Width Mm').value, '1110');
    await type(input(page, 'Lagged Outer Width Mm'), '');
    await page.click(page.button(/^Update Drum$/));
    await page.waitFor(() => saved.length === 1, 'the save');
    assert.equal(saved[0].body.laggedOuterWidthMm, null);
    assert.equal(saved[0].body.laggedEmptyDrumNetWeightKg, 205);
  });

  it('negative: zero, a negative number or text in a lagged field stops the save with its words; nothing is sent', async () => {
    const page = await open(drum());
    await page.click(page.button(/^Edit$/));
    for (const bad of ['0', '-4', 'heavy']) {
      await type(input(page, 'Lagged Empty Drum Net Weight Kg'), bad);
      await page.click(page.button(/^Update Drum$/));
      assert.match(page.text(), /Lagged empty weight must be a number above zero, or left empty\./);
    }
    assert.deepEqual(saved, []);
  });

  it('a refusal from the server is shown in its own words', async () => {
    refuse = 'Lagged outer diameter must be a number above zero, or left empty.';
    const page = await open(drum());
    await page.click(page.button(/^Edit$/));
    await type(input(page, 'Lagged Outer Diameter Mm'), '5');
    await page.click(page.button(/^Update Drum$/));
    await page.waitFor(() => /Lagged outer diameter must be a number above zero/.test(page.text()), 'the refusal');
  });
});
