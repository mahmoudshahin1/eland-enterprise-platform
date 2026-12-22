import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withoutLaggingState } from './laggingStorage';
import { LAGGING_ALARM } from './laggedDrum';
import { ALARM_LAGGING_NOT_PRICED, ALARM_LAGGING_SIZE_MISSING, ALARM_LAGGING_WEIGHT_MISSING, isPricingAlarmApprovalRequired, isPricingAlarmHardBlock, pricingAlarmLabel } from '../pricingAlarms';
import { projectInquiryForActor } from '../../server/commercialProjection';

describe('R13-7B the lagging alarms Costing records', () => {
  it('the two vocabularies agree, none blocks Costing, none needs approval, each has its words', () => {
    assert.equal(ALARM_LAGGING_NOT_PRICED, LAGGING_ALARM.NOT_PRICED);
    assert.equal(ALARM_LAGGING_WEIGHT_MISSING, LAGGING_ALARM.WEIGHT_MISSING);
    assert.equal(ALARM_LAGGING_SIZE_MISSING, LAGGING_ALARM.SIZE_MISSING);
    for (const code of [ALARM_LAGGING_NOT_PRICED, ALARM_LAGGING_WEIGHT_MISSING, ALARM_LAGGING_SIZE_MISSING]) {
      assert.equal(isPricingAlarmHardBlock(code), false, `${code} never blocks`);
      assert.equal(isPricingAlarmApprovalRequired(code), false, `${code} needs no approval`);
      assert.ok(pricingAlarmLabel(code).length > 10);
    }
    assert.match(pricingAlarmLabel(ALARM_LAGGING_NOT_PRICED), /not priced/i);
  });
});

describe('R13-7B the customer never gets the lagging choices', () => {
  const inquiry = { id: 'i1', commercialMetadata: { laggingMode: 'ON' }, quotations: [], lines: [{ id: 'l1', lineNumber: 1, configurationPayload: { cableSpec: { x: 1 }, lagging: { choice: 'ON', drums: { 'D1@500': 'OFF' } } } }] } as never;
  it('positive: an internal user keeps the lagging state of a cable line', () => {
    const shown = (projectInquiryForActor(inquiry, { id: 'u', userType: 'internal', roles: ['SYSTEM_ADMINISTRATOR'] }) as { lines: Array<{ configurationPayload: Record<string, unknown> }> }).lines[0];
    assert.ok('lagging' in shown.configurationPayload);
  });
  it('negative: a customer gets the cable payload without it, and no quotation-level lagging key', () => {
    const shown = projectInquiryForActor(inquiry, { id: 'c', userType: 'customer', customerId: 'C-1' }) as unknown as { lines: Array<{ configurationPayload: Record<string, unknown> }>; commercialMetadata: Record<string, unknown> };
    assert.equal('lagging' in shown.lines[0].configurationPayload, false);
    assert.deepEqual(shown.lines[0].configurationPayload, { cableSpec: { x: 1 } });
    assert.equal('laggingMode' in shown.commercialMetadata, false);
    assert.deepEqual(withoutLaggingState({ a: 1 }), { a: 1 });
  });
});
