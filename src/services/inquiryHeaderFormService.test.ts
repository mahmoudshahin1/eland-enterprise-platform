import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALUMINIUM_PRICE_REQUIRED,
  CALCULATION_REQUIRED,
  COPPER_PRICE_REQUIRED,
  DESTINATION_REQUIRED,
  INCOTERMS_REQUIRED,
  LINES_REQUIRED,
  applyInquiryCurrencyChange,
  applyPublishedMetalQuotesToForm,
  metalRateEditPatch,
  applySelectedDeliveryCombination,
  inquiryFinancialTotalReady,
  internationalMetalPriceNotice,
  metalPriceFieldNote,
  buildHeaderFormFromInquiry,
  buildUpdatePayloadFromForm,
  canShowInquiryCalculate,
  canShowInquirySubmit,
  collectInquirySubmitHeaderCodes,
  collectInquirySubmitMissingItems,
  formatInquirySubmitHeaderMessage,
} from './inquiryHeaderFormService';
import { CommercialInquiryDto } from './commercialInquiryApiService';
import { INQUIRY_HEADER_FIELDS } from './inquiryFieldManifest';
import { buildCostingRequestFromInquiryLine } from './costingRequestService';

function inquiry(partial: Partial<CommercialInquiryDto> = {}): CommercialInquiryDto {
  return {
    id: 'inq-1',
    inquiryNumber: 'INQ-1',
    customerId: 'cust-1',
    customerName: 'ELAND Cables',
    inquiryDate: '2026-08-22',
    currency: 'USD',
    status: 'DRAFT',
    incoterms: 'FOB',
    lines: [],
    ...partial,
  };
}

describe('inquiry header form — incoterms, destination, metal rates', () => {
  it('marks Copper Price, Aluminium Price, Incoterms, and Destination on the header manifest', () => {
    const copper = INQUIRY_HEADER_FIELDS.find((f) => f.id === 'copperPriceRate');
    const aluminium = INQUIRY_HEADER_FIELDS.find((f) => f.id === 'aluminiumPriceRate');
    const incoterms = INQUIRY_HEADER_FIELDS.find((f) => f.id === 'incoterms');
    const destination = INQUIRY_HEADER_FIELDS.find((f) => f.id === 'deliveryDestination');
    assert.equal(copper?.label, 'Copper Price');
    assert.equal(copper?.required, true);
    assert.equal(aluminium?.label, 'Aluminium Price');
    assert.equal(aluminium?.required, true);
    assert.equal(incoterms?.label, 'Incoterm');
    assert.equal(incoterms?.defaultVisible, true);
    assert.equal(destination?.label, 'Destination');
    assert.equal(destination?.defaultVisible, true);
  });

  it('buildUpdatePayloadFromForm persists dest, incoterm, and metal rates without inventing charges', () => {
    const form = buildHeaderFormFromInquiry(
      inquiry({
        incoterms: 'CIF',
        commercialMetadata: {
          copperPriceRate: 9500,
          aluminiumPriceRate: 2400,
          deliveryDestination: 'Alexandria',
        },
      })
    );
    form.incoterms = 'DAP';
    form.deliveryDestination = 'UK';
    form.copperPriceRate = '9100.5';
    form.aluminiumPriceRate = '2500';

    const payload = buildUpdatePayloadFromForm(form);
    assert.equal(payload.incoterms, 'DAP');
    assert.equal(payload.commercialMetadata?.incoterms, 'DAP');
    assert.equal(payload.commercialMetadata?.deliveryDestination, 'UK');
    assert.equal(payload.commercialMetadata?.destinationPortCode, null);
    assert.equal(payload.commercialMetadata?.copperPriceRate, 9100.5);
    assert.equal(payload.commercialMetadata?.aluminiumPriceRate, 2500);
    assert.equal(payload.commercialMetadata?.incotermChargeStatus, undefined);
  });

  it('round-trips customer presentation metadata without inventing metal rates', () => {
    const form = buildHeaderFormFromInquiry(
      inquiry({
        commercialMetadata: {
          endUser: 'Alexandria Port Authority',
          priceBasis: 'LME',
          requiredQuotationDate: '2026-10-15',
        },
      })
    );
    assert.equal(form.endUser, 'Alexandria Port Authority');
    assert.equal(form.priceBasis, 'LME');
    form.inquiryKind = 'PRICE';
    form.deliveryAddress = 'Alexandria Port Authority';
    const payload = buildUpdatePayloadFromForm(form);
    assert.equal(payload.commercialMetadata?.endUser, 'Alexandria Port Authority');
    assert.equal(payload.commercialMetadata?.priceBasis, 'LME');
    assert.equal(payload.commercialMetadata?.inquiryKind, 'PRICE');
    assert.equal(payload.commercialMetadata?.deliveryAddress, 'Alexandria Port Authority');
  });

  it('does not promote free-text Alexandria into a DestinationPort code', () => {
    const form = buildHeaderFormFromInquiry(
      inquiry({
        incoterms: 'FOB',
        commercialMetadata: { deliveryDestination: 'Alexandria' },
      })
    );
    const payload = buildUpdatePayloadFromForm(form);
    assert.equal(payload.commercialMetadata?.deliveryDestination, 'Alexandria');
    assert.equal(payload.commercialMetadata?.destinationPortCode, null);
  });

  it('A: selected NETHERLANDS / CIF / ROTTERDAM persists destinationPortCode, destination, and incoterms', () => {
    const form = buildHeaderFormFromInquiry(
      inquiry({
        incoterms: 'CIF',
        deliveryTerms: 'CIF Alexandria',
        commercialMetadata: { deliveryDestination: 'Alexandria' },
      })
    );
    assert.equal(form.destinationPortCode, '');
    const next = {
      ...form,
      ...applySelectedDeliveryCombination({
        countryLabel: 'NETHERLANDS',
        incotermCode: 'CIF',
        destinationPortCode: 'ROTTERDAM',
        destinationPortName: 'ROTTERDAM',
      }),
    };
    const payload = buildUpdatePayloadFromForm(next);
    assert.equal(payload.commercialMetadata?.destinationPortCode, 'ROTTERDAM');
    assert.equal(payload.commercialMetadata?.deliveryDestination, 'NETHERLANDS / CIF / ROTTERDAM');
    assert.equal(payload.incoterms, 'CIF');
    assert.equal(payload.deliveryTerms, 'CIF Alexandria');
  });

  it('I: does not auto-select a default or first delivery combination', () => {
    const form = buildHeaderFormFromInquiry(
      inquiry({
        incoterms: 'CIF',
        commercialMetadata: { deliveryDestination: 'Alexandria' },
      })
    );
    assert.equal(form.destinationPortCode, '');
    assert.equal(form.deliveryDestination, 'Alexandria');
    const cleared = applySelectedDeliveryCombination(null);
    assert.equal(cleared.destinationPortCode, '');
    assert.equal(cleared.deliveryDestination, '');
    assert.equal(cleared.incoterms, undefined);
  });

  it('does not invent FOB when the inquiry Incoterm is empty', () => {
    const form = buildHeaderFormFromInquiry(inquiry({ incoterms: '' }));
    assert.equal(form.incoterms, '');
  });

  it('defaults an empty required quotation date to today', () => {
    const now = new Date();
    const expected = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const form = buildHeaderFormFromInquiry(inquiry({ commercialMetadata: {} }));
    assert.equal(form.requiredQuotationDate, expected);
    assert.equal(form.metalPriceDate, expected);
    assert.equal(form.priceBasis, 'LME');
    const kept = buildHeaderFormFromInquiry(
      inquiry({ commercialMetadata: { requiredQuotationDate: '2026-10-15' } })
    );
    assert.equal(kept.requiredQuotationDate, '2026-10-15');
  });

  it('submit header codes block missing or non-positive metal rates', () => {
    assert.deepEqual(collectInquirySubmitHeaderCodes({}), [
      COPPER_PRICE_REQUIRED,
      ALUMINIUM_PRICE_REQUIRED,
    ]);
    assert.deepEqual(collectInquirySubmitHeaderCodes({ copperPriceRate: 0, aluminiumPriceRate: -1 }), [
      COPPER_PRICE_REQUIRED,
      ALUMINIUM_PRICE_REQUIRED,
    ]);
    assert.deepEqual(collectInquirySubmitHeaderCodes({ copperPriceRate: 9500 }), [ALUMINIUM_PRICE_REQUIRED]);
    assert.deepEqual(collectInquirySubmitHeaderCodes({ copperPriceRate: 9500, aluminiumPriceRate: 2400 }), []);
    assert.match(
      formatInquirySubmitHeaderMessage([COPPER_PRICE_REQUIRED, ALUMINIUM_PRICE_REQUIRED]),
      /COPPER_PRICE_REQUIRED/
    );
  });

  it('keeps Submit visible for DRAFT even when metal rates and lines are missing', () => {
    assert.equal(canShowInquirySubmit('DRAFT'), true);
    assert.equal(canShowInquirySubmit('SUBMITTED'), false);
    assert.equal(canShowInquiryCalculate('DRAFT', 2), true);
    assert.equal(canShowInquiryCalculate('UNDER_REVIEW', 1), true);
    assert.equal(canShowInquiryCalculate('DRAFT', 0), false);
    assert.equal(canShowInquiryCalculate('SUBMITTED', 3), false);
  });

  it('lists missing submit parts without inventing values or treating logistics as a gate', () => {
    const missing = collectInquirySubmitMissingItems({
      copperPriceRate: '',
      aluminiumPriceRate: 0,
      deliveryDestination: '  ',
      incoterms: '',
      lineCount: 0,
      mappedLinesNeedingCalc: [{ lineNumber: 2 }],
    });
    assert.deepEqual(
      missing.map((item) => item.code),
      [
        COPPER_PRICE_REQUIRED,
        ALUMINIUM_PRICE_REQUIRED,
        DESTINATION_REQUIRED,
        INCOTERMS_REQUIRED,
        LINES_REQUIRED,
        CALCULATION_REQUIRED,
      ]
    );
    assert.equal(
      collectInquirySubmitMissingItems({
        copperPriceRate: 9500,
        aluminiumPriceRate: 2400,
        deliveryDestination: 'Alexandria',
        incoterms: 'FOB',
        lineCount: 1,
        mappedLinesNeedingCalc: [],
      }).length,
      0
    );
    assert.equal(
      collectInquirySubmitMissingItems({
        copperPriceRate: 9500,
        aluminiumPriceRate: 2400,
        deliveryDestination: 'UK',
        incoterms: 'DAP',
        lineCount: 1,
      }).some((item) => item.code.includes('LOGISTICS')),
      false
    );
  });

  it('costing request payload includes header dest and incoterm', () => {
    const request = buildCostingRequestFromInquiryLine(
      { materialNumber: 'CABLE-1', requestedQuantity: 1, requestedLengthMeters: 100 },
      {
        currency: 'USD',
        incoterms: 'CIF',
        commercialMetadata: {
          deliveryDestination: 'Rotterdam',
          copperPriceRate: 9500,
          aluminiumPriceRate: 2400,
        },
      }
    );
    assert.ok(!('error' in request));
    assert.equal(request.commercialMetadata?.incoterms, 'CIF');
    assert.equal(request.commercialMetadata?.deliveryDestination, 'Rotterdam');
    assert.equal(request.layerInputs?.COPPER_PRICE_RATE, '9500');
    assert.equal(request.layerInputs?.ALUMINIUM_PRICE_RATE, '2400');
  });

  it('clears metal prices when inquiry currency changes', () => {
    const form = buildHeaderFormFromInquiry(
      inquiry({
        currency: 'USD',
        commercialMetadata: { copperPriceRate: 9500, aluminiumPriceRate: 2400, copperPriceUom: 'MT' },
      })
    );
    const patch = applyInquiryCurrencyChange(form, 'EUR');
    assert.equal(patch.currency, 'EUR');
    assert.equal(patch.copperPriceRate, '');
    assert.equal(patch.aluminiumPriceRate, '');
    assert.equal(patch.rawMaterialCurrency, 'EUR');
    assert.equal(patch.copperPriceUom, 'USD/MT');
    assert.equal(patch.copperMarketPriceId, '');
    assert.equal(patch.aluminiumMarketPriceId, '');
  });

  it('fills only an empty metal rate from the published cash ask for that date', () => {
    const form = buildHeaderFormFromInquiry(inquiry({ currency: 'USD', commercialMetadata: { copperPriceRate: 11111 } }));
    const patch = applyPublishedMetalQuotesToForm(form, {
      copper: { id: 'cu-1', quoteDate: '2026-09-09', cashAsk: 14672, threeMonthAsk: 14632 },
      aluminium: { id: 'al-1', quoteDate: '2026-09-09', cashAsk: 3352, threeMonthAsk: 3338 },
    });
    assert.equal(patch.copperPriceRate, undefined);
    assert.equal(patch.aluminiumPriceRate, '3352');
    assert.equal(patch.aluminiumPriceUom, 'USD/MT');
    assert.equal(patch.aluminiumPriceSource, 'SYSTEM_DEFAULT');
    assert.equal(patch.aluminiumMarketPriceId, 'al-1');
    assert.equal(patch.aluminiumMarketQuoteDate, '2026-09-09');
    assert.equal(inquiryFinancialTotalReady(11111, undefined), false);
    assert.equal(inquiryFinancialTotalReady(11111, 3352), true);
    assert.equal(inquiryFinancialTotalReady(11111, undefined, { copper: true, aluminium: false }), true);
    assert.equal(inquiryFinancialTotalReady(undefined, 3352, { copper: false, aluminium: true }), true);
    const copperOnly = applyPublishedMetalQuotesToForm(
      form,
      {
        copper: { id: 'cu-1', quoteDate: '2026-09-09', cashAsk: 14672, threeMonthAsk: 14632 },
        aluminium: { id: 'al-1', quoteDate: '2026-09-09', cashAsk: 3352, threeMonthAsk: 3338 },
      },
      { copper: true, aluminium: false }
    );
    assert.equal(copperOnly.copperPriceRate, undefined);
    assert.equal(copperOnly.aluminiumPriceRate, undefined);
  });

  it('shows a published date when the rate came from the database and a warning when it is missing', () => {
    const priced = buildHeaderFormFromInquiry(
      inquiry({
        commercialMetadata: {
          copperPriceRate: 14672,
          copperMarketPriceId: 'cu-1',
          copperMarketQuoteDate: '2026-11-08',
          metalPriceDate: '2026-11-08',
        },
      })
    );
    assert.equal(metalPriceFieldNote(priced, 'copper').text, 'LME 2026-11-08');
    assert.equal(metalPriceFieldNote(priced, 'aluminium').tone, 'warn');
    assert.match(metalPriceFieldNote(priced, 'aluminium').text, /2026-11-08/);
    assert.equal(metalPriceFieldNote(priced, 'aluminium', { required: false }).text, 'Not required for the selected cables.');
    const typed = { ...priced, copperPriceSource: 'INQUIRY_OVERRIDE', copperMarketPriceId: '', copperMarketQuoteDate: '' };
    assert.equal(metalPriceFieldNote(typed, 'copper').text, 'Inquiry Override');
    const typedWithLme = { ...priced, copperPriceSource: 'INQUIRY_OVERRIDE' };
    assert.equal(metalPriceFieldNote(typedWithLme, 'copper').text, 'Inquiry Override (LME was 2026-11-08)');
    const latest = {
      ...priced,
      metalPriceDate: '2026-11-28',
      copperMarketQuoteDate: '2026-11-27',
      copperPriceSource: 'SYSTEM_DEFAULT',
    };
    assert.equal(metalPriceFieldNote(latest, 'copper').text, 'LME 2026-11-27');
    assert.equal(
      internationalMetalPriceNotice(priced, { copper: true, aluminium: false }),
      'Metal prices are based on the LME international market price of 2026-11-08.'
    );
    assert.equal(internationalMetalPriceNotice(typed, { copper: true, aluminium: false }), null);
    assert.match(internationalMetalPriceNotice(latest, { copper: true, aluminium: true }) || '', /latest available/);
    assert.deepEqual(
      collectInquirySubmitHeaderCodes({
        copperPriceRate: 9500,
        requiredMetals: { copper: true, aluminium: false },
      }),
      []
    );
    assert.deepEqual(
      collectInquirySubmitMissingItems({
        copperPriceRate: '',
        aluminiumPriceRate: '',
        deliveryDestination: 'Rotterdam',
        incoterms: 'CIF',
        lineCount: 1,
        requiredMetals: { copper: false, aluminium: true },
      }).map((item) => item.code),
      [ALUMINIUM_PRICE_REQUIRED]
    );
  });

  it('keeps LME market id/date when overriding and restores SYSTEM_DEFAULT when cleared', () => {
    const overridden = metalRateEditPatch('copper', '13000', '12311.5', {
      marketPriceId: 'cu-27',
      marketQuoteDate: '2026-11-27',
    });
    assert.equal(overridden.copperPriceSource, 'INQUIRY_OVERRIDE');
    assert.equal(overridden.copperMarketPriceId, 'cu-27');
    assert.equal(overridden.copperMarketQuoteDate, '2026-11-27');
    const cleared = metalRateEditPatch('copper', '12311.5', '12311.5', {
      marketPriceId: 'cu-27',
      marketQuoteDate: '2026-11-27',
    });
    assert.equal(cleared.copperPriceSource, 'SYSTEM_DEFAULT');
    assert.equal(cleared.copperMarketQuoteDate, '2026-11-27');
  });
});
