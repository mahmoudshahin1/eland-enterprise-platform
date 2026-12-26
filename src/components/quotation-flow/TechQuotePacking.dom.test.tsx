/**
 * R13-7A on both Technical Office quotation screens (classic and pilot), in a real DOM: every cable has a Packing button
 * (Off at the start); pressing it sends the request and shows what the server worked out (pieces, pallets, weights, alarms);
 * the engineer may choose the packing by hand from drums and packings; a refusal shows the server's words; a user who may
 * not edit has no button. Nothing on the screen carries a price.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import type { LinePacking, QuotationFlowDetail, TechnicalLine, TechnicalQuotation } from '../../services/quotationFlowApiService';
import { TechnicalOfficeQuotationPage } from './TechnicalOfficeQuotationPage';
import { TechnicalOfficeQuotationPilot } from './TechnicalOfficeQuotationPilot';

const engineer: TestUser = { id: 'u-eng', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE'], permissions: { technicalOffice: true } };
const HOURS_AGO = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const OFF: LinePacking = { enabled: false, source: null, plan: null, packingType: null, coilType: null, reelCode: null };
const ON: LinePacking = {
  enabled: true,
  source: 'AUTO',
  packingType: 'COIL',
  coilType: 'PLYWOOD_SPOOL',
  reelCode: 'PWD02',
  plan: {
    source: 'AUTO',
    allowedDrumCodes: [],
    rows: [
      { packingKind: 'COIL', coilType: 'PLYWOOD_SPOOL', code: 'PWD02', label: 'PWD02', pieceLengthM: 500, pieces: 10, lastPieceLengthM: null, piecesPerPallet: 48, pallets: 1, fullPallets: 0, lastPalletPieces: 10, piecesPerLayer: 8, loadedHeightFullMm: 900, loadedHeightLastMm: 300 },
    ],
    totalPieces: 10,
    totalPallets: 1,
    cableWeightKg: 150,
    packingWeightKg: null,
    palletWeightKg: null,
    totalWeightKg: 150,
    weightComplete: false,
    alarms: [
      { code: 'PACKING_ITEM_WEIGHT_MISSING', level: 'ALARM', message: "The spool or coil's empty weight is not set: the total weight is incomplete." },
      { code: 'PACKING_FOOTPRINT_PENDING', level: 'NOTICE', message: 'The pallet footprint is waiting for approval: this packing is provisional.' },
    ],
    refusals: [],
    finality: 'PROVISIONAL',
  },
};
const NO_RULE: LinePacking = {
  enabled: true,
  source: 'AUTO',
  packingType: null,
  coilType: null,
  reelCode: null,
  plan: { source: 'AUTO', allowedDrumCodes: [], rows: [], totalPieces: null, totalPallets: null, cableWeightKg: null, packingWeightKg: null, palletWeightKg: null, totalWeightKg: null, weightComplete: false, alarms: [{ code: 'PACKING_NO_RULE', level: 'ALARM', message: 'No packing rule for this cable size' }], refusals: [], finality: 'PROVISIONAL' },
};

let packing: Record<string, LinePacking> = {};
let canEdit = true;
let refuse: string | null = null;
let nextOnPlan: LinePacking = ON;

const line = (id: string, n: number): TechnicalLine =>
  ({
    id,
    lineNumber: n,
    materialNumber: `100094${n}`,
    itemCode: `IC-${n}`,
    customerCode: null,
    description: 'Cu / PVC 450/750 V 1X2.5',
    description2: null,
    voltage: '450/750 V',
    conductorMaterial: 'Cu',
    size: '2.5',
    cores: 1,
    colorCoding: null,
    diameterMm: 3.6,
    weightKgPerKm: 30,
    requestedQuantity: 1,
    quantityUom: 'M',
    requestedLengthMeters: 5000,
    cuttingLengthMeters: 500,
    drumType: null,
    cableTolerancePercent: 1,
    drumSchedule: { cableTolerancePercent: 1, rows: [{ drumCode: 'EWD630', noOfDrums: 10, cuttingLengthM: 500, drumTolerancePercent: 1 }], source: 'MANUAL' },
    packing: packing[id] ?? OFF,
    notes: null,
    technicalOffer: { fileName: 'tds.pdf' },
  }) as unknown as TechnicalLine;

const detail = (): QuotationFlowDetail =>
  ({
    inquiryId: 'q1',
    recordNoun: 'Quotation',
    inquiryNumber: 'INQ-2026-100',
    versionNo: 2,
    isCurrent: true,
    customerName: 'Nile Power',
    projectName: 'Port Said Grid',
    marketRegion: 'EXPORT_EUROPE',
    marketRegionLabel: 'Export Europe',
    priority: 'NORMAL',
    stage: 'TECHNICAL_OFFICE',
    stageLabel: 'Technical Office',
    toStatus: 'IN_PROGRESS',
    toStatusLabel: 'In progress',
    whereNow: 'Technical Office · In progress',
    holderUserId: 'u-eng',
    holderName: 'Omar Engineer',
    owner: { department: 'TECHNICAL_OFFICE', label: 'Technical Office', userId: 'u-eng' },
    readOnlyBanner: null,
    salesUserName: 'Sara Sales',
    lastComment: null,
    stageEnteredAt: HOURS_AGO(5),
    counters: { totalWorkingDays: 3, technicalOfficeWorkingDays: 1, technicalOfficeDueDays: 3, technicalOfficeTone: 'ON_TIME', departmentWorkingDays: { SALES: 1, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 } },
    availableActions: ['hold'],
    containerStudyShownByDefault: true,
    sentToTechnicalOfficeAt: HOURS_AGO(30),
    onTechnicalOfficePath: true,
    versions: [],
    events: [],
  }) as unknown as QuotationFlowDetail;

const technical = (): TechnicalQuotation =>
  ({
    inquiryId: 'q1',
    inquiryNumber: 'INQ-2026-100',
    versionNo: 2,
    isCurrent: true,
    customerName: 'Nile Power',
    projectName: 'Port Said Grid',
    customerReference: 'REF-77',
    requestedDeliveryDate: null,
    salesNotes: null,
    marketRegion: 'EXPORT_EUROPE',
    priority: 'NORMAL',
    canEdit,
    lockedReason: canEdit ? null : 'The quotation is with another engineer.',
    adverseConnected: false,
    canUseCableLibrary: true,
    lines: [line('l1', 1), line('l2', 2)],
    containerStudyShownByDefault: true,
    drums: {},
  }) as unknown as TechnicalQuotation;

const path = (c: FetchCall) => c.url.split('?')[0];
const PACKING_PUT = '/api/quotation-flow/quotations/q1/technical/lines/l1/packing';

function route(call: FetchCall) {
  const p = path(call);
  if (p === '/api/admin/platform/ui-pilot-r13') return { body: { enabled: true, mine: null, default: true } };
  if (p === '/api/quotation-flow/quotations/q1' && call.method === 'GET') return { body: detail() };
  if (p === '/api/quotation-flow/quotations/q1/technical') return { body: technical() };
  if (p === '/api/quotation-flow/quotations/q1/files') return { body: { files: [] } };
  if (p === '/api/quotation-flow/quotations/q1/urgent') return { body: { request: null, canRequest: false, cannotRequestReason: null, canDecide: false } };
  if (p === PACKING_PUT && call.method === 'PUT') {
    if (refuse) return { status: 422, body: { error: refuse, code: 'VALIDATION_FAILED' } };
    const sent = call.body as { enabled: boolean; rows?: unknown[] };
    packing.l1 = !sent.enabled ? OFF : sent.rows?.length ? { ...ON, source: 'MANUAL', plan: { ...ON.plan!, source: 'MANUAL' } } : nextOnPlan;
    return { body: { packing: packing.l1, technical: technical() } };
  }
  if (p === PACKING_PUT.replace('/l1/', '/l2/') && call.method === 'PUT' && refuse) return { status: 422, body: { error: refuse, code: 'VALIDATION_FAILED' } };
  if (p === `${PACKING_PUT}/choices`) {
    return {
      body: {
        drums: [{ code: 'EWD630', type: 'Wood Reel', description: null }],
        packings: [
          { code: 'PWD02', coilType: 'PLYWOOD_SPOOL', label: 'PWD02', outerDiameterMm: 300, heightMm: 150 },
          { code: 'AIR-230x40', coilType: 'AIR_COIL', label: 'Air coil 230 x 40', outerDiameterMm: 230, heightMm: 40 },
        ],
      },
    };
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
const { act } = React as unknown as { act: (fn: () => Promise<void>) => Promise<void> };

describe('R13-7A the Packing button of a cable (classic and pilot screens)', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
    packing = {};
    canEdit = true;
    refuse = null;
    nextOnPlan = ON;
  });

  const open = async (element: React.ReactElement) => {
    env = installDom(engineer, route);
    ui = await mount(element, '/internal/technical-office/quotations/q1');
    const page = ui;
    await page.waitFor(() => page.all('[data-testid="techquote-packing-toggle"]').length === 2 || !canEdit, 'the cables');
    await page.waitFor(() => page.all('[data-testid="techquote-packing-open"]').length >= 1, 'the Packing button of the open cable');
    await page.click(page.byTestId('techquote-packing-open'));
    await page.waitFor(() => page.all('[data-testid="techquote-packing-panel"]').length >= 1, 'the packing window');
    return page;
  };
  const toggles = (page: Page) => page.all('[data-testid="techquote-packing-toggle"]');
  const puts = () => env!.calls.filter((c) => c.method === 'PUT' && path(c) === PACKING_PUT);
  const typeInto = async (el: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    await act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  for (const screen of SCREENS) {
    it(`${screen.name}: every cable has a Packing button, Off at the start, and the open cable says its drums are used as before`, async () => {
      const page = await open(screen.element);
      assert.equal(toggles(page).length, 2);
      assert.deepEqual(toggles(page).map((b) => [b.textContent?.trim(), b.getAttribute('aria-pressed')]), [['Packing: Off', 'false'], ['Packing: Off', 'false']]);
      assert.match(page.byTestId('techquote-packing-off').textContent ?? '', /Packing is off/);
      assert.deepEqual(puts(), [], 'nothing is sent until the button is pressed');
    });

    it(`${screen.name}: pressing Packing sends it on and shows the pieces, pallets, weights and alarms; pressing again sends it off`, async () => {
      const page = await open(screen.element);
      await page.click(toggles(page)[0]);
      await page.waitFor(() => page.all('[data-testid="techquote-packing-row"]').length === 1, 'the packing row');
      assert.deepEqual(puts().map((c) => c.body), [{ enabled: true }]);
      assert.equal(toggles(page)[0].textContent?.trim(), 'Packing: On');
      assert.equal(toggles(page)[0].getAttribute('aria-pressed'), 'true');
      const rowText = page.byTestId('techquote-packing-row').textContent ?? '';
      assert.match(rowText, /PWD02/);
      assert.match(rowText, /Plywood spool/);
      assert.match(rowText, /1 \(last pallet 10 pieces\)/);
      assert.match(page.byTestId('techquote-packing-totals').textContent ?? '', /10 pieces, 1 pallet\. Weight: cable 150 kg, packing not known, pallets not known, total 150 kg \(incomplete\)\. Provisional\./);
      assert.match(page.byTestId('techquote-packing-alarms').textContent ?? '', /Alarm: The spool or coil's empty weight is not set/);
      assert.match(page.byTestId('techquote-packing-notices').textContent ?? '', /Notice: The pallet footprint is waiting for approval/);
      assert.equal(/price|cost/i.test(page.byTestId('techquote-packing-panel').textContent ?? ''), false, 'no price on the packing panel');
      assert.equal(toggles(page)[1].textContent?.trim(), 'Packing: Off', 'the other cable is untouched');
      await page.click(toggles(page)[0]);
      await page.waitFor(() => page.all('[data-testid="techquote-packing-off"]').length >= 1, 'off again');
      assert.deepEqual(puts().map((c) => c.body), [{ enabled: true }, { enabled: false }]);
    });
  }

  it('a cable with no rule is still usable: the alarm "No packing rule for this cable size", and the engineer may choose by hand', async () => {
    nextOnPlan = NO_RULE;
    const page = await open(<TechnicalOfficeQuotationPage inquiryId="q1" />);
    await page.click(toggles(page)[0]);
    await page.waitFor(() => page.all('[data-testid="techquote-packing-none"]').length === 1, 'the no-packing note');
    assert.match(page.byTestId('techquote-packing-alarms').textContent ?? '', /Alarm: No packing rule for this cable size/);
    assert.equal(page.all('[data-testid="techquote-packing-choose"]').length, 1, 'Choose by hand is offered');
  });

  it('by hand: the list holds drums and packings grouped; Save sends the rows; Back to automatic sends the toggle without rows', async () => {
    const page = await open(<TechnicalOfficeQuotationPage inquiryId="q1" />);
    await page.click(toggles(page)[0]);
    await page.waitFor(() => page.all('[data-testid="techquote-packing-choose"]').length === 1, 'Choose by hand');
    await page.click(page.byTestId('techquote-packing-choose'));
    await page.waitFor(() => page.all('[data-testid="techquote-packing-manual-row"]').length === 1, 'the manual editor');
    const select = page.host.querySelector<HTMLSelectElement>('select[aria-label^="Packing 1 of line 1"]')!;
    await page.waitFor(() => select.options.length > 3, 'the choices');
    assert.deepEqual([...select.querySelectorAll('optgroup')].map((g) => g.label), ['Drums', 'Air coil', 'Plastic spool', 'Carton spool', 'Plywood spool']);
    assert.ok([...select.options].some((o) => o.value === 'DRUM:EWD630'));
    assert.ok([...select.options].some((o) => o.value === 'COIL:PWD02'));
    assert.equal(page.byTestId('techquote-packing-save-manual').hasAttribute('disabled'), true, 'nothing chosen yet');
    await page.change(select, 'COIL:PWD02');
    await typeInto(page.host.querySelector<HTMLInputElement>('input[aria-label^="Pieces of packing 1"]')!, '8');
    await page.click(page.byTestId('techquote-packing-add-row'));
    const second = page.host.querySelector<HTMLSelectElement>('select[aria-label^="Packing 2 of line 1"]')!;
    await page.change(second, 'DRUM:EWD630');
    await page.click(page.byTestId('techquote-packing-save-manual'));
    await page.waitFor(() => page.all('[data-testid="techquote-packing-manual"]').length === 0, 'the editor to close');
    assert.deepEqual(puts().at(-1)!.body, {
      enabled: true,
      rows: [
        { packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 8 },
        { packingKind: 'DRUM', code: 'EWD630' },
      ],
    });
    await page.click(page.byTestId('techquote-packing-choose'));
    await page.waitFor(() => page.all('[data-testid="techquote-packing-auto"]').length === 1, 'the editor again');
    await page.click(page.byTestId('techquote-packing-auto'));
    await page.waitFor(() => page.all('[data-testid="techquote-packing-manual"]').length === 0, 'the editor to close');
    assert.deepEqual(puts().at(-1)!.body, { enabled: true });
  });

  it('a refusal shows the server\'s own words beside that cable\'s Packing button and the button stays Off', async () => {
    refuse = 'A full pallet of PWD02 would carry 2000 kg, over the pallet payload of 1000 kg.';
    const page = await open(<TechnicalOfficeQuotationPage inquiryId="q1" />);
    await page.click(toggles(page)[0]);
    await page.waitFor(() => page.all('[data-testid="techquote-packing-button-error"]').length === 1, 'the refusal');
    const shown = page.byTestId('techquote-packing-button-error');
    assert.match(shown.textContent ?? '', /over the pallet payload/);
    assert.equal(shown.closest('tr'), toggles(page)[0].closest('tr'), 'it sits in the same row as the button that was pressed');
    assert.equal(page.all('[data-testid="techquote-packing-error"]').length, 0, 'the packing panel keeps its own place for what is chosen there');
    assert.equal(toggles(page)[0].textContent?.trim(), 'Packing: Off');
  });

  it('a refusal for a cable whose row is closed still shows: beside its button, and only for that cable', async () => {
    refuse = 'The cutting length of this cable is not set.';
    const page = await open(<TechnicalOfficeQuotationPage inquiryId="q1" />);
    const second = toggles(page)[1];
    assert.equal(page.all('[data-testid="techquote-packing-panel"]').length, 1, 'only the first cable is open: the second has no packing panel');
    await page.click(second);
    await page.waitFor(() => page.all('[data-testid="techquote-packing-button-error"]').length === 1, 'the refusal of the closed cable');
    const shown = page.byTestId('techquote-packing-button-error');
    assert.match(shown.textContent ?? '', /cutting length of this cable is not set/);
    assert.equal(shown.closest('tr'), second.closest('tr'), 'beside the second cable\'s button, not the first');
    assert.equal(toggles(page)[1].textContent?.trim(), 'Packing: Off');
    assert.equal(puts().length, 0, 'the first cable was not asked');
  });

  it('a refusal of a choice made by hand shows in the packing panel, not beside the button', async () => {
    const page = await open(<TechnicalOfficeQuotationPage inquiryId="q1" />);
    await page.click(toggles(page)[0]);
    await page.waitFor(() => page.all('[data-testid="techquote-packing-choose"]').length === 1, 'Choose by hand');
    await page.click(page.byTestId('techquote-packing-choose'));
    const select = page.host.querySelector<HTMLSelectElement>('select[aria-label^="Packing 1 of line 1"]')!;
    await page.waitFor(() => select.options.length > 3, 'the choices');
    await page.change(select, 'COIL:PWD02');
    refuse = 'Packing row 1: the number of pieces must be a whole number above zero.';
    await page.click(page.byTestId('techquote-packing-save-manual'));
    await page.waitFor(() => page.all('[data-testid="techquote-packing-error"]').length === 1, 'the refusal in the panel');
    assert.match(page.byTestId('techquote-packing-error').textContent ?? '', /whole number above zero/);
    assert.equal(page.all('[data-testid="techquote-packing-button-error"]').length, 0);
  });

  it('a user who may not edit the quotation has no Packing button, and still reads the packing of a cable that has it', async () => {
    canEdit = false;
    packing = { l1: ON };
    env = installDom(engineer, route);
    ui = await mount(<TechnicalOfficeQuotationPage inquiryId="q1" />, '/internal/technical-office/quotations/q1');
    const page = ui;
    await page.waitFor(() => page.all('[data-testid="techquote-packing-open"]').length >= 1, 'the Packing button of the open cable');
    await page.click(page.byTestId('techquote-packing-open'));
    await page.waitFor(() => page.all('[data-testid="techquote-packing-row"]').length === 1, 'the packing row');
    assert.equal(toggles(page).length, 0, 'no button');
    assert.equal(page.all('[data-testid="techquote-packing-choose"]').length, 0, 'no choose by hand');
    assert.match(page.byTestId('techquote-packing-row').textContent ?? '', /PWD02/);
  });
});
