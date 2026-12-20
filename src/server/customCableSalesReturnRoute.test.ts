/**
 * B2 (route level, no database needed): the Sales "Return to Costing" / "Return to Technical Office" buttons post to
 * `/api/custom-cable-requests/:id/sales_return_to_costing|sales_return_to_to`. Before the fix the route answered
 * 404 "Unknown action" for both. Now it hands them to the workflow (which checks role, state and reason; see
 * src/domain/customCableTakeAndSalesReturn.test.ts and src/server/customCableTakeAndSalesReturn.db.test.ts), and still refuses
 * callers who are not signed in, customers, and unknown actions. B1: Take is routed (not "Unknown action").
 * B2 review: who among Sales may return (the inquiry's holder, a Sales manager, or a rep whose team owns the customer
 * of an unheld inquiry) needs a database; those cases, through this route too, are in
 * customCableSalesReturnOwner.db.test.ts, and the rule without a database in customCableSalesReturnAccess.test.ts.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { signTestToken } from './auth';
import { customCableRouter, isStaffTransitionRouteAction, STAFF_TRANSITION_ROUTE_ACTIONS } from './customCableRequestRoutes';
import { transitionCustomCable, customCableActorFrom } from '../domain/customCableWorkflow';

async function withServer(fn: (base: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use('/api/custom-cable-requests', customCableRouter);
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/custom-cable-requests`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

const uniq = Date.now().toString(36);
const token = (id: string, userType: 'internal' | 'customer', roles: string[]) =>
  signTestToken({ id: `${id}-${uniq}`, email: `${id}-${uniq}@test.local`, name: id, userType, roles });
const post = (url: string, auth: string | null, body: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: JSON.stringify(body),
  });

describe('B2: the Sales return routes exist and stay closed to the wrong callers', () => {
  const missing = `req-b2-missing-${uniq}`;

  it('the generic transition route lists both Sales return actions; customer and unknown actions stay out', () => {
    assert.equal(isStaffTransitionRouteAction('sales_return_to_costing'), true);
    assert.equal(isStaffTransitionRouteAction('sales_return_to_to'), true);
    assert.equal(isStaffTransitionRouteAction('customer_cancel'), false, 'the customer withdrawal keeps its own customer-only route');
    assert.equal(isStaffTransitionRouteAction('does_not_exist'), false);
  });

  it('every routed action is one the workflow knows (none falls through to "Unknown action")', () => {
    const sales = customCableActorFrom({ id: 's', userType: 'internal', roles: ['SALES_REPRESENTATIVE'] });
    for (const action of STAFF_TRANSITION_ROUTE_ACTIONS) {
      const r = transitionCustomCable({ state: 'SALES_READY', holderUserId: null }, action, sales, { reason: 'x', assigneeUserId: 'e' });
      if (r.ok === false) assert.doesNotMatch(r.message, /Unknown action/, action);
    }
  });

  it('a Sales user reaches the workflow for both returns (no longer "Unknown action")', async () => {
    const sales = token('b2-sales', 'internal', ['SALES_REPRESENTATIVE']);
    await withServer(async (base) => {
      for (const action of ['sales_return_to_costing', 'sales_return_to_to']) {
        const res = await post(`${base}/${missing}/${action}`, sales, { reason: 'Customer changed the armour.' });
        const body = (await res.json()) as { error?: string; code?: string };
        // Without a database the repository answers DB_UNAVAILABLE; with one, the missing request is NOT_FOUND.
        // Either way the action itself is known: never 404 "Unknown action", and nothing succeeds on a missing request.
        assert.doesNotMatch(body.error || '', /Unknown action/, action);
        assert.notEqual(res.status, 200, action);
        assert.ok(['DB_UNAVAILABLE', 'NOT_FOUND'].includes(body.code || ''), `${action}: ${res.status} ${body.code}`);
      }
    });
  });

  it('refuses a caller who is not signed in and a customer user', async () => {
    const customer = token('b2-cust', 'customer', ['CUSTOMER_USER']);
    await withServer(async (base) => {
      for (const action of ['sales_return_to_costing', 'sales_return_to_to']) {
        const anon = await post(`${base}/${missing}/${action}`, null, { reason: 'x' });
        assert.equal(anon.status, 401, action);
        const cust = await post(`${base}/${missing}/${action}`, customer, { reason: 'x' });
        assert.equal(cust.status, 403, action);
        assert.equal(((await cust.json()) as { code?: string }).code, 'FORBIDDEN', action);
      }
    });
  });

  it('still answers 404 for an action the workflow does not have', async () => {
    const sales = token('b2-sales2', 'internal', ['SALES_REPRESENTATIVE']);
    await withServer(async (base) => {
      const res = await post(`${base}/${missing}/sales_return_to_nowhere`, sales, { reason: 'x' });
      assert.equal(res.status, 404);
      assert.match(((await res.json()) as { error?: string }).error || '', /Unknown action sales_return_to_nowhere/);
    });
  });

  // What this proves: the route hands Take on (never 404 "Unknown action"). Without a database the repository answers
  // DB_UNAVAILABLE before the workflow runs; the workflow's refusal of Take itself is proved in
  // src/domain/customCableTakeAndSalesReturn.test.ts and, end to end, in customCableTakeAndSalesReturn.db.test.ts.
  it('B1: Take is routed (never 404 "Unknown action"); its refusal is proved in the domain and DB tests', async () => {
    const eng = token('b1-eng', 'internal', ['TECHNICAL_OFFICE_ENGINEER']);
    await withServer(async (base) => {
      const res = await post(`${base}/${missing}/take`, eng, {});
      const body = (await res.json()) as { error?: string; code?: string };
      assert.notEqual(res.status, 200);
      assert.notEqual(res.status, 404, 'routed: not "Unknown action"');
      assert.doesNotMatch(body.error || '', /Unknown action/);
      assert.ok(['DB_UNAVAILABLE', 'NOT_FOUND'].includes(body.code || ''), `${res.status} ${body.code}`);
    });
  });
});
