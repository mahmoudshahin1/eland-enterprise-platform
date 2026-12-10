import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildInquiryMetalPricingFromMetadata, buildMetalPricingSnapshot } from './inquiryMetalPricing';
import { affectsCableCost } from './lmeOfficialPriceImport';
import {
  metalHeaderPatchFromPublished,
  resolveInquiryMetalPricingForCosting,
  selectLatestPublishedCableQuotes,
  selectPublishedCableQuotes,
  selectPublishedCableQuotesForDate,
  type CableMetalPriceCandidate,
  type PublishedCableMetalQuote,
} from './cableMetalPriceResolution';

const publishedCopper: PublishedCableMetalQuote = {
  id: 'price-cu-1',
  quoteDate: '2026-09-09',
  cashAsk: 14672,
  threeMonthAsk: 14632,
};
const publishedAluminium: PublishedCableMetalQuote = {
  id: 'price-al-1',
  quoteDate: '2026-09-09',
  cashAsk: 3352,
  threeMonthAsk: 3338,
};

function inquiryWith(meta: Record<string, unknown>) {
  return buildInquiryMetalPricingFromMetadata(meta, 'USD');
}

describe('cable metal price resolution', () => {
  it('uses the inquiry override instead of a published price', () => {
    const inquiry = inquiryWith({
      copperPriceRate: 16000,
      copperPriceSource: 'INQUIRY_OVERRIDE',
      copperMarketPriceId: 'price-cu-old',
      copperMarketQuoteDate: '2026-08-01',
      aluminiumPriceRate: 3000,
      aluminiumPriceSource: 'INQUIRY_OVERRIDE',
    });
    const frozenInquiry = structuredClone(inquiry);
    const resolved = resolveInquiryMetalPricingForCosting(inquiry, {
      copper: { ...publishedCopper, cashAsk: 15000, id: 'price-cu-new' },
      aluminium: publishedAluminium,
    });
    assert.equal(resolved.copper, 'INQUIRY_SNAPSHOT');
    assert.equal(resolved.pricing.copperPrice, 16000);
    assert.equal(resolved.pricing.copperMarketPriceId, 'price-cu-old');
    assert.equal(resolved.aluminium, 'INQUIRY_SNAPSHOT');
    assert.equal(resolved.pricing.aluminiumPrice, 3000);
    assert.deepEqual(inquiry, frozenInquiry);
  });

  it('snapshots a missing header from the published cash ask and keeps an existing rate', () => {
    const empty = metalHeaderPatchFromPublished({}, { copper: publishedCopper, aluminium: publishedAluminium });
    assert.equal(empty.copperPriceRate, 14672);
    assert.equal(empty.aluminiumPriceRate, 3352);
    assert.equal(empty.copperPriceUom, 'MT');
    assert.equal(empty.aluminiumPriceUom, 'MT');
    assert.notEqual(empty.copperPriceRate, publishedCopper.threeMonthAsk);
    const kept = metalHeaderPatchFromPublished(
      { copperPriceRate: 16000, copperMarketPriceId: 'price-cu-old' },
      { copper: publishedCopper, aluminium: publishedAluminium }
    );
    assert.equal('copperPriceRate' in kept, false);
    assert.equal(kept.aluminiumPriceRate, 3352);
    const blocked = metalHeaderPatchFromPublished({}, { copper: null, aluminium: null });
    assert.deepEqual(blocked, {});
  });

  it('uses the published cash ask when the inquiry has no metal snapshot', () => {
    const inquiry = inquiryWith({});
    const resolved = resolveInquiryMetalPricingForCosting(inquiry, {
      copper: publishedCopper,
      aluminium: publishedAluminium,
    });
    assert.equal(resolved.copper, 'PUBLISHED');
    assert.equal(resolved.aluminium, 'PUBLISHED');
    assert.equal(resolved.pricing.copperPrice, 14672);
    assert.equal(resolved.pricing.aluminiumPrice, 3352);
    assert.equal(resolved.pricing.copperMarketPriceId, 'price-cu-1');
    assert.notEqual(resolved.pricing.copperPrice, publishedCopper.threeMonthAsk);
    assert.equal(inquiry.copperPrice, null);
  });

  it('blocks when neither an inquiry snapshot nor a published price exists', () => {
    const resolved = resolveInquiryMetalPricingForCosting(inquiryWith({}), {
      copper: null,
      aluminium: { id: 'blank', quoteDate: '2016-09-30', cashAsk: null, threeMonthAsk: null },
    });
    assert.equal(resolved.copper, 'BLOCKED');
    assert.equal(resolved.aluminium, 'BLOCKED');
    assert.equal(resolved.pricing.copperPrice, null);
    assert.equal(resolved.pricing.aluminiumPrice, null);
    assert.notEqual(resolved.pricing.copperPrice, 0);
  });

  it('does not let a later publish rewrite stored inquiry, costing, pricing, or quotation snapshots', () => {
    const inquiry = inquiryWith({
      copperPriceRate: 14672,
      copperMarketPriceId: 'price-cu-1',
      copperMarketQuoteDate: '2026-09-09',
      aluminiumPriceRate: 3352,
      aluminiumMarketPriceId: 'price-al-1',
      aluminiumMarketQuoteDate: '2026-09-09',
    });
    const first = resolveInquiryMetalPricingForCosting(inquiry, {
      copper: publishedCopper,
      aluminium: publishedAluminium,
    });
    const costingRun = { marketMetalSnapshot: buildMetalPricingSnapshot(first.pricing) };
    const pricingSnapshot = { copperPrice: first.pricing.copperPrice, aluminiumPrice: first.pricing.aluminiumPrice };
    const quotation = { metal: structuredClone(costingRun.marketMetalSnapshot) };
    const inquirySnapshot = structuredClone(inquiry);

    resolveInquiryMetalPricingForCosting(inquiry, {
      copper: { id: 'price-cu-2', quoteDate: '2026-09-10', cashAsk: 15000, threeMonthAsk: 14900 },
      aluminium: { id: 'price-al-2', quoteDate: '2026-09-10', cashAsk: 3400, threeMonthAsk: 3380 },
    });

    assert.equal(inquirySnapshot.copperPrice, 14672);
    assert.equal(costingRun.marketMetalSnapshot.copperPrice, 14672);
    assert.equal(costingRun.marketMetalSnapshot.copperMarketPriceId, 'price-cu-1');
    assert.equal(pricingSnapshot.copperPrice, 14672);
    assert.equal(quotation.metal.aluminiumPrice, 3352);
    assert.deepEqual(inquiry, inquirySnapshot);
  });

  it('ignores other metals, unapproved rows, and a system-default stand-in', () => {
    const rows: CableMetalPriceCandidate[] = [
      { id: 'ni', code: 'NICKEL', costingUsage: 'NONE', status: 'PUBLISHED', isCurrent: true, quoteDate: '2026-09-09', cashAsk: 16675, threeMonthAsk: 16830 },
      { id: 'zn', code: 'ZINC', costingUsage: 'NONE', status: 'PUBLISHED', isCurrent: true, quoteDate: '2026-09-09', cashAsk: 4186, threeMonthAsk: 4036 },
      { id: 'draft-cu', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'IN_REVIEW', isCurrent: false, quoteDate: '2026-09-09', cashAsk: 1, threeMonthAsk: 1 },
      { id: 'old-cu', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: false, quoteDate: '2026-01-01', cashAsk: 9000, threeMonthAsk: 9000 },
      { id: 'cu', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: true, quoteDate: '2026-09-09', cashAsk: 14672, threeMonthAsk: 14632 },
    ];
    const selected = selectPublishedCableQuotes(rows);
    assert.equal(selected.copper?.id, 'cu');
    assert.equal(selected.aluminium, null);
    assert.equal(affectsCableCost('NONE'), false);
    const resolved = resolveInquiryMetalPricingForCosting(inquiryWith({}), selected);
    assert.equal(resolved.pricing.copperPrice, 14672);
    assert.equal(resolved.aluminium, 'BLOCKED');
    assert.notEqual(resolved.pricing.copperPrice, 9000);
    assert.notEqual(resolved.pricing.copperPrice, 16675);
  });

  it('uses the published cash ask for the requested date and does not substitute another date', () => {
    const rows: CableMetalPriceCandidate[] = [
      { id: 'cu-current', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: true, quoteDate: '2026-09-10', cashAsk: 15000, threeMonthAsk: 14900 },
      { id: 'cu-day', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: false, quoteDate: '2026-09-09', cashAsk: 14672, threeMonthAsk: 14632 },
      { id: 'al-day', code: 'ALUMINIUM', costingUsage: 'CABLE_ALUMINIUM', status: 'PUBLISHED', isCurrent: false, quoteDate: '2026-09-09', cashAsk: 3352, threeMonthAsk: 3338 },
      { id: 'cu-draft', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'IN_REVIEW', isCurrent: false, quoteDate: '2026-09-09', cashAsk: 1, threeMonthAsk: 1 },
    ];
    const matched = selectPublishedCableQuotesForDate(rows, '2026-09-09');
    assert.equal(matched.copper?.id, 'cu-day');
    assert.equal(matched.copper?.cashAsk, 14672);
    assert.notEqual(matched.copper?.cashAsk, 14632);
    assert.equal(matched.aluminium?.id, 'al-day');
    const missing = selectPublishedCableQuotesForDate(rows, '2026-01-01');
    assert.equal(missing.copper, null);
    assert.equal(missing.aluminium, null);
    const oneMetal = metalHeaderPatchFromPublished(
      { aluminiumPriceRate: 3000 },
      selectPublishedCableQuotesForDate(rows, '2026-09-09')
    );
    assert.equal(oneMetal.copperPriceRate, 14672);
    assert.equal('aluminiumPriceRate' in oneMetal, false);
    const manual = metalHeaderPatchFromPublished(
      { copperPriceRate: 11111, aluminiumPriceRate: 2222 },
      matched
    );
    assert.equal('copperPriceRate' in manual, false);
    assert.equal('aluminiumPriceRate' in manual, false);
  });

  it('Sunday demo: metalPriceDate 2026-11-28 falls back to published 2026-11-27 (never a future quote)', () => {
    const rows: CableMetalPriceCandidate[] = [
      { id: 'cu-27', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: true, quoteDate: '2026-11-27', cashAsk: 12311.5, threeMonthAsk: 12200 },
      { id: 'al-27', code: 'ALUMINIUM', costingUsage: 'CABLE_ALUMINIUM', status: 'PUBLISHED', isCurrent: true, quoteDate: '2026-11-27', cashAsk: 2983, threeMonthAsk: 2970 },
      { id: 'cu-future', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: false, quoteDate: '2026-11-30', cashAsk: 99999, threeMonthAsk: 99999 },
    ];
    const exactMissing = selectPublishedCableQuotesForDate(rows, '2026-11-28');
    assert.equal(exactMissing.copper, null);
    const fallback = selectLatestPublishedCableQuotes(rows, '2026-11-28');
    assert.equal(fallback.copper?.quoteDate, '2026-11-27');
    assert.equal(fallback.copper?.cashAsk, 12311.5);
    assert.notEqual(fallback.copper?.id, 'cu-future');
    assert.equal(fallback.aluminium?.quoteDate, '2026-11-27');
    const none = selectLatestPublishedCableQuotes([], '2026-11-28');
    assert.equal(none.copper, null);
    const patch = metalHeaderPatchFromPublished({}, fallback);
    assert.equal(patch.copperPriceSource, 'SYSTEM_DEFAULT');
    assert.equal(patch.copperMarketQuoteDate, '2026-11-27');
  });

  it('uses the exact date, otherwise the newest published cash ask on or before it', () => {
    const rows: CableMetalPriceCandidate[] = [
      { id: 'cu-future', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: true, quoteDate: '2026-11-10', cashAsk: 16000, threeMonthAsk: 15900 },
      { id: 'cu-exact', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: false, quoteDate: '2026-11-08', cashAsk: 14672, threeMonthAsk: 14632 },
      { id: 'cu-older', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: false, quoteDate: '2026-11-01', cashAsk: 14000, threeMonthAsk: 13900 },
      { id: 'al-older', code: 'ALUMINIUM', costingUsage: 'CABLE_ALUMINIUM', status: 'PUBLISHED', isCurrent: false, quoteDate: '2026-11-05', cashAsk: 3352, threeMonthAsk: 3338 },
      { id: 'al-draft', code: 'ALUMINIUM', costingUsage: 'CABLE_ALUMINIUM', status: 'IN_REVIEW', isCurrent: false, quoteDate: '2026-11-08', cashAsk: 1, threeMonthAsk: 1 },
      { id: 'cu-zero', code: 'COPPER', costingUsage: 'CABLE_COPPER', status: 'PUBLISHED', isCurrent: false, quoteDate: '2026-11-08', cashAsk: 0, threeMonthAsk: 1 },
    ];
    const exact = selectLatestPublishedCableQuotes(rows, '2026-11-08');
    assert.equal(exact.copper?.id, 'cu-exact');
    assert.equal(exact.copper?.cashAsk, 14672);
    assert.notEqual(exact.copper?.cashAsk, 14632);
    assert.equal(exact.aluminium?.id, 'al-older');
    assert.equal(exact.aluminium?.quoteDate, '2026-11-05');
    const olderOnly = selectLatestPublishedCableQuotes(
      rows.filter((row) => row.id !== 'cu-exact' && row.id !== 'cu-zero'),
      '2026-11-08'
    );
    assert.equal(olderOnly.copper?.id, 'cu-older');
    assert.notEqual(olderOnly.copper?.id, 'cu-future');
    const none = selectLatestPublishedCableQuotes([], '2026-11-08');
    assert.equal(none.copper, null);
    assert.equal(none.aluminium, null);
    const manual = metalHeaderPatchFromPublished(
      { copperPriceRate: 11111, aluminiumPriceRate: 2222 },
      exact
    );
    assert.equal('copperPriceRate' in manual, false);
    assert.equal('aluminiumPriceRate' in manual, false);
    const copperOnly = metalHeaderPatchFromPublished({}, exact, { copper: true, aluminium: false });
    assert.equal(copperOnly.copperPriceRate, 14672);
    assert.equal('aluminiumPriceRate' in copperOnly, false);
  });
});
