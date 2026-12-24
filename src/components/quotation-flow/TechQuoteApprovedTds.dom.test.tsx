/**
 * R13-14.3 in a real DOM: the approved TDS of a cable on the Technical Office screen (shown with who and when, opened, beside an upload,
 * the wrong version said), Release on both Technical Office pages with it and without it, and Open from the Costing view.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import type { QuotationFlowDetail, TechnicalLine, TechnicalQuotation } from '../../services/quotationFlowApiService';
import { TechnicalOfficeQuotationPage } from './TechnicalOfficeQuotationPage';
import { TechnicalOfficeQuotationPilot } from './TechnicalOfficeQuotationPilot';
import { CostingTechnicalView } from './CostingTechnicalView';

const engineer: TestUser = { id: 'u-eng', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE'], permissions: { technicalOffice: true } };

const approved = { fileName: '10009487 datasheet.pdf', versionNo: 2, approvedByName: 'Mona Manager', approvedAt: '2026-12-20T09:00:00.000Z' };
const WRONG_VERSION = 'Approved TDS is for version 1; this line uses version 2';

const line = (over: Partial<TechnicalLine> = {}): TechnicalLine =>
  ({
    id: 'l1', lineNumber: 1, materialNumber: '10009487', itemCode: 'IC-16', customerCode: null, description: 'Cu / XLPE / PVC 0.6/1 kV 1X16', description2: null,
    voltage: '0.6/1 kV', conductorMaterial: 'Cu', size: '16', cores: 1, colorCoding: null, diameterMm: 12.5, weightKgPerKm: 210, requestedQuantity: 1, quantityUom: 'M',
    requestedLengthMeters: 1000, cuttingLengthMeters: null, drumType: null, cableTolerancePercent: 1, drumSchedule: { rows: [{ drumCode: 'D18', noOfDrums: 1, cuttingLengthM: 1000 }], source: 'MANUAL' }, notes: null, technicalOffer: null,
    ...over,
  }) as unknown as TechnicalLine;

let lines: TechnicalLine[] = [];

const detail = (): QuotationFlowDetail =>
  ({
    inquiryId: 'q1', recordNoun: 'Quotation', inquiryNumber: 'INQ-2026-100', versionNo: 1, isCurrent: true, customerName: 'Nile Power', projectName: null,
    marketRegion: 'LOCAL', marketRegionLabel: 'Local', priority: 'NORMAL', stage: 'TECHNICAL_OFFICE', stageLabel: 'Technical Office', toStatus: 'IN_PROGRESS',
    toStatusLabel: 'In progress', whereNow: 'Technical Office', holderUserId: 'u-eng', holderName: 'Omar Engineer',
    owner: { department: 'TECHNICAL_OFFICE', label: 'Technical Office', userId: 'u-eng' }, readOnlyBanner: null, salesUserName: 'Sara Sales', lastComment: null,
    stageEnteredAt: '2026-12-20T08:00:00.000Z',
    counters: { totalWorkingDays: 1, technicalOfficeWorkingDays: 1, technicalOfficeDueDays: 3, technicalOfficeTone: 'ON_TIME', departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 } },
    availableActions: ['release'], containerStudyShownByDefault: false, sentToTechnicalOfficeAt: '2026-12-20T07:00:00.000Z', onTechnicalOfficePath: true, versions: [], events: [],
  }) as unknown as QuotationFlowDetail;

const technical = (): TechnicalQuotation =>
  ({
    inquiryId: 'q1', inquiryNumber: 'INQ-2026-100', versionNo: 1, isCurrent: true, customerName: 'Nile Power', projectName: null, customerReference: null,
    requestedDeliveryDate: null, salesNotes: null, marketRegion: 'LOCAL', priority: 'NORMAL', canEdit: true, lockedReason: null, adverseConnected: false,
    canUseCableLibrary: true, lines, containerStudyShownByDefault: false, drums: {},
  }) as unknown as TechnicalQuotation;

const path = (c: FetchCall) => c.url.split('?')[0];
const APPROVED_URL = '/api/quotation-flow/quotations/q1/technical/lines/l1/approved-tds';

function route(call: FetchCall) {
  const p = path(call);
  if (p === '/api/admin/platform/ui-pilot-r13') return { body: { enabled: true, mine: null, default: true } };
  if (p === '/api/quotation-flow/quotations/q1' && call.method === 'GET') return { body: detail() };
  if (p === '/api/quotation-flow/quotations/q1/technical') return { body: technical() };
  if (p === '/api/quotation-flow/quotations/q1/files') return { body: { files: [] } };
  if (p === '/api/quotation-flow/quotations/q1/urgent') return { body: { request: null, canRequest: false, cannotRequestReason: null, canDecide: false } };
  if (p === '/api/quotation-flow/quotations/q1/technical-offer/combined') return { body: { combined: null } };
  if (p === '/api/quotation-flow/quotations/q1/actions' && call.method === 'POST') return { body: detail() };
  if (p === APPROVED_URL) return { body: 'pdf' };
  if (p === '/api/master/drums') return { body: { drums: [] } };
  return undefined;
}

type Page = Awaited<ReturnType<typeof mount>>;

describe('R13-14.3 the approved TDS on the Technical Office and Costing screens', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  const saved = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
    Object.assign(URL, { createObjectURL: saved.create, revokeObjectURL: saved.revoke });
  });

  const start = async (element: React.ReactElement, shown: TechnicalLine[]) => {
    lines = shown;
    env = installDom(engineer, route);
    Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined });
    ui = await mount(element, '/internal/technical-office/quotations/q1');
    await ui.waitFor(() => ui!.all('[data-testid="techquote-cable-grid"]').length === 1, 'the cables');
    return ui;
  };
  const released = () => env!.calls.filter((c) => c.method === 'POST' && path(c) === '/api/quotation-flow/quotations/q1/actions');
  const opened = () => env!.calls.filter((c) => c.method === 'GET' && path(c) === APPROVED_URL);

  it('shows the approved TDS with who, when and version, and Open reads it', async () => {
    const page = await start(<TechnicalOfficeQuotationPage inquiryId="q1" />, [line({ approvedTds: approved })]);
    const box = page.byTestId('techquote-approved-tds').textContent ?? '';
    assert.match(box, /TDS approved/);
    assert.match(box, /10009487 datasheet\.pdf/);
    assert.match(box, /by Mona Manager on .*2026.*, version 2/);
    assert.doesNotMatch(box, /The uploaded file is used/);
    assert.doesNotMatch(page.text(), /TDS Missing|TDS Uploaded|Remove TDS/);
    assert.match(page.byTestId('techquote-tds-counter').textContent ?? '', /TDS 1 of 1/);
    await page.click(page.button(/Open approved TDS of line 1/));
    assert.equal(opened().length, 1);
  });

  it('shows it beside the engineer upload, which is the one used', async () => {
    const page = await start(<TechnicalOfficeQuotationPage inquiryId="q1" />, [line({ approvedTds: approved, technicalOffer: { id: 'a1', fileName: 'own.pdf' } as never })]);
    assert.match(page.text(), /TDS Uploaded/);
    assert.match(page.byTestId('techquote-approved-tds').textContent ?? '', /TDS approved.*The uploaded file is used\./);
  });

  for (const [name, element] of [
    ['classic page', <TechnicalOfficeQuotationPage inquiryId="q1" />],
    ['pilot page', <TechnicalOfficeQuotationPilot inquiryId="q1" />],
  ] as const) {
    it(`${name}: a line whose approved TDS is for another version says so, and Release still opens`, async () => {
      const page = await start(element, [line({ approvedTds: approved }), line({ id: 'l2', lineNumber: 2, approvedTds: null, approvedTdsNote: WRONG_VERSION })]);
      assert.equal(page.byTestId('techquote-approved-tds-note').textContent, WRONG_VERSION);
      assert.match(page.text(), /TDS Missing/);
      assert.match(page.byTestId('techquote-tds-counter').textContent ?? '', /TDS 1 of 2/);
      await page.click(page.byTestId('techquote-action-release'));
      assert.match(page.text(), /No technical offer \(TDS\) on 1 of 2 cables/);
      assert.ok(page.byTestId('flow-action-confirm'), 'the Release dialog');
    });

    it(`${name}: Release goes ahead when every cable is covered by its approved TDS`, async () => {
      const page = await start(element, [line({ approvedTds: approved }), line({ id: 'l2', lineNumber: 2, approvedTds: approved })]);
      assert.doesNotMatch(page.text(), /No technical offer \(TDS\) on/);
      await page.click(page.byTestId('techquote-action-release'));
      // A step that asks to be confirmed: press the dialog's own button.
      if (released().length === 0) await page.click(page.button(/^Release$/, document.body.querySelector<HTMLElement>('[role="dialog"]')!));
      await page.waitFor(() => released().length === 1, 'the release request');
      assert.equal((released()[0].body as { action: string }).action, 'release');
    });
  }

  it('the Costing view shows it too and Open reads it, with no upload buttons', async () => {
    const page = await start(<CostingTechnicalView token="tok" flow={detail()} />, [line({ approvedTds: approved })]);
    assert.match(page.byTestId('techquote-approved-tds').textContent ?? '', /TDS approved/);
    assert.doesNotMatch(page.text(), /Upload TDS|Replace TDS|Remove TDS/);
    await page.click(page.button(/Open approved TDS of line 1/));
    assert.equal(opened().length, 1);
  });
});
