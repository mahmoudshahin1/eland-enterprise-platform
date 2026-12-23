/**
 * R5 review round 3, in a real DOM (jsdom): the Sales drawer's Costing section on a line whose cost breakdown the
 * server withholds (Sales representative on a Sales quotation) shows the message and draws no breakdown.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { CostingSection } from './SalesDrawerSections';
import type { SalesLineDto } from '../../services/salesWorkbenchApiService';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const MESSAGE = 'Costing is done. The cost breakdown is for the Sales manager and Costing.';

function line(n: number, costing: SalesLineDto['costing']): SalesLineDto {
  return { id: `l${n}`, lineNumber: n, materialNumber: `M-${n}`, description: 'NYY 4x16', quantity: 1, uom: 'KM', lengthMeters: 1000, tcr: null, costing };
}

describe('Sales drawer Costing section (breakdown withheld)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('shows the message and the costing label, and draws no breakdown table or estimate', async () => {
    restore = installDom(salesRep, () => undefined).restore;
    const withheld = line(1, { label: 'Costing Approved', preview: null, breakdownWithheld: true, assumedDrumPlan: true, unpricedDrums: ['EWD800-9'] });
    const ui = await mount(<CostingSection lines={[withheld]} />, '/internal/sales');
    assert.match(ui.text(), new RegExp(MESSAGE.replace(/\./g, '\\.')));
    assert.match(ui.text(), /Costing Approved/);
    assert.equal(ui.all('table').length, 0, 'no breakdown table');
    assert.doesNotMatch(ui.text(), /Bill of materials|No estimate was produced|EWD800-9|packing/i);
    await ui.unmount();
  });

  it('a line with a breakdown draws the breakdown view, not the message', async () => {
    restore = installDom(salesRep, () => undefined).restore;
    const shown = line(1, { label: 'Costing Approved', preview: { costSheet: { assumedDrumPlan: false, warnings: [] } } });
    const ui = await mount(<CostingSection lines={[shown]} />, '/internal/sales');
    assert.match(ui.text(), /No estimate was produced/);
    assert.doesNotMatch(ui.text(), /The cost breakdown is for the Sales manager/);
    await ui.unmount();
  });

  it('a breakdown sent without its materials shows the drum cost and every total, and no bill of materials', async () => {
    restore = installDom(salesRep, () => undefined).restore;
    const result = {
      lines: [], materialLinesHidden: true, drumCostPerKm: 111.11, materialPerKmQuote: 222.22, materialPerKmBase: 1, overheadFraction: 0.1, costPerKm: 333.33, pricePerKm: 444.44, km: 1,
      totalCost: 555.55, totalPrice: 666.66, shipping: 7.77, insuranceCharged: false, grandCost: 777.77, grandPrice: 888.88, markup: 0.2, quoteCurrency: 'USD', quoteRate: 50, usdRate: 50,
      tier: null, tierAdj: 0, basis: 'SELL', marginMode: 'MARKUP', margin: 0.2, ratesUsed: { USD: 50 },
    };
    const input = { materials: [], bom: [], drums: [{ count: 2, size: '1800', len: 500 }] };
    const ui = await mount(<CostingSection lines={[line(1, { label: 'Costing Approved', preview: { costSheet: { input, result, assumedDrumPlan: false, warnings: [] } } })]} />, '/internal/sales');
    for (const shown of ['111.11', '222.22', '333.33', '444.44', '555.55', '666.66', '7.77', '777.77', '888.88', '2 x 1800 drum (500 m each)']) assert.ok(ui.text().includes(shown), shown);
    assert.doesNotMatch(ui.text(), /Bill of materials|kg \/ km|Scrap/);
    assert.equal(ui.all('table').length, 0);
    await ui.unmount();
  });
});
