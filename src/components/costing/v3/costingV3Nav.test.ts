import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COSTING_NAV, COSTING_NAV_GROUPS, COSTING_PAGE_TITLES, costingBreadcrumb, costingNavKeyFor, isCostingV3Page } from './costingV3Nav';

const here = dirname(fileURLToPath(import.meta.url));

describe('Costing navigation owns Pricing Rules', () => {
  it('exposes Pricing Rules under Costing with the Costing / Pricing Rules breadcrumb', () => {
    assert.equal(isCostingV3Page('pricing_rules'), true);
    assert.equal(
      COSTING_NAV.some((item) => item.id === 'pricing_rules' && item.label === 'Pricing Rules'),
      true
    );
    assert.equal(COSTING_PAGE_TITLES.pricing_rules, 'Pricing Rules');
    assert.equal(costingBreadcrumb('pricing_rules'), 'Costing / Pricing Rules');
    const group = COSTING_NAV_GROUPS.find((g) => g.title === 'COMMERCIAL PRICING');
    assert.ok(group);
    assert.equal(
      group?.items.some((item) => item.id === 'pricing_rules' && item.label === 'Pricing Rules'),
      true
    );
  });

  it('does not list Pricing Rules under Technical Office', () => {
    const technicalOffice = readFileSync(join(here, '../../internal/TechnicalOffice.tsx'), 'utf8');
    assert.equal(technicalOffice.includes('Commercial Pricing Rules'), false);
    assert.equal(technicalOffice.includes('TechnicalOfficePricingRulesQueue'), false);
    assert.equal(technicalOffice.includes("activeMainTab === 'pricing'"), false);
  });
});

describe('Costing sidebar opens the Costing box and lists each entry once', () => {
  it('starts with a Work section whose Costing box entry opens the box', () => {
    const first = COSTING_NAV_GROUPS[0];
    assert.equal(first.title, 'WORK');
    assert.equal(first.items[0].label, 'Costing box');
    assert.equal(first.items[0].href, '/internal/costing?tab=quotation_box');
    assert.equal(first.items[0].requiresQuotationBox, true);
  });

  it('has no Audit Trail entry of its own (the main menu has one) and no repeated labels', () => {
    const labels = COSTING_NAV.map((item) => item.label);
    assert.equal(labels.some((label) => /audit/i.test(label)), false);
    assert.equal(new Set(labels).size, labels.length);
  });

  it('keeps the dashboard page highlighting Overview, not the Costing box', () => {
    assert.equal(costingNavKeyFor('dashboard'), 'overview');
  });
});
