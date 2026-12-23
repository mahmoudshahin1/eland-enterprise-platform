import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canOpenTechnicalOfficeTab,
  initialTechnicalOfficeTab,
  technicalOfficeManagerHomeRedirect,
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
  it('the TO manager sees Home and Incoming; his Dashboard is on his home page (items 18, 19; R3, R5)', () => {
    assert.deepEqual(ids(manager), ['home', 'incoming', 'cable-import']);
    assert.deepEqual(technicalOfficeTabs(manager).map((t) => t.label), ['Home', 'Incoming', 'Cable import']);
    // Home is a page of its own (the home page), never a section of the Technical Office page.
    assert.equal(technicalOfficeTabPage('home'), '/internal');
    for (const tab of ['', 'incoming', 'manager-dashboard', 'dashboard', 'home']) assert.equal(initialTechnicalOfficeTab(tab, manager), 'incoming', `?tab=${tab}`);
    // Old links to the manager's retired tabs open Incoming.
    for (const old of ['queue', 'overview', 'my-work', 'my_work', 'custom_cables', 'quotations', 'quotations-live']) {
      assert.equal(initialTechnicalOfficeTab(old, manager), 'incoming', `old link ?tab=${old} opens Incoming`);
      assert.equal(canOpenTechnicalOfficeTab(initialTechnicalOfficeTab(old, manager), manager), true);
    }
    for (const gone of ['queue', 'my-work', 'quotations', 'dashboard', 'manager-dashboard'] as const) assert.equal(canOpenTechnicalOfficeTab(gone, manager), false, gone);
  });

  it("the manager's Dashboard links open his home page, keeping a follow-up page; nobody else is sent there (R5)", () => {
    assert.equal(technicalOfficeManagerHomeRedirect('tab=manager-dashboard', manager), '/internal');
    assert.equal(technicalOfficeManagerHomeRedirect('', manager), '/internal', 'the Technical Office with no tab');
    assert.equal(technicalOfficeManagerHomeRedirect('tab=dashboard', manager), '/internal', 'the old office follow-up');
    assert.equal(technicalOfficeManagerHomeRedirect('tab=manager-dashboard&follow=engineer%3Ae1', manager), '/internal?follow=engineer%3Ae1');
    assert.equal(technicalOfficeManagerHomeRedirect('tab=manager-dashboard&follow=office', manager), '/internal?follow=office');
    assert.equal(technicalOfficeManagerHomeRedirect('tab=incoming&view=late', manager), null);
    assert.equal(technicalOfficeManagerHomeRedirect('request=r1', manager), null, 'a VIP request link opens the request');
    for (const v of [admin, engineer]) assert.equal(technicalOfficeManagerHomeRedirect('tab=manager-dashboard', v), null);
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
    assert.deepEqual(technicalOfficeTabs(engineer).map((t) => t.label), ['My Work', 'Quotation box', 'Packing data', 'Cable import', 'VIP Custom Cables']);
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
    assert.deepEqual(ids(admin), ['dashboard', 'queue', 'overview', 'my-work', 'incoming', 'manager-dashboard', 'packing-data', 'cable-import']);
    assert.equal(technicalOfficeTabs(admin).find((t) => t.id === 'manager-dashboard')?.label, 'Manager dashboard');
    assert.equal(technicalOfficeTabs(admin).find((t) => t.id === 'queue')?.label, 'VIP assign');
    assert.equal(technicalOfficeTabs(admin).some((t) => t.label === 'Dispatch Queue'), false);
    assert.equal(initialTechnicalOfficeTab('', admin), 'dashboard');
  });
});

describe('R13-7A Technical Office tab "Packing data"', () => {
  it('every Technical Office user but the manager has it (the manager works on the data in Master Data)', () => {
    assert.equal(canOpenTechnicalOfficeTab('packing-data', engineer), true);
    assert.equal(canOpenTechnicalOfficeTab('packing-data', admin), true);
    assert.equal(canOpenTechnicalOfficeTab('packing-data', manager), false);
    assert.equal(technicalOfficeTabs(engineer).find((t) => t.id === 'packing-data')?.label, 'Packing data');
  });
  it('it is a section of the Technical Office page (not a page of its own), and ?tab=packing-data opens it for an engineer', () => {
    assert.equal(technicalOfficeTabPage('packing-data'), null);
    assert.equal(initialTechnicalOfficeTab('packing-data', engineer), 'packing-data');
    assert.equal(initialTechnicalOfficeTab('packing-data', admin), 'packing-data');
  });
  it('a manager asking for it opens Incoming, as for his other retired links', () => {
    assert.equal(initialTechnicalOfficeTab('packing-data', manager), 'incoming');
  });
});

describe('R13-9 Technical Office tab "Cable import"', () => {
  it('every Technical Office viewer has it (the manager to decide, the engineer to upload and watch); it is a section, not a page of its own', () => {
    for (const v of [manager, engineer, admin]) assert.equal(canOpenTechnicalOfficeTab('cable-import', v), true);
    assert.equal(technicalOfficeTabs(engineer).find((t) => t.id === 'cable-import')?.label, 'Cable import');
    assert.equal(technicalOfficeTabPage('cable-import'), null);
    assert.equal(initialTechnicalOfficeTab('cable-import', engineer), 'cable-import');
    assert.equal(initialTechnicalOfficeTab('cable-import', manager), 'cable-import');
  });
});

