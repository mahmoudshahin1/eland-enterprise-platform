import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  allPassed,
  assertCanAdvance,
  assertStage,
  evaluateFinanceChecks,
  evaluatePoChecks,
  evaluateTechnicalChecks,
  formatDuration,
  nextStage,
  previousStage,
  resolveInitialPoPrefill,
  stageAge,
} from './salesOrderRelease';

const order = { currency: 'USD', totalValue: 4573.56, totalQuantityKm: 1.2, paymentTerms: 'LC at sight' };
const now = new Date('2026-12-08T10:00:00Z');

describe('sales order release — PO checks', () => {
  it('passes a PO that matches reference, date, currency, value and quantity', () => {
    const checks = evaluatePoChecks(
      { poNumber: 'PO-STD-1', poDate: '2026-12-07', poCurrency: 'usd', poValue: 4573.56, poQuantityKm: 1.2 },
      order,
      now
    );
    assert.equal(allPassed(checks), true);
  });

  it('accepts value within 0.5 % and quantity within 1 %, rejects beyond', () => {
    const ok = evaluatePoChecks({ poNumber: 'X', poDate: '2026-12-01', poCurrency: 'USD', poValue: 4590, poQuantityKm: 1.21 }, order, now);
    assert.equal(allPassed(ok), true);
    const bad = evaluatePoChecks({ poNumber: 'X', poDate: '2026-12-01', poCurrency: 'USD', poValue: 4700, poQuantityKm: 1.3 }, order, now);
    assert.equal(bad.find((c) => c.code === 'PO_VALUE')?.result, 'FAIL');
    assert.equal(bad.find((c) => c.code === 'PO_QUANTITY')?.result, 'FAIL');
  });

  it('flags missing fields, wrong currency and a future date', () => {
    const checks = evaluatePoChecks({ poCurrency: 'EUR', poDate: '2027-01-30' }, order, now);
    const by = Object.fromEntries(checks.map((c) => [c.code, c.result]));
    assert.deepEqual(by, { PO_REFERENCE: 'MISSING', PO_DATE: 'FAIL', PO_CURRENCY: 'FAIL', PO_VALUE: 'MISSING', PO_QUANTITY: 'MISSING' });
  });
});

describe('sales order release — finance checks', () => {
  it('passes when headroom covers the order, nothing overdue, terms set', () => {
    const checks = evaluateFinanceChecks(order, { currency: 'USD', creditLimit: 100000, creditUsed: 50000, overdueAmount: 0 });
    assert.equal(allPassed(checks), true);
  });

  it('fails on low headroom, overdue invoices and another currency; missing without figures', () => {
    const low = evaluateFinanceChecks(order, { currency: 'USD', creditLimit: 5000, creditUsed: 4000, overdueAmount: 120 });
    assert.equal(low.find((c) => c.code === 'CREDIT_LIMIT')?.result, 'FAIL');
    assert.equal(low.find((c) => c.code === 'OVERDUE')?.result, 'FAIL');
    const eur = evaluateFinanceChecks(order, { currency: 'EUR', creditLimit: 1e6, creditUsed: 0, overdueAmount: 0 });
    assert.equal(eur.find((c) => c.code === 'CREDIT_LIMIT')?.result, 'FAIL');
    const none = evaluateFinanceChecks({ ...order, paymentTerms: '' }, null);
    assert.deepEqual(none.map((c) => c.result), ['MISSING', 'MISSING']);
  });
});

describe('sales order release — technical checks', () => {
  it('needs a material number in the Cable Master with a BOM on every line', () => {
    const checks = evaluateTechnicalChecks([
      { lineNumber: 1, description: 'Cu/XLPE 1x16', materialNumber: '10009487', inCableMaster: true, bomLineCount: 9 },
      { lineNumber: 2, description: 'New design', materialNumber: null, inCableMaster: false, bomLineCount: 0 },
      { lineNumber: 3, description: 'No BOM', materialNumber: '10010999', inCableMaster: true, bomLineCount: 0 },
    ]);
    assert.deepEqual(checks.map((c) => c.result), ['PASS', 'MISSING', 'FAIL']);
    assert.equal(evaluateTechnicalChecks([])[0].result, 'MISSING');
  });
});

describe('sales order release — stage rules', () => {
  it('advances only with all checks passed or a 10+ character reason', () => {
    const failing = [{ code: 'A', label: 'A', result: 'FAIL' as const }];
    assert.throws(() => assertCanAdvance(failing), /record a reason/);
    assert.throws(() => assertCanAdvance(failing, 'short'), /record a reason/);
    assert.deepEqual(assertCanAdvance(failing, 'Customer paid in advance by TT'), { overridden: true });
    assert.deepEqual(assertCanAdvance([{ code: 'A', label: 'A', result: 'PASS' }]), { overridden: false });
  });

  it('moves PO → finance → production → released, and back one step', () => {
    assert.equal(nextStage('PO_VALIDATION'), 'FINANCIAL_RELEASE');
    assert.equal(nextStage('TECHNICAL_RELEASE'), 'RELEASED');
    assert.equal(nextStage('RELEASED'), null);
    assert.equal(previousStage('TECHNICAL_RELEASE'), 'FINANCIAL_RELEASE');
    assert.equal(previousStage('PO_VALIDATION'), 'PO_VALIDATION');
    assert.throws(() => assertStage('FINANCIAL_RELEASE', 'PO_VALIDATION'), /Finance release/);
  });

  it('flags a stage that is past its target and formats durations', () => {
    assert.equal(stageAge('PO_VALIDATION', new Date('2026-12-08T00:00:00Z'), now).late, true);
    assert.equal(stageAge('TECHNICAL_RELEASE', new Date('2026-12-08T00:00:00Z'), now).late, false);
    assert.equal(formatDuration(90061), '1 d 1 h');
    assert.equal(formatDuration(3720), '1 h 2 min');
  });
});

describe('sales order release — T10 one-way PO number pre-fill', () => {
  it('pre-fills poNumber on first open from inquiry customerPoTenderNo with audit provenance', () => {
    const prefill = resolveInitialPoPrefill(null, [{ action: 'STARTED' }], {
      inquiryId: 'inq_10',
      inquiryNumber: 'INQ26-00010',
      commercialMetadata: { customerPoTenderNo: '  PO-TENDER-77  ' },
    });
    assert.ok(prefill);
    assert.equal(prefill.poNumber, 'PO-TENDER-77');
    assert.match(prefill.note, /INQ26-00010/);
    assert.match(prefill.note, /Customer PO\/Tender No\./);
    assert.equal(prefill.payload.source, 'CommercialInquiry.commercialMetadata.customerPoTenderNo');
  });

  it('editing the inquiry PO/Tender field after a SalesOrderRelease.poNumber already exists does not change the release record', () => {
    const prefill = resolveInitialPoPrefill('PO-CONFIRMED-999', [{ action: 'STARTED' }], {
      inquiryId: 'inq_10',
      inquiryNumber: 'INQ26-00010',
      commercialMetadata: { customerPoTenderNo: 'PO-EDITED-INQUIRY-NEW' },
    });
    assert.equal(prefill, null);

    // Also never re-prefills once PREFILL_PO or SAVE_PO has been recorded, even if user cleared poNumber manually
    const afterPrefill = resolveInitialPoPrefill(null, [{ action: 'STARTED' }, { action: 'PREFILL_PO' }], {
      inquiryId: 'inq_10',
      inquiryNumber: 'INQ26-00010',
      commercialMetadata: { customerPoTenderNo: 'PO-EDITED-INQUIRY-NEW' },
    });
    assert.equal(afterPrefill, null);
  });
});
