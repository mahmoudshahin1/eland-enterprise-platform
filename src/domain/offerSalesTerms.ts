/** The offer document after Sales' delivery and VAT choices. With nothing chosen the document is returned as it is. */
import type { IssuedCommercialOfferDocument } from './commercialOfferDocument';
import { hasSalesTerms, quotationTermsResult, readSalesTerms, type SalesTerms } from './salesTerms';

export const OFFER_TERMS_WORDING = {
  collect: 'Cables are to be collected by the Buyer from our factory.',
  siteInside: 'Cables will be delivered to site. Delivery is included in the prices.',
  siteSeparate: 'Cables will be delivered to site. Delivery is charged on its own line.',
  siteUnpriced: 'Cables will be delivered to site. Delivery charges are not included and are to be confirmed.',
  periodCollect: 'Expected dispatch 8-10 weeks, subject to confirmation at the time of placing the order.',
  periodSite: 'Expected dispatch 8-10 weeks, subject to confirmation at the time of placing the order. Please add 3-4 weeks for delivery.',
  noInsurance: 'Insurance is not included and is to be confirmed.',
} as const;

const OTHER_CHARGES = 'any other taxes, fees, duties, licences or levies';

function vatClause(rate: number | null, mode: SalesTerms['vatMode']): string {
  if (rate === null) return `The offered prices do not include value added tax or ${OTHER_CHARGES}; any such charges shall be paid by the Buyer.`;
  const lead = mode === 'INCLUDED' ? `The prices include value added tax at ${rate}%.` : `Value added tax at ${rate}% is added to the prices as shown.`;
  return `${lead} They do not include ${OTHER_CHARGES}; any such charges shall be paid by the Buyer.`;
}

const NOTE_NET = /^Prices are net and do not include/;

export function applyTermsToOfferDocument(doc: IssuedCommercialOfferDocument, metadata: unknown): IssuedCommercialOfferDocument {
  const terms = readSalesTerms(metadata);
  if (!hasSalesTerms(terms)) return doc;
  const priced = doc.lines.map((l) => l.lineTotal ?? 0);
  const entered = Number(doc.shipmentTotal ?? 0) > 0 ? Number(doc.shipmentTotal) : null;
  const result = quotationTermsResult(priced, metadata, doc.currency, entered);
  const local = !terms.incoterm;

  const lines = doc.lines.map((line, i) => {
    const total = result.lineTotals[i];
    if (line.lineTotal == null || total === line.lineTotal) return line;
    const quantity = Number(line.moqKm);
    return { ...line, lineTotal: total, unitSellingPrice: quantity > 0 ? Math.round((total / quantity) * 100) / 100 : line.unitSellingPrice };
  });

  const text: Partial<Record<string, string>> = {};
  if (local && terms.delivery) {
    const unpriced = terms.delivery !== 'COLLECT' && result.transportLine === null && !result.transportInside && entered === null;
    text.DELIVERY = terms.delivery === 'COLLECT' ? OFFER_TERMS_WORDING.collect
      : unpriced ? OFFER_TERMS_WORDING.siteUnpriced
      : terms.delivery === 'SITE_INSIDE' ? OFFER_TERMS_WORDING.siteInside
      : OFFER_TERMS_WORDING.siteSeparate;
    text.DELIVERY_PERIOD = terms.delivery === 'COLLECT' ? OFFER_TERMS_WORDING.periodCollect : OFFER_TERMS_WORDING.periodSite;
  }
  if (local) text.VAT = vatClause(result.vat?.ratePercent ?? null, result.vat?.mode ?? null);
  const uninsured = (terms.incoterm === 'CIF' || terms.incoterm === 'CIP') && result.insuranceLine === null;
  if (uninsured) text.DELIVERY = `${doc.terms.find((t) => t.code === 'DELIVERY')?.text ?? ''} ${OFFER_TERMS_WORDING.noInsurance}`.trim();

  const extraRows: Array<{ label: string; value: number }> = [];
  if (result.insuranceLine !== null) extraRows.push({ label: 'Insurance', value: result.insuranceLine });
  if (result.vat?.mode === 'ADDED') extraRows.push({ label: `VAT (${result.vat.ratePercent}%)`, value: result.vat.amount });

  const marks = [result.vat?.mode === 'INCLUDED' ? 'VAT included' : '', uninsured ? 'insurance not included' : ''].filter(Boolean).join(', ');
  const baseLabel = local ? 'Grand Total' : doc.grandTotalLabel;

  return {
    ...doc,
    ...(local ? { incoterms: null, shippingLabel: 'Delivery to site' } : {}),
    lines,
    productsTotal: result.productsTotal,
    shipmentTotal: result.transportLine ?? 0,
    hideShipping: result.transportLine === null,
    freightIncludedInPrices: undefined,
    extraRows,
    grandTotal: result.grandTotal,
    grandTotalLabel: marks ? `${baseLabel} (${marks})` : baseLabel,
    terms: doc.terms.map((t) => (text[t.code] ? { ...t, text: text[t.code]! } : t)),
    notes: result.vat?.mode === 'INCLUDED' ? doc.notes?.map((n) => (NOTE_NET.test(n) ? 'Prices do not include any rebate, discount or any other cost not clearly mentioned in our offer.' : n)) : doc.notes,
  };
}
