/**
 * WP-G items 20, 21, 33, pressed in a real DOM (jsdom): the VIP Custom Cables list grouped by inquiry, and the
 * build page of one inquiry: Assign (B1: Take was always refused by the server and is gone), Rematch "Use this",
 * "Build new" with the parameters prefilled, the document reader that splits a file into cables, and the design
 * file upload. The server is a mocked fetch. B1 review: while GET /api/org/me (or the engineer list) loads the assign
 * control shows nothing, and a failed call is shown instead of a guess.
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

/** Picks an option the way React sees it (the native value setter, then a change event). */
async function choose(ui: Awaited<ReturnType<typeof mount>>, el: HTMLSelectElement, value: string) {
  const { act } = await import('react');
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value')?.set;
  await act(async () => {
    setter?.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await ui.settle();
}

let taken = false;
/** B1: whether the signed-in user is a Tech Lead / supervisor (GET /api/org/me). */
let supervisor = false;
/** B1 review: GET /api/org/me or GET /api/org/team-engineers answers with an error. */
let orgMeFails = false;
let engineersFail = false;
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
      request: request('002', { state: taken ? 'TO_IN_REVIEW' : 'SUBMITTED_TO_TO', ...(taken ? {} : { holderUserId: null, holderName: null }), description: 'Al/XLPE/PVC 0.6/1 kV 1x300 mm2', lineNumber: 2 }),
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
  if (method === 'GET' && url.endsWith('/api/org/me') && orgMeFails) return { status: 503, body: { error: 'Database is not configured.', code: 'DB_UNAVAILABLE' } };
  if (method === 'GET' && url.endsWith('/api/org/me')) return { body: { visibility: supervisor ? 'unrestricted' : 'own', isSupervisor: supervisor, coworkers: [] } };
  if (method === 'GET' && url.endsWith('/api/org/team-engineers') && engineersFail) {
    return { status: 500, body: { error: 'The engineer list failed on the server.', code: 'INTERNAL' } };
  }
  if (method === 'GET' && url.endsWith('/api/org/team-engineers')) {
    return supervisor ? { body: { engineers: [{ userId: 'eng-1', name: 'Engineer One' }, { userId: 'eng-2', name: 'Engineer Two' }] } } : { status: 403, body: { error: 'Forbidden', code: 'FORBIDDEN' } };
  }
  if (method === 'POST' && url.endsWith('/002/take')) {
    return { status: 403, body: { error: 'Self-claiming requests is disabled; a Technical Office manager or supervisor must assign the request.', code: 'FORBIDDEN' } };
  }
  if (method === 'POST' && url.endsWith('/002/assign')) {
    taken = true;
    return { body: { request: request('002', { holderUserId: (call.body as { assigneeUserId: string }).assigneeUserId }) } };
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

  it('B1: an engineer is offered no Take (and no Assign) on an unassigned cable; it says it waits for assignment', async () => {
    taken = false;
    supervisor = false;
    const ui = await mount(<VipCableBuildPage token="tok" groupKey="inq-9" />);
    assert.equal(ui.all('[data-testid="vip-take"]').length, 0, 'the always-refused Take button is gone');
    assert.equal(ui.all('[data-testid="vip-assign"]').length, 0, 'engineers never assign');
    assert.match(ui.byTestId('vip-awaits-assignment').textContent || '', /Waiting for the Tech Lead or a supervisor to assign this cable/);
    assert.equal(ui.all('[data-testid="vip-build-new"]').length, 1, 'only the assigned cable can be built');
    assert.ok(!dom.calls.some((c) => c.method === 'POST' && /\/(take|assign)$/.test(c.url)), 'nothing was posted');
    await ui.unmount();
  });

  it('B1: a Tech Lead assigns the unassigned cable to an engineer, then it is buildable; the document reader pairs each read cable with its card', async () => {
    taken = false;
    supervisor = true;
    const ui = await mount(<VipCableBuildPage token="tok" groupKey="inq-9" />);
    assert.equal(ui.all('[data-testid="vip-take"]').length, 0);
    const assign = ui.byTestId('vip-assign') as HTMLSelectElement;
    assert.deepEqual(Array.from(assign.options).map((o) => o.textContent), ['Assign to…', 'Engineer One', 'Engineer Two']);
    await choose(ui, assign, 'eng-2');
    const posted = dom.calls.find((c) => c.method === 'POST' && c.url.endsWith('/002/assign'));
    assert.ok(posted, 'Assign posts the assign action of the pressed cable');
    assert.deepEqual(posted!.body, { assigneeUserId: 'eng-2' });
    assert.match(ui.text(), /TCR-2026-002 is assigned to Engineer Two\./);
    assert.equal(ui.all('[data-testid="vip-assign"]').length, 0, 'after the reload the cable is held and in design');
    assert.equal(ui.all('[data-testid="vip-build-new"]').length, 2);
    supervisor = false;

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
  it('B1 review: while GET /api/org/me loads, a Tech Lead sees neither the waiting line nor Assign; then Assign appears', async () => {
    taken = false;
    supervisor = true;
    const realFetch = globalThis.fetch;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/org/me')) await held;
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      const ui = await mount(<VipCableBuildPage token="tok" groupKey="inq-9" />);
      assert.equal(ui.all('[data-testid="vip-cable-card"]').length, 2, 'the page itself has loaded');
      assert.equal(ui.all('[data-testid="vip-awaits-assignment"]').length, 0, 'no waiting line while the scope loads');
      assert.equal(ui.all('[data-testid="vip-assign"]').length, 0);
      assert.equal(ui.all('[data-testid="vip-assign-error"]').length, 0);
      release();
      await ui.settle();
      await ui.settle();
      assert.equal(ui.all('[data-testid="vip-assign"]').length, 1, 'Assign once the scope and the engineers are loaded');
      assert.equal(ui.all('[data-testid="vip-awaits-assignment"]').length, 0);
      await ui.unmount();
    } finally {
      globalThis.fetch = realFetch;
      supervisor = false;
    }
  });

  it('B1 review: a failed engineer list is shown to the Tech Lead (not "no engineer available"); nothing is posted', async () => {
    taken = false;
    supervisor = true;
    engineersFail = true;
    const before = dom.calls.length;
    try {
      const ui = await mount(<VipCableBuildPage token="tok" groupKey="inq-9" />);
      assert.match(ui.byTestId('vip-assign-error').textContent || '', /The engineer list failed on the server\./);
      assert.equal(ui.all('[data-testid="vip-assign"]').length, 0);
      assert.equal(ui.all('[data-testid="vip-awaits-assignment"]').length, 0);
      assert.ok(!dom.calls.slice(before).some((c) => c.method === 'POST' && /\/(take|assign)$/.test(c.url)), 'nothing was posted');
      await ui.unmount();
    } finally {
      engineersFail = false;
      supervisor = false;
    }
  });

  it('B1 review: a failed GET /api/org/me is shown instead of the waiting line', async () => {
    taken = false;
    orgMeFails = true;
    try {
      const ui = await mount(<VipCableBuildPage token="tok" groupKey="inq-9" />);
      assert.match(ui.byTestId('vip-assign-error').textContent || '', /Database is not configured\./);
      assert.equal(ui.all('[data-testid="vip-awaits-assignment"]').length, 0);
      assert.equal(ui.all('[data-testid="vip-assign"]').length, 0);
      await ui.unmount();
    } finally {
      orgMeFails = false;
    }
  });
});
