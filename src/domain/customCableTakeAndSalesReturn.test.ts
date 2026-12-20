/**
 * B1 and B2 (Ehab's consolidated task, 19 Dec): regression tests of the server rules behind the two buttons.
 *
 * B1 "VIP Custom Cable Take always refused": self-claiming was disabled on purpose (c129162, Option A): every
 * Take is refused, for every role and state; an unheld request is assigned by a Tech Lead / supervisor. The VIP
 * build page now offers Assign (or says the cable waits for assignment) instead of a Take that always failed.
 *
 * B2 "Sales Return buttons calling a nonexistent route": the internal route now serves `sales_return_to_costing`
 * and `sales_return_to_to` (src/server/customCableSalesReturnRoute.test.ts); the state machine allows them to Sales
 * only, on a request handed to Sales, with a reason.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOM_CABLE_STATES,
  customCableActorFrom,
  transitionCustomCable,
  type CustomCableActor,
  type CustomCableState,
} from './customCableWorkflow';
import { awaitsAssignment, canOfferTakeOrAssign } from './customCableQueueRules';

const internal = (id: string, roles: string[], permissions?: Record<string, boolean>) => customCableActorFrom({ id, userType: 'internal', roles, permissions });
const engineer = internal('eng-1', ['TECHNICAL_OFFICE_ENGINEER']);
const toManager = internal('mgr-1', ['TECHNICAL_OFFICE_MANAGER']);
const admin = internal('adm-1', ['SYSTEM_ADMINISTRATOR']);
/** A team supervisor: the server promotes a Technical Office member with a supervisor position (visibility 'teams'). */
const supervisor: CustomCableActor = { ...internal('sup-1', ['TECHNICAL_OFFICE_ENGINEER']), canDistributeWork: true, supervisedEngineerIds: ['eng-1', 'eng-2'] };
const salesRep = internal('sales-1', ['SALES_REPRESENTATIVE']);
const salesManager = internal('sales-m', ['SALES_MANAGER']);
const salesByFlag = internal('sales-f', [], { salesQuotations: true });
const costingUser = internal('cost-1', ['COSTING_USER']);
const costingManager = internal('cost-m', ['COSTING_MANAGER']);
const customer = customCableActorFrom({ id: 'cust-1', userType: 'customer' });

const at = (state: CustomCableState, holderUserId: string | null = null) => ({ state, holderUserId, processCode: 'VIP_FAST_TRACK' });

describe('B1: Take on a VIP custom cable request', () => {
  it('is refused for every role in every state, with the reason to ask for assignment (never a silent pass)', () => {
    const everyone = { engineer, toManager, admin, supervisor, salesRep, costingUser, customer };
    for (const state of CUSTOM_CABLE_STATES) {
      for (const holder of [null, 'eng-1']) {
        for (const [who, actor] of Object.entries(everyone)) {
          const r = transitionCustomCable(at(state, holder), 'take', actor);
          assert.equal(r.ok, false, `${who} took a ${state} request`);
          if (r.ok === false) {
            assert.equal(r.code, 'FORBIDDEN');
            assert.match(r.message, /must assign the request/);
          }
        }
      }
    }
  });

  it('the real action, Assign, lets the Technical Office manager or an administrator give an unheld request to an engineer', () => {
    for (const state of ['SUBMITTED_TO_TO', 'RETURNED_TO_TO'] as const) {
      for (const actor of [toManager, admin]) {
        const r = transitionCustomCable(at(state), 'assign', actor, { assigneeUserId: 'eng-1' });
        assert.equal(r.ok, true, `${actor.userId} on ${state}`);
        if (r.ok) {
          assert.deepEqual(r.next, { state: 'TO_IN_REVIEW', holderUserId: 'eng-1' });
          assert.equal(r.event, 'TO_ASSIGNED_TO_ENGINEER');
        }
      }
    }
  });

  it('a supervisor assigns an engineer of their own team, and is refused for an engineer outside it', () => {
    const ok = transitionCustomCable(at('SUBMITTED_TO_TO'), 'assign', supervisor, { assigneeUserId: 'eng-2' });
    assert.equal(ok.ok, true);
    const outside = transitionCustomCable(at('SUBMITTED_TO_TO'), 'assign', supervisor, { assigneeUserId: 'eng-9' });
    assert.equal(outside.ok, false);
    if (outside.ok === false) assert.equal(outside.code, 'NOT_IN_TEAM');
  });

  it('a plain engineer, Sales, Costing and the customer cannot assign', () => {
    for (const actor of [engineer, salesRep, costingUser, costingManager, customer]) {
      const r = transitionCustomCable(at('SUBMITTED_TO_TO'), 'assign', actor, { assigneeUserId: 'eng-1' });
      assert.equal(r.ok, false, actor.userId);
      if (r.ok === false) assert.equal(r.code, 'FORBIDDEN', actor.userId);
    }
  });

  it('assign needs an engineer and a request still with the Technical Office before approval', () => {
    const none = transitionCustomCable(at('SUBMITTED_TO_TO'), 'assign', toManager, {});
    assert.equal(none.ok, false);
    if (none.ok === false) assert.equal(none.code, 'ASSIGNEE_REQUIRED');
    for (const state of ['CABLE_CREATED', 'COSTING_IN_PROGRESS', 'SALES_READY', 'CUSTOMER_NOTIFIED', 'REJECTED', 'CANCELLED'] as const) {
      const r = transitionCustomCable(at(state, 'eng-1'), 'assign', toManager, { assigneeUserId: 'eng-2' });
      assert.equal(r.ok, false, state);
      if (r.ok === false) assert.equal(r.code, 'INVALID_STATE', state);
    }
  });

  it('the build page offers Assign only on an unheld pooled request and only to a Tech Lead or supervisor', () => {
    assert.equal(awaitsAssignment('SUBMITTED_TO_TO', null), true);
    assert.equal(awaitsAssignment('RETURNED_TO_TO', null), true);
    assert.equal(awaitsAssignment('SUBMITTED_TO_TO', 'eng-1'), false, 'held: no assign');
    assert.equal(awaitsAssignment('TO_IN_REVIEW', 'eng-1'), false);
    assert.equal(awaitsAssignment('CABLE_CREATED', null), false);
    assert.equal(canOfferTakeOrAssign('SUBMITTED_TO_TO', null, { canDistribute: true }), true);
    assert.equal(canOfferTakeOrAssign('SUBMITTED_TO_TO', null, { canDistribute: false }), false, 'engineers are never offered Assign');
  });
});

describe('B2: Sales Return to Costing / Return to Technical Office', () => {
  it('Sales returns a request handed to Sales (Sales ready or Customer notified) with a reason', () => {
    for (const state of ['SALES_READY', 'CUSTOMER_NOTIFIED'] as const) {
      for (const actor of [salesRep, salesManager, salesByFlag]) {
        const toCosting = transitionCustomCable(at(state), 'sales_return_to_costing', actor, { reason: 'Customer asked for a lower copper price.' });
        assert.equal(toCosting.ok, true, `${actor.userId} ${state} to Costing`);
        if (toCosting.ok) assert.deepEqual(toCosting.next, { state: 'COSTING_IN_PROGRESS', holderUserId: null });
        const toTo = transitionCustomCable(at(state), 'sales_return_to_to', actor, { reason: 'Customer changed the armour.' });
        assert.equal(toTo.ok, true, `${actor.userId} ${state} to TO`);
        if (toTo.ok) assert.deepEqual(toTo.next, { state: 'RETURNED_TO_TO', holderUserId: null });
      }
    }
  });

  it('refuses every role outside Sales', () => {
    for (const action of ['sales_return_to_costing', 'sales_return_to_to'] as const) {
      for (const actor of [engineer, toManager, supervisor, costingUser, costingManager, customer]) {
        const r = transitionCustomCable(at('SALES_READY'), action, actor, { reason: 'Because.' });
        assert.equal(r.ok, false, `${actor.userId} ${action}`);
        if (r.ok === false) assert.equal(r.code, 'FORBIDDEN', `${actor.userId} ${action}`);
      }
    }
  });

  it('refuses a request that is not with Sales', () => {
    const notWithSales = CUSTOM_CABLE_STATES.filter((s) => s !== 'SALES_READY' && s !== 'CUSTOMER_NOTIFIED');
    for (const action of ['sales_return_to_costing', 'sales_return_to_to'] as const) {
      for (const state of notWithSales) {
        const r = transitionCustomCable(at(state), action, salesRep, { reason: 'Because.' });
        assert.equal(r.ok, false, `${state} ${action}`);
        if (r.ok === false) assert.equal(r.code, 'INVALID_STATE', `${state} ${action}`);
      }
    }
  });

  it('refuses a return without a reason (blank counts as none)', () => {
    for (const action of ['sales_return_to_costing', 'sales_return_to_to'] as const) {
      for (const reason of [undefined, '', '   ']) {
        const r = transitionCustomCable(at('SALES_READY'), action, salesRep, { reason });
        assert.equal(r.ok, false);
        if (r.ok === false) assert.equal(r.code, 'REASON_REQUIRED');
      }
    }
  });
});
