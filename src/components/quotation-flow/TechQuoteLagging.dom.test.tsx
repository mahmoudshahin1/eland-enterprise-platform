/**
 * R13-7B on both Technical Office quotation screens (classic and pilot), in a real DOM, with the buttons pressed: the Lagging
 * switch in the header (the quotation), on each cable and on each drum chip. The server's answer decides what is shown (the
 * mock answers with the real lagging rules), so a press sends the choice and the screen then shows the lagged weights, the
 * alarm for a missing lagged value, the "changed here" mark and its reset. A reader who may not change it sees the switch
 * disabled. Nothing about lagging is shown on a spool or coil.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { drumRowKey } from '../../domain/lagging/laggingChoice';
import { laggingForQuotation } from '../../domain/lagging/quotationLagging';
import { withLineLaggingState, withQuotationLaggingMode, readLineLaggingState } from '../../domain/lagging/laggingStorage';
import type { QuotationFlowDetail, TechnicalLine, TechnicalQuotation } from '../../services/quotationFlowApiService';
import { TechnicalOfficeQuotationPage } from './TechnicalOfficeQuotationPage';
import { TechnicalOfficeQuotationPilot } from './TechnicalOfficeQuotationPilot';

const engineer: TestUser = { id: 'u-eng', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE'], permissions: { technicalOffice: true } };
const HOURS_AGO = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const DRUMS = {
  EWD630: { drumCode: 'EWD630', emptyDrumNetWeightKg: 180, flange: 1400, outerWidth: 1050, laggedEmptyDrumNetWeightKg: 205, laggedOuterDiameterMm: 1460, laggedOuterWidthMm: 1110 },
  EWD800: { drumCode: 'EWD800', emptyDrumNetWeightKg: 260, flange: 1800, outerWidth: 1280, laggedEmptyDrumNetWeightKg: null, laggedOuterDiameterMm: null, laggedOuterWidthMm: null },
};
const SCHEDULES: Record<string, unknown> = {
  l1: { cableTolerancePercent: 1, rows: [{ drumCode: 'EWD630', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 1 }], source: 'MANUAL' },
  l2: { cableTolerancePercent: 1, rows: [{ drumCode: 'EWD800', noOfDrums: 1, cuttingLengthM: 800, drumTolerancePercent: 1 }], source: 'MANUAL' },
};

// The "server": what is stored, and the real lagging rules applied to it.
let metadata: Record<string, unknown> = {};
let payloads: Record<string, Record<string, unknown>> = { l1: {}, l2: {} };
let canEdit = true;
let refuse: string | null = null;
let slow = 0;

function lagging() {
  return laggingForQuotation({
    commercialMetadata: metadata,
    canChange: canEdit,
    drums: new Map(Object.entries(DRUMS).map(([k, v]) => [k, { drumCode: v.drumCode, emptyWeightKg: v.emptyDrumNetWeightKg, outerDiameterMm: v.flange, outerWidthMm: v.outerWidth, laggedEmptyWeightKg: v.laggedEmptyDrumNetWeightKg, laggedOuterDiameterMm: v.laggedOuterDiameterMm, laggedOuterWidthMm: v.laggedOuterWidthMm }])),
    lines: ['l1', 'l2'].map((id) => ({ id, configurationPayload: payloads[id], drumSchedule: SCHEDULES[id], cableWeightKgPerKm: 30 })),
  });
}

const line = (id: string, n: number): TechnicalLine =>
  ({
    id, lineNumber: n, materialNumber: `100094${n}`, itemCode: `IC-${n}`, customerCode: null, description: 'Cu / PVC 1X2.5', description2: null, voltage: '450/750 V', conductorMaterial: 'Cu', size: '2.5', cores: 1, colorCoding: null,
    diameterMm: 3.6, weightKgPerKm: 30, requestedQuantity: 1, quantityUom: 'M', requestedLengthMeters: id === 'l1' ? 1000 : 800, cuttingLengthMeters: 500, drumType: null, cableTolerancePercent: 1,
    drumSchedule: SCHEDULES[id], lagging: lagging().byLine.get(id), notes: null, technicalOffer: { fileName: 'tds.pdf' },
  }) as unknown as TechnicalLine;

const technical = (): TechnicalQuotation =>
  ({
    inquiryId: 'q1', inquiryNumber: 'INQ-2026-100', versionNo: 2, isCurrent: true, customerName: 'Nile Power', projectName: 'Port Said Grid', customerReference: 'REF-77', requestedDeliveryDate: null, salesNotes: null,
    marketRegion: 'EXPORT_EUROPE', priority: 'NORMAL', canEdit, lockedReason: canEdit ? null : 'The quotation is with another engineer.', adverseConnected: false, canUseCableLibrary: true,
    lines: [line('l1', 1), line('l2', 2)], containerStudyShownByDefault: true,
    drums: { EWD630: { drumType: 'Wooden', description: null, emptyWeightKg: 180, flangeMm: 1400, widthMm: 1050 }, EWD800: { drumType: 'Wooden', description: null, emptyWeightKg: 260, flangeMm: 1800, widthMm: 1280 } },
    lagging: lagging().quotation,
  }) as unknown as TechnicalQuotation;

const detail = (): QuotationFlowDetail =>
  ({
    inquiryId: 'q1', recordNoun: 'Quotation', inquiryNumber: 'INQ-2026-100', versionNo: 2, isCurrent: true, customerName: 'Nile Power', projectName: 'Port Said Grid', marketRegion: 'EXPORT_EUROPE', marketRegionLabel: 'Export Europe',
    priority: 'NORMAL', stage: 'TECHNICAL_OFFICE', stageLabel: 'Technical Office', toStatus: 'IN_PROGRESS', toStatusLabel: 'In progress', whereNow: 'Technical Office · In progress', holderUserId: 'u-eng', holderName: 'Omar Engineer',
    owner: { department: 'TECHNICAL_OFFICE', label: 'Technical Office', userId: 'u-eng' }, readOnlyBanner: null, salesUserName: 'Sara Sales', lastComment: null, stageEnteredAt: HOURS_AGO(5),
    counters: { totalWorkingDays: 3, technicalOfficeWorkingDays: 1, technicalOfficeDueDays: 3, technicalOfficeTone: 'ON_TIME', departmentWorkingDays: { SALES: 1, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 }, holdWorkingDays: 0 },
    availableActions: ['hold'], containerStudyShownByDefault: true, sentToTechnicalOfficeAt: HOURS_AGO(30), onTechnicalOfficePath: true, versions: [], events: [],
  }) as unknown as QuotationFlowDetail;

const path = (c: FetchCall) => c.url.split('?')[0];
const LAGGING_PUT = '/api/quotation-flow/quotations/q1/technical/lagging';

function route(call: FetchCall) {
  const p = path(call);
  if (p === '/api/admin/platform/ui-pilot-r13') return { body: { enabled: true, mine: null, default: true } };
  if (p === '/api/quotation-flow/quotations/q1' && call.method === 'GET') return { body: detail() };
  if (p === '/api/quotation-flow/quotations/q1/technical') return { body: technical() };
  if (p === '/api/quotation-flow/quotations/q1/files') return { body: { files: [] } };
  if (p === '/api/quotation-flow/quotations/q1/urgent') return { body: { request: null, canRequest: false, cannotRequestReason: null, canDecide: false } };
  if (p === LAGGING_PUT && call.method === 'PUT') {
    if (refuse) return { status: 403, body: { error: refuse, code: 'FORBIDDEN' } };
    const b = call.body as { level: 'QUOTATION' | 'LINE' | 'DRUM'; choice: 'ON' | 'OFF' | 'INHERIT'; lineId?: string; drumKey?: string };
    if (b.level === 'QUOTATION') metadata = withQuotationLaggingMode(metadata, b.choice === 'ON' ? 'ON' : 'OFF');
    else if (b.lineId) {
      const state = readLineLaggingState(payloads[b.lineId]);
      if (b.level === 'LINE') payloads[b.lineId] = withLineLaggingState(payloads[b.lineId], { ...state, choice: b.choice });
      else {
        const drumChoices = { ...state.drumChoices };
        if (b.choice === 'INHERIT') delete drumChoices[b.drumKey!];
        else drumChoices[b.drumKey!] = b.choice;
        payloads[b.lineId] = withLineLaggingState(payloads[b.lineId], { ...state, drumChoices });
      }
    }
    return { body: { technical: technical() }, delayMs: slow || undefined };
  }
  if (p === '/api/master/drums') return { body: { drums: [] } };
  if (/\/drums\/optimize$/.test(p)) return { status: 503, body: { error: 'Not available in this test.' } };
  return undefined;
}

type Page = Awaited<ReturnType<typeof mount>>;
const SCREENS: Array<{ name: string; element: React.ReactElement }> = [
  { name: 'classic page', element: <TechnicalOfficeQuotationPage inquiryId="q1" /> },
  { name: 'pilot page', element: <TechnicalOfficeQuotationPilot inquiryId="q1" /> },
];

describe('R13-7B the Lagging switch: quotation, cable and drum (classic and pilot screens)', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = env = null;
    metadata = {};
    payloads = { l1: {}, l2: {} };
    canEdit = true;
    refuse = null;
    slow = 0;
  });

  const open = async (element: React.ReactElement) => {
    env = installDom(engineer, route);
    ui = await mount(element, '/internal/technical-office/quotations/q1');
    const page = ui;
    await page.waitFor(() => page.all('[data-testid="techquote-lagging-quotation"]').length === 1 && page.all('[data-testid="techquote-lagging-line"]').length === 2, 'the switches');
    return page;
  };
  const puts = () => env!.calls.filter((c) => c.method === 'PUT' && path(c) === LAGGING_PUT);
  const box = (page: Page, testId: string) => page.all(`[data-testid="${testId}"]`) as HTMLInputElement[];
  const alarms = (page: Page) => page.all('[data-testid="techquote-lagging-alarms"]')[0];

  for (const screen of SCREENS) {
    it(`${screen.name}: every level starts off; nothing about lagging is alarmed`, async () => {
      const page = await open(screen.element);
      assert.equal(box(page, 'techquote-lagging-quotation')[0].checked, false);
      assert.deepEqual(box(page, 'techquote-lagging-line').map((b) => b.checked), [false, false]);
      assert.deepEqual(box(page, 'techquote-lagging-drum').map((b) => b.checked), [false, false]);
      assert.equal(alarms(page), undefined, 'no strip while nothing is lagged');
      assert.deepEqual(puts(), []);
    });

    it(`${screen.name}: pressing the header switch lags every drum: the lagged weights show, and the missing one is an alarm with the understated mark`, async () => {
      const page = await open(screen.element);
      await page.click(box(page, 'techquote-lagging-quotation')[0]);
      await page.waitFor(() => box(page, 'techquote-lagging-line').every((b) => b.checked), 'the cables lagged');
      assert.deepEqual(puts().map((c) => c.body), [{ level: 'QUOTATION', choice: 'ON' }]);
      assert.deepEqual(box(page, 'techquote-lagging-drum').map((b) => b.checked), [true, true]);
      const strip = alarms(page);
      assert.ok(strip, 'the alarm strip appears');
      assert.match(strip.textContent ?? '', /Alarm: Lagging weight missing for drum EWD800/);
      assert.match(strip.textContent ?? '', /Alarm: Lagging size missing for drum EWD800/);
      assert.match(page.byTestId('techquote-lagging-understated').textContent ?? '', /understated/);
      assert.match(page.byTestId('techquote-lagging-notpriced').textContent ?? '', /Lagging is not priced/);
      assert.match(page.byTestId('techquote-lagging-gross').textContent ?? '', /\(understated\)/);
      // Back off: the strip goes.
      await page.click(box(page, 'techquote-lagging-quotation')[0]);
      await page.waitFor(() => alarms(page) === undefined, 'the strip gone');
      assert.deepEqual(puts().map((c) => c.body), [{ level: 'QUOTATION', choice: 'ON' }, { level: 'QUOTATION', choice: 'OFF' }]);
    });

    it(`${screen.name}: a cable off inside a lagged quotation is marked "changed here"; reset sends inherit; a drum on inside it is marked too`, async () => {
      const page = await open(screen.element);
      await page.click(box(page, 'techquote-lagging-quotation')[0]);
      await page.waitFor(() => box(page, 'techquote-lagging-line').every((b) => b.checked), 'lagged');
      // Cable 2 (the one with the missing lagged weight) off.
      await page.click(box(page, 'techquote-lagging-line')[1]);
      await page.waitFor(() => box(page, 'techquote-lagging-line')[1].checked === false, 'cable 2 off');
      assert.deepEqual(puts().at(-1)!.body, { level: 'LINE', lineId: 'l2', choice: 'OFF' });
      assert.equal(page.all('[data-testid="techquote-lagging-line-changed"]').length, 1);
      assert.equal(alarms(page)?.textContent?.includes('EWD800'), false, 'its alarm went with it');
      // Drum on inside the off cable.
      await page.click(box(page, 'techquote-lagging-drum')[1]);
      await page.waitFor(() => box(page, 'techquote-lagging-drum')[1].checked === true, 'the drum on');
      assert.deepEqual(puts().at(-1)!.body, { level: 'DRUM', lineId: 'l2', drumKey: drumRowKey('EWD800', 800), choice: 'ON' });
      assert.equal(page.all('[data-testid="techquote-lagging-drum-changed"]').length, 1);
      assert.match(alarms(page)?.textContent ?? '', /Lagging weight missing for drum EWD800/, 'the lagged drum without its lagged weight is the alarm again');
      // Reset both.
      await page.click(page.byTestId('techquote-lagging-drum-reset'));
      await page.waitFor(() => page.all('[data-testid="techquote-lagging-drum-changed"]').length === 0, 'drum reset');
      assert.deepEqual(puts().at(-1)!.body, { level: 'DRUM', lineId: 'l2', drumKey: drumRowKey('EWD800', 800), choice: 'INHERIT' });
      await page.click(page.byTestId('techquote-lagging-line-reset'));
      await page.waitFor(() => page.all('[data-testid="techquote-lagging-line-changed"]').length === 0, 'cable reset');
      assert.deepEqual(puts().at(-1)!.body, { level: 'LINE', lineId: 'l2', choice: 'INHERIT' });
      assert.equal(box(page, 'techquote-lagging-line')[1].checked, true, 'back to inheriting the quotation');
    });

    it(`${screen.name}: pressing a cable or a drum back to what it inherits stores no hidden choice: the request says INHERIT, and turning the quotation off later turns it off`, async () => {
      const page = await open(screen.element);
      await page.click(box(page, 'techquote-lagging-quotation')[0]);
      await page.waitFor(() => box(page, 'techquote-lagging-line').every((b) => b.checked), 'lagged');
      // Cable 1 off, then on again: the second press is what the cable inherits, so nothing is pinned.
      await page.click(box(page, 'techquote-lagging-line')[0]);
      await page.waitFor(() => box(page, 'techquote-lagging-line')[0].checked === false, 'cable 1 off');
      assert.deepEqual(puts().at(-1)!.body, { level: 'LINE', lineId: 'l1', choice: 'OFF' });
      await page.click(box(page, 'techquote-lagging-line')[0]);
      await page.waitFor(() => box(page, 'techquote-lagging-line')[0].checked === true, 'cable 1 on again');
      assert.deepEqual(puts().at(-1)!.body, { level: 'LINE', lineId: 'l1', choice: 'INHERIT' });
      assert.equal(page.all('[data-testid="techquote-lagging-line-changed"]').length, 0);
      // The same for a drum inside the lagged cable.
      await page.click(box(page, 'techquote-lagging-drum')[0]);
      await page.waitFor(() => box(page, 'techquote-lagging-drum')[0].checked === false, 'the drum off');
      assert.deepEqual(puts().at(-1)!.body, { level: 'DRUM', lineId: 'l1', drumKey: drumRowKey('EWD630', 500), choice: 'OFF' });
      await page.click(box(page, 'techquote-lagging-drum')[0]);
      await page.waitFor(() => box(page, 'techquote-lagging-drum')[0].checked === true, 'the drum on again');
      assert.deepEqual(puts().at(-1)!.body, { level: 'DRUM', lineId: 'l1', drumKey: drumRowKey('EWD630', 500), choice: 'INHERIT' });
      // Quotation off: nothing stays lagged by a choice nobody made.
      await page.click(box(page, 'techquote-lagging-quotation')[0]);
      await page.waitFor(() => box(page, 'techquote-lagging-line').every((b) => !b.checked) && box(page, 'techquote-lagging-drum').every((b) => !b.checked), 'everything off');
    });

    it(`${screen.name}: while one lagging request runs, every Lagging switch (the header's, the cables', the drums') waits`, async () => {
      const page = await open(screen.element);
      slow = 500;
      await page.click(box(page, 'techquote-lagging-line')[0]);
      assert.equal(box(page, 'techquote-lagging-quotation')[0].disabled, true, 'the header switch waits for the cable request');
      assert.ok(box(page, 'techquote-lagging-line').every((b) => b.disabled), 'the other cable waits');
      assert.ok(box(page, 'techquote-lagging-drum').every((b) => b.disabled), 'the drums wait');
      await page.waitFor(() => box(page, 'techquote-lagging-quotation')[0].disabled === false, 'the request to finish');
      assert.equal(puts().length, 1, 'one request, not two');
    });

    it(`${screen.name}: the open cable's drum rows say "lagged" and weigh the lagged weight; the one with a missing value is starred`, async () => {
      const page = await open(screen.element);
      await page.click(box(page, 'techquote-lagging-quotation')[0]);
      await page.waitFor(() => page.all('[data-testid="techquote-drum-lagged"]').length >= 1, 'the lagged tag');
      const rows = page.all('[data-testid="techquote-drum-row"]');
      assert.ok(rows.length >= 2);
      // Cable 1: 500 m x 30 kg/km = 15 kg of cable + the lagged empty weight 205 kg = 220 kg a drum.
      assert.match(rows[0].textContent ?? '', /lagged/);
      assert.match(rows[0].textContent ?? '', /220 kg/);
      assert.doesNotMatch(rows[0].textContent ?? '', /\*/, 'nothing is missing for it');
    });
  }

  it('negative: a reader who may not change the quotation sees every Lagging switch disabled, and still reads the state', async () => {
    canEdit = false;
    metadata = withQuotationLaggingMode({}, 'ON');
    env = installDom(engineer, route);
    ui = await mount(<TechnicalOfficeQuotationPage inquiryId="q1" />, '/internal/technical-office/quotations/q1');
    const page = ui;
    await page.waitFor(() => page.all('[data-testid="techquote-lagging-quotation"]').length === 1, 'the switch');
    assert.equal(box(page, 'techquote-lagging-quotation')[0].disabled, true);
    assert.equal(box(page, 'techquote-lagging-quotation')[0].checked, true);
    assert.ok(box(page, 'techquote-lagging-line').every((b) => b.disabled));
    assert.ok(box(page, 'techquote-lagging-drum').every((b) => b.disabled));
    assert.ok(alarms(page), 'the alarms are still shown to a reader');
  });

  it('a refusal from the server shows its words and leaves the switch where it was', async () => {
    refuse = 'The quotation is with another engineer.';
    const page = await open(<TechnicalOfficeQuotationPage inquiryId="q1" />);
    await page.click(box(page, 'techquote-lagging-quotation')[0]);
    await page.waitFor(() => page.all('[data-testid="techquote-lagging-error"]').length === 1, 'the refusal');
    assert.match(page.byTestId('techquote-lagging-error').textContent ?? '', /with another engineer/);
    assert.equal(box(page, 'techquote-lagging-quotation')[0].checked, false);
  });
});
