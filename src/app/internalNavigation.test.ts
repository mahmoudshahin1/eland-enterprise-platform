import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file: string) => readFileSync(file, 'utf8');

describe('internal navigation: the Cable Parameters page is retired', () => {
  it('has no sidebar entry, dashboard button or department link to the internal cable builder', () => {
    assert.doesNotMatch(read('src/app/internalNavMenu.ts'), /tab: 'cable_configurator'/);
    assert.doesNotMatch(read('src/components/internal/InternalDashboard.tsx'), /cable_configurator|Cable parameters/);
    assert.doesNotMatch(read('src/components/internal/DepartmentWorkspaces.tsx'), /cable_configurator/);
  });

  it('old links to /internal/cable-parameters open the inquiries page instead of the builder', () => {
    const app = read('src/app/InternalPortalPages.tsx');
    assert.doesNotMatch(read('src/App.tsx'), /CableConfiguratorHub/);
    assert.doesNotMatch(app, /CableConfiguratorHub/);
    assert.match(app, /internalTab === 'cable_configurator' && <Navigate to=\{internalPathForTab\('sales_quotations'\)\} replace \/>/);
  });

  it('keeps the customer Build via Parameters flow', () => {
    assert.match(read('src/App.tsx'), /BuildViaParametersPage/);
  });
});

describe('internal navigation: New Quotation for Sales', () => {
  it('has its own path that opens the Sales quotations page (permission salesQuotations)', async () => {
    const { INTERNAL_NEW_INQUIRY_PATH, INTERNAL_TAB_PERMISSION, internalTabFromPath, isInternalNewInquiryPath } = await import('./shellRoutes');
    assert.equal(INTERNAL_NEW_INQUIRY_PATH, '/internal/new-inquiry');
    assert.equal(internalTabFromPath('/internal/new-inquiry'), 'sales_quotations');
    assert.equal(internalTabFromPath('/internal/new-inquiry/'), 'sales_quotations');
    assert.equal(INTERNAL_TAB_PERMISSION.sales_quotations, 'salesQuotations');
    assert.equal(isInternalNewInquiryPath('/internal/new-inquiry'), true);
    assert.equal(isInternalNewInquiryPath('/internal/quotations'), false);
  });

  it('takes the Cable Parameters place in the sidebar, gated on salesQuotations; the overview is read-only (item 30)', () => {
    const menu = read('src/app/internalNavMenu.ts');
    assert.match(menu, /key: 'new_inquiry', tab: 'sales_quotations', path: INTERNAL_NEW_INQUIRY_PATH, label: 'New Quotation'[^\n]*has\('salesQuotations'\)/);
    const dash = read('src/components/internal/InternalDashboard.tsx');
    assert.doesNotMatch(dash, /INTERNAL_NEW_INQUIRY_PATH|New Quotation/, 'the company overview has no actions');
  });

  it('the new-inquiry path opens New Quotation (customer chosen from Customer Master) on the Sales page, which has a New Quotation header button', () => {
    const page = read('src/components/internal/SalesQuotations.tsx');
    assert.match(page, /onNewInquiryPath \? 'rfq_intake'/);
    assert.match(page, /data-testid="sales-new-inquiry"[^>]*>[\s\S]{0,120}New Quotation/);
    assert.match(page, /onNewInquiry=\{openNewInquiry\}/);
  });
});
