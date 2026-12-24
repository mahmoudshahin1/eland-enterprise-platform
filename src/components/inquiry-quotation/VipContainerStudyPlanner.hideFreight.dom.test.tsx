/** Container study page (3F question 8): an ordinary customer picks a container without a freight figure; anyone else as before. jsdom. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { VipContainerStudyPlanner } from './VipContainerStudyPlanner';

const customer: TestUser = { id: 'c1', fullName: 'Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {} };
const route = (call: { url: string }) => (call.url.startsWith('/api/master/drums') ? { body: { drums: [] } } : undefined);

describe('Container study planner: freight figures (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const text = async (hideFreight: boolean) => {
    restore = installDom(customer, route).restore;
    const ui = await mount(
      <VipContainerStudyPlanner inquiryId="inq1" totalDrums={1} totalLengthMeters={1000} destination="Doncaster" incoterm="CIF" selectedContainerType="40HQ" hasSavedSelection savedContainerCount={1}
        onSelectContainerType={() => undefined} lines={[]} productsTotal={12500} currency="USD" hideFreight={hideFreight} />,
      '/'
    );
    const shown = ui.text();
    await ui.unmount();
    return shown;
  };

  it('hidden: the containers, their fit and the plan stay, no money is shown', async () => {
    const shown = await text(true);
    assert.match(shown, /Containers Needed:/);
    assert.match(shown, /Container Count:/);
    assert.doesNotMatch(shown, /freight|grand total|\$/i);
  });

  it('not hidden: the freight per container, the estimate and the total', async () => {
    const shown = await text(false);
    for (const words of [/Freight \/ Unit:/, /Estimated Sea Freight:/, /Grand Total/]) assert.match(shown, words);
  });
});
