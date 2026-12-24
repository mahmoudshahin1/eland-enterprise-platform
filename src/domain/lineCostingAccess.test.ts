import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSalesRepresentativeOnly, mayViewLineCostBreakdown } from './lineCostingAccess';
import { resolveInquiryWorkspaceTabs } from '../components/inquiry-quotation/inquiryWorkspaceTabs';

const viewer = (roles: string[], hasCostingPricing = false) => ({ roles, hasCostingPricing });

describe('Line cost breakdown: a Sales representative on a Sales quotation is refused (R5 review)', () => {
  it('a Sales representative only (any spelling of the role) is the one refused', () => {
    assert.equal(isSalesRepresentativeOnly(viewer(['SALES_REPRESENTATIVE'])), true);
    assert.equal(isSalesRepresentativeOnly({ roles: [], role: 'sales-representative', hasCostingPricing: false }), true);
    assert.equal(isSalesRepresentativeOnly(viewer(['SALES_REPRESENTATIVE', 'SALES_MANAGER'])), false, 'also a Sales manager');
    assert.equal(isSalesRepresentativeOnly(viewer(['SALES_REPRESENTATIVE', 'SYSTEM_ADMINISTRATOR'])), false, 'also an administrator');
    assert.equal(isSalesRepresentativeOnly(viewer(['SALES_REPRESENTATIVE'], true)), false, 'holds the Costing permission');
    for (const role of ['SALES_MANAGER', 'COSTING_USER', 'COSTING_MANAGER', 'TECHNICAL_OFFICE_MANAGER', 'TECHNICAL_OFFICE_ENGINEER', 'SYSTEM_ADMINISTRATOR']) {
      assert.equal(isSalesRepresentativeOnly(viewer([role])), false, role);
    }
  });

  it('only on a quotation Sales made; other records keep their costing', () => {
    assert.equal(mayViewLineCostBreakdown(viewer(['SALES_REPRESENTATIVE']), true), false);
    assert.equal(mayViewLineCostBreakdown(viewer(['SALES_REPRESENTATIVE']), false), true);
    assert.equal(mayViewLineCostBreakdown(viewer(['SALES_MANAGER']), true), true);
    assert.equal(mayViewLineCostBreakdown(viewer(['COSTING_USER'], true), true), true);
  });

  it('the inquiry tab list follows the same rule: the Costing tab shows exactly when the breakdown may be read', () => {
    const counts = { lineCount: 1, documentCount: 0, quotationCount: 0 };
    for (const [roles, costing] of [[['SALES_REPRESENTATIVE'], false], [['SALES_MANAGER'], false], [['SALES_REPRESENTATIVE'], true]] as const) {
      const v = viewer([...roles], costing);
      const tabs = resolveInquiryWorkspaceTabs({
        isCustomer: false,
        canViewCosting: true,
        canViewExtendedInternal: true,
        salesQuotation: { salesRepresentative: isSalesRepresentativeOnly(v) },
        counts,
      }).map((t) => t.id);
      assert.equal(tabs.includes('costing'), mayViewLineCostBreakdown(v, true), roles.join());
    }
  });
});
