import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultAdvarisOutboxAdapter, type VipAdvarisOfferPayload } from '../domain/advarisIntegration';
import { createTechnicalOfficeRequest } from './masterDataRepository';
import { getPrisma } from './db';

describe('VIP Flow Phase 2 & 3 Workflow Verification', () => {
  it('submits VIP offer to Advaris Outbox queue with Queued status', async () => {
    const offerPayload: VipAdvarisOfferPayload = {
      inquiryId: `inq-test-${Date.now()}`,
      inquiryNumber: `CR-2026-TEST-${Date.now()}`,
      customerId: 'CUST-ELAND-01',
      cableMaterialNumber: '10009491',
      cableDescription: 'Cu / XLPE / LSHF 0.6/1 kV 1X70 mm2',
      totalLengthMeters: 1000,
      currency: 'USD',
      copperRateUsdMt: 9200,
      totalOfferAmount: 14500.5,
      unitPricePerMeter: 14.5,
      drumType: 'EWD1800-23',
      drumCount: 2,
      submittedAt: new Date().toISOString(),
    };

    const outboxRecord = await defaultAdvarisOutboxAdapter.submitOfferToOutbox(offerPayload);
    assert.equal(outboxRecord.ok, true);
    assert.equal(outboxRecord.state, 'QUEUED');
    assert.ok(outboxRecord.outboxId);
  });

  it('creates TCR with additive fields and does NOT write to Cable Master', async () => {
    const reqNum = `TCR-TEST-${Date.now()}`;
    const tcr = await createTechnicalOfficeRequest({
      requestNumber: reqNum,
      canonicalStatus: 'SUBMITTED',
      displayStatus: 'Submitted',
      configuration: { voltage: '0.6/1 kV', conductor: 'Copper', size: '240' },
      source: 'BUILDER',
      reason: 'VIP Custom Builder Submission',
      customer: 'Eland Cables Ltd',
    });

    assert.ok(tcr.id);
    assert.equal(tcr.requestNumber, reqNum);
    assert.equal(tcr.canonicalStatus, 'SUBMITTED');

    // Confirm Cable Master was NOT modified
    const prisma = getPrisma();
    if (prisma) {
      const masterCable = await prisma.cableMaster.findUnique({
        where: { materialNumber: reqNum },
      });
      assert.equal(masterCable, null, 'Cable Master MUST remain read-only (no record added)');
    }
  });
});
