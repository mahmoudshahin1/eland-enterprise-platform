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
  return { id: `l${n}`, lineNumber: n, materialNumber: `M-${n}`, description: 'NYY 4x16', quantity: 1, uom: 'KM', lengthMeters: 1000, tcr: null, costing, bom: { total: 0, rows: [] } };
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
});
