import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canOpenTechnicalOfficeTab,
  initialTechnicalOfficeTab,
  technicalOfficeTabPage,
  technicalOfficeTabRedirect,
  technicalOfficeTabs,
  vipRequestBuildPath,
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
  it('the TO manager sees only Dashboard and Incoming, and lands on the Dashboard (items 18, 19; R3)', () => {
    assert.deepEqual(ids(manager), ['manager-dashboard', 'incoming']);
    assert.deepEqual(technicalOfficeTabs(manager).map((t) => t.label), ['Dashboard', 'Incoming']);
    assert.equal(initialTechnicalOfficeTab('', manager), 'manager-dashboard');
    assert.equal(initialTechnicalOfficeTab('incoming', manager), 'incoming');
    assert.equal(initialTechnicalOfficeTab('manager-dashboard', manager), 'manager-dashboard');
    // The old office follow-up (Dashboard) opens the Dashboard; the other retired tabs open Incoming.
    assert.equal(initialTechnicalOfficeTab('dashboard', manager), 'manager-dashboard');
    for (const old of ['queue', 'overview', 'my-work', 'my_work', 'custom_cables', 'quotations', 'quotations-live']) {
      assert.equal(initialTechnicalOfficeTab(old, manager), 'incoming', `old link ?tab=${old} opens Incoming`);
      assert.equal(canOpenTechnicalOfficeTab(initialTechnicalOfficeTab(old, manager), manager), true);
    }
    for (const gone of ['queue', 'my-work', 'quotations', 'dashboard'] as const) assert.equal(canOpenTechnicalOfficeTab(gone, manager), false, gone);
  });

  it('nobody has a Design Workbench tab; ?tab=design opens the VIP Custom Cables build page (items 24, 33)', () => {
    for (const v of [manager, engineer, admin]) assert.equal((ids(v) as string[]).includes('design'), false);
    assert.equal(technicalOfficeTabRedirect('design', 'tcr-1'), '/internal/technical-office/vip-cables/request%3Atcr-1');
    assert.equal(technicalOfficeTabRedirect('design', null), '/internal/technical-office/vip-cables');
    assert.equal(technicalOfficeTabRedirect('vip-cables', null), '/internal/technical-office/vip-cables');
    assert.equal(technicalOfficeTabRedirect('quotations', null), null);
    assert.equal(vipRequestBuildPath('tcr-1'), '/internal/technical-office/vip-cables/request%3Atcr-1');
  });

  it('engineers keep My Work and the Quotation box, open VIP Custom Cables from a tab, and land on the box', () => {
    assert.deepEqual(technicalOfficeTabs(engineer).map((t) => t.label), ['My Work', 'Quotation box', 'VIP Custom Cables']);
    assert.equal(technicalOfficeTabPage('vip-cables'), '/internal/technical-office/vip-cables');
    assert.equal(technicalOfficeTabPage('my-work'), null);
    // A page tab never opens as a section of the Technical Office page.
    assert.equal(initialTechnicalOfficeTab('vip-cables', engineer), 'my-work');
    assert.equal(initialTechnicalOfficeTab('', engineer), 'quotations');
    assert.equal(initialTechnicalOfficeTab('my_work', engineer), 'my-work');
    assert.equal(initialTechnicalOfficeTab('quotations-live', engineer), 'my-work');
    assert.equal(initialTechnicalOfficeTab('incoming', engineer), 'my-work', 'the manager\'s pages are not the engineer\'s');
    assert.equal(initialTechnicalOfficeTab('manager-dashboard', engineer), 'my-work');
  });

  it('the administrator keeps every working tab, has the manager\'s two pages, and opens on the Dashboard; Dispatch Queue is VIP Custom Cables (item 20; R3)', () => {
    assert.deepEqual(ids(admin), ['dashboard', 'queue', 'overview', 'my-work', 'incoming', 'manager-dashboard']);
    assert.equal(technicalOfficeTabs(admin).find((t) => t.id === 'manager-dashboard')?.label, 'Manager dashboard');
    assert.equal(technicalOfficeTabs(admin).find((t) => t.id === 'queue')?.label, 'VIP assign');
    assert.equal(technicalOfficeTabs(admin).some((t) => t.label === 'Dispatch Queue'), false);
    assert.equal(initialTechnicalOfficeTab('', admin), 'dashboard');
  });
});
