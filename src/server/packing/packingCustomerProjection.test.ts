import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RequestActor } from '../auth';
import { projectInquiryForActor } from '../commercialProjection';

/** R13-7A: a customer reads the packing type and the coil type of a cable and nothing else of its packing (no reel, no plan, no price). */
describe('R13-7A the customer sees packing type and coil type only', () => {
  const line = {
    id: 'l1',
    lineNumber: 1,
    costingCalculated: false,
    packingType: 'COIL',
    coilType: 'PLYWOOD_SPOOL',
    reelCode: 'PWD02',
    packingEnabled: true,
    packingPlan: { source: 'AUTO', snapshot: { totalWeightKg: 190 } },
  };
  const inquiry = { id: 'i1', lines: [line], commercialMetadata: {}, quotations: [] } as never;

  it('positive: the customer keeps the packing type and the coil type', () => {
    const customer: RequestActor = { id: 'c1', userType: 'customer', customerId: 'C-1' };
    const shown = (projectInquiryForActor(inquiry, customer) as { lines: Array<Record<string, unknown>> }).lines[0];
    assert.equal(shown.packingType, 'COIL');
    assert.equal(shown.coilType, 'PLYWOOD_SPOOL');
  });
  it('negative: the customer never gets the reel code, the plan or the toggle', () => {
    const customer: RequestActor = { id: 'c1', userType: 'customer', customerId: 'C-1' };
    const shown = (projectInquiryForActor(inquiry, customer) as { lines: Array<Record<string, unknown>> }).lines[0];
    for (const hidden of ['reelCode', 'packingPlan', 'packingEnabled']) assert.equal(hidden in shown, false, hidden);
  });
  it('an internal user keeps everything', () => {
    const staff: RequestActor = { id: 'u1', userType: 'internal', roles: ['SYSTEM_ADMINISTRATOR'] };
    const shown = (projectInquiryForActor(inquiry, staff) as { lines: Array<Record<string, unknown>> }).lines[0];
    assert.equal(shown.reelCode, 'PWD02');
    assert.ok(shown.packingPlan);
  });
});
