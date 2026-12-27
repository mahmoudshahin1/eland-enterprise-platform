import React, { useState, useMemo } from 'react';
import { issuedOfferNumber, offerFileStem } from '../../domain/quotationDraftNumber';
import {
  FileText,
  ShieldCheck,
  Layers,
  Award,
  ChevronRight,
  Download,
} from 'lucide-react';
import type {
  CommercialInquiryDto,
  CommercialInquiryLineDto,
} from '../../services/commercialInquiryApiService';
import { fetchDrumScheduleDocument, fetchV2QuotationDocument, type V2QuotationDto } from '../../services/v2QuotationApiService';
import { TdsViewerModal } from '../tds/TdsViewer';
import { TdsMultiDocumentPanel } from '../tds/TdsMultiDocumentPanel';
import { Badge } from '../ui/Badge';
import { MissingDataPriceWarning } from '../common/MissingDataPriceWarning';
import {
  ENERGYA_COMMERCIAL_OFFER_TEMPLATE,
  NOT_SET,
  draftOfferMarking,
  offerFreightInCablePrices,
  offerQuotationNumberText,
  presentText,
  offerAddressLines,
  resolveCommercialOfferDisplayDocument,
} from '../../domain/commercialOfferDocument';
import { CUSTOMER_FREIGHT_IN_CABLE_PRICES } from '../../domain/financialOfferCustomerProjection';

interface VipCommercialOfferDocumentViewerProps {
  inquiry: CommercialInquiryDto;
  quotation?: V2QuotationDto | null;
  jwtToken: string | null;
  preferredContainerType?: string | null;
  freightTotal?: number | null;
  /** Every group's freight is inside the cable prices: the freight row reads "Included in cable prices", not 0.00. */
  freightIncludedInPrices?: boolean;
}

function formatOfferDate(isoValue: string | null | undefined): string {
  if (!isoValue) return NOT_SET;
  const parsed = new Date(isoValue);
  if (!Number.isFinite(parsed.getTime())) return NOT_SET;
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function splitOfferLineDescription(description: string): { main: string; subtitle: string } {
  const parts = String(description || '').split('\n');
  return {
    main: parts[0] || NOT_SET,
    subtitle: parts.slice(1).join(' ').trim(),
  };
}

export const VipCommercialOfferDocumentViewer: React.FC<VipCommercialOfferDocumentViewerProps> = ({
  inquiry,
  quotation,
  jwtToken = null,
  freightTotal = null,
  freightIncludedInPrices = false,
}) => {
  const [expandedDocuments, setExpandedDocuments] = useState({ commercialOffer: false });
  const [tdsViewerOpen, setTdsViewerOpen] = useState(false);
  const [offerDownloadBusy, setOfferDownloadBusy] = useState(false);
  const [offerDownloadError, setOfferDownloadError] = useState<string | null>(null);
  const [drumScheduleBusy, setDrumScheduleBusy] = useState(false);
  const [drumScheduleError, setDrumScheduleError] = useState<string | null>(null);

  const lines = inquiry.lines || [];
  const primaryLine: (CommercialInquiryLineDto & { cableMaterialNumber?: string }) | undefined = lines[0];

  const resolvedOffer = useMemo(
    () =>
      resolveCommercialOfferDisplayDocument({
        inquiry,
        quotation,
        freightTotal,
        freightIncludedInPrices,
      }),
    [inquiry, quotation, freightTotal, freightIncludedInPrices]
  );
  const offerDoc = resolvedOffer.document;

  const downloadDrumSchedule = async () => {
    if (!jwtToken) return;
    setDrumScheduleBusy(true);
    setDrumScheduleError(null);
    try {
      const blob = await fetchDrumScheduleDocument(jwtToken, inquiry.id);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `drum-schedule-${offerFileStem(quotation, inquiry.inquiryNumber)}.pdf`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setDrumScheduleError(err instanceof Error ? err.message : 'The drum schedule could not be downloaded.');
    } finally {
      setDrumScheduleBusy(false);
    }
  };

  const downloadCommercialOffer = async () => {
    if (!quotation || !jwtToken || offerDownloadBusy) return;
    setExpandedDocuments((current) => ({ ...current, commercialOffer: true }));
    setOfferDownloadBusy(true);
    setOfferDownloadError(null);
    // Before issue: DRAFT-<inquiry>.pdf (no quotation number); once issued: <number>-REV<n>.pdf.
    const issuedNumber = issuedOfferNumber(quotation);
    const fileName = issuedNumber ? `${issuedNumber}-REV${offerDoc.versionNo}.pdf` : `${offerFileStem(null, inquiry.inquiryNumber)}.pdf`;
    try {
      const blob = await fetchV2QuotationDocument(jwtToken, inquiry.id, { draft: !quotation?.issuedAt });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = fileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setOfferDownloadError(err instanceof Error ? err.message : 'The commercial offer PDF could not be downloaded.');
    } finally {
      setOfferDownloadBusy(false);
    }
  };

  const quoteNumberText = offerQuotationNumberText(offerDoc);
  const quoteDate = formatOfferDate(offerDoc.generatedAt);
  const currency = presentText(offerDoc.currency);
  const resolvedProductsTotal = offerDoc.productsTotal ?? 0;
  const freightCost = offerDoc.shipmentTotal ?? 0;
  // The screen's live flag only speaks for a live draft; an issued offer shows what its own snapshot (and PDF) says.
  const freightInCablePrices = offerFreightInCablePrices(
    offerDoc,
    resolvedOffer.source === 'LIVE_DRAFT' && freightIncludedInPrices
  );
  const resolvedGrandTotal = offerDoc.grandTotal ?? resolvedProductsTotal + freightCost;
  const destinationDisplay = offerAddressLines([offerDoc.incoterms, offerDoc.destination].filter(Boolean).join(' '));

  return (
    <div dir="ltr" className="space-y-4">
      <TdsViewerModal isOpen={tdsViewerOpen} materialNumber={primaryLine?.materialNumber} onClose={() => setTdsViewerOpen(false)} />
      <style>{`
        .vip-document-panel-content.is-collapsed { max-height: 0; overflow: hidden; }
        .vip-document-panel-content.is-expanded { max-height: none; overflow: visible; }
      `}</style>

      {/* Above the offer and outside its closed panel: read without opening anything. */}
      <MissingDataPriceWarning warnings={quotation?.priceWarnings} />

      {/* Commercial Offer document controls and collapsible content */}
      <section className="vip-commercial-offer-panel eq-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
          <button
            type="button"
            aria-expanded={expandedDocuments.commercialOffer}
            onClick={() => setExpandedDocuments((current) => ({ ...current, commercialOffer: !current.commercialOffer }))}
            className="flex min-h-10 flex-1 items-center gap-2 rounded-field text-left text-[16px] font-semibold text-ink"
          >
            <ChevronRight className={`h-4 w-4 transition-transform ${expandedDocuments.commercialOffer ? 'rotate-90' : ''}`} />
            <FileText className="h-4 w-4 text-brand-600" />
            <span>Commercial Offer</span>
            {quotation?.issuedAt ? (
              <Badge tone="success">Official</Badge>
            ) : (
              <Badge tone="near">Draft, not issued</Badge>
            )}
          </button>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="offer-download-pdf"
              disabled={!quotation || !jwtToken || offerDownloadBusy}
              title={quotation ? '' : 'Available after Calculate'}
              onClick={() => void downloadCommercialOffer()}
              className="eq-btn2 min-h-[34px] px-3 text-[13px]"
            >
              <Download className="h-3.5 w-3.5" />
              {offerDownloadBusy ? 'Preparing...' : 'Download PDF'}
            </button>
          </div>
        </div>
        {offerDownloadError && (
          <p role="alert" className="px-3.5 pb-2 text-[13px] text-red-700">
            {offerDownloadError}
          </p>
        )}
        <div className={`vip-document-panel-content ${expandedDocuments.commercialOffer ? 'is-expanded' : 'is-collapsed'}`} aria-hidden={!expandedDocuments.commercialOffer} inert={!expandedDocuments.commercialOffer}>

        <div className="border-t border-line bg-white p-4 sm:p-8 space-y-6 text-ink font-sans">
          {/* Top Document Header */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-5 border-slate-200">
            <div className="flex items-start gap-4">
              <img
                src="/logo.png"
                alt="Energya Cables"
                className="h-12 w-auto object-contain"
                onError={(e) => {
                  (e.target as HTMLElement).style.display = 'none';
                }}
              />
              <div className="space-y-0.5 text-[13px] text-slate-600">
                <h2 className="text-sm font-semibold text-brand-700">
                  {offerDoc.company.legalName}
                </h2>
                {offerDoc.company.addressLines.map((addr) => (
                  <p key={addr}>{addr}</p>
                ))}
                <p>Tel: {offerDoc.company.telephone} | Fax: {offerDoc.company.fax}</p>
                <p className="text-blue-700 font-medium">{offerDoc.company.email} | {offerDoc.company.website}</p>
              </div>
            </div>

            <div className="max-w-xs rounded-panel bg-tint px-4 py-3 text-right text-ink">
              <p className="text-[13px] font-semibold text-brand-500">
                {ENERGYA_COMMERCIAL_OFFER_TEMPLATE.hero.lines.join(' · ')}
              </p>
              <p className="mt-0.5 text-[12px] font-semibold text-muted">
                {ENERGYA_COMMERCIAL_OFFER_TEMPLATE.hero.caption}
              </p>
            </div>
          </div>

          {/* Document Title & Metadata Box */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div>
              <h1 className="text-2xl font-semibold text-brand-700 tracking-tight">
                {offerDoc.draft ? 'Draft Commercial Offer' : 'Commercial Offer'}
              </h1>
              <p className="text-[13px] font-semibold text-muted mt-0.5">
                Technical &amp; Commercial Quotation
              </p>
              {offerDoc.draft && (
                <p data-testid="offer-draft-marking" className="mt-1 text-[13px] font-semibold text-red-700">
                  {draftOfferMarking()} The quotation number is given when Sales issues the offer.
                </p>
              )}
            </div>

            <div className="flex border border-slate-300 rounded-panel overflow-hidden divide-x divide-slate-300 text-[13px] bg-slate-50/60 shadow-sm">
              <div className="px-3.5 py-2 text-center">
                <p className="text-[12px] font-semibold text-muted">Quotation No.</p>
                <p className="tabular-nums font-semibold text-brand-700 text-[13px] mt-0.5">
                  {quoteNumberText}
                </p>
              </div>
              <div className="px-3.5 py-2 text-center">
                <p className="text-[12px] font-semibold text-muted">Date</p>
                <p className="font-semibold text-slate-800 text-[13px] mt-0.5">{quoteDate}</p>
              </div>
              <div className="px-3.5 py-2 text-center">
                <p className="text-[12px] font-semibold text-muted">Validity</p>
                <p className="font-semibold text-emerald-700 text-[13px] mt-0.5">{presentText(offerDoc.validityLabel)}</p>
              </div>
            </div>
          </div>

          {/* To / From Parties Grid & Greeting Box */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-[13px]">
            <div className="rounded-panel border border-slate-200 bg-slate-50/40 p-4 space-y-1">
              <p className="font-semibold text-[12px] text-muted">To</p>
              <p className="font-semibold text-sm text-brand-700">{presentText(offerDoc.customer.customerName)}</p>
              {destinationDisplay && <p className="font-semibold text-[13px] text-slate-700">{destinationDisplay}</p>}
              {offerAddressLines(offerDoc.customer.country) && <p className="text-slate-600 font-medium">{offerDoc.customer.country}</p>}
              <p className="text-slate-700 pt-1">
                <span className="font-semibold">Attn:</span> {presentText(offerDoc.customer.contactPerson)}
              </p>
              <p className="text-muted">
                <span className="font-semibold">Your Ref.:</span> {presentText(offerDoc.customer.customerReference)}
              </p>
            </div>

            <div className="rounded-panel border border-slate-200 bg-slate-50/40 p-4 space-y-1">
              <p className="font-semibold text-[12px] text-muted">From</p>
              <p className="font-semibold text-sm text-brand-700">{offerDoc.from.companyName}</p>
              <p className="font-semibold text-slate-800">{presentText(offerDoc.customer.quotationOwner || offerDoc.from.name)}</p>
              <p className="text-muted text-[12px]">{presentText(offerDoc.from.title)}</p>
              <div className="pt-1 text-[12px] text-slate-600 space-y-0.5">
                <p>@ {offerDoc.from.email}</p>
                <p>T {offerDoc.from.telephone}</p>
                <p>M {offerDoc.from.mobile}</p>
              </div>
            </div>

            <div className="rounded-panel border border-blue-100 bg-blue-50/30 p-4 text-slate-700 text-[12px] leading-relaxed flex flex-col justify-between">
              <div>
                <p className="font-semibold text-slate-900 mb-1">{offerDoc.greeting.salutation}</p>
                <p className="whitespace-pre-line">{offerDoc.greeting.body}</p>
              </div>
              <div className="pt-2 text-[12px] border-t border-blue-200/50 mt-2">
                <p className="font-semibold text-slate-900">{offerDoc.greeting.signOff}</p>
                <p className="font-medium text-slate-700">
                  {offerDoc.greeting.signerTitle} · {offerDoc.greeting.companyName}
                </p>
              </div>
            </div>
          </div>

          {/* Section 1: COMMERCIAL OFFER Table */}
          <div className="space-y-2 pt-2">
            <h3 className="eq-h2">
              <span>1. Commercial Offer</span>
            </h3>

            {/* On a phone each offer line is a card of "name: value" lines, so the unit price and the value stay on screen. */}
            <div className="eq-stack-phone eq-stack-plain overflow-x-auto rounded-panel border border-slate-200 shadow-sm max-sm:px-3 max-sm:[&_td]:!px-0 max-sm:[&_tr[hidden]]:!hidden">
              <table className="w-full text-left text-[13px] border-collapse max-sm:!block">
                <thead>
                  <tr className="bg-brand-50 text-muted text-[13px] font-semibold">
                    <th className="py-2.5 px-3 w-10 text-center">#</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3 text-center">MOQ ({offerDoc.lines[0]?.quantityUom || 'Km'})</th>
                    <th className="py-2.5 px-3 text-center">CU Weight (kg/km)</th>
                    <th className="py-2.5 px-3 text-center">AL Weight (kg/km)</th>
                    <th className="py-2.5 px-3 text-right">Unit Price ({currency}/Km)</th>
                    <th className="py-2.5 px-3 text-right">Total Value ({currency})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-slate-800">
                  {offerDoc.lines.map((line) => {
                    const { main, subtitle } = splitOfferLineDescription(line.itemDescription);
                    return (
                      <tr key={line.lineNumber} className="hover:bg-slate-50/80 transition-colors">
                        <td data-label="#" className="py-3 px-3 text-center font-semibold text-muted">{line.lineNumber}</td>
                        <td className="py-3 px-3">
                          <p className="font-semibold text-slate-900">{main}</p>
                          {subtitle ? (
                            <p className="text-[12px] text-muted tabular-nums mt-0.5">{subtitle}</p>
                          ) : null}
                        </td>
                        <td data-label={`MOQ (${offerDoc.lines[0]?.quantityUom || 'Km'})`} className="py-3 px-3 text-center tabular-nums font-medium">
                          {line.moqKm != null ? line.moqKm.toFixed(3) : NOT_SET}
                        </td>
                        <td data-label="CU weight (kg/km)" className="py-3 px-3 text-center tabular-nums">
                          {line.cuWeightKgPerKm != null
                            ? line.cuWeightKgPerKm.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : '—'}
                        </td>
                        <td data-label="AL weight (kg/km)" className="py-3 px-3 text-center tabular-nums">
                          {line.alWeightKgPerKm != null
                            ? line.alWeightKgPerKm.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : '—'}
                        </td>
                        <td data-label={`Unit price (${currency}/Km)`} className="py-3 px-3 text-right tabular-nums font-medium">
                          {line.unitSellingPrice != null
                            ? line.unitSellingPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : 'Unpriced'}
                        </td>
                        <td data-label={`Total value (${currency})`} className="py-3 px-3 text-right tabular-nums font-semibold text-slate-900">
                          {line.lineTotal != null
                            ? line.lineTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : 'Unpriced'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="border-t-2 border-line-strong bg-slate-50 font-sans text-[13px] max-sm:!block">
                  <tr>
                    <td colSpan={5} className="py-2.5 px-3 font-semibold text-slate-700 text-right">
                      {offerDoc.productsTotalLabel}
                    </td>
                    <td colSpan={2} className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-900">
                      {currency} {resolvedProductsTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                  </tr>
                  <tr className="border-t border-slate-200" hidden={offerDoc.hideShipping}>
                    <td colSpan={5} className="py-2.5 px-3 font-semibold text-slate-700 text-right">
                      {offerDoc.shippingLabel}
                    </td>
                    <td colSpan={2} className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-900" data-testid="offer-freight-total">
                      {freightInCablePrices
                        ? CUSTOMER_FREIGHT_IN_CABLE_PRICES
                        : `${currency} ${freightCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </td>
                  </tr>
                  {(offerDoc.extraRows ?? []).map((row) => (
                    <tr key={row.label} className="border-t border-slate-200">
                      <td colSpan={5} className="py-2.5 px-3 font-semibold text-slate-700 text-right">{row.label}</td>
                      <td colSpan={2} className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-900">
                        {currency} {row.value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-tint font-semibold text-ink">
                    <td colSpan={5} className="py-3 px-3 font-semibold text-right text-[14px]">
                      {offerDoc.grandTotalLabel}
                    </td>
                    <td colSpan={2} className="py-3 px-3 text-right tabular-nums font-semibold text-[16px]">
                      {currency} {resolvedGrandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="text-[12px] text-muted space-y-0.5 pt-1">
              {offerDoc.notes.map((note, idx) => (
                <p key={note} className={idx === offerDoc.notes.length - 1 ? 'font-semibold text-red-600' : ''}>
                  {'*'.repeat(idx === 0 ? 1 : 2)} {note}
                </p>
              ))}
            </div>
          </div>

          {/* Section 2: TERMS & CONDITIONS (from canonical snapshot/draft document) */}
          <details open className="border-t border-line pt-3">
            <summary className="cursor-pointer text-[16px] font-semibold text-ink">
              2. Terms &amp; Conditions <span className="text-[13px] font-normal text-muted">{offerDoc.terms.length} terms</span>
            </summary>

            <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-[13px]">
              {offerDoc.terms.map((term, idx) => (
                <div
                  key={term.code}
                  className={`p-3 rounded-panel border border-slate-200 bg-slate-50/40 space-y-1.5 ${
                    idx === 0 || idx === offerDoc.terms.length - 1 ? 'md:col-span-2' : ''
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-chip bg-tint text-brand-500 text-[12px] font-semibold">
                      {idx + 1}
                    </span>
                    <span className="font-semibold text-slate-900 text-[13px]">
                      2.{idx + 1} {term.title}
                    </span>
                  </div>
                  <p className="text-[12px] text-slate-600 leading-relaxed">{term.text}</p>
                  {term.code === 'PRICE_ADJUSTMENT' && (
                    <div className="p-2 rounded-field bg-white border border-slate-200 tabular-nums font-semibold text-blue-900 text-center text-[13px]">
                      {offerDoc.priceAdjustment.formula}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </details>

          {/* Footer Branding Pillars */}
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 text-[13px]">
            <div className="flex flex-wrap items-center gap-4 text-slate-600 font-semibold">
              <span className="flex items-center gap-1.5">
                <Award className="h-4 w-4 text-brand-600" /> Reliable Quality
              </span>
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-blue-600" /> Engineering Excellence
              </span>
              <span className="flex items-center gap-1.5">
                <Layers className="h-4 w-4 text-emerald-600" /> A Sustainable Future
              </span>
            </div>
            <div className="text-right text-[12px] text-muted">
              <p className="font-semibold text-slate-700">{offerDoc.footer.sloganLines.join(' · ')}</p>
              <p>{offerDoc.company.legalName} | {offerDoc.footer.documentLabel} · Page 1 of 1</p>
            </div>
          </div>
        </div>
        </div>
      </section>

      <TdsMultiDocumentPanel lines={lines} />

      <section className="vip-drum-schedule-panel eq-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
          <div className="flex min-h-10 flex-1 items-center gap-2 text-[16px] font-semibold text-ink">
            <FileText className="h-4 w-4 text-brand-600" />
            <span>Drum Schedule</span>
          </div>
          <button
            type="button"
            onClick={() => void downloadDrumSchedule()}
            disabled={!quotation || !jwtToken || drumScheduleBusy}
            title={quotation ? '' : 'Available once the quotation exists'}
            className="eq-btn2 min-h-[34px] px-3 text-[13px]"
          >
            <Download className="h-3.5 w-3.5" />
            {drumScheduleBusy ? 'Preparing…' : 'Download Drum Schedule (PDF)'}
          </button>
        </div>
        {drumScheduleError && <p role="alert" className="px-3.5 pb-3 text-[13px] text-red-700">{drumScheduleError}</p>}
      </section>
    </div>
  );
};
