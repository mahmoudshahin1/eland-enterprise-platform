/**
 * R5 review, the costing run rule without a database: nobody but a Sales representative is read from the database or
 * filtered, and a representative never gets a run that is not tied to an inquiry line. (The Sales quotation cases need
 * the database: src/server/lineCostingAccess.db.test.ts.)
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RequestActor } from './auth';
import { assertMayViewCostingRun, costingRunsVisibleTo, lineCostingRuleApplies } from './lineCostingAccess';
import { COSTING_RUN_REFUSED_MESSAGE } from '../domain/lineCostingAccess';

const actor = (roles: string[], permissions: Record<string, boolean> = {}, userType: 'internal' | 'customer' = 'internal'): RequestActor =>
  ({ id: `u-${roles.join('-')}`, name: 'Test', email: 't@energya.com', userType, role: roles[0], roles, permissionCodes: [], permissions }) as RequestActor;

const rep = actor(['SALES_REPRESENTATIVE'], { salesQuotations: true });
const runs = [
  { id: 'r1', inquiryLineId: null },
  { id: 'r2', inquiryLineId: null },
];

describe('Costing runs: the line costing rule (no database)', () => {
  it('applies to a representative only (not a Sales manager, an administrator, a Costing user or a customer)', () => {
    assert.equal(lineCostingRuleApplies(rep), true);
    for (const other of [
      actor(['SALES_MANAGER']),
      actor(['SALES_REPRESENTATIVE', 'SYSTEM_ADMINISTRATOR']),
      actor(['SALES_REPRESENTATIVE'], { costingPricing: true }),
      actor(['COSTING_USER'], { costingPricing: true }),
      actor(['SALES_REPRESENTATIVE'], {}, 'customer'),
    ]) {
      assert.equal(lineCostingRuleApplies(other), false, other.roles.join());
    }
  });

  it('everyone else gets every run unchanged, with no database read', async () => {
    assert.equal(await costingRunsVisibleTo(actor(['SALES_MANAGER']), runs), runs);
    await assertMayViewCostingRun(actor(['COSTING_USER'], { costingPricing: true }), { inquiryLineId: null });
  });

  it('a representative: runs not tied to an inquiry line are left out of a list and refused one by one', async () => {
    assert.deepEqual(await costingRunsVisibleTo(rep, runs), []);
    await assert.rejects(assertMayViewCostingRun(rep, { inquiryLineId: null }), (err: Error & { code?: string }) => {
      assert.equal(err.code, 'UNAUTHORIZED');
      assert.equal(err.message, COSTING_RUN_REFUSED_MESSAGE);
      return true;
    });
  });
});
