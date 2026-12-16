import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withoutCommercialForTechnicalOffice } from './containerStudyRoutes';

describe('Container study seen by the Technical Office', () => {
  const body = { summary: { totalDrums: 3 }, shippingCostFinancial: { amount: 1200, currency: 'USD' } };

  it('hides the shipping cost from a Technical Office-only user', () => {
    const out = withoutCommercialForTechnicalOffice({ roles: ['TECHNICAL_OFFICE_ENGINEER'] }, body);
    assert.equal(out.shippingCostFinancial, null);
    assert.deepEqual(out.summary, body.summary);
    assert.equal(withoutCommercialForTechnicalOffice({ roles: ['TECHNICAL_OFFICE_MANAGER'] }, body).shippingCostFinancial, null);
  });

  it('keeps it for Sales, Costing and admins, even when they also hold a Technical Office role', () => {
    for (const roles of [['SALES_REPRESENTATIVE'], ['COSTING_USER'], ['SYSTEM_ADMINISTRATOR'], ['TECHNICAL_OFFICE_ENGINEER', 'COSTING_MANAGER']]) {
      assert.deepEqual(withoutCommercialForTechnicalOffice({ roles }, body), body, roles.join());
    }
  });
});
