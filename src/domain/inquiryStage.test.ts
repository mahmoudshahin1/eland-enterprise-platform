import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { countInquiriesByStage, INQUIRY_STAGES, inquiryStage, inquiryStageColorVar } from './inquiryStage';
import { VIP_JOURNEY_STEPS } from '../components/customer/customerInquiryDetailPresentation';

describe('item 9.2: the five inquiry stages', () => {
  it('places a draft by how far its lines have got', () => {
    assert.equal(inquiryStage({ status: 'DRAFT', lines: [] }), 'cables');
    assert.equal(inquiryStage({ status: 'DRAFT', lines: [{}] }), 'drums');
    assert.equal(
      inquiryStage({ status: 'DRAFT', lines: [{ drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode: 'D18', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 0 }] } }] }),
      'calculate'
    );
    assert.equal(inquiryStage({ status: 'DRAFT', lines: [{ cuttingLengthMeters: 500 }, {}] }), 'drums');
    assert.equal(inquiryStage({ status: 'DRAFT', lines: [{ materialCost: 120 }] }), 'offer');
    assert.equal(inquiryStage({ status: 'DRAFT', commercialProductsTotal: 1000, lines: [{}] }), 'offer');
  });

  it('lets a non-draft status decide the stage on its own', () => {
    assert.equal(inquiryStage({ status: 'UNDER_REVIEW', lines: [] }), 'calculate');
    assert.equal(inquiryStage({ status: 'ENGINEERING_BLOCKED' }), 'calculate');
    assert.equal(inquiryStage({ status: 'QUOTED' }), 'offer');
    assert.equal(inquiryStage({ status: 'READY_FOR_COMMERCIAL' }), 'offer');
    assert.equal(inquiryStage({ status: 'SUBMITTED' }), 'submit');
    assert.equal(inquiryStage({ status: 'CLOSED' }), 'submit');
    assert.equal(inquiryStage({ status: 'QUOTED', commercialMetadata: { portalLifecycle: 'ACCEPTED' } }), 'submit');
    assert.equal(inquiryStage({ status: 'DRAFT', commercialMetadata: { submittedToSales: true }, lines: [] }), 'submit');
    assert.equal(
      inquiryStage({ status: 'DRAFT', commercialMetadata: { releasedSalesOrderId: 'so-1' }, lines: [] }),
      'submit'
    );
  });

  it('gives a cancelled inquiry no stage, and the chart leaves it out', () => {
    assert.equal(inquiryStage({ status: 'CANCELLED', lines: [{ materialCost: 1 }] }), null);
    const counts = countInquiriesByStage([
      { status: 'DRAFT', lines: [] },
      { status: 'QUOTED' },
      { status: 'QUOTED' },
      { status: 'CANCELLED' },
    ]);
    assert.deepEqual(
      counts.map((c) => c.stage),
      [...INQUIRY_STAGES]
    );
    assert.equal(counts.find((c) => c.stage === 'cables')?.count, 1);
    assert.equal(counts.find((c) => c.stage === 'offer')?.count, 2);
    assert.equal(counts.reduce((sum, c) => sum + c.count, 0), 3);
  });

  it('colours a stage from its token, and the journey steps name the same five stages', () => {
    assert.equal(inquiryStageColorVar('offer'), 'var(--stage-offer-fg)');
    assert.equal(inquiryStageColorVar('drums', 'bg'), 'var(--stage-drums-bg)');
    const journeyStages = VIP_JOURNEY_STEPS.map((step) => step.stage).filter(Boolean);
    assert.deepEqual(journeyStages, [...INQUIRY_STAGES]);
    assert.equal(VIP_JOURNEY_STEPS.find((step) => step.tab === 'container_study')?.stage, null);
  });
});
