import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SALES_LINES_REFUSED, salesLineChangeRefusal, worksOnQuotationsAsSales } from './salesLineAccess';

const ordinary = { commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' } };
const vip = { commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' } };

describe('Who works on the cables of an ordinary quotation', () => {
  it('no Sales role changes a line of an ordinary quotation; the VIP inquiry is not touched', () => {
    for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'SALES_COORDINATOR', 'Sales Manager']) {
      assert.equal(salesLineChangeRefusal({ roles: [role] }, ordinary), SALES_LINES_REFUSED, role);
      assert.equal(salesLineChangeRefusal({ roles: [role] }, {}), SALES_LINES_REFUSED, `${role}: an older record without a process is ordinary`);
      assert.equal(salesLineChangeRefusal({ roles: [role] }, vip), null, role);
    }
  });

  it('the Technical Office, an administrator and the customer on their own request are not Sales', () => {
    for (const actor of [{ roles: ['TECHNICAL_OFFICE_ENGINEER'] }, { roles: ['TECHNICAL_OFFICE_MANAGER', 'SALES_MANAGER'] }, { roles: ['SYSTEM_ADMINISTRATOR'] }, { userType: 'customer', roles: ['CUSTOMER_USER'] }, null]) {
      assert.equal(worksOnQuotationsAsSales(actor), false, JSON.stringify(actor));
    }
  });

  it('an account without a listed role that has the Sales permission counts as Sales', () => {
    assert.equal(worksOnQuotationsAsSales({ roles: [], permissions: { salesQuotations: true } }), true);
    assert.equal(worksOnQuotationsAsSales({ roles: ['COSTING_USER'], permissions: { salesQuotations: true } }), false);
    assert.equal(worksOnQuotationsAsSales({ roles: [], permissions: { salesQuotations: true, technicalOffice: true } }), false);
  });
});
