import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { homeGreeting, homePlanFor } from './homePage';

describe('R5 home page plan per role', () => {
  it('each seeded role gets its own work first, a button to its work page, and the overview folded under it', () => {
    const cases: Array<[string, string, string, string, string | null, string | null]> = [
      ['TECHNICAL_OFFICE_MANAGER', 'technical_office_manager', 'Open Incoming', '?tab=incoming', null, null],
      ['TECHNICAL_OFFICE_ENGINEER', 'technical_office_engineer', 'Open my box', '?tab=quotations', null, null],
      ['SALES_MANAGER', 'sales', 'Open quotations', '?tab=quotations', null, null],
      ['SALES_REPRESENTATIVE', 'sales', 'Open quotations', '?tab=quotations', null, null],
      ['COSTING_USER', 'costing', 'Open the Costing box', '?tab=quotation_box', 'costing', 'costing'],
      ['COSTING_MANAGER', 'costing', 'Open the Costing box', '?tab=quotation_box', 'costing', 'costing'],
      ['PROCUREMENT_USER', 'procurement', 'Open the Procurement box', '', 'procurement', 'procurement'],
      ['PROCUREMENT_MANAGER', 'procurement', 'Open the Procurement box', '', 'procurement', 'procurement'],
      ['PLANNING_USER', 'planning', 'Open Planning', '', null, 'planning'],
      ['FINANCE_USER', 'finance', 'Open Order Release', '?stage=FINANCIAL_RELEASE', 'orders', null],
      ['FINANCE_MANAGER', 'finance', 'Open Order Release', '?stage=FINANCIAL_RELEASE', 'orders', null],
    ];
    for (const [role, work, label, search, section, box] of cases) {
      const plan = homePlanFor([role]);
      assert.deepEqual(
        [plan.work, plan.workPage?.label, plan.workPage?.page.search, plan.overviewSection, plan.boxDepartment, plan.overview],
        [work, label, search, section, box, 'folded'],
        role
      );
      assert.ok(plan.intro.length > 0, `${role}: one line under the greeting`);
      assert.equal(plan.newQuotation, work === 'sales', role);
    }
  });

  it('Sales: the representative reads their own quotations, the manager the team', () => {
    assert.match(homePlanFor(['SALES_REPRESENTATIVE']).intro, /^Your quotations/);
    assert.match(homePlanFor(['SALES_MANAGER']).intro, /^Your team’s quotations/);
  });

  it('the administrator, the Auditor, the Report viewer and custom roles read the company overview as the page', () => {
    for (const roles of [['SYSTEM_ADMINISTRATOR'], ['AUDITOR'], ['REPORT_VIEWER'], ['CUSTOM_ROLE'], ['TECHNICAL_OFFICE_MANAGER', 'SYSTEM_ADMINISTRATOR']]) {
      const plan = homePlanFor(roles);
      assert.deepEqual([plan.work, plan.workPage, plan.overview, plan.newQuotation], [null, null, 'page', false], roles.join());
    }
  });

  it('only the administrator’s home folds the Sales dashboard (R5 review)', () => {
    assert.equal(homePlanFor(['SYSTEM_ADMINISTRATOR']).salesFold, true);
    assert.equal(homePlanFor(['TECHNICAL_OFFICE_MANAGER', 'SYSTEM_ADMINISTRATOR']).salesFold, true);
    for (const role of ['SALES_MANAGER', 'SALES_REPRESENTATIVE', 'AUDITOR', 'REPORT_VIEWER', 'COSTING_USER', 'CUSTOM_ROLE']) {
      assert.equal(homePlanFor([role]).salesFold, false, role);
    }
  });

  it('several roles: the first landing rule wins (the TO manager over Sales; Procurement over Finance)', () => {
    assert.equal(homePlanFor(['SALES_MANAGER', 'TECHNICAL_OFFICE_MANAGER']).work, 'technical_office_manager');
    assert.equal(homePlanFor(['FINANCE_USER', 'PROCUREMENT_USER']).work, 'procurement');
  });

  it('greets by the first name', () => {
    assert.equal(homeGreeting('Sara  Ahmed Sales'), 'Welcome back, Sara');
    assert.equal(homeGreeting('  '), 'Welcome back');
    assert.equal(homeGreeting(null), 'Welcome back');
  });
});
