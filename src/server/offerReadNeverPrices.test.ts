/**
 * Opening or downloading the commercial offer only reads it. Pricing happens on Calculate alone,
 * and a header save from the screen never moves a calculated inquiry back to Draft.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keepServerOwnedPortalMetadata, SERVER_OWNED_PORTAL_METADATA_KEYS } from '../domain/inquiryPortalLifecycle';

const read = (rel: string) => readFileSync(join(process.cwd(), 'src', rel), 'utf8');

function pdfRouteHandler(): string {
  const src = read('server/v2InquiryConfigurationRoutes.ts');
  const start = src.indexOf("v2InquiryConfigurationRouter.get('/:id/quotation/pdf'");
  assert.ok(start >= 0, 'the offer PDF route exists');
  const next = src.indexOf('v2InquiryConfigurationRouter.', start + 10);
  return src.slice(start, next > 0 ? next : undefined);
}

describe('the offer is never priced by opening it', () => {
  it('the offer PDF route reads the current offer and never runs Calculate', () => {
    const handler = pdfRouteHandler();
    assert.doesNotMatch(handler, /calculateInquiry|vipCalculateService|recalculate/);
    assert.match(handler, /getV2CurrentQuotation\(/);
    assert.match(handler, /status\(404\)/);
  });

  it('the Download PDF button stays off until there is an offer', () => {
    const viewer = read('components/inquiry-quotation/VipCommercialOfferDocumentViewer.tsx');
    assert.match(viewer, /data-testid="offer-download-pdf"\s+disabled=\{!quotation \|\| /);
    assert.match(viewer, /const downloadCommercialOffer = async \(\) => \{\s+if \(!quotation \|\| /);
    const panel = read('components/inquiry-quotation/CommercialOfferDocumentsPanel.tsx');
    assert.match(panel, /disabled=\{!hasOffer \|\| /);
    const detail = read('components/inquiry-quotation/CommercialInquiryDetail.tsx');
    assert.match(detail, /hasOffer=\{Boolean\(v2Quotation\)\}/);
  });
});

describe('a header save keeps the server-owned lifecycle keys', () => {
  it('stale lifecycle and calculation keys from the screen are replaced by the stored ones', () => {
    const existing = {
      portalLifecycle: 'NOT_SUBMITTED',
      calculatedLineFingerprint: 'fp-1',
      commercialValueState: 'CALCULATED',
      destinationPort: 'Damietta',
    };
    const incoming = {
      portalLifecycle: 'OPEN',
      calculatedLineFingerprint: null,
      commercialValueState: 'RECALCULATION_REQUIRED',
      destinationPort: 'Alexandria',
    };
    assert.deepEqual(keepServerOwnedPortalMetadata(existing, incoming), {
      portalLifecycle: 'NOT_SUBMITTED',
      calculatedLineFingerprint: 'fp-1',
      commercialValueState: 'CALCULATED',
      destinationPort: 'Alexandria',
    });
  });

  it('the screen cannot add a server-owned key that is not stored', () => {
    const out = keepServerOwnedPortalMetadata({}, { submittedToSales: true, acceptedAt: '2026-01-01', note: 'x' });
    assert.deepEqual(out, { note: 'x' });
  });

  it('covers the lifecycle, calculation, acceptance, cancellation, copy, hand-off and revision keys', () => {
    for (const key of ['portalLifecycle', 'calculatedLineFingerprint', 'calculatedSnapshot', 'acceptedAt', 'submittedToSales', 'canceledAt', 'supersededByInquiryId', 'copiedFromInquiryId', 'requestedFulfillmentType', 'productionStatus', 'releasedToProductionAt', 'releasedSalesOrderId', 'releasedAgreementId', 'salesOrderNumber', 'commercialApprovalStatus', 'revisionDeadlineAt', 'revisionOfInquiryId', 'salesHandoffNotifiedVersion', 'displayInquiryNumber']) {
      assert.ok((SERVER_OWNED_PORTAL_METADATA_KEYS as readonly string[]).includes(key), key);
    }
  });
});
