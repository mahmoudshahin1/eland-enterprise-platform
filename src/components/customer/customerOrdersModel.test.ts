import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { customerOrderProgress, customerOrderStatusLabel, releaseTrackState, shipmentStatus } from './customerOrdersModel';

describe('the track of an order Sales has not confirmed', () => {
  it('stays on sales sign-off, as the status says, even with a release stage on record', () => {
    for (const stage of ['FINANCIAL_RELEASE', 'TECHNICAL_RELEASE', 'RELEASED']) {
      const order = { status: 'DRAFT', release: { stage }, containerPlan: null } as never;
      assert.equal(customerOrderStatusLabel(order), 'Awaiting confirmation');
      assert.equal(releaseTrackState(order, 1), 'now');
      assert.equal(releaseTrackState(order, 2), 'next');
      assert.equal(customerOrderProgress(order), 20);
      assert.equal(shipmentStatus(order).label, 'Awaiting production');
    }
  });
});
