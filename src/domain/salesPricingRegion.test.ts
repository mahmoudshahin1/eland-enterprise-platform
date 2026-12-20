import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { salesPricingRegionApplies, salesPricingRegionRefusal } from './salesPricingApproval';

/** B4 (Ehab, 19 Dec): Approve pricing (D2) is limited to a Sales manager of the quotation's region. */
describe('Approve pricing: the region (B4)', () => {
  const localManager = { id: 'mgr-local', roles: ['SALES_MANAGER'] };
  const europeManager = { id: 'mgr-europe', roles: ['SALES_MANAGER'] };
  /** The Local quotation's approvers: the Sales managers the bell tells (salesManagersForRegion('LOCAL')). */
  const localApprovers = ['mgr-local'];

  it('a Sales manager of the quotation region approves', () => {
    assert.equal(salesPricingRegionRefusal({ actor: localManager, region: 'LOCAL', regionApproverIds: localApprovers }), null);
  });

  it('a Sales manager of another region is refused, in words naming the region', () => {
    assert.deepEqual(salesPricingRegionRefusal({ actor: europeManager, region: 'LOCAL', regionApproverIds: localApprovers }), {
      refusedCode: 'OTHER_REGION',
      refusedReason: 'This is a Local quotation. Only a Sales manager of the Local region approves its pricing.',
    });
    assert.match(
      String(salesPricingRegionRefusal({ actor: localManager, region: 'EXPORT_AFRICA', regionApproverIds: ['mgr-africa'] })?.refusedReason),
      /Export Africa region/
    );
  });

  it('fails closed: a region with no Sales manager of its own is refused for every Sales manager (an administrator approves)', () => {
    // The approval reads only the region's own Sales managers (salesManagersInRegion): no fallback to every manager.
    for (const actor of [europeManager, localManager]) {
      assert.deepEqual(salesPricingRegionRefusal({ actor, region: 'EXPORT_AFRICA', regionApproverIds: [] }), {
        refusedCode: 'REGION_NO_MANAGER',
        refusedReason: 'No Sales manager of the Export Africa region is set up. An administrator approves it.',
      });
    }
    assert.equal(salesPricingRegionRefusal({ actor: localManager, region: 'LOCAL', regionApproverIds: [] })?.refusedReason,
      'No Sales manager of the Local region is set up. An administrator approves it.');
    assert.equal(salesPricingRegionRefusal({ actor: { id: 'adm', roles: ['SYSTEM_ADMINISTRATOR'] }, region: 'EXPORT_AFRICA', regionApproverIds: [] }), null);
  });

  it('fails closed: a quotation without a market region is never approved by a Sales manager', () => {
    for (const region of [null, undefined, '', 'MARS']) {
      const refused = salesPricingRegionRefusal({ actor: localManager, region, regionApproverIds: localApprovers });
      assert.equal(refused?.refusedCode, 'REGION_UNKNOWN', String(region));
      assert.match(String(refused?.refusedReason), /has no market region.*An administrator approves it\./);
    }
    // A Sales manager without an id is not one of the region's managers.
    assert.equal(salesPricingRegionRefusal({ actor: { roles: ['SALES_MANAGER'] }, region: 'LOCAL', regionApproverIds: localApprovers })?.refusedCode, 'OTHER_REGION');
  });

  it('an administrator is not limited (D2 lets them approve), nor anyone D2 already refuses as not a Sales manager', () => {
    const admin = { id: 'adm', roles: ['SYSTEM_ADMINISTRATOR', 'SALES_MANAGER'] };
    assert.equal(salesPricingRegionApplies(admin), false);
    assert.equal(salesPricingRegionRefusal({ actor: admin, region: null, regionApproverIds: [] }), null);
    assert.equal(salesPricingRegionApplies({ id: 'rep', roles: ['SALES_REPRESENTATIVE'] }), false);
    assert.equal(salesPricingRegionApplies({ id: 'm', role: 'Sales Manager' }), true);
  });
});
