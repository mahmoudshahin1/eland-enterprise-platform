import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  customCableActorFrom,
  isCustomCableState,
  tcrStatusForCustomCableState,
  transitionCustomCable,
  CUSTOM_CABLE_STATES,
} from './customCableWorkflow';
import { cableVisibilityWhere, cableVisibleTo, catalogVisibilityWhere } from './cableVisibility';
import { diffQuotationRevisions, type RevisionLine } from './quotationRevisionDiff';

describe('customCableActorFrom — who may do what', () => {
  it('a Technical Office engineer works the request but can never approve it', () => {
    const actor = customCableActorFrom({ id: 'u1', userType: 'internal', roles: ['TECHNICAL_OFFICE_ENGINEER'] });
    assert.equal(actor.canWorkTechnicalOffice, true);
    assert.equal(actor.canApproveCustomCable, false);
    const created = { state: 'CABLE_CREATED' as const, holderUserId: 'u1' };
    const denied = transitionCustomCable(created, 'approve', actor);
    assert.equal(denied.ok, false);
  });

  it('only the Technical Office manager or a system administrator can approve', () => {
    for (const role of ['TECHNICAL_OFFICE_MANAGER', 'SYSTEM_ADMINISTRATOR']) {
      const actor = customCableActorFrom({ id: 'm', userType: 'internal', roles: [role] });
      assert.equal(actor.canApproveCustomCable, true, role);
      assert.equal(transitionCustomCable({ state: 'CABLE_CREATED', holderUserId: 'x' }, 'approve', actor).ok, true, role);
    }
    for (const role of ['SALES_MANAGER', 'COSTING_MANAGER', 'COSTING_USER', 'TECHNICAL_OFFICE_ENGINEER']) {
      assert.equal(customCableActorFrom({ id: 'x', userType: 'internal', roles: [role] }).canApproveCustomCable, false, role);
    }
  });

  it('a legacy module flag never grants approval (only work capabilities)', () => {
    const actor = customCableActorFrom({
      id: 'demo',
      userType: 'internal',
      permissions: { technicalOffice: true, costingPricing: true, salesQuotations: true },
    });
    assert.deepEqual(
      { to: actor.canWorkTechnicalOffice, cost: actor.canWorkCosting, sales: actor.canWorkSales, approve: actor.canApproveCustomCable },
      { to: true, cost: true, sales: true, approve: false }
    );
  });

  it('role stages are separate: costing and sales roles cannot work the Technical Office', () => {
    const costing = customCableActorFrom({ id: 'c', userType: 'internal', roles: ['COSTING_USER'] });
    const sales = customCableActorFrom({ id: 's', userType: 'internal', roles: ['SALES_REPRESENTATIVE'] });
    assert.deepEqual([costing.canWorkTechnicalOffice, costing.canWorkCosting, costing.canWorkSales], [false, true, false]);
    assert.deepEqual([sales.canWorkTechnicalOffice, sales.canWorkCosting, sales.canWorkSales], [false, false, true]);
  });

  it('a customer has no capability at all, even with internal-looking roles in the token', () => {
    const actor = customCableActorFrom({ id: 'cu', userType: 'customer', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true } });
    assert.deepEqual(
      [actor.canWorkTechnicalOffice, actor.canApproveCustomCable, actor.canWorkCosting, actor.canWorkSales],
      [false, false, false, false]
    );
  });

  it('state helpers and the legacy TCR vocabulary stay in sync', () => {
    assert.equal(isCustomCableState('SALES_READY'), true);
    assert.equal(isCustomCableState('APPROVED'), false);
    assert.equal(isCustomCableState(null), false);
    for (const state of CUSTOM_CABLE_STATES) {
      const mapped = tcrStatusForCustomCableState(state);
      assert.ok(mapped.canonical && mapped.display, state);
    }
    assert.equal(tcrStatusForCustomCableState('COSTING_IN_PROGRESS').canonical, 'APPROVED');
    assert.equal(tcrStatusForCustomCableState('REJECTED').canonical, 'REJECTED');
    assert.equal(tcrStatusForCustomCableState('SUBMITTED_TO_TO').canonical, 'SUBMITTED');
  });
});

describe('cableVisibility — customer-only cables never leak', () => {
  const global = { visibilityScope: 'GLOBAL' };
  const legacy = {}; // rows created before the column existed default to GLOBAL
  const mine = { visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'cust-1' };
  const theirs = { visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'cust-2' };
  const orphan = { visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: null };

  it('a customer sees global + their own custom cables only', () => {
    const ids = ['cust-1'];
    assert.equal(cableVisibleTo(global, ids), true);
    assert.equal(cableVisibleTo(legacy, ids), true);
    assert.equal(cableVisibleTo(mine, ids), true);
    assert.equal(cableVisibleTo(theirs, ids), false);
    assert.equal(cableVisibleTo(orphan, ids), false);
  });

  it('a customer with no resolved customer sees global cables only', () => {
    assert.equal(cableVisibleTo(mine, []), false);
    assert.equal(cableVisibleTo(global, []), true);
  });

  it('internal users (null scope) are never restricted', () => {
    assert.equal(cableVisibleTo(theirs, null), true);
    assert.equal(cableVisibilityWhere(null), null);
    assert.equal(cableVisibilityWhere(undefined), null);
  });

  it('the where fragment mirrors the predicate', () => {
    assert.deepEqual(cableVisibilityWhere(['cust-1']), {
      OR: [{ visibilityScope: 'GLOBAL' }, { visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: { in: ['cust-1'] } }],
    });
    assert.deepEqual(cableVisibilityWhere([]), { OR: [{ visibilityScope: 'GLOBAL' }] });
    // A customer's catalog keeps that rule and leaves out what waits for approval after an import; staff are not limited.
    for (const ids of [['cust-1'], []]) assert.deepEqual(catalogVisibilityWhere(ids), { ...cableVisibilityWhere(ids), approvalStatus: { not: 'PENDING_IMPORT_APPROVAL' } });
    assert.equal(catalogVisibilityWhere(null), null);
  });
});

describe('diffQuotationRevisions — Changes vs V1', () => {
  const line = (over: Partial<RevisionLine>): RevisionLine => ({
    inquiryLineId: 'a',
    lineNumber: 1,
    materialNumber: '10009491',
    description: 'Cu / XLPE / LSHF 0.6/1 kV 1X70 mm2',
    quantity: 1,
    lengthMeters: 1000,
    lineTotal: 5000,
    ...over,
  });

  it('V2 = V1 + the newly priced custom cable: one line added, totals move, the rest unchanged', () => {
    const v1 = [line({})];
    const v2 = [line({}), line({ inquiryLineId: 'b', lineNumber: 2, materialNumber: '90000001', description: 'Custom MV cable', lineTotal: 12000.5 })];
    const diff = diffQuotationRevisions(v1, v2);
    assert.deepEqual([diff.added, diff.removed, diff.changed, diff.unchanged], [1, 0, 0, 1]);
    assert.equal(diff.changes[0].kind, 'ADDED');
    assert.equal(diff.totalBefore, 5000);
    assert.equal(diff.totalAfter, 17000.5);
    assert.equal(diff.totalDelta, 12000.5);
  });

  it('reports changed fields and removed lines', () => {
    const v1 = [line({}), line({ inquiryLineId: 'c', lineNumber: 3, description: 'Old' })];
    const v2 = [line({ quantity: 2, lineTotal: 10000 })];
    const diff = diffQuotationRevisions(v1, v2);
    const changed = diff.changes.find((c) => c.kind === 'CHANGED');
    assert.ok(changed && changed.kind === 'CHANGED');
    if (changed && changed.kind === 'CHANGED') assert.deepEqual(changed.fields, ['quantity', 'lineTotal']);
    assert.equal(diff.removed, 1);
    assert.equal(diff.changes.some((c) => c.kind === 'REMOVED' && c.line.lineNumber === 3), true);
  });

  it('matches by line number when there is no inquiry line link, and handles unpriced revisions', () => {
    const diff = diffQuotationRevisions(
      [{ lineNumber: 1, description: 'x', quantity: 1, lengthMeters: 10 }],
      [{ lineNumber: 1, description: 'x', quantity: 1, lengthMeters: 10 }]
    );
    assert.equal(diff.unchanged, 1);
    assert.equal(diff.totalBefore, null);
    assert.equal(diff.totalDelta, null);
  });

  it('contains no cost, BOM or margin fields (customer-safe shape)', () => {
    const json = JSON.stringify(diffQuotationRevisions([line({})], [line({ quantity: 3 })]));
    for (const forbidden of ['materialCost', 'bom', 'margin', 'costing']) {
      assert.equal(json.toLowerCase().includes(forbidden.toLowerCase()), false, forbidden);
    }
  });
});
