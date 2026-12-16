import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DRAFT_OFFER_NUMBER_LABEL,
  customerOfferNumberLabel,
  customerOfferReference,
  draftQuotationPlaceholderNumber,
  internalOfferNumberLabel,
  internalOfferReference,
  isDraftQuotationPlaceholder,
  issuedOfferNumber,
  offerFileStem,
  realQuotationNumber,
} from './quotationDraftNumber';
import { offerQuotationNumberText, resolveCommercialOfferDisplayDocument } from './commercialOfferDocument';
import { resolveBannerDocumentIdentity } from './bannerDocumentIdentity';

const placeholder = draftQuotationPlaceholderNumber('cm123inquiry');

describe('VIP draft offer: no quotation number before issue', () => {
  it('the placeholder is unique per inquiry row and recognised', () => {
    assert.equal(placeholder, 'DRAFT-cm123inquiry');
    assert.notEqual(draftQuotationPlaceholderNumber('a'), draftQuotationPlaceholderNumber('b'));
    assert.equal(isDraftQuotationPlaceholder(placeholder), true);
    assert.equal(isDraftQuotationPlaceholder('QUO26-00004'), false);
    assert.throws(() => draftQuotationPlaceholderNumber(''));
  });

  it('a customer reads "Draft" until the offer is issued, then the real number', () => {
    assert.equal(customerOfferNumberLabel({ quotationNumber: placeholder, issuedAt: null }), DRAFT_OFFER_NUMBER_LABEL);
    // A reserved (sent to Sales, not issued) number stays hidden from the customer.
    assert.equal(customerOfferNumberLabel({ quotationNumber: 'QUO26-00004', issuedAt: null }), 'Draft');
    assert.equal(issuedOfferNumber({ quotationNumber: 'QUO26-00004', issuedAt: null }), null);
    assert.equal(customerOfferNumberLabel({ quotationNumber: 'QUO26-00004', issuedAt: '2026-12-16T10:00:00Z' }), 'QUO26-00004');
    assert.equal(customerOfferReference({ quotationNumber: 'QUO26-00004', issuedAt: new Date(), versionNo: 2 }), 'QUO26-00004 · V2');
    assert.equal(customerOfferReference({ quotationNumber: 'QUO26-00004', issuedAt: null, versionNo: 2 }), 'Draft');
  });

  it('internal screens show the reserved number marked as not issued, and never the placeholder', () => {
    assert.equal(internalOfferNumberLabel({ quotationNumber: placeholder }), 'Draft');
    assert.equal(internalOfferNumberLabel({ quotationNumber: 'QUO26-00004' }), 'QUO26-00004 (reserved, not issued)');
    assert.equal(internalOfferNumberLabel({ quotationNumber: 'QUO26-00004', issuedAt: new Date() }), 'QUO26-00004');
    assert.equal(internalOfferReference({ quotationNumber: placeholder, versionNo: 1 }), 'Draft V1');
    assert.equal(internalOfferReference({ quotationNumber: 'QUO26-00004', versionNo: 3 }), 'QUO26-00004 V3 (reserved, not issued)');
    // The customer projection's "Draft" label is not a number either.
    assert.equal(realQuotationNumber({ quotationNumber: 'Draft' }), null);
    assert.equal(realQuotationNumber({ quotationNumber: placeholder }), null);
  });

  it('file names before issue carry no number: DRAFT-<inquiry>', () => {
    assert.equal(offerFileStem({ quotationNumber: placeholder, issuedAt: null }, 'INQ26-00012'), 'DRAFT-INQ26-00012');
    assert.equal(offerFileStem({ quotationNumber: 'QUO26-00004', issuedAt: null }, 'INQ26-00012'), 'DRAFT-INQ26-00012');
    assert.equal(offerFileStem({ quotationNumber: 'QUO26-00004', issuedAt: new Date() }, 'INQ26-00012'), 'QUO26-00004');
    assert.equal(offerFileStem(null, null), 'DRAFT-commercial-offer');
  });

  it('the offer document prints "Draft" as the quotation number while it has none', () => {
    assert.equal(offerQuotationNumberText({ quotationNumber: '', versionNo: 1 }), 'Draft');
    assert.equal(offerQuotationNumberText({ quotationNumber: 'QUO26-00004', versionNo: 2 }), 'QUO26-00004 REV.2');
  });

  it('the live draft offer viewer carries no number before issue', () => {
    const inquiry = { id: 'inq-1', inquiryNumber: 'INQ26-00012', currency: 'USD', lines: [] };
    const draft = resolveCommercialOfferDisplayDocument({
      inquiry,
      quotation: { id: 'q-1', quotationNumber: placeholder, versionNo: 1, issuedAt: null },
    } as never);
    assert.equal(draft.source, 'LIVE_DRAFT');
    assert.equal(draft.document.quotationNumber, '');
    assert.equal(draft.document.draft, true);
    const reserved = resolveCommercialOfferDisplayDocument({
      inquiry,
      quotation: { id: 'q-1', quotationNumber: 'QUO26-00004', versionNo: 1, issuedAt: null },
    } as never);
    assert.equal(reserved.document.quotationNumber, '');
  });

  it('the banner never names a numberless draft quotation', () => {
    const identity = resolveBannerDocumentIdentity({
      inquiryNumber: 'INQ26-00012',
      versionNo: 1,
      lifecycle: 'CANCELED',
      quotations: [{ quotationNumber: placeholder, versionNo: 1, status: 'CANCELLED' }],
    });
    assert.equal(identity.kind, 'INQUIRY');
    const masked = resolveBannerDocumentIdentity({
      inquiryNumber: 'INQ26-00012',
      versionNo: 1,
      lifecycle: 'CANCELED',
      quotations: [{ quotationNumber: 'Draft', versionNo: 1, status: 'CANCELLED' }],
    });
    assert.equal(masked.kind, 'INQUIRY');
  });
});
