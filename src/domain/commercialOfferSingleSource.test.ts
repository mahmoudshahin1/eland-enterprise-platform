import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  buildIssuedCommercialOfferDocument,
  NOT_SET,
  offerValidityLabel,
  resolveAuthoritativeOfferTotals,
  resolveCommercialOfferDisplayDocument,
  resolveOfferIncotermAndDestination,
} from './commercialOfferDocument';

describe('TO-3 & TO-4 single commercial offer source and print removal', () => {
  it('resolves draft offer from live inquiry + quotation without invented placeholders or pro-rata distribution', () => {
    const draft = resolveCommercialOfferDisplayDocument({
      inquiry: {
        id: 'inq-1',
        inquiryNumber: 'INQ26-00900',
        inquiryDate: '2026-12-01T00:00:00.000Z',
        customerName: 'North Sea Grid Ltd',
        contactPerson: '',
        customerReference: null,
        currency: 'EUR',
        incoterms: 'CIF',
        paymentTerms: '30 days',
        deliveryTerms: 'CIF Hamburg',
        salesAgent: 'Dalia Fouad',
        commercialMetadata: {
          deliveryDestination: 'Hamburg Port',
          copperPriceRate: 9850,
          aluminiumPriceRate: null,
        },
        lines: [
          {
            id: 'l-1',
            lineNumber: 1,
            materialNumber: 'MAT-01',
            cableDescription: 'Cu / XLPE / PVC 0.6/1 kV 4X95 mm2 IEC 60502-1',
            requestedQuantity: 2,
            requestedLengthMeters: 2000,
            cuttingLengthMeters: 1000,
            commercialLineTotal: 45000,
          },
          {
            id: 'l-2',
            lineNumber: 2,
            materialNumber: 'MAT-02',
            cableDescription: 'Custom Unpriced Cable 3X150',
            requestedQuantity: 1,
            requestedLengthMeters: 1000,
            cuttingLengthMeters: 1000,
            commercialLineTotal: null,
          },
        ],
      },
      quotation: {
        id: 'q-1',
        quotationNumber: 'QUO-26-00900',
        versionNo: 1,
        createdAt: '2026-12-05T10:00:00.000Z',
        issuedAt: null,
        validUntil: null,
        incoterms: 'CIF',
        shipTo: 'Hamburg Port',
        lines: [
          { id: 'ql-1', inquiryLineId: 'l-1', lineNumber: 1, sellingPrice: 45000 },
          { id: 'ql-2', inquiryLineId: 'l-2', lineNumber: 2, sellingPrice: null },
        ],
      },
      freightTotal: 2500,
    });

    assert.equal(draft.source, 'LIVE_DRAFT');
    assert.equal(draft.document.draft, true);
    assert.equal(draft.document.generatedAt, '2026-12-05T10:00:00.000Z');
    assert.equal(draft.document.validityLabel, NOT_SET);
    assert.equal(draft.document.customer.customerName, 'North Sea Grid Ltd');
    assert.equal(draft.document.customer.country, null);
    assert.equal(draft.document.customer.contactPerson, null);
    assert.equal(draft.document.customer.customerReference, 'INQ26-00900');
    assert.equal(draft.document.destination, 'Hamburg Port');
    assert.equal(draft.document.incoterms, 'CIF');
    assert.equal(draft.document.lines[0].lineTotal, 45000);
    // Line 2 has no price: never pro-rated, excluded from sum.
    assert.equal(draft.document.lines[1].lineTotal, null);
    assert.deepEqual(draft.unpricedLineNumbers, [2]);
    assert.equal(draft.document.productsTotal, 45000);
    assert.equal(draft.document.shipmentTotal, 2500);
    assert.equal(draft.document.grandTotal, 47500);
  });

  it('freezes issued quotation on commercialOfferSnapshot so subsequent inquiry edits do not move it', () => {
    const frozenSnapshot = buildIssuedCommercialOfferDocument({
      quotationNumber: 'QUO-26-00901',
      versionNo: 1,
      currency: 'USD',
      issuedAt: new Date('2026-12-06T09:00:00.000Z'),
      validUntil: new Date('2026-12-08T09:00:00.000Z'),
      incoterms: 'FOB',
      destination: 'Alexandria',
      productsTotal: 80000,
      shipmentTotal: 0,
      grandTotal: 80000,
      customerName: 'Original Customer Name',
      customerReference: 'ORIG-REF',
      lines: [
        {
          lineNumber: 1,
          itemDescription: 'Cu Cable',
          moqKm: 2,
          quantityUom: 'KM',
          cuWeightKgPerKm: 100,
          alWeightKgPerKm: null,
          unitSellingPrice: 40000,
          lineTotal: 80000,
        },
      ],
    });

    const resolved = resolveCommercialOfferDisplayDocument({
      inquiry: {
        id: 'inq-2',
        customerName: 'Edited Unsaved Customer',
        customerReference: 'EDITED-REF',
        incoterms: 'DDP',
        commercialMetadata: { deliveryDestination: 'Changed Port' },
        lines: [],
      },
      quotation: {
        id: 'q-2',
        quotationNumber: 'QUO-26-00901',
        versionNo: 1,
        issuedAt: '2026-12-06T09:00:00.000Z',
        commercialOfferSnapshot: frozenSnapshot,
      },
    });

    assert.equal(resolved.source, 'ISSUED_SNAPSHOT');
    assert.equal(resolved.document.draft, false);
    assert.equal(resolved.document.customer.customerName, 'Original Customer Name');
    assert.equal(resolved.document.customer.customerReference, 'ORIG-REF');
    assert.equal(resolved.document.destination, 'Alexandria');
    assert.equal(resolved.document.incoterms, 'FOB');
    assert.equal(resolved.document.validityLabel, '48 Hours');
  });

  it('uses one shared precedence rule for quotation shipTo/incoterms without inventing defaults', () => {
    const resolved = resolveOfferIncotermAndDestination({
      quotationIncoterms: 'FOB',
      inquiryIncoterms: 'DAP',
      quotationShipTo: 'Alexandria',
      metaDestination: 'Other Port',
    });
    assert.deepEqual(resolved, { incoterms: 'FOB', destination: 'Alexandria' });

    const missing = resolveOfferIncotermAndDestination({});
    assert.deepEqual(missing, { incoterms: null, destination: null });
    assert.equal(offerValidityLabel(new Date('2026-12-01T00:00:00Z'), null), NOT_SET);
  });

  it('removes Print and invented placeholder strings from TO-3/TO-4 surfaces while keeping TDS Print', () => {
    const viewerSrc = readFileSync('src/components/inquiry-quotation/VipCommercialOfferDocumentViewer.tsx', 'utf8');
    const docsPanelSrc = readFileSync('src/components/inquiry-quotation/CommercialOfferDocumentsPanel.tsx', 'utf8');
    const v2SectionSrc = readFileSync('src/components/cable-configurator/v2/components/QuotationSectionV2.tsx', 'utf8');
    const customerQuotationSrc = readFileSync('src/components/customer/CustomerQuotationView.tsx', 'utf8');
    const tdsSrc = readFileSync('src/components/tds/TdsViewer.tsx', 'utf8');

    for (const s of [viewerSrc, docsPanelSrc, v2SectionSrc, customerQuotationSrc]) {
      assert.equal(/window\.print\s*\(/.test(s), false);
      assert.equal(/Print Commercial Offer|Print Final Commercial Offer|Print draft/.test(s), false);
    }

    for (const banned of ['121212.23', 'Doncaster', 'United Kingdom', '155754', 'Mohamed Ahmed', 'David Smith', 'ELAND Cables', 'EWD2600-T26S', '10009536']) {
      assert.equal(viewerSrc.includes(banned), false, `Viewer still contains invented fallback: ${banned}`);
    }

    assert.match(docsPanelSrc, /downloadError/);
    assert.match(customerQuotationSrc, /downloadError/);
    // TO-4 exception: TDS viewer keeps its own Print control untouched.
    assert.match(tdsSrc, /Print/);
  });

  it('F-006 authoritative totals guard: blocks quotation-level only, partial lines, mismatch, zero, and preserves Mixed V1 & existing snapshots', () => {
    // (a) Quotation-level price only (no per-line prices) -> BLOCK
    const quoteOnly = resolveAuthoritativeOfferTotals({
      quotationSellingPrice: 50000,
      lines: [
        { lineNumber: 1, lineTotal: null },
        { lineNumber: 2, lineTotal: 0 },
      ],
    });
    assert.equal(quoteOnly.validForIssue, false);
    assert.deepEqual(quoteOnly.unpricedLineNumbers, [1, 2]);
    assert.match(quoteOnly.blockingMessage || '', /1, 2/);

    // (b) Partly priced lines -> BLOCK naming missing line(s)
    const partial = resolveAuthoritativeOfferTotals({
      quotationSellingPrice: 45000,
      lines: [
        { lineNumber: 1, lineTotal: 45000 },
        { lineNumber: 2, lineTotal: null },
      ],
    });
    assert.equal(partial.validForIssue, false);
    assert.deepEqual(partial.unpricedLineNumbers, [2]);
    assert.match(partial.blockingMessage || '', /2/);

    // (c) All included lines priced AND sum equals sellingPrice -> PASS with exact sellingPrice
    const matched = resolveAuthoritativeOfferTotals({
      quotationSellingPrice: 60000,
      lines: [
        { lineNumber: 1, lineTotal: 25000 },
        { lineNumber: 2, lineTotal: 35000 },
      ],
    });
    assert.equal(matched.validForIssue, true);
    assert.equal(matched.blockingMessage, null);
    assert.equal(matched.productsTotal, 60000);

    // (d) All lines priced BUT sum differs from quotation.sellingPrice by > 0.01 -> BLOCK
    const mismatch = resolveAuthoritativeOfferTotals({
      quotationSellingPrice: 58000,
      lines: [
        { lineNumber: 1, lineTotal: 25000 },
        { lineNumber: 2, lineTotal: 35000 },
      ],
    });
    assert.equal(mismatch.validForIssue, false);
    assert.match(mismatch.blockingMessage || '', /58000\.00/);
    assert.match(mismatch.blockingMessage || '', /60000\.00/);

    // Mixed Inquiry V1: custom line awaiting Technical Office is excluded from quotation.lines,
    // so quotation.lines has only priced catalog line(s) matching sellingPrice -> PASS
    const mixedV1 = resolveAuthoritativeOfferTotals({
      quotationSellingPrice: 42000,
      lines: [{ lineNumber: 1, lineTotal: 42000 }],
    });
    assert.equal(mixedV1.validForIssue, true);
    assert.equal(mixedV1.productsTotal, 42000);

    // Zero total -> BLOCK
    const zero = resolveAuthoritativeOfferTotals({
      quotationSellingPrice: 0,
      lines: [{ lineNumber: 1, lineTotal: 0 }],
    });
    assert.equal(zero.validForIssue, false);

    // Existing already-issued commercialOfferSnapshot renders byte-identically (unmodified legacy snapshot)
    const legacySnapshot = buildIssuedCommercialOfferDocument({
      quotationNumber: 'QUO-LEGACY-1',
      versionNo: 1,
      currency: 'USD',
      issuedAt: new Date('2026-11-15T10:00:00.000Z'),
      productsTotal: 99999.5,
      shipmentTotal: 0,
      grandTotal: 99999.5,
      customerName: 'Legacy Frozen Corp',
      lines: [{ lineNumber: 1, itemDescription: 'Legacy Cable', moqKm: 1, quantityUom: 'KM', cuWeightKgPerKm: 100, alWeightKgPerKm: null, unitSellingPrice: 99999.5, lineTotal: 99999.5 }],
    });
    const beforeBytes = JSON.stringify(legacySnapshot);
    const frozenOut = resolveCommercialOfferDisplayDocument({
      inquiry: { id: 'inq-legacy', customerName: 'Modified Draft Name', lines: [] },
      quotation: {
        id: 'q-legacy',
        quotationNumber: 'QUO-LEGACY-1',
        versionNo: 1,
        issuedAt: '2026-11-15T10:00:00.000Z',
        commercialOfferSnapshot: JSON.parse(beforeBytes),
      },
    });
    assert.equal(frozenOut.source, 'ISSUED_SNAPSHOT');
    assert.equal(frozenOut.document.productsTotal, 99999.5);
    assert.equal(frozenOut.document.customer.customerName, 'Legacy Frozen Corp');

    // Server repo must use resolveAuthoritativeOfferTotals in both issueV2Quotation & buildIssuedOfferForQuotation
    const repoSrc = readFileSync('src/server/v2QuotationRepository.ts', 'utf8');
    const calls = repoSrc.match(/resolveAuthoritativeOfferTotals\s*\(/g) || [];
    assert.ok(calls.length >= 2, 'Expected resolveAuthoritativeOfferTotals in both issue guard and offer builder');
  });

  it('F-007 document date: never falls back to epoch 1970 (new Date(0)) when quotation/inquiry dates are missing', () => {
    const draft = resolveCommercialOfferDisplayDocument({
      inquiry: {
        id: 'inq-nodate',
        inquiryDate: null,
        customerName: 'No Date Customer',
        lines: [],
      },
      quotation: {
        id: 'q-nodate',
        quotationNumber: 'QUO-NODATE',
        versionNo: 1,
        createdAt: null,
        issuedAt: null,
        lines: [],
      },
    });
    const year = new Date(draft.document.generatedAt).getUTCFullYear();
    assert.ok(year >= 2026, `Expected current draft year >= 2026, got ${year} (${draft.document.generatedAt})`);
    assert.equal(readFileSync('src/domain/commercialOfferDocument.ts', 'utf8').includes('new Date(0)'), false);
    assert.equal(readFileSync('src/server/v2QuotationRepository.ts', 'utf8').includes('new Date(0)'), false);
  });
});
