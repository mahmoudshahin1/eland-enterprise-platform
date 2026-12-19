/**
 * V2 engineering costing, Commercial pricing preview: the screen shows the cost the price is built on, labelled
 * "Cost base (manufacturing cost)" for a CostSheet run, and the note says the same. The server is a mocked fetch.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../../../dashboard/domTestHarness';
import { CostingSectionV2 } from './CostingSectionV2';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_USER'], permissions: { costingPricing: true } };

const run = {
  calculationId: 'calc-1',
  costingRunId: 'run-1',
  materialCost: 1000,
  currency: 'USD',
  status: 'READY',
  blockingReasons: [],
  persisted: true,
  decision5Status: 'X',
  lineage: { inquiryLineId: 'l1', configurationSnapshotId: 's', cuttingLengthPlanId: 'c', drumPlanId: 'd', drumPlanVersionNo: 1, bomVersion: 1, engineeringRevision: 1, workflowChannel: 'V2', decision5Status: 'X' },
};

const pricing = (costBaseBasis: 'COSTSHEET_COST' | 'MATERIAL_COST', freight = 0) => ({
  materialCost: 1000,
  freight,
  costBase: costBaseBasis === 'COSTSHEET_COST' ? 1150 : 1000,
  costBaseBasis,
  costBaseLabel: costBaseBasis === 'COSTSHEET_COST' ? 'Cost base (manufacturing cost)' : 'Cost base (material cost)',
  costingCurrency: 'USD',
  pricingCurrency: 'USD',
  finalSellingPrice: 1437.5,
  baseSellingPrice: 1437.5,
  unitSellingPrice: 1.4375,
  pricingStatus: 'PRICED',
  blockingReasons: [],
  decision5Status: 'X',
  boundaryNote:
    costBaseBasis === 'COSTSHEET_COST'
      ? 'Commercial pricing is built on the frozen manufacturing cost of the costing run (materials and drums with the overheads); Direct RM is never recalculated here.'
      : 'Commercial pricing is built on the frozen material cost of the costing run; Direct RM is never recalculated here.',
});

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

async function open(basis: 'COSTSHEET_COST' | 'MATERIAL_COST', freight = 0) {
  const dom = installDom(costing, (call) => {
    if (call.url === '/api/v2/inquiries/inq-1/lines/l1/costing-runs/current') return { body: { run } };
    if (call.url === '/api/v2/inquiries/inq-1/lines/l1/commercial-pricing/preview') return { body: pricing(basis, freight) };
    return undefined;
  });
  restore = dom.restore;
  const page = await mount(<CostingSectionV2 inquiryId="inq-1" lineId="l1" jwtToken="tok" drumPlanConfirmed />, '/');
  await page.waitFor(() => /Commercial pricing preview/.test(page.text()), 'the pricing button');
  await page.click(page.button(/Commercial pricing preview/));
  await page.waitFor(() => /Selling price/.test(page.text()), 'the pricing preview');
  return page;
}

describe('V2 commercial pricing preview shows its cost base', { skip }, () => {
  it('a CostSheet run: "Cost base (manufacturing cost)" next to the engineering cost, and the note says so', async () => {
    const page = await open('COSTSHEET_COST');
    assert.equal(page.byTestId('pricing-cost-base').textContent, 'Cost base (manufacturing cost): 1150 USD');
    assert.match(page.text(), /Engineering cost: 1000 USD/);
    assert.match(page.text(), /built on the frozen manufacturing cost/);
    assert.doesNotMatch(page.text(), /materialCost only/);
    assert.equal(page.host.querySelector('[data-testid="pricing-freight"]'), null, 'no freight line when the costing included none');
    await page.unmount();
  });

  it('a CostSheet run that included freight: the freight is shown apart, at cost', async () => {
    const page = await open('COSTSHEET_COST', 120);
    assert.equal(page.byTestId('pricing-freight').textContent, 'Freight (at cost, no margin): 120 USD');
    await page.unmount();
  });

  it('another engine: the cost base is the material cost', async () => {
    const page = await open('MATERIAL_COST');
    assert.equal(page.byTestId('pricing-cost-base').textContent, 'Cost base (material cost): 1000 USD');
    await page.unmount();
  });
});
