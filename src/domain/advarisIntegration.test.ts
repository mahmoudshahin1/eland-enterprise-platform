import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DecoupledAdvarisOutboxAdapter,
  defaultAdvarisOutboxAdapter,
  type VipAdvarisOfferPayload,
} from './advarisIntegration';

describe('Advaris Outbox Integration (Phase 3A)', () => {
  it('enqueues a VIP offer to outbox in QUEUED state without external HTTP calls', async () => {
    const payload: VipAdvarisOfferPayload = {
      inquiryId: 'inq-test-001',
      inquiryNumber: 'CR-20261122-VIP1',
      customerId: 'cust-eland-01',
      customerCode: 'ELAND-UK',
      cableMaterialNumber: '10009491',
      cableDescription: '0.6/1kV 1X70 mm2 Cu XLPE LSHF',
      totalLengthMeters: 2000,
      currency: 'USD',
      copperRateUsdMt: 9450,
      totalOfferAmount: 28500,
      unitPricePerMeter: 14.25,
      submittedAt: new Date().toISOString(),
    };

    const res = await defaultAdvarisOutboxAdapter.submitOfferToOutbox(payload);
    assert.equal(res.ok, true);
    assert.equal(res.state, 'QUEUED');
    assert.match(res.outboxId, /^adv-outbox-/);

    const saved = DecoupledAdvarisOutboxAdapter.getEntry(res.outboxId);
    assert.ok(saved);
    assert.equal(saved.payload.inquiryId, 'inq-test-001');
    assert.equal(saved.state, 'QUEUED');
  });
});
