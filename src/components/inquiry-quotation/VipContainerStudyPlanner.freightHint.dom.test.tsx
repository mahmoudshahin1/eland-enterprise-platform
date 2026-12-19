/**
 * Eland Container Study: "(in cable prices)" next to "Estimated Sea Freight" when every group's freight is costed into
 * the cable prices, so the estimate is read as the plan's only. No hint otherwise. jsdom.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { VipContainerStudyPlanner } from './VipContainerStudyPlanner';
import type { OfferFreightCoverage } from '../../domain/offerFreightCoverage';

const customer: TestUser = { id: 'c1', fullName: 'Eland Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {} };
const route = (call: { url: string }) => (call.url.startsWith('/api/master/drums') ? { body: { drums: [] } } : undefined);
const allCosted: OfferFreightCoverage = { allGroupsCosted: true, costedContainers: 1, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 0 };
const partial: OfferFreightCoverage = { allGroupsCosted: false, costedContainers: 1, offerShipmentTotal: 2800, pricedFreight: 2800, estimatedContainers: 1 };

describe('Eland Container Study: freight hint (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const planner = (freightCoverage: OfferFreightCoverage | null) => (
    <VipContainerStudyPlanner
      inquiryId="inq1"
      totalDrums={1}
      totalLengthMeters={1000}
      destination="Doncaster"
      incoterm="CIF"
      selectedContainerType="40HQ"
      hasSavedSelection
      savedContainerCount={1}
      onSelectContainerType={() => undefined}
      lines={[]}
      productsTotal={12500}
      currency="USD"
      freightCoverage={freightCoverage}
    />
  );

  it('every group costed: the hint follows the estimate', async () => {
    restore = installDom(customer, route).restore;
    const ui = await mount(planner(allCosted), '/');
    assert.equal(ui.byTestId('planner-freight-in-prices').textContent?.trim(), '(in cable prices)');
    assert.match(ui.text(), /Estimated Sea Freight:\s*\$3,300 USD\s*\(in cable prices\)/);
    await ui.unmount();
  });

  it('some groups or none costed: no hint, as before', async () => {
    for (const coverage of [partial, null]) {
      restore = installDom(customer, route).restore;
      const ui = await mount(planner(coverage), '/');
      assert.equal(ui.host.querySelector('[data-testid="planner-freight-in-prices"]'), null);
      await ui.unmount();
      restore();
      restore = null;
    }
  });
});
