/**
 * B2, pressed in a real DOM (jsdom): the Sales drawer's "Return to Costing" and "Return to Technical Office" buttons.
 * Before the fix both posted to an action the route did not serve (404 "Unknown action"). The drawer is wired the
 * way the Sales queue wires it (onTransition = transitionCustomCableRequestApi); the server is a mocked fetch.
 * This test mocks the server: it proves the drawer posts the right action and shows the server's answer, not that
 * the server serves it. The regression proof for the route is src/server/customCableSalesReturnRoute.test.ts (and,
 * against a database, customCableTakeAndSalesReturn.db.test.ts / customCableSalesReturnOwner.db.test.ts).
 * B2 review: the drawer has no data on the inquiry's Sales holder or team, so it shows the buttons to every Sales
 * user in a Sales state and relies on the server's refusal for a rep who may not return (shown, nothing moves).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import { CustomCableRequestDrawer } from './CustomCableRequestDrawer';
import { transitionCustomCableRequestApi } from '../../services/customCableRequestApiService';
import type { CustomCableAction } from '../../domain/customCableWorkflow';

let state = 'SALES_READY';
/** What the mocked server answers to a Sales return: success, or the workflow's refusal. */
let refuse: { status: number; error: string; code: string } | null = null;

const detail = () => ({
  detail: {
    request: {
      id: 'r-1',
      requestNumber: 'TCR-2026-0101',
      state,
      inquiryId: null,
      inquiryNumber: 'INQ26-00101',
      customerName: 'Eland Cables',
      lineId: null,
      lineNumber: 1,
      description: 'Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2',
      requestedLengthMeters: 500,
      requestedQuantity: null,
      configuration: null,
      holderUserId: null,
      holderName: null,
      createdMaterialNumber: 'C-4X240-01',
      lastReason: null,
      lineCosted: true,
      processCode: 'VIP_FAST_TRACK',
      approvedByUserName: 'Tech Lead',
      approvedAt: '2026-12-18T08:00:00.000Z',
      createdAt: '2026-12-15T08:00:00.000Z',
      updatedAt: '2026-12-18T08:00:00.000Z',
      vip: true,
    },
    cable: null,
    bom: [],
    comments: [],
    engineer: { userId: null, name: null },
    engineerHistory: [],
    timestamps: { openedAt: '2026-12-15T08:00:00.000Z', assignedAt: null, submittedForApprovalAt: null, approvedAt: null },
    sla: { totalMs: null, withEngineerMs: null, waitingForLeadMs: null },
    costingInputs: null,
  },
});

function route(call: FetchCall) {
  const { method, url } = call;
  if (method === 'GET' && url.endsWith('/api/custom-cable-requests/r-1/detail')) return { body: detail() };
  const ret = url.match(/\/api\/custom-cable-requests\/r-1\/(sales_return_to_costing|sales_return_to_to)$/);
  if (method === 'POST' && ret) {
    if (refuse) return { status: refuse.status, body: { error: refuse.error, code: refuse.code } };
    state = ret[1] === 'sales_return_to_costing' ? 'COSTING_IN_PROGRESS' : 'RETURNED_TO_TO';
    return { body: { request: detail().detail.request } };
  }
  return undefined;
}

const drawer = (onTransition: (action: CustomCableAction, reason?: string, assignee?: string) => Promise<void>) => (
  <CustomCableRequestDrawer requestId="r-1" token="tok" stage="sales" statusLabel={(s) => s} canApprove={false} onTransition={onTransition} onClose={() => undefined} />
);
/** The Sales queue's handler: the real API client against the mocked server. */
const viaApi = async (action: CustomCableAction, reason?: string, assignee?: string) => {
  await transitionCustomCableRequestApi('tok', 'r-1', action, reason, assignee);
};

describe('B2: Sales return buttons in the custom cable drawer', { skip }, () => {
  let dom: ReturnType<typeof installDom>;
  before(() => {
    dom = installDom(route);
  });
  after(() => dom?.restore());

  for (const [action, label, done] of [
    ['sales_return_to_costing', 'Return to Costing', 'Returned to Costing.'],
    ['sales_return_to_to', 'Return to Technical Office', 'Returned to the Technical Office.'],
  ] as const) {
    it(`${label}: asks for a reason, posts ${action} with it, and shows the outcome`, async () => {
      state = 'SALES_READY';
      refuse = null;
      const ui = await mount(drawer(viaApi));
      await ui.click(ui.button(label));
      const confirm = ui.host.querySelector<HTMLButtonElement>(`[data-action="${action}-confirm"]`)!;
      assert.ok(confirm, 'the reason box opens');
      assert.equal(confirm.disabled, true, 'no reason, no return');
      await ui.type(ui.host.querySelector('textarea')!, '  Customer changed the armour.  ');
      assert.equal(confirm.disabled, false);
      await ui.click(confirm);
      const posted = dom.calls.filter((c) => c.method === 'POST');
      assert.equal(posted.length, 1);
      assert.match(posted[0].url, new RegExp(`/api/custom-cable-requests/r-1/${action}$`), 'the route the server serves');
      assert.deepEqual(posted[0].body, { reason: 'Customer changed the armour.' }, 'the trimmed reason');
      assert.match(ui.text(), new RegExp(done.replace('.', '\\.')));
      assert.equal(ui.all('[data-action^="sales_return_"]').length, 0, 'after the reload the request has left Sales');
      dom.calls.length = 0;
      await ui.unmount();
    });
  }

  it('shows the server refusal and leaves the request where it was', async () => {
    state = 'CUSTOMER_NOTIFIED';
    refuse = { status: 403, error: 'Only Sales users can return a costed request.', code: 'FORBIDDEN' };
    const ui = await mount(drawer(viaApi));
    await ui.click(ui.button('Return to Costing'));
    await ui.type(ui.host.querySelector('textarea')!, 'Lower price please.');
    await ui.click(ui.host.querySelector<HTMLButtonElement>('[data-action="sales_return_to_costing-confirm"]')!);
    assert.match(ui.text(), /Only Sales users can return a costed request\./);
    assert.ok(ui.button('Return to Costing'), 'the buttons stay for another try');
    assert.equal(state, 'CUSTOMER_NOTIFIED', 'nothing moved');
    dom.calls.length = 0;
    refuse = null;
    await ui.unmount();
  });

  it('B2 review: a rep the server refuses (not the holder, not a Sales manager) sees the server\'s message', async () => {
    state = 'SALES_READY';
    refuse = { status: 403, error: 'Only the assigned Sales user or a Sales manager can do this.', code: 'FORBIDDEN' };
    const ui = await mount(drawer(viaApi));
    await ui.click(ui.button('Return to Technical Office'));
    await ui.type(ui.host.querySelector('textarea')!, 'Armour changed.');
    await ui.click(ui.host.querySelector<HTMLButtonElement>('[data-action="sales_return_to_to-confirm"]')!);
    assert.match(ui.text(), /Only the assigned Sales user or a Sales manager can do this\./);
    assert.equal(state, 'SALES_READY', 'nothing moved');
    dom.calls.length = 0;
    refuse = null;
    await ui.unmount();
  });

  it('offers no Sales return on a request that is not with Sales', async () => {
    dom.calls.length = 0;
    for (const s of ['COSTING_IN_PROGRESS', 'CUSTOMER_APPROVED', 'RETURNED_TO_TO']) {
      state = s;
      const ui = await mount(drawer(viaApi));
      assert.equal(ui.all('[data-action^="sales_return_"]').length, 0, s);
      await ui.unmount();
    }
    assert.equal(dom.calls.filter((c) => c.method === 'POST').length, 0);
  });
});
