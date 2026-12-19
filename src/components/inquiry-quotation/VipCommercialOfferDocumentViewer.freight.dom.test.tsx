/**
 * The Eland offer document's freight row: "Included in cable prices" when every group's freight is in the cable
 * prices (freightIncludedInPrices from the screen totals), the amount otherwise. Same rows as before. jsdom.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { VipCommercialOfferDocumentViewer } from './VipCommercialOfferDocumentViewer';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { buildIssuedCommercialOfferDocument } from '../../domain/commercialOfferDocument';

const salesRep: TestUser = { id: 's1', fullName: 'Sam Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };

const inquiry = {
  id: 'inq-1',
  inquiryNumber: 'INQ26-00901',
  customerId: 'c1',
  customerName: 'Eland',
  inquiryDate: '2026-12-01',
  currency: 'USD',
  status: 'QUOTED',
  incoterms: 'CIF',
  commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' },
  commercialOfferShipmentTotal: 0,
  lines: [{ id: 'l-1', lineNumber: 1, materialNumber: 'MAT-01', cableDescription: 'Cable', requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: 1000, commercialLineTotal: 12500 }],
} as unknown as CommercialInquiryDto;

describe('Eland offer document: freight row', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const render = async (props: { freightTotal: number; freightIncludedInPrices?: boolean; quotation?: unknown }) => {
    const dom = installDom(salesRep, () => undefined);
    restore = dom.restore;
    const { quotation = null, ...rest } = props;
    return mount(
      <VipCommercialOfferDocumentViewer inquiry={inquiry} quotation={quotation as never} jwtToken={null} {...rest} />,
      '/'
    );
  };

  /** An offer issued before R6: its snapshot has freight 0 and no freightIncludedInPrices flag. */
  const issuedPreR6 = () => {
    const snapshot = buildIssuedCommercialOfferDocument({
      quotationNumber: 'QT26-00901',
      versionNo: 1,
      currency: 'USD',
      issuedAt: new Date('2026-12-02T10:00:00Z'),
      incoterms: 'CIF',
      productsTotal: 12500,
      shipmentTotal: 0,
      grandTotal: 12500,
      customerName: 'Eland',
      lines: [
        { lineNumber: 1, itemDescription: 'Cable', moqKm: 1, quantityUom: 'KM', cuWeightKgPerKm: null, alWeightKgPerKm: null, unitSellingPrice: 12500, lineTotal: 12500 },
      ],
    });
    assert.equal(snapshot.freightIncludedInPrices, undefined, 'fixture: no stored flag');
    return { id: 'q-1', quotationNumber: 'QT26-00901', versionNo: 1, issuedAt: '2026-12-02T10:00:00Z', currency: 'USD', commercialOfferSnapshot: snapshot };
  };

  it('every group in the cable prices: "Included in cable prices", not USD 0.00', async () => {
    const ui = await render({ freightTotal: 0, freightIncludedInPrices: true });
    assert.equal(ui.byTestId('offer-freight-total').textContent?.trim(), 'Included in cable prices');
    const rows = ui.byTestId('offer-freight-total').closest('tfoot')?.querySelectorAll('tr').length;
    assert.equal(rows, 3, 'products, freight, grand total: layout unchanged');
    await ui.unmount();
  });

  it('otherwise the freight amount, as before', async () => {
    const ui = await render({ freightTotal: 0 });
    assert.equal(ui.byTestId('offer-freight-total').textContent?.trim(), 'USD 0.00');
    await ui.unmount();
    restore?.();
    const charged = await render({ freightTotal: 3300, freightIncludedInPrices: true });
    assert.equal(charged.byTestId('offer-freight-total').textContent?.trim(), 'USD 3,300.00', 'an amount on top stays an amount');
    await charged.unmount();
  });

  it('an issued offer keeps its own stored freight row: the live screen flag does not change it (same as its PDF)', async () => {
    const ui = await render({ freightTotal: 0, freightIncludedInPrices: true, quotation: issuedPreR6() });
    assert.equal(ui.byTestId('offer-freight-total').textContent?.trim(), 'USD 0.00');
    await ui.unmount();
  });

  it('an issued offer whose snapshot stores the flag names freight as inside the cable prices', async () => {
    const q = issuedPreR6();
    const ui = await render({ freightTotal: 0, quotation: { ...q, commercialOfferSnapshot: { ...q.commercialOfferSnapshot, freightIncludedInPrices: true } } });
    assert.equal(ui.byTestId('offer-freight-total').textContent?.trim(), 'Included in cable prices');
    await ui.unmount();
  });
});
