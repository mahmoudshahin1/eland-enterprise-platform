/**
 * Owner's wording (27 Dec 2026, "for now"): a Local offer says "Sales Coordinator" and "Standard packing"; export and VIP
 * offers keep "Export Coordinator" and "Seaworthy export packing"; an issued offer keeps what it was issued with.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildIssuedCommercialOfferDocument, hydrateCommercialOfferDocument } from './commercialOfferDocument';
import { commercialOfferTemplateFor } from './commercialOfferTemplate';

const offer = (marketRegion: string | null) =>
  buildIssuedCommercialOfferDocument({
    quotationNumber: 'QUO26-00001',
    versionNo: 1,
    currency: 'USD',
    issuedAt: new Date('2026-12-27T00:00:00Z'),
    customerName: 'Customer',
    template: commercialOfferTemplateFor(marketRegion),
    lines: [],
  });

const wording = (doc: ReturnType<typeof offer>) => ({
  name: doc.from!.name,
  title: doc.from!.title,
  signer: doc.greeting!.signerTitle,
  packing: doc.terms.find((t) => t.code === 'PACKING')!.text,
  shippingLine: /shipping line/.test(doc.terms.find((t) => t.code === 'DELIVERY_PERIOD')!.text),
  weeks: /add 3-4 weeks/.test(doc.terms.find((t) => t.code === 'DELIVERY_PERIOD')!.text),
});

const EXPORT = { name: 'Export Coordination', title: 'Export Coordinator', signer: 'Export Coordinator', packing: 'Seaworthy export packing on wooden drums.', shippingLine: true, weeks: true };
const LOCAL = { name: 'Sales Coordination', title: 'Sales Coordinator', signer: 'Sales Coordinator', packing: 'Standard packing on wooden drums.', shippingLine: false, weeks: true };

describe('commercial offer wording by market region', () => {
  it('uses the local wording on a Local offer only', () => {
    assert.deepEqual(wording(offer('LOCAL')), LOCAL);
    for (const region of ['EXPORT_EUROPE', 'EXPORT_AFRICA', null]) assert.deepEqual(wording(offer(region)), EXPORT);
  });

  it('keeps the wording an offer was issued with', () => {
    assert.deepEqual(wording(hydrateCommercialOfferDocument(offer(null))), EXPORT);
    assert.deepEqual(wording(hydrateCommercialOfferDocument(offer('LOCAL'))), LOCAL);
  });
});
