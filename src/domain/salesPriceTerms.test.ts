import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateCommercialSellingPrice, type StoredPricingRule } from './commercialPricingEngine';
import { hasHardBlockAlarm, isPricingAlarmApprovalRequired, pricingAlarmLabel } from './pricingAlarms';
import { NO_TERMS, parseSalesPriceTerms, readPriceTermsDraft, savedPriceTermsDraft, storedTerms, termsForLine } from './salesPriceTerms';

const LINES = [{ id: 'a', lineNumber: 1 }, { id: 'b', lineNumber: 2 }];
const RULE = { id: 'r1', ruleCode: 'G', ruleName: 'Global', scope: 'GLOBAL', ruleType: 'MARKUP', percentageValue: 10, currency: 'USD', revision: 1, workflowStatus: 'APPROVED', isCurrent: true, maxDiscountAllowed: 5 } as unknown as StoredPricingRule;
const price = (over: { margin?: number | null; discount?: number }, rules: StoredPricingRule[] = []) =>
  calculateCommercialSellingPrice({ materialCost: 800, currency: 'USD', quantity: 1, lengthMeters: 1000, pricingDate: new Date('2026-12-24'), requestedDiscountPercentage: over.discount, enteredMarginPercentage: over.margin }, { approvedPricingRules: rules });

describe('Margin and discount entered by Sales', () => {
  it('a cable takes its own value, else the quotation value; zero is a value', () => {
    assert.deepEqual(termsForLine({ marginPercent: 20, discountPercent: 5 }, NO_TERMS), { marginPercent: 20, discountPercent: 5 });
    assert.deepEqual(termsForLine({ marginPercent: 20, discountPercent: 5 }, { marginPercent: 30, discountPercent: 0 }), { marginPercent: 30, discountPercent: 0 });
  });

  it('reads what was sent and refuses what is not a percent or not on the quotation', () => {
    assert.deepEqual(parseSalesPriceTerms({ marginPercent: '20.5', discountPercent: '', lines: [{ lineId: 'b', discountPercent: 3 }] }, LINES), {
      terms: { marginPercent: 20.5, discountPercent: null, lines: [{ lineId: 'b', marginPercent: null, discountPercent: 3 }] },
    });
    const error = (input: unknown) => (parseSalesPriceTerms(input, LINES) as { error?: string }).error;
    assert.equal(error({ marginPercent: 100 }), 'Margin % must be a number from 0 to 99.');
    assert.equal(error({ discountPercent: -1 }), 'Discount % must be a number from 0 to 100.');
    assert.equal(error({ lines: [{ lineId: 'a', marginPercent: 'abc' }] }), 'Margin % of line 1 must be a number from 0 to 99.');
    assert.match(error({ lines: [{ lineId: 'other' }] }) ?? '', /not on this quotation/);
    assert.match(error({ lines: [{ lineId: 'a' }, { lineId: 'a' }] }) ?? '', /given twice/);
    assert.ok(error(null) && error([]) && error('x'));
  });

  it('the boxes show what is saved and read back to the same terms', () => {
    const draft = savedPriceTermsDraft({ salesMarginPercent: '20.0000', salesDiscountPercent: null, lines: [{ id: 'a', salesDiscountPercent: 0 }, { id: 'b' }] });
    assert.deepEqual(draft, { margin: '20', discount: '', lines: { a: { margin: '', discount: '0' }, b: { margin: '', discount: '' } } });
    const read = readPriceTermsDraft(draft, LINES) as { terms: unknown };
    assert.deepEqual(read.terms, { marginPercent: 20, discountPercent: null, lines: [{ lineId: 'a', marginPercent: null, discountPercent: 0 }, { lineId: 'b', marginPercent: null, discountPercent: null }] });
    assert.deepEqual(storedTerms({}), NO_TERMS);
  });
});

describe('The price with the margin and discount Sales entered', () => {
  it('margin is on the price, and the discount comes off that price', () => {
    const r = price({ margin: 20, discount: 10 });
    assert.deepEqual([r.baseSellingPrice, r.discountAmount, r.finalSellingPrice], [1000, 100, 900]);
    assert.equal(r.resolutionReason, 'Margin entered by Sales');
    assert.deepEqual(r.alarms, [], 'no missing-rule alarm: the margin was entered');
  });

  it('nothing entered: the rule decides, as before', () => {
    assert.equal(price({}, [RULE]).finalSellingPrice, 880);
    assert.deepEqual(price({}).alarms, ['FALLBACK_0PCT_MARGIN']);
  });

  it('a discount above the limit (15%, or the rule own) and a price below cost need approval with a reason', () => {
    assert.deepEqual(price({ margin: 20, discount: 15 }).alarms, []);
    assert.deepEqual(price({ margin: 20, discount: 15.01 }).alarms, ['DISCOUNT_ABOVE_LIMIT']);
    assert.deepEqual(price({ margin: 20, discount: 6 }, [RULE]).alarms, ['DISCOUNT_ABOVE_LIMIT']);
    assert.deepEqual(price({ margin: 5, discount: 10 }).alarms, ['PRICE_BELOW_COST']);
    const codes = ['DISCOUNT_ABOVE_LIMIT', 'PRICE_BELOW_COST'];
    assert.ok(codes.every(isPricingAlarmApprovalRequired) && !hasHardBlockAlarm(codes));
    assert.equal(pricingAlarmLabel('PRICE_BELOW_COST'), 'The price is below the cost.');
  });
});
