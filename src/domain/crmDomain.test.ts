import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainError } from '../platform/errors/domainError';
import {
  applyStageChange,
  nextOpportunityNumber,
  summariseOpportunities,
  validateActivityCreate,
  validateOpportunityCreate,
} from './crmDomain';

describe('validateOpportunityCreate', () => {
  it('accepts a minimal opportunity and defaults stage and currency', () => {
    const o = validateOpportunityCreate({ customerId: 'c1', name: 'Substation 380 kV' });
    assert.equal(o.stage, 'QUALIFYING');
    assert.equal(o.currency, 'USD');
    assert.equal(o.estimatedValue, null);
  });
  it('rejects missing customer, negative value and closed starting stage', () => {
    assert.throws(() => validateOpportunityCreate({ name: 'x' }), DomainError);
    assert.throws(() => validateOpportunityCreate({ customerId: 'c', name: 'x', estimatedValue: -1 }), DomainError);
    assert.throws(() => validateOpportunityCreate({ customerId: 'c', name: 'x', stage: 'WON' }), DomainError);
  });
});

describe('applyStageChange', () => {
  const now = new Date('2026-12-06T10:00:00Z');
  it('requires a known loss reason to close as lost', () => {
    assert.throws(() => applyStageChange('QUOTING', { stage: 'LOST' }, now), /Say why it was lost/);
    assert.throws(() => applyStageChange('QUOTING', { stage: 'LOST', lossReason: 'Bad luck' }, now), DomainError);
    const r = applyStageChange('QUOTING', { stage: 'LOST', lossReason: 'Price', lossNote: 'Competitor 6% lower' }, now);
    assert.equal(r.lossReason, 'Price');
    assert.equal(r.closedAt?.toISOString(), now.toISOString());
  });
  it('WON closes; reopening clears close fields', () => {
    assert.equal(applyStageChange('NEGOTIATION', { stage: 'WON' }, now).closedAt?.getTime(), now.getTime());
    const reopened = applyStageChange('LOST', { stage: 'QUOTING' }, now);
    assert.equal(reopened.closedAt, null);
    assert.equal(reopened.lossReason, null);
  });
});

describe('validateActivityCreate', () => {
  it('requires a valid type and subject', () => {
    assert.throws(() => validateActivityCreate({ customerId: 'c', type: 'FAX', subject: 'x' }), DomainError);
    assert.throws(() => validateActivityCreate({ customerId: 'c', type: 'CALL' }), DomainError);
    assert.equal(validateActivityCreate({ customerId: 'c', type: 'CALL', subject: 'Follow up Q-26-0377' }).type, 'CALL');
  });
});

describe('summariseOpportunities', () => {
  it('sums open value per currency and computes the 12-month win rate', () => {
    const now = new Date('2026-12-06T00:00:00Z');
    const s = summariseOpportunities(
      [
        { stage: 'QUOTING', estimatedValue: 100, currency: 'USD' },
        { stage: 'NEGOTIATION', estimatedValue: 50, currency: 'SAR' },
        { stage: 'WON', estimatedValue: 300, currency: 'USD', closedAt: '2026-10-01' },
        { stage: 'LOST', estimatedValue: 90, currency: 'USD', lossReason: 'Price', closedAt: '2026-11-01' },
        { stage: 'LOST', estimatedValue: 90, currency: 'USD', lossReason: 'Price', closedAt: '2024-01-01' },
      ],
      now
    );
    assert.deepEqual(s.openByCurrency, { USD: 100, SAR: 50 });
    assert.equal(s.wonCount12m, 1);
    assert.equal(s.lostCount12m, 1);
    assert.equal(s.winRate12m, 50);
    assert.deepEqual(s.lossReasons12m, { Price: 1 });
  });
  it('returns null win rate when nothing closed', () => {
    assert.equal(summariseOpportunities([]).winRate12m, null);
  });
});

describe('nextOpportunityNumber', () => {
  it('formats OPP-YYYYMM-XXXX', () => {
    assert.match(nextOpportunityNumber(new Date('2026-12-06'), () => 0.5), /^OPP-202612-[0-9A-Z]{4}$/);
  });
});
