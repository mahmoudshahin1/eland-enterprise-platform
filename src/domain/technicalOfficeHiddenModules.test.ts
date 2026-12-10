import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isInternalNavItemHidden, isTechnicalOfficeTabHidden } from './technicalOfficeHiddenModules';

describe('technicalOfficeHiddenModules (D4)', () => {
  it('hides the Parameters tab and the Cable Parameters entry from Technical Office roles', () => {
    for (const role of ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER']) {
      assert.equal(isTechnicalOfficeTabHidden('params', [role]), true);
      assert.equal(isInternalNavItemHidden('cable_configurator', [role]), true);
    }
  });
  it('never hides other tabs', () => {
    assert.equal(isTechnicalOfficeTabHidden('tcr', ['TECHNICAL_OFFICE_ENGINEER']), false);
    assert.equal(isInternalNavItemHidden('technical_office', ['TECHNICAL_OFFICE_ENGINEER']), false);
  });
  it('keeps the module for administrators and for non Technical Office users', () => {
    assert.equal(isTechnicalOfficeTabHidden('params', ['SYSTEM_ADMINISTRATOR', 'TECHNICAL_OFFICE_MANAGER']), false);
    assert.equal(isInternalNavItemHidden('cable_configurator', ['SALES_MANAGER']), false);
  });
});
