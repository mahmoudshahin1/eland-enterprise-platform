import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyStageChange, CRM_OPEN_STAGES } from './crmDomain';
import {
  creditStatus,
  forecastByOwner,
  idleOpportunities,
  mergeCrmSettings,
  normaliseCompanyName,
  pipelineByStage,
  prospectCustomerCode,
  quarterRange,
  scoreLead,
  stageProbability,
  validateFinanceRow,
  validateLeadInput,
  winLoss,
} from './crmModule';

describe('CRM module rules', () => {
  it('adds Technical review as an open stage and keeps stage probabilities configurable', () => {
    assert.ok(CRM_OPEN_STAGES.includes('TECHNICAL_REVIEW'));
    assert.equal(stageProbability('TECHNICAL_REVIEW', null), 25);
    assert.equal(stageProbability('QUOTING', 70), 70);
    assert.equal(stageProbability('WON', 10), 100);
    const s = mergeCrmSettings({ stages: { QUOTING: { probability: 60, idleDays: 7 } }, lossReasons: ['Price', 'Other'] });
    assert.equal(stageProbability('QUOTING', null, s), 60);
    assert.equal(s.stages.QUOTING.idleDays, 7);
    assert.deepEqual(s.lossReasons, ['Price', 'Other']);
    assert.equal(mergeCrmSettings({ stages: { QUOTING: { probability: 400 } } }).stages.QUOTING.probability, 50);
  });

  it('validates lost reasons against the configured list', () => {
    assert.throws(() => applyStageChange('QUOTING', { stage: 'LOST', lossReason: 'Price' }, new Date(), ['No decision']));
    assert.equal(applyStageChange('QUOTING', { stage: 'LOST', lossReason: 'No decision' }, new Date(), ['No decision']).lossReason, 'No decision');
  });

  it('scores leads from segment, size, qualification and contact details', () => {
    assert.equal(scoreLead({}), 0);
    const s = scoreLead({ segment: 'EPC contractor', estimatedValue: 1_850_000, qualification: { budget: true, need: true }, email: 'a@b.com', phone: '+971 50 123 4567', need: '18/30 kV cables for a solar plant' });
    assert.equal(s, 20 + 25 + 20 + 5 + 5 + 5);
    assert.ok(scoreLead({ segment: 'EPC contractor', estimatedValue: 9e9, qualification: { budget: true, authority: true, need: true, timing: true }, email: 'a@b.c', phone: '1234567', need: 'x'.repeat(20) }) <= 100);
  });

  it('validates a new lead and rejects bad input', () => {
    assert.throws(() => validateLeadInput({ contactName: 'A' }), /Company is required/);
    assert.throws(() => validateLeadInput({ company: 'X', contactName: 'A', email: 'nope' }), /Email/);
    const v = validateLeadInput({ company: 'Gulf Solar EPC', contactName: 'Khaled', estimatedValue: '1,850,000', segment: 'EPC contractor' });
    assert.equal(v.estimatedValue, 1850000);
    assert.equal(v.score, 45);
  });

  it('matches company names for duplicate checks and builds prospect codes', () => {
    assert.equal(normaliseCompanyName('Al Fanar Trading Co. Ltd'), normaliseCompanyName('al-fanar'));
    assert.match(prospectCustomerCode('Gulf Solar EPC', () => 0.5), /^PRS-GULFSOLA-[0-9A-Z]{3}$/);
  });

  it('builds the quarterly forecast by owner', () => {
    const { from } = quarterRange('2026-Q4');
    assert.equal(from.toISOString().slice(0, 10), '2026-10-01');
    const rows = forecastByOwner(
      [
        { stage: 'WON', estimatedValue: 100, ownerName: 'A', closedAt: '2026-11-02' },
        { stage: 'NEGOTIATION', estimatedValue: 200, ownerName: 'A', expectedCloseDate: '2026-12-20', probability: 90 },
        { stage: 'QUOTING', estimatedValue: 300, ownerName: 'A', expectedCloseDate: '2026-12-01' },
        { stage: 'QUALIFYING', estimatedValue: 50, ownerName: 'A', expectedCloseDate: '2026-12-01' },
        { stage: 'QUOTING', estimatedValue: 999, ownerName: 'A', expectedCloseDate: '2027-02-01' },
        { stage: 'WON', estimatedValue: 70, ownerName: 'B', closedAt: '2026-08-01' },
      ],
      '2026-Q4'
    );
    const a = rows.find((r) => r.owner === 'A')!;
    assert.deepEqual({ won: a.won, commit: a.commit, best: a.best, pipeline: a.pipeline, forecast: a.forecast }, { won: 100, commit: 200, best: 300, pipeline: 50, forecast: 450 });
    assert.equal(rows.find((r) => r.owner === 'B'), undefined);
  });

  it('flags idle open deals and summarises stages and win/loss', () => {
    const now = new Date('2026-12-08T00:00:00Z');
    const idle = idleOpportunities(
      [
        { stage: 'QUOTING', estimatedValue: 1, updatedAt: '2026-11-20' },
        { stage: 'QUOTING', estimatedValue: 1, updatedAt: '2026-12-05' },
        { stage: 'WON', estimatedValue: 1, updatedAt: '2026-01-01' },
      ],
      now
    );
    assert.equal(idle.length, 1);
    assert.equal(idle[0].idleDays, 18);
    const st = pipelineByStage([{ stage: 'QUOTING', estimatedValue: 200 }, { stage: 'QUOTING', estimatedValue: 100, probability: 80 }]);
    const q = st.find((r) => r.stage === 'QUOTING')!;
    assert.equal(q.value, 300);
    assert.equal(q.weighted, 180);
    const wl = winLoss([
      { stage: 'WON', estimatedValue: 300, competitor: 'Competitor A' },
      { stage: 'LOST', estimatedValue: 100, lossReason: 'Price', competitor: 'Competitor A' },
    ]);
    assert.equal(wl.winRateByCount, 50);
    assert.equal(wl.winRateByValue, 75);
    assert.deepEqual(wl.byCompetitor['Competitor A'], { met: 2, won: 1 });
  });

  it('reads finance rows from the Excel template or the form', () => {
    const ok = validateFinanceRow({ 'Customer code': 'C-ELAND', 'As of date': '30/11/2026', 'Credit limit': '1,000,000', 'Credit used': 650000, Overdue: 0 });
    assert.deepEqual(ok.errors, []);
    assert.equal(ok.row!.asOfDate.toISOString().slice(0, 10), '2026-11-30');
    assert.equal(ok.row!.creditLimit, 1000000);
    assert.equal(validateFinanceRow({ code: 'X', limit: -5 }).errors.length > 0, true);
    assert.match(validateFinanceRow({ code: 'X' }).errors.join(' '), /at least one amount/);
    assert.equal(validateFinanceRow({ code: 'X', date: 46000, limit: 1 }).row!.asOfDate.getUTCFullYear(), 2025);
  });

  it('turns credit figures into a plain status', () => {
    assert.equal(creditStatus({ creditLimit: null, creditUsed: 1, overdueAmount: 0 }).status, 'UNKNOWN');
    assert.equal(creditStatus({ creditLimit: 100, creditUsed: 50, overdueAmount: 0 }).status, 'OK');
    assert.equal(creditStatus({ creditLimit: 100, creditUsed: 95, overdueAmount: 0 }).status, 'NEAR_LIMIT');
    assert.equal(creditStatus({ creditLimit: 100, creditUsed: 120, overdueAmount: 0 }).status, 'OVER_LIMIT');
    assert.equal(creditStatus({ creditLimit: 100, creditUsed: 10, overdueAmount: 5 }).status, 'OVERDUE');
  });
});
