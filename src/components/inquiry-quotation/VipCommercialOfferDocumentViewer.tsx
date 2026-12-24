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
import { DEFAULT_VIP_CABLES } from '../customer/vipCableCatalogData';
import { TdsViewerModal } from '../tds/TdsViewer';
import { TdsMultiDocumentPanel } from '../tds/TdsMultiDocumentPanel';
import { MissingDataPriceWarning } from '../common/MissingDataPriceWarning';
import {
  ENERGYA_COMMERCIAL_OFFER_TEMPLATE,
  NOT_SET,
  draftOfferMarking,
  offerFreightInCablePrices,
  offerQuotationNumberText,
  presentText,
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

export interface CableTdsSpecs {
  size: string;
  cores: string;
  coreCount: number;
  nominalArea: number;
  diameter: string;
  totalWeight: string;
  cuWeight: string;
  alWeight: string;
  dcResistance: string;
  currentAir: string;
  currentGround: string;
  shortCircuit: string;
  bendingRadius: string;
  conductorMaterial: string;
  conductorType: string;
  insulationMaterial: string;
  armourType: string;
  sheathMaterial: string;
  standard: string;
  voltageRating: string;
  firePerformance: string;
}

export function resolveCableTdsSpecs(
  desc: string,
  conductorMaterial?: string,
  materialNumber?: string
): CableTdsSpecs {
  const d = (desc || '').toLowerCase();
  const isAlu =
    conductorMaterial?.toLowerCase().includes('alu') ||
    d.includes('al /') ||
    d.includes('al/') ||
    d.includes('aluminum') ||
    d.includes('aluminium');

  // Try matching catalog first
  const catalogItem = DEFAULT_VIP_CABLES.find(
    (c) =>
      (materialNumber && c.code === materialNumber) ||
      c.name.toLowerCase() === d ||
      c.code === (desc || '').trim()
  );

  // Extract core count and size
  const coreMatch = desc.match(/(\d+)\s*[xX*]\s*(\d+(?:\.\d+)?)/);
  const coreCount = catalogItem ? catalogItem.cores : coreMatch ? parseInt(coreMatch[1], 10) : 1;
  const nominalArea = catalogItem
    ? parseFloat(catalogItem.size.replace(/[^\d.]/g, '')) || 300
    : coreMatch
    ? parseFloat(coreMatch[2])
    : parseFloat(desc.match(/(\d+(?:\.\d+)?)\s*mm/i)?.[1] || '300');

  const cores = `${coreCount} Core${coreCount > 1 ? 's' : ''}`;
  const size = coreCount > 1 ? `${coreCount} x ${nominalArea} mm²` : `${nominalArea} mm²`;

  // Conductor classification
  const isRMC = d.includes('rmc') || (!d.includes('flexible') && !d.includes('class 5') && !d.includes('class 1'));
  const isClass5 = d.includes('flexible') || d.includes('class 5');
  const isClass1 = d.includes('solid') || d.includes('class 1');
  const conductorType = isAlu
    ? 'Class 2 Compact Plain Aluminum (RMC) to IEC 60228'
    : isClass5
    ? 'Class 5 Flexible Stranded Annealed Copper'
    : isClass1
    ? 'Class 1 Solid Plain Annealed Copper'
    : isRMC
    ? 'Class 2 Compact Plain Copper (RMC) to IEC 60228'
    : 'Class 2 Plain Annealed Stranded Copper to IEC 60228';

  // Insulation
  const isPvcInsulation = (d.includes('pvc') && !d.includes('xlpe')) || d.startsWith('cu / pvc') || d.startsWith('al / pvc');
  const isEpr = d.includes('epr');
  const insulationMaterial = isEpr
    ? 'Ethylene Propylene Rubber (EPR) Type GP4 (90°C continuous)'
    : isPvcInsulation
    ? 'Polyvinyl Chloride (PVC) Type TI 1 (70°C continuous)'
    : 'Cross-Linked Polyethylene (XLPE) Type GP8 (90°C continuous)';

  // Armour
  const isSwa = d.includes('swa');
  const isAwa = d.includes('awa');
  const isSta = d.includes('sta');
  const armourType = isSwa
    ? 'Galvanized Steel Wire Armour (SWA)'
    : isAwa
    ? 'Aluminium Wire Armour (AWA)'
    : isSta
    ? 'Galvanized Steel Tape Armour (STA)'
    : 'Unarmoured';

  // Sheath
  const isLshf = d.includes('lshf') || d.includes('lszh') || d.includes('lsoh') || d.includes('halogen free');
  const isPe = (d.includes('pe') || d.includes('hdpe') || d.includes('mdpe')) && !d.includes('xlpe');
  const sheathMaterial = isLshf
    ? 'Heavy-Duty UV-Resistant Low Smoke Zero Halogen (LSHF/LSOH), Black'
    : isPe
    ? 'High-Density Polyethylene (HDPE/MDPE), UV-Resistant, Black'
    : 'Heavy-Duty UV-Resistant Polyvinyl Chloride (PVC) Type 9 / ST2, Black';

  // Standard
  const stdMatch = desc.match(/(IEC\s*\d+(?:-\d+)?|BS\s*\d+|DIN\s*VDE\s*\d+|NF\s*C\s*\d+)/i);
  const standard = catalogItem?.std || stdMatch?.[0] || (isLshf ? 'IEC 60502-1 / BS 7211' : isSwa ? 'BS 5467' : 'IEC 60502-1');

  // Voltage
  const voltMatch = desc.match(/(\d+(?:\.\d+)?\/\d+(?:\.\d+)?\s*(?:\([^\)]+\)\s*)?kV|\d+\s*kV)/i);
  const voltageRating = catalogItem?.voltage || voltMatch?.[0] || '0.6 / 1 kV (Um = 1.2 kV)';

  // Fire Reaction
  const firePerformance = isLshf
    ? 'IEC 60332-1-2 (Flame Retardant) / IEC 60754-1/2 (Zero Halogen) / IEC 61034-2 (Low Smoke)'
    : 'IEC 60332-1-2 / BS EN 60332-1-2 (Flame Retardant)';

  // DC Resistance @ 20°C (IEC 60228)
  const dcResLookup: Record<number, { cu: number; al: number }> = {
    16: { cu: 1.15, al: 1.91 },
    25: { cu: 0.727, al: 1.2 },
    35: { cu: 0.524, al: 0.868 },
    50: { cu: 0.387, al: 0.641 },
    70: { cu: 0.268, al: 0.443 },
    95: { cu: 0.193, al: 0.32 },
    120: { cu: 0.153, al: 0.253 },
    150: { cu: 0.124, al: 0.206 },
    185: { cu: 0.0991, al: 0.164 },
    240: { cu: 0.0754, al: 0.125 },
    300: { cu: 0.0601, al: 0.1 },
    400: { cu: 0.047, al: 0.0778 },
    500: { cu: 0.0366, al: 0.0605 },
    630: { cu: 0.0283, al: 0.0469 },
  };
  const nearestSize = Object.keys(dcResLookup)
    .map(Number)
    .reduce((prev, curr) => (Math.abs(curr - nominalArea) < Math.abs(prev - nominalArea) ? curr : prev), 300);
  const dcRes = dcResLookup[nearestSize] || { cu: 18.1 / (nominalArea || 300), al: 29.5 / (nominalArea || 300) };
  const dcResistanceVal = isAlu ? dcRes.al : dcRes.cu;
  const dcResistance = `${dcResistanceVal.toFixed(4)} Ω/km`;

  // Conductor Net Weights
  const cuWeightVal = isAlu ? 0 : Math.round(coreCount * nominalArea * 8.7828916 * 100) / 100;
  const alWeightVal = isAlu ? Math.round(coreCount * nominalArea * 2.703 * 100) / 100 : 0;
  const cuWeight = `${cuWeightVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg/km`;
  const alWeight = `${alWeightVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg/km`;

  // Outer Diameter
  let odNum: number;
  if (catalogItem) {
    odNum = catalogItem.od;
  } else if (coreCount === 4 && nominalArea === 300 && !isSwa) {
    odNum = 68.5;
  } else if (coreCount === 4 && nominalArea === 300 && isSwa) {
    odNum = 65.4;
  } else if (coreCount === 1) {
    odNum = Math.round((2.4 * Math.sqrt(nominalArea) + (isAwa || isSwa ? 8 : 4.5)) * 10) / 10;
  } else {
    const singleCoreD = 2.4 * Math.sqrt(nominalArea) + 3.8;
    odNum = Math.round((singleCoreD * (coreCount === 3 ? 2.15 : coreCount === 4 ? 2.41 : 2.7) + (isSwa ? 6.5 : 3.5)) * 10) / 10;
  }
  const diameter = `${odNum.toFixed(1)} mm`;

  // Net Total Weight
  let totalWeightKgKm: number;
  if (catalogItem) {
    totalWeightKgKm = catalogItem.weightKgKm;
  } else if (coreCount === 4 && nominalArea === 300 && !isSwa) {
    totalWeightKgKm = isAlu ? 5800 : 14200;
  } else if (coreCount === 4 && nominalArea === 300 && isSwa) {
    totalWeightKgKm = isAlu ? 5400 : 13700;
  } else if (coreCount === 1) {
    totalWeightKgKm = Math.round((isAlu ? alWeightVal : cuWeightVal) * 1.15 + (isAwa ? 450 : 220));
  } else {
    const baseConductor = isAlu ? alWeightVal : cuWeightVal;
    totalWeightKgKm = Math.round(baseConductor * (isAlu ? 1.45 : 1.22) + (isSwa ? 1600 : 650) + coreCount * 50);
  }
  const totalWeight = `${totalWeightKgKm.toLocaleString()} kg/km`;

  // Ampacity (Current Rating)
  const ampLookup: Record<number, { multiAir: number; multiGround: number; singleAir: number; singleGround: number }> = {
    16: { multiAir: 80, multiGround: 80, singleAir: 105, singleGround: 100 },
    25: { multiAir: 105, multiGround: 105, singleAir: 135, singleGround: 140 },
    35: { multiAir: 135, multiGround: 130, singleAir: 170, singleGround: 150 },
    50: { multiAir: 165, multiGround: 155, singleAir: 205, singleGround: 180 },
    70: { multiAir: 215, multiGround: 195, singleAir: 260, singleGround: 225 },
    95: { multiAir: 265, multiGround: 235, singleAir: 315, singleGround: 270 },
    120: { multiAir: 320, multiGround: 280, singleAir: 375, singleGround: 320 },
    150: { multiAir: 365, multiGround: 315, singleAir: 430, singleGround: 365 },
    185: { multiAir: 425, multiGround: 360, singleAir: 500, singleGround: 415 },
    240: { multiAir: 495, multiGround: 415, singleAir: 585, singleGround: 480 },
    300: { multiAir: 560, multiGround: 460, singleAir: 670, singleGround: 550 },
    400: { multiAir: 640, multiGround: 520, singleAir: 790, singleGround: 650 },
    500: { multiAir: 720, multiGround: 580, singleAir: 910, singleGround: 745 },
    630: { multiAir: 800, multiGround: 640, singleAir: 1020, singleGround: 840 },
  };
  const ampEntry = ampLookup[nearestSize] || { multiAir: 560, multiGround: 460, singleAir: 670, singleGround: 550 };
  const rawAir = coreCount > 1 ? ampEntry.multiAir : ampEntry.singleAir;
  const rawGround = coreCount > 1 ? ampEntry.multiGround : ampEntry.singleGround;
  const currentAir = `${Math.round(isAlu ? rawAir * 0.78 : rawAir)} Amps`;
  const currentGround = `${Math.round(isAlu ? rawGround * 0.78 : rawGround)} Amps`;

  // Short Circuit Rating (1 sec)
  const kFactor = isPvcInsulation ? (isAlu ? 0.076 : 0.115) : (isAlu ? 0.094 : 0.143);
  const shortCircuit = `${(nominalArea * kFactor).toFixed(1)} kA`;

  // Bending Radius
  const bendFactor = isSwa || isAwa || isSta ? 12 : coreCount === 1 ? 10 : 8;
  const bendRadiusMm = Math.round(bendFactor * odNum);
  const bendingRadius = `${bendFactor} x Diameter (~${bendRadiusMm} mm)`;

  return {
    size,
    cores,
    coreCount,
    nominalArea,
    diameter,
    totalWeight,
    cuWeight,
    alWeight,
    dcResistance,
    currentAir,
    currentGround,
    shortCircuit,
    bendingRadius,
    conductorMaterial: isAlu ? 'Aluminium' : 'Copper',
    conductorType,
    insulationMaterial,
    armourType,
    sheathMaterial,
    standard,
    voltageRating,
    firePerformance,
  };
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
  const destinationDisplay = presentText(
    [offerDoc.incoterms, offerDoc.destination].filter(Boolean).join(' ')
  );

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
      <section className="vip-commercial-offer-panel overflow-hidden rounded-none border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
          <button
            type="button"
            aria-expanded={expandedDocuments.commercialOffer}
            onClick={() => setExpandedDocuments((current) => ({ ...current, commercialOffer: !current.commercialOffer }))}
            className="flex min-h-10 flex-1 items-center gap-2 text-left text-sm font-bold text-slate-800"
          >
            <ChevronRight className={`h-4 w-4 transition-transform ${expandedDocuments.commercialOffer ? 'rotate-90' : ''}`} />
            <FileText className="h-4 w-4 text-brand-600" />
            <span>Commercial Offer</span>
            {quotation?.issuedAt ? (
              <span className="bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">Official</span>
            ) : (
              <span className="bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">Draft, not issued</span>
            )}
          </button>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="offer-download-pdf"
              disabled={!quotation || !jwtToken || offerDownloadBusy}
              title={quotation ? '' : 'Available after Calculate'}
              onClick={() => void downloadCommercialOffer()}
              className="inline-flex items-center gap-1.5 rounded-none border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {offerDownloadBusy ? 'Preparing...' : 'Download PDF'}
            </button>
          </div>
        </div>
        {offerDownloadError && (
          <p role="alert" className="px-3.5 pb-2 text-xs text-red-700">
            {offerDownloadError}
          </p>
        )}
        <div className={`vip-document-panel-content ${expandedDocuments.commercialOffer ? 'is-expanded' : 'is-collapsed'}`} aria-hidden={!expandedDocuments.commercialOffer} inert={!expandedDocuments.commercialOffer}>

        <div className="bg-white border-2 border-slate-200 p-6 sm:p-8 space-y-6 text-[#122033] font-sans">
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
              <div className="space-y-0.5 text-xs text-slate-600">
                <h2 className="text-sm font-black text-[#003d7c] uppercase tracking-wide">
                  {offerDoc.company.legalName}
                </h2>
                {offerDoc.company.addressLines.map((addr) => (
                  <p key={addr}>{addr}</p>
                ))}
                <p>Tel: {offerDoc.company.telephone} | Fax: {offerDoc.company.fax}</p>
                <p className="text-blue-700 font-medium">{offerDoc.company.email} | {offerDoc.company.website}</p>
              </div>
            </div>

            <div className="relative overflow-hidden rounded-none bg-brand-500 from-[#072A4C] to-[#003d7c] px-4 py-3 text-white text-right max-w-xs shadow-sm">
              <p className="text-xs font-bold uppercase tracking-wider text-blue-200">
                {ENERGYA_COMMERCIAL_OFFER_TEMPLATE.hero.lines.join(' · ')}
              </p>
              <p className="text-[10px] text-slate-300 font-semibold tracking-tight mt-0.5">
                {ENERGYA_COMMERCIAL_OFFER_TEMPLATE.hero.caption}
              </p>
            </div>
          </div>

          {/* Document Title & Metadata Box */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div>
              <h1 className="text-2xl font-black text-[#003d7c] tracking-tight uppercase">
                {offerDoc.draft ? 'Draft Commercial Offer' : 'Commercial Offer'}
              </h1>
              <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mt-0.5">
                Technical &amp; Commercial Quotation
              </p>
              {offerDoc.draft && (
                <p data-testid="offer-draft-marking" className="mt-1 text-xs font-black uppercase tracking-wide text-red-700">
                  {draftOfferMarking()} The quotation number is given when Sales issues the offer.
                </p>
              )}
            </div>

            <div className="flex border border-slate-300 rounded-none overflow-hidden divide-x divide-slate-300 text-xs bg-slate-50/60 shadow-sm">
              <div className="px-3.5 py-2 text-center">
                <p className="text-[10px] uppercase font-bold text-slate-400">Quotation No.</p>
                <p className="font-mono font-black text-[#003d7c] text-xs mt-0.5">
                  {quoteNumberText}
                </p>
              </div>
              <div className="px-3.5 py-2 text-center">
                <p className="text-[10px] uppercase font-bold text-slate-400">Date</p>
                <p className="font-bold text-slate-800 text-xs mt-0.5">{quoteDate}</p>
              </div>
              <div className="px-3.5 py-2 text-center">
                <p className="text-[10px] uppercase font-bold text-slate-400">Validity</p>
                <p className="font-bold text-emerald-700 text-xs mt-0.5">{presentText(offerDoc.validityLabel)}</p>
              </div>
            </div>
          </div>

          {/* To / From Parties Grid & Greeting Box */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="rounded-none border border-slate-200 bg-slate-50/40 p-4 space-y-1">
              <p className="font-bold text-[11px] uppercase tracking-wider text-slate-400">To</p>
              <p className="font-bold text-sm text-[#003d7c]">{presentText(offerDoc.customer.customerName)}</p>
              <p className="font-bold text-xs text-slate-700 uppercase tracking-wide">{destinationDisplay}</p>
              <p className="text-slate-600 font-medium">{presentText(offerDoc.customer.country)}</p>
              <p className="text-slate-700 pt-1">
                <span className="font-semibold">Attn:</span> {presentText(offerDoc.customer.contactPerson)}
              </p>
              <p className="text-slate-500">
                <span className="font-semibold">Your Ref.:</span> {presentText(offerDoc.customer.customerReference)}
              </p>
            </div>

            <div className="rounded-none border border-slate-200 bg-slate-50/40 p-4 space-y-1">
              <p className="font-bold text-[11px] uppercase tracking-wider text-slate-400">From</p>
              <p className="font-bold text-sm text-[#003d7c]">{offerDoc.from.companyName}</p>
              <p className="font-semibold text-slate-800">{presentText(offerDoc.customer.quotationOwner || offerDoc.from.name)}</p>
              <p className="text-slate-500 text-[11px]">{presentText(offerDoc.from.title)}</p>
              <div className="pt-1 text-[11px] text-slate-600 space-y-0.5">
                <p>@ {offerDoc.from.email}</p>
                <p>T {offerDoc.from.telephone}</p>
                <p>M {offerDoc.from.mobile}</p>
              </div>
            </div>

            <div className="rounded-none border border-blue-100 bg-blue-50/30 p-4 text-slate-700 text-[11.5px] leading-relaxed flex flex-col justify-between">
              <div>
                <p className="font-bold text-slate-900 mb-1">{offerDoc.greeting.salutation}</p>
                <p className="whitespace-pre-line">{offerDoc.greeting.body}</p>
              </div>
              <div className="pt-2 text-[11px] border-t border-blue-200/50 mt-2">
                <p className="font-semibold text-slate-900">{offerDoc.greeting.signOff}</p>
                <p className="font-medium text-slate-700">
                  {offerDoc.greeting.signerTitle} · {offerDoc.greeting.companyName}
                </p>
              </div>
            </div>
          </div>

          {/* Section 1: COMMERCIAL OFFER Table */}
          <div className="space-y-2 pt-2">
            <h3 className="text-sm font-black text-[#003d7c] uppercase tracking-wide flex items-center gap-2">
              <span>1. Commercial Offer</span>
            </h3>

            <div className="overflow-x-auto rounded-none border border-slate-200 shadow-sm">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#003d7c] text-white text-[11px] font-bold uppercase tracking-wider">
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
                        <td className="py-3 px-3 text-center font-bold text-slate-500">{line.lineNumber}</td>
                        <td className="py-3 px-3">
                          <p className="font-bold text-slate-900">{main}</p>
                          {subtitle ? (
                            <p className="text-[11px] text-slate-500 font-mono mt-0.5">{subtitle}</p>
                          ) : null}
                        </td>
                        <td className="py-3 px-3 text-center font-mono font-medium">
                          {line.moqKm != null ? line.moqKm.toFixed(3) : NOT_SET}
                        </td>
                        <td className="py-3 px-3 text-center font-mono">
                          {line.cuWeightKgPerKm != null
                            ? line.cuWeightKgPerKm.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : '—'}
                        </td>
                        <td className="py-3 px-3 text-center font-mono">
                          {line.alWeightKgPerKm != null
                            ? line.alWeightKgPerKm.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-medium">
                          {line.unitSellingPrice != null
                            ? line.unitSellingPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : 'Unpriced'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-slate-900">
                          {line.lineTotal != null
                            ? line.lineTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : 'Unpriced'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="border-t-2 border-[#003d7c] bg-slate-50 font-sans text-xs">
                  <tr>
                    <td colSpan={5} className="py-2.5 px-3 font-semibold text-slate-700 text-right">
                      {offerDoc.productsTotalLabel}
                    </td>
                    <td colSpan={2} className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                      {currency} {resolvedProductsTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                  </tr>
                  <tr className="border-t border-slate-200">
                    <td colSpan={5} className="py-2.5 px-3 font-semibold text-slate-700 text-right">
                      {offerDoc.shippingLabel}
                    </td>
                    <td colSpan={2} className="py-2.5 px-3 text-right font-mono font-bold text-slate-900" data-testid="offer-freight-total">
                      {freightInCablePrices
                        ? CUSTOMER_FREIGHT_IN_CABLE_PRICES
                        : `${currency} ${freightCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </td>
                  </tr>
                  <tr className="bg-[#003d7c] text-white font-bold">
                    <td colSpan={5} className="py-3 px-3 font-black text-right uppercase tracking-wider text-xs text-white">
                      {offerDoc.grandTotalLabel}
                    </td>
                    <td colSpan={2} className="py-3 px-3 text-right font-mono font-black text-white text-sm">
                      {currency} {resolvedGrandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="text-[10px] text-slate-500 space-y-0.5 pt-1">
              {offerDoc.notes.map((note, idx) => (
                <p key={note} className={idx === offerDoc.notes.length - 1 ? 'font-bold text-red-600' : ''}>
                  {'*'.repeat(idx === 0 ? 1 : 2)} {note}
                </p>
              ))}
            </div>
          </div>

          {/* Section 2: TERMS & CONDITIONS (from canonical snapshot/draft document) */}
          <div className="space-y-3 pt-3 border-t border-slate-200">
            <h3 className="text-sm font-black text-[#003d7c] uppercase tracking-wide">
              2. Terms &amp; Conditions
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {offerDoc.terms.map((term, idx) => (
                <div
                  key={term.code}
                  className={`p-3 rounded-none border border-slate-200 bg-slate-50/40 space-y-1.5 ${
                    idx === 0 || idx === offerDoc.terms.length - 1 ? 'md:col-span-2' : ''
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-none bg-[#003d7c] text-white text-[10px] font-black">
                      {idx + 1}
                    </span>
                    <span className="font-bold text-slate-900 text-xs">
                      2.{idx + 1} {term.title}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{term.text}</p>
                  {term.code === 'PRICE_ADJUSTMENT' && (
                    <div className="p-2 rounded-none bg-white border border-slate-200 font-mono font-bold text-blue-900 text-center text-xs">
                      {offerDoc.priceAdjustment.formula}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Footer Branding Pillars */}
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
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
            <div className="text-right text-[11px] text-slate-400">
              <p className="font-bold text-slate-700">{offerDoc.footer.sloganLines.join(' · ')}</p>
              <p>{offerDoc.company.legalName} | {offerDoc.footer.documentLabel} · Page 1 of 1</p>
            </div>
          </div>
        </div>
        </div>
      </section>

      <TdsMultiDocumentPanel lines={lines} />

      <section className="vip-drum-schedule-panel rounded-none border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
          <div className="flex min-h-10 flex-1 items-center gap-2 text-sm font-bold text-slate-800">
            <FileText className="h-4 w-4 text-brand-600" />
            <span>Drum Schedule</span>
          </div>
          <button
            type="button"
            onClick={() => void downloadDrumSchedule()}
            disabled={!quotation || !jwtToken || drumScheduleBusy}
            title={quotation ? '' : 'Available once the quotation exists'}
            className="inline-flex items-center gap-1.5 rounded-none border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {drumScheduleBusy ? 'Preparing…' : 'Download Drum Schedule (PDF)'}
          </button>
        </div>
        {drumScheduleError && <p role="alert" className="px-3.5 pb-3 text-xs text-red-700">{drumScheduleError}</p>}
      </section>
    </div>
  );
};
