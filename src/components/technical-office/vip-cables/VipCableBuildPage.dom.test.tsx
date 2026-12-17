/**
 * WP-G items 20, 21, 33, pressed in a real DOM (jsdom): the VIP Custom Cables list grouped by inquiry, and the
 * build page of one inquiry: Take, Rematch "Use this", "Build new" with the parameters prefilled, the
 * document reader that splits a file into cables, and the design file upload. The server is a mocked fetch.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall } from '../../cable-build/jsdomHarness';
import { c2Candidate, candidate, emptyHistory, seenTwice } from '../../cable-build/cableBuildTestData';
import { VipCableBuildPage } from './VipCableBuildPage';
import { VipCustomCablesList } from './VipCustomCablesList';

const request = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  requestNumber: `TCR-2026-${id}`,
  state: 'TO_IN_REVIEW',
  inquiryId: 'inq-9',
  inquiryNumber: 'INQ26-00900',
  customerName: 'Eland Cables',
  lineId: null,
  lineNumber: 1,
  description: 'Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2',
  requestedLengthMeters: 1200,
  requestedQuantity: null,
  configuration: null,
  holderUserId: 'eng-1',
  holderName: 'Engineer One',
  createdMaterialNumber: null,
  lastReason: null,
  lineCosted: false,
  processCode: null,
  approvedByUserName: null,
  approvedAt: null,
  createdAt: '2026-12-15T08:00:00.000Z',
  updatedAt: '2026-12-16T08:00:00.000Z',
  ...over,
});

let taken = false;
const group = () => ({
  key: 'inq-9',
  inquiryId: 'inq-9',
  inquiryNumber: 'INQ26-00900',
  customerName: 'Eland Cables',
  cables: [
    {
      request: request('001'),
      params: { conductor: 'CU', cores: 4, sizeMm2: 240, voltage: '0.6/1', armour: 'SWA', outerDiameterMm: 52.4 },
      requestedDescription: 'CU/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2',
      uploadedDesigns: [],
      candidates: [c2Candidate, candidate({ source: 'QUOTATION', id: 'line-7', materialNumber: null, reference: 'QUO-26-0007', matchPercent: 75, exact: false })],
      history: seenTwice,
    },
    {
      request: request('002', { state: taken ? 'TO_IN_REVIEW' : 'SUBMITTED_TO_TO', description: 'Al/XLPE/PVC 0.6/1 kV 1x300 mm2', lineNumber: 2 }),
      params: { conductor: 'AL', cores: 1, sizeMm2: 300, voltage: '0.6/1' },
      requestedDescription: 'AL/XLPE/PVC 0.6/1 kV 1x300 mm2',
      uploadedDesigns: [{ designBomId: 'dbom-up', materialNumber: 'C2-1X300', designation: 'Al 1x300', fileName: 'design.xlsx', uploadedAt: '2026-12-16T09:00:00.000Z', uploadedBy: 'Engineer One', itemCount: 6 }],
      candidates: [],
      history: emptyHistory,
    },
  ],
});

function route(call: FetchCall) {
  const { method, url } = call;
  if (method === 'GET' && url.includes('/library/vip/')) return { body: group() };
  if (method === 'POST' && url.endsWith('/library/vip/prefill')) {
    const { id } = call.body as { id: string };
    return {
      body: {
        prefill: { materialNumber: id === 'dbom-1' ? 'C2-4X240' : '', description: 'From the C2 design', outerDiameterMm: '51.9', weightKgKm: '9800', attributes: { armour: 'AWA' }, bomLines: [{ rawMaterialCode: 'RM-CU', consumption: '2.2', uom: 'KG', stage: 'DRAWING' }] },
        basedOn: `C2 design ${id}`,
      },
    };
  }
  if (method === 'POST' && url.endsWith('/002/take')) {
    taken = true;
    return { body: { request: request('002') } };
  }
  if (method === 'POST' && url.endsWith('/library/read')) {
    const entry = (index: number, text: string, params: Record<string, unknown>) => ({ index, source: 'excel', fileName: 'list.xlsx', description: text, quantity: null, uom: null, lengthMeters: 500, tolerancePercent: null, params, candidates: [], history: emptyHistory });
    return { body: { entries: [entry(1, 'AL XLPE PVC 1x300', { conductor: 'AL', cores: 1, sizeMm2: 300 }), entry(2, 'CU 4x240 SWA', { conductor: 'CU', cores: 4, sizeMm2: 240, armour: 'SWA' })], warnings: [] } };
  }
  if (method === 'GET' && url.includes('/api/custom-cable-requests?stage=technical_office')) {
    return {
      body: {
        requests: [request('001'), request('002', { state: 'CABLE_CREATED' }), request('003', { inquiryId: 'inq-8', inquiryNumber: 'INQ26-00800', state: 'COSTING_IN_PROGRESS' })],
        statusCounts: {},
      },
    };
  }
  return undefined;
}

describe('VIP Custom Cables in the browser', { skip }, () => {
  let dom: ReturnType<typeof installDom>;
  before(() => {
    dom = installDom(route);
  });
  after(() => dom?.restore());

  it('the list groups the requests by inquiry and opens the build page of the pressed inquiry', async () => {
    const opened: string[] = [];
    const ui = await mount(<VipCustomCablesList token="tok" onOpen={(k) => opened.push(k)} />);
    assert.equal(ui.all('[data-testid="vip-group-row"]').length, 1, 'To build shows the inquiry with a cable to build');
    await ui.click(ui.byTestId('vip-phase-ALL'));
    const rows = ui.all('[data-testid="vip-group-row"]');
    assert.equal(rows.length, 2);
    assert.match(rows[0].textContent || '', /INQ26-00900.*TCR-2026-001, TCR-2026-002/);
    await ui.click(rows[0]);
    assert.deepEqual(opened, ['inq-9']);
    await ui.unmount();
  });

  it('build page: one card per cable with the requested parameters, rematch % and history', async () => {
    const ui = await mount(<VipCableBuildPage token="tok" groupKey="request:001" />);
    assert.ok(dom.calls.some((c) => c.url.endsWith('/library/vip/request%3A001')), 'the page asks for the group by request');
    assert.match(ui.text(), /VIP Custom Cables · INQ26-00900/);
    const cards = ui.all('[data-testid="vip-cable-card"]');
    assert.equal(cards.length, 2);
    assert.match(cards[0].querySelector('[data-testid="vip-requested-params"]')?.textContent || '', /Size 240/);
    assert.deepEqual(Array.from(cards[0].querySelectorAll('[data-testid="rematch-percent"]')).map((e) => e.textContent), ['82%', '75%']);
    assert.match(cards[0].querySelector('[data-testid="rematch-differences"]')?.textContent || '', /Armour/);
    await ui.unmount();
  });

  it('Use this opens the cable editor filled from the chosen match, BOM included', async () => {
    const ui = await mount(<VipCableBuildPage token="tok" groupKey="inq-9" />);
    const card = ui.all('[data-testid="vip-cable-card"]')[0];
    await ui.click(card.querySelector('[data-testid="rematch-use-0"]') as HTMLElement);
    const prefill = dom.calls.find((c) => c.url.endsWith('/library/vip/prefill'))!.body;
    assert.deepEqual(prefill, { source: 'C2_LIBRARY', id: 'dbom-1' });
    const editor = ui.byTestId('vip-cable-editor');
    assert.match(editor.textContent || '', /Started from C2 design dbom-1/);
    assert.match(editor.textContent || '', /Pre-filled from matched cable C2-4X240 \(1 BOM item\(s\)\)/);
    assert.ok(Array.from(editor.querySelectorAll('input')).some((i) => (i as HTMLInputElement).value === '51.9'), 'diameter from the match');
    await ui.unmount();
  });

  it('Build new opens the editor with the requested parameters and a blank material number', async () => {
    const ui = await mount(<VipCableBuildPage token="tok" groupKey="inq-9" />);
    await ui.click(ui.byTestId('vip-build-new'));
    const editor = ui.byTestId('vip-cable-editor');
    assert.match(editor.textContent || '', /Started from the requested parameters/);
    assert.match(editor.textContent || '', /Give the cable its material number/);
    const values = Array.from(editor.querySelectorAll('input')).map((i) => (i as HTMLInputElement).value);
    assert.ok(values.includes('52.4'), 'diameter from the request');
    assert.ok(values.includes('CU/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2'), 'description from the request');
    await ui.click(ui.button('Cancel'));
    assert.equal(ui.all('[data-testid="vip-cable-editor"]').length, 0);
    await ui.unmount();
  });

  it('Take makes a submitted cable buildable; the document reader pairs each read cable with its card', async () => {
    taken = false;
    const ui = await mount(<VipCableBuildPage token="tok" groupKey="inq-9" />);
    await ui.click(ui.byTestId('vip-take'));
    assert.ok(dom.calls.some((c) => c.method === 'POST' && c.url.endsWith('/002/take')));
    assert.equal(ui.all('[data-testid="vip-take"]').length, 0, 'after the reload the cable is in design');
    assert.equal(ui.all('[data-testid="vip-build-new"]').length, 2);

    await ui.click(ui.button(/Read cable documents/));
    await ui.upload(ui.byTestId('vip-document-input'), [{ name: 'list.xlsx', content: 'a,b' }]);
    const read = dom.calls.find((c) => c.url.endsWith('/library/read'))!.body as { inquiryId: string; excludeRequestIds: string[] };
    assert.equal(read.inquiryId, 'inq-9');
    assert.deepEqual(read.excludeRequestIds, ['001', '002']);
    const selects = ui.all('[data-testid="vip-document-entry"] select') as HTMLSelectElement[];
    assert.deepEqual(selects.map((s) => s.value), ['002', '001'], 'each read cable goes to the cable it fits');
    await ui.click(ui.byTestId('vip-document-build-0'));
    const editorCard = ui.byTestId('vip-cable-editor').closest('[data-testid="vip-cable-card"]')!;
    assert.match(editorCard.getAttribute('aria-label') || '', /TCR-2026-002/);
    assert.match(ui.byTestId('vip-cable-editor').textContent || '', /Started from the parameters read from the document/);
    await ui.unmount();
  });
});
