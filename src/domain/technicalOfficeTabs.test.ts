import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canOpenTechnicalOfficeTab,
  initialTechnicalOfficeTab,
  technicalOfficeTabs,
  type TechnicalOfficeViewer,
} from './technicalOfficeTabs';

const manager: TechnicalOfficeViewer = {
  engineerOnly: false, manager: true, systemAdmin: false, canSeeManagerView: true, canSeeQuotationBox: true, canSeeLiveDashboard: true,
};
const engineer: TechnicalOfficeViewer = {
  engineerOnly: true, manager: false, systemAdmin: false, canSeeManagerView: false, canSeeQuotationBox: true, canSeeLiveDashboard: false,
};
const admin: TechnicalOfficeViewer = {
  engineerOnly: false, manager: false, systemAdmin: true, canSeeManagerView: true, canSeeQuotationBox: true, canSeeLiveDashboard: true,
};
const ids = (v: TechnicalOfficeViewer) => technicalOfficeTabs(v).map((t) => t.id);

describe('Technical Office tabs', () => {
  it('the TO manager sees only Dashboard, Assign and Live dashboard, and lands on the Live dashboard (items 18, 19)', () => {
    assert.deepEqual(technicalOfficeTabs(manager).map((t) => t.label), ['Dashboard', 'Assign', 'Live dashboard']);
    assert.equal(initialTechnicalOfficeTab('', manager), 'quotations-live');
    assert.equal(initialTechnicalOfficeTab('quotations', manager), 'quotations');
    for (const old of ['queue', 'overview', 'my-work', 'my_work', 'custom_cables']) {
      assert.equal(initialTechnicalOfficeTab(old, manager), 'quotations', `old link ?tab=${old} opens Assign`);
      assert.equal(canOpenTechnicalOfficeTab(initialTechnicalOfficeTab(old, manager), manager), true);
    }
    assert.equal(canOpenTechnicalOfficeTab('queue', manager), false);
    assert.equal(canOpenTechnicalOfficeTab('my-work', manager), false);
  });

  it('nobody has a Design Workbench tab, but ?tab=design still opens it (item 24)', () => {
    for (const v of [manager, engineer, admin]) {
      assert.equal(ids(v).includes('design'), false);
      assert.equal(initialTechnicalOfficeTab('design', v), 'design');
      assert.equal(canOpenTechnicalOfficeTab('design', v), true);
    }
  });

  it('engineers keep My Work and the Quotation box and land on the box', () => {
    assert.deepEqual(technicalOfficeTabs(engineer).map((t) => t.label), ['My Work', 'Quotation box']);
    assert.equal(initialTechnicalOfficeTab('', engineer), 'quotations');
    assert.equal(initialTechnicalOfficeTab('my_work', engineer), 'my-work');
    assert.equal(initialTechnicalOfficeTab('quotations-live', engineer), 'my-work');
  });

  it('the administrator keeps every working tab and opens on the Dashboard', () => {
    assert.deepEqual(ids(admin), ['dashboard', 'queue', 'overview', 'my-work', 'quotations', 'quotations-live']);
    assert.equal(initialTechnicalOfficeTab('', admin), 'dashboard');
  });
});
