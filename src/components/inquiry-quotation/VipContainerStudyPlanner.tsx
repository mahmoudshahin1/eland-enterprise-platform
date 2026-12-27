import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Package, CheckCircle2, Sparkles } from 'lucide-react';
import { estimateCableGeometry, constructionFromLine } from '../../domain/cableGeometryEstimate';
import { useDrumMasterList } from '../common/DrumMasterSelect';
import { calculateDrumCapacity } from '../../domain/drumCapacityCalculator';
import { CONTAINER_SPECS, ContainerType } from '../customer/vipCableCatalogData';
import {
  calculateCertifiedContainerStudy,
  resolveDrumMasterPhysicalDimensions,
  CertifiedDrumInput,
  StuffingMethod,
  CertifiedStudySummary,
} from '../../domain/energyaCertifiedContainerStudyEngine';
import { VipContainerVisualizer } from './VipContainerVisualizer';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { inquiryFreightLabel, resolveInquiryCommercialTotals, resolveInquiryFreight } from '../../domain/inquiryGrandTotal';
import type { OfferFreightCoverage } from '../../domain/offerFreightCoverage';
import { useAuth } from '../../context/AuthContext';
import { loadAuthoritativeCableCatalog } from '../../services/masterDataApiService';
import { resolveLineCableEngineering } from './InquiryDrumPlanWorkflow';

interface VipContainerStudyPlannerProps {
  inquiryId: string;
  totalDrums: number;
  totalLengthMeters: number;
  destination?: string | null;
  incoterm?: string | null;
  selectedContainerType?: ContainerType;
  /** True when the inquiry already stores a container choice; otherwise the optimal one is selected and saved. */
  hasSavedSelection?: boolean;
  /** Container count stored with the saved selection; re-saved when the drums now need a different count. */
  savedContainerCount?: number | null;
  /** Saves the selection right away (no separate confirm step). */
  onSelectContainerType: (type: ContainerType, containerCount: number) => void;
  /**
   * The sea freight of the calculated price on the page. When given, the study shows the container that price uses
   * (selectedContainerType) and these figures, and opening it changes nothing; only a click saves another container.
   */
  calculatedFreight?: { freightTotal: number | null; freightIncludedInPrices?: boolean } | null;
  isEditable?: boolean;
  lines?: any[];
  inquiry?: any;
  /** Products total from the last calculation; null while the inquiry needs recalculation. */
  productsTotal?: number | null;
  currency?: string | null;
  /**
   * Freight already inside the cable prices (inquiry.commercialFreightCoverage): the Products + Sea Freight = Grand
   * Total chips add no estimate for it. The per-type estimates that pick the cheapest container stay as they are.
   */
  freightCoverage?: OfferFreightCoverage | null;
  /** An ordinary customer picks the container by its size and fit: no freight figure, and no total that gives it away. */
  hideFreight?: boolean;
}

const CONTAINER_KEYS: ContainerType[] = ['20STD', '40STD', '40HQ', '40OT'];

export const VipContainerStudyPlanner: React.FC<VipContainerStudyPlannerProps> = ({
  totalDrums,
  totalLengthMeters,
  destination,
  incoterm,
  selectedContainerType,
  hasSavedSelection = false,
  savedContainerCount = null,
  onSelectContainerType,
  calculatedFreight = null,
  isEditable = true,
  lines,
  inquiry,
  productsTotal = null,
  currency,
  freightCoverage = null,
  hideFreight = false,
}) => {
  const [stuffingMethod, setStuffingMethod] = useState<StuffingMethod>('Rolling');

  // 1. Physical drums from the inquiry lines' drum schedules
  const effectiveLines = useMemo(() => lines || inquiry?.lines || [], [lines, inquiry]);

  // Cable weight (kg/km) per material from Cable Master — the same source the drum modal uses, so the
  // study never falls back to a guessed weight when the line itself does not carry one.
  const { jwtToken } = useAuth();
  const [catalogWeights, setCatalogWeights] = useState<Record<string, number>>({});
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const materialKey = effectiveLines.map((l: { materialNumber?: string }) => l.materialNumber || '').join('|');
  useEffect(() => {
    if (!jwtToken || !materialKey) return;
    let ignore = false;
    const wanted = new Set(materialKey.split('|').filter(Boolean));
    void loadAuthoritativeCableCatalog(jwtToken)
      .then((catalog) => {
        if (ignore) return;
        const next: Record<string, number> = {};
        for (const row of catalog.data) {
          const weight = Number(row.approxWeightKgKm);
          if (wanted.has(row.cableCode) && Number.isFinite(weight) && weight > 0) next[row.cableCode] = weight;
        }
        setCatalogWeights(next);
        setCatalogLoaded(true);
      })
      .catch(() => {
        if (!ignore) setCatalogLoaded(true);
      });
    return () => {
      ignore = true;
    };
  }, [jwtToken, materialKey]);

  // rc8: real Drum Master dimensions (flange, outer width, empty weight) when the drum is known.
  const drumMaster = useDrumMasterList(true);
  const physicalDrum = (code: string, cuttingLengthM: number, weightKgKm: number) => {
    const d = drumMaster.find((x) => x.drumCode === code || x.description === code);
    const fallback = resolveDrumMasterPhysicalDimensions(code, cuttingLengthM, weightKgKm);
    if (!d || !(Number(d.flange) > 0)) return fallback;
    const tare = Number(d.emptyDrumNetWeightKg) > 0 ? Number(d.emptyDrumNetWeightKg) : Math.round(Number(d.flange) * 0.15);
    const cableKg = Math.round((cuttingLengthM / 1000) * weightKgKm);
    return { flangeMm: Number(d.flange), widthMm: Number(d.outerWidth) || fallback.widthMm, tareWeightKg: tare, grossWeightKg: cableKg + tare };
  };

  const drumInputs = useMemo<CertifiedDrumInput[]>(() => {
    const list: CertifiedDrumInput[] = [];
    for (const line of effectiveLines) {
      const schedule = parseInquiryDrumSchedule(line.drumSchedule);
      // rc8: measured weight first; otherwise the engineering estimate from the cable's construction
      // (never a fixed 3 500 / 6 532 kg/km, which put one 0.5 mm² drum per container).
      const approxWeight =
        resolveLineCableEngineering(line).approxWeightKgKm ||
        catalogWeights[line.materialNumber] ||
        line.cableSpecs?.weightKgKm ||
        line.weightKgKm ||
        estimateCableGeometry(constructionFromLine(line))?.weightKgKm ||
        3500;
      if (schedule && schedule.rows && schedule.rows.length > 0) {
        for (const row of schedule.rows) {
          const dims = physicalDrum(row.drumCode, row.cuttingLengthM || 500, approxWeight);
          list.push({
            drumCode: row.drumCode,
            flangeMm: dims.flangeMm,
            widthMm: dims.widthMm,
            grossWeightKg: dims.grossWeightKg,
            quantity: row.noOfDrums || 1,
            cuttingLengthM: row.cuttingLengthM,
            cableDesc: line.cableDescription || line.description,
            cableCode: line.materialNumber || line.itemCode,
          });
        }
      }
    }
    // rc8: lines without a drum schedule are planned from their own data — no fixed default drum or weight:
    // drums = the line's drum count (or the fewest drums that hold the length), each on the smallest Drum Master
    // drum whose capacity (diameter + weight of THIS cable) holds the cutting length.
    for (const line of effectiveLines) {
      const schedule = parseInquiryDrumSchedule(line.drumSchedule);
      if (schedule && schedule.rows && schedule.rows.length > 0) continue;
      const lengthM = Number(line.requestedLengthMeters) || 0;
      if (!(lengthM > 0)) continue;
      const geo = estimateCableGeometry(constructionFromLine(line));
      const eng = resolveLineCableEngineering(line);
      const weight = eng.approxWeightKgKm || catalogWeights[line.materialNumber] || geo?.weightKgKm || 0;
      const diameter = eng.cableDiameterMm || geo?.outerDiameterMm || 0;
      const statedDrums = Math.max(0, Math.round(Number(line.requestedQuantity) || 0));
      const statedCut = Number(line.cuttingLengthMeters) || 0;
      const sorted = [...drumMaster].filter((d) => Number(d.flange) > 0).sort((a, b) => Number(a.flange) - Number(b.flange));
      const capacityOf = (d: (typeof sorted)[number]) =>
        weight > 0 && diameter > 0
          ? calculateDrumCapacity(
              { drumCode: d.drumCode, flange: Number(d.flange), barrel: Number(d.barrel), innerWidth: Number(d.innerWidth), clearanceMm: d.clearanceMm ?? null, maxLoadKg: d.maxWeight ?? null, emptyDrumNetWeightKg: d.emptyDrumNetWeightKg ?? null },
              { cableDiameterMm: diameter, approxWeightKgKm: weight }
            ).maximumUsableLengthMeters || 0
          : Number(d.capacity) || 0;
      let drums = statedDrums > 1 || statedCut > 0 ? Math.max(1, statedDrums) : 0;
      let cut = drums > 0 ? (statedCut > 0 ? statedCut : lengthM / drums) : 0;
      let drum = sorted.find((d) => capacityOf(d) >= (cut || lengthM));
      if (!drums) {
        // Fewest drums on the largest drum that holds a reasonable length.
        const biggest = sorted[sorted.length - 1];
        const maxLen = biggest ? capacityOf(biggest) : 0;
        drums = maxLen > 0 ? Math.max(1, Math.ceil(lengthM / maxLen)) : 1;
        cut = lengthM / drums;
        drum = sorted.find((d) => capacityOf(d) >= cut) || biggest;
      }
      const code = drum?.drumCode || 'EWD1700-10';
      const dims = physicalDrum(code, cut, weight || 3500);
      list.push({
        drumCode: code,
        flangeMm: dims.flangeMm,
        widthMm: dims.widthMm,
        grossWeightKg: dims.grossWeightKg,
        quantity: drums,
        cuttingLengthM: Math.round(cut),
        cableDesc: line.cableDescription || line.description,
        cableCode: line.materialNumber || line.itemCode,
      });
    }
    return list;
  }, [effectiveLines, totalDrums, totalLengthMeters, catalogWeights, drumMaster]);

  // 2. Certified Container Study (Container Study.xlsm parity)
  const studySummary = useMemo<CertifiedStudySummary>(
    () => calculateCertifiedContainerStudy(drumInputs, stuffingMethod, 26000),
    [drumInputs, stuffingMethod]
  );

  // 3. Selection: the saved choice (or the one the calculated price uses), else the optimal container.
  const priced = calculatedFreight != null;
  const followPage = hasSavedSelection || priced;
  const initialType: ContainerType =
    followPage && selectedContainerType && CONTAINER_SPECS[selectedContainerType]
      ? selectedContainerType
      : studySummary.optimalContainerType;
  const [activeType, setActiveType] = useState<ContainerType>(initialType);

  useEffect(() => {
    if (followPage && selectedContainerType && CONTAINER_SPECS[selectedContainerType]) {
      setActiveType(selectedContainerType);
    }
  }, [selectedContainerType, followPage]);

  // rc7: one plan per container type, every container of that type (the header, the 3D view and the count all
  // follow the SELECTED type; the engine's own mix stays the "Optimal" suggestion).
  const studyByType = useMemo(() => {
    const out: Partial<Record<ContainerType, CertifiedStudySummary>> = {};
    for (const type of CONTAINER_KEYS) {
      const payload = CONTAINER_SPECS[type]?.maxPayloadKg || 26000;
      out[type] = calculateCertifiedContainerStudy(drumInputs, stuffingMethod, Math.min(26000, payload), type as '20STD' | '40STD' | '40HQ' | '40OT');
    }
    return out;
  }, [drumInputs, stuffingMethod]);

  const getContainerDetails = (type: ContainerType) => {
    const spec = CONTAINER_SPECS[type] || CONTAINER_SPECS['40HQ'];
    const engineContainers = (studyByType[type] || studySummary).containers.filter((c) => c.typeCodeKey === type);

    let containersRequired: number;
    if (engineContainers.length > 0) {
      containersRequired = engineContainers.length;
    } else {
      const maxDrums = spec?.maxDrums || 12;
      containersRequired = Math.max(1, Math.ceil((totalDrums || 1) / maxDrums));
    }

    const freightTotals = resolveInquiryCommercialTotals({
      productsTotal: 0,
      containerType: type,
      destination,
      containerCount: containersRequired,
      defaultUnitFreightUsd: spec?.freightEst || 4200,
    });
    const totalFreight = freightTotals.freightTotal || 0;
    const unitFreight = containersRequired > 0 ? totalFreight / containersRequired : 0;

    // Load factors of THIS container type: the engine's figures when it planned this type, else the same
    // ratios (cargo / capacity of all containers of this type) computed from the drums.
    let cwlePercent: number;
    let cllePercent: number;
    if (engineContainers.length > 0) {
      cwlePercent = Math.round(engineContainers.reduce((acc, c) => acc + c.cwlePercent, 0) / engineContainers.length);
      cllePercent = Math.round(engineContainers.reduce((acc, c) => acc + c.cllePercent, 0) / engineContainers.length);
    } else {
      const lengthM = type === '20STD' ? 5.9 : 12.03;
      let occupiedLengthM = 0;
      let grossKg = 0;
      for (const drum of drumInputs) {
        const qty = Math.max(0, Number(drum.quantity) || 0);
        occupiedLengthM += qty * Math.max(0.1, Number(drum.flangeMm || 1000) / 1000);
        grossKg += qty * Math.max(0, Number(drum.grossWeightKg) || 0);
      }
      cllePercent = Math.min(100, Math.round((occupiedLengthM / (containersRequired * lengthM)) * 100));
      cwlePercent = spec?.maxPayloadKg ? Math.min(100, Math.round((grossKg / (containersRequired * spec.maxPayloadKg)) * 100)) : 0;
    }

    return { spec, containersRequired, unitFreight, totalFreight, cwlePercent, cllePercent };
  };

  const currentDetails = getContainerDetails(activeType);

  /**
   * rc8: the best container for THESE drums — the lowest total freight (fewest containers when freight is unknown),
   * then the fuller containers. Re-computed whenever the drums of the inquiry change.
   */
  const bestType = useMemo<ContainerType>(() => {
    if (drumInputs.length === 0) return studySummary.optimalContainerType;
    const scored = CONTAINER_KEYS.map((type) => {
      const d = getContainerDetails(type);
      return { type, freight: d.totalFreight > 0 ? d.totalFreight : Number.POSITIVE_INFINITY, count: d.containersRequired, load: d.cwlePercent + d.cllePercent };
    });
    scored.sort((a, b) => a.freight - b.freight || a.count - b.count || b.load - a.load);
    return scored[0]?.type ?? studySummary.optimalContainerType;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studyByType, drumInputs, destination]);

  // Automatic mode: the selection follows the best container until the user picks one by hand.
  const manualKey = inquiry?.id ? `eq.container.manual.${inquiry.id}` : null;
  const [autoMode, setAutoMode] = useState<boolean>(() => {
    try {
      return !(manualKey && localStorage.getItem(manualKey) === '1');
    } catch {
      return true;
    }
  });

  // A saved plan keeps its container type, but its count follows the drums (e.g. after the cable weight
  // or the drum schedule changed), so freight and totals never use a stale count.
  useEffect(() => {
    if (priced || autoMode || !hasSavedSelection || !isEditable || drumInputs.length === 0) return;
    if (jwtToken && materialKey && !catalogLoaded) return;
    if (savedContainerCount != null && savedContainerCount === currentDetails.containersRequired) return;
    onSelectContainerType(activeType, currentDetails.containersRequired);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSavedSelection, isEditable, catalogLoaded, activeType, currentDetails.containersRequired, savedContainerCount]);

  const handleSelect = (type: ContainerType) => {
    if (!isEditable) return;
    setAutoMode(type === bestType);
    try {
      if (manualKey) {
        if (type === bestType) localStorage.removeItem(manualKey);
        else localStorage.setItem(manualKey, '1');
      }
    } catch {
      /* the choice is still saved on the inquiry */
    }
    setActiveType(type);
    onSelectContainerType(type, getContainerDetails(type).containersRequired);
  };

  // rc8: nothing chosen by hand → the best container is selected (and saved) and follows every change of the drums.
  // The count is a dependency too: it can change (Drum Master sizes arriving) while the type and drum rows do not.
  const bestCount = getContainerDetails(bestType).containersRequired;
  useEffect(() => {
    if (priced || !autoMode || !isEditable || drumInputs.length === 0) return;
    if (jwtToken && materialKey && !catalogLoaded) return;
    const details = getContainerDetails(bestType);
    if (activeType === bestType && hasSavedSelection && savedContainerCount === details.containersRequired) return;
    setActiveType(bestType);
    onSelectContainerType(bestType, details.containersRequired);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoMode, isEditable, drumInputs.length, bestType, bestCount, catalogLoaded]);

  const money = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // Every group's freight is already inside the cable prices: the estimate is shown for the plan only.
  const freightInCablePrices = Boolean(freightCoverage?.allGroupsCosted);
  const productsKnown = productsTotal != null && Number.isFinite(productsTotal);
  // The chips' freight: the selected plan's estimate, without the freight already inside the cable prices.
  // For the container of a calculated price the study shows the page's own freight, never a second figure.
  const pageFreight = calculatedFreight?.freightTotal != null && activeType === selectedContainerType ? calculatedFreight : null;
  const chipFreight = pageFreight
    ? { freightTotal: pageFreight.freightTotal as number, freightIncludedInPrices: Boolean(pageFreight.freightIncludedInPrices) }
    : resolveInquiryFreight({
        containerType: activeType,
        destination,
        containerCount: currentDetails.containersRequired,
        defaultUnitFreightUsd: currentDetails.spec?.freightEst || 4200,
        freightCoverage,
      });

  return (
    <div className="space-y-6">
      {/* 1. Container loading view */}
      <VipContainerVisualizer
        studySummary={studyByType[activeType] || studySummary}
        stuffingMethod={stuffingMethod}
        onChangeStuffingMethod={setStuffingMethod}
        selectedContainerType={activeType}
      />

      {/* 2. Container cards: a click selects and saves the container type */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="eq-h2 flex items-center gap-1.5">
            <Package className="h-4 w-4 text-blue-600" />
            <span>Container Type for Quotation & Shipping Plan</span>
          </h4>
          <span className="flex flex-wrap items-center gap-3 text-[13px] text-muted font-medium">
            {isEditable && (
              <label className="flex items-center gap-1.5 text-slate-700" title="The container follows the drums of the inquiry until you pick one by hand.">
                <input
                  type="checkbox"
                  checked={autoMode}
                  onChange={(e) => {
                    setAutoMode(e.target.checked);
                    try {
                      if (manualKey) {
                        if (e.target.checked) localStorage.removeItem(manualKey);
                        else localStorage.setItem(manualKey, '1');
                      }
                    } catch {
                      /* ignore */
                    }
                  }}
                  data-testid="container-auto"
                />
                Choose the best container automatically
              </label>
            )}
            <span>
              Destination: <strong className="text-slate-800">{destination || '—'}</strong> ({incoterm || 'DAP'})
            </span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
          {CONTAINER_KEYS.map((type) => {
            const { spec, containersRequired, unitFreight } = getContainerDetails(type);
            const isSelected = activeType === type;
            const isOptimal = bestType === type;

            return (
              <button
                type="button"
                key={type}
                disabled={!isEditable}
                aria-pressed={isSelected}
                onClick={() => handleSelect(type)}
                className={`text-start rounded-panel border-2 p-3.5 transition-all space-y-3 relative ${isEditable ? 'cursor-pointer' : 'cursor-default'} ${
                  isSelected
                    ? 'border-brand-500 bg-tint'
                    : 'border-slate-200 bg-white hover:border-blue-300 hover:bg-slate-50/80'
                }`}
              >
                {isOptimal && (
                  <span className="absolute -top-2.5 right-3 rounded-chip bg-success-50 text-success-700 text-[12px] font-semibold px-2 py-0.5 flex items-center gap-1">
                    <Sparkles className="h-2.5 w-2.5" />
                    <span>Best fit</span>
                  </span>
                )}

                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`p-2 rounded-field ${isSelected ? 'bg-white text-brand-500' : 'bg-brand-50 text-brand-500'}`}>
                      <Package className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="font-semibold text-[13px] text-slate-900">{spec.name}</p>
                      <p className="text-[12px] text-muted tabular-nums">{spec.dims}</p>
                    </div>
                  </div>
                  {isSelected ? (
                    <CheckCircle2 className="h-5 w-5 text-blue-600" />
                  ) : (
                    <div className="h-4 w-4 rounded-field border border-slate-300" />
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 text-[12px] pt-1 border-t border-slate-100">
                  <div>
                    <span className="text-muted block">Max Payload:</span>
                    <span className="font-semibold text-slate-700 tabular-nums">{(spec.maxPayloadKg / 1000).toFixed(1)} t</span>
                  </div>
                  <div>
                    <span className="text-muted block">Internal Volume:</span>
                    <span className="font-semibold text-slate-700 tabular-nums">{spec.volumeM3} m³</span>
                  </div>
                  <div>
                    <span className="text-muted block">Door Height:</span>
                    <span className="font-semibold text-slate-700 tabular-nums">{type === '40HQ' ? '2.58 m' : '2.28 m'}</span>
                  </div>
                  {!hideFreight && (
                    <div>
                      <span className="text-muted block">Freight / Unit:</span>
                      <span className="font-semibold text-brand-700 tabular-nums">${unitFreight.toLocaleString()}</span>
                    </div>
                  )}
                </div>

                <div className="rounded-field bg-slate-50 p-2 text-[12px] text-slate-600 flex justify-between items-center">
                  <span>Containers Needed:</span>
                  <span className="font-semibold tabular-nums text-slate-800">
                    {containersRequired} &times; {type}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Shipping plan summary of the selected container */}
      <div className="eq-panel eq-panel-pad space-y-1">
        <p className="eq-h2">
          Shipping Plan: <span className="text-blue-700 tabular-nums">{currentDetails.spec.name}</span>
        </p>
        <div className="flex flex-wrap items-center gap-3 text-[13px] text-slate-600">
          <span>
            Container Count:{' '}
            <strong className="text-slate-900 tabular-nums">
              {currentDetails.containersRequired} {currentDetails.containersRequired === 1 ? 'Container' : 'Containers'}
            </strong>
          </span>
          <span>•</span>
          <span>
            Weight Load (CWLE): <strong className="text-emerald-700 tabular-nums">{currentDetails.cwlePercent}%</strong>
          </span>
          <span>•</span>
          <span>
            Length Load (CLLE): <strong className="text-brand-700 tabular-nums">{currentDetails.cllePercent}%</strong>
          </span>
          {!hideFreight && (
            <>
              <span>•</span>
              <span>
                Estimated Sea Freight:{' '}
                <strong className="text-brand-800 tabular-nums font-semibold">${(pageFreight ? chipFreight.freightTotal : currentDetails.totalFreight).toLocaleString()} USD</strong>
                {freightInCablePrices && (
                  <span className="ml-1 text-[12px] text-muted" data-testid="planner-freight-in-prices">
                    (in cable prices)
                  </span>
                )}
              </span>
            </>
          )}
        </div>

        {!hideFreight && (
          <div className="pt-2 mt-2 border-t border-slate-100 flex flex-wrap items-center gap-2 text-[13px]">
            <span className="px-2 py-0.5 rounded-chip bg-slate-100 text-slate-700 tabular-nums text-[12px]">
              Products Total: <strong>{productsKnown ? `$${money(productsTotal as number)}` : '—'}</strong>
            </span>
            <span className="text-muted font-semibold">+</span>
            <span className="px-2 py-0.5 rounded-chip bg-blue-50 text-blue-700 tabular-nums text-[12px] border border-blue-200">
              Sea Freight ({activeType}): <strong>{inquiryFreightLabel(chipFreight, (n) => `$${money(n)}`)}</strong>
            </span>
            <span className="text-muted font-semibold">=</span>
            <span className="px-2.5 py-0.5 rounded-chip bg-emerald-50 text-emerald-800 tabular-nums font-semibold text-[12px] border border-emerald-200">
              Grand Total ({incoterm || 'DAP'} {destination || '—'}):{' '}
              <strong>
                {productsKnown ? `$${money((productsTotal as number) + chipFreight.freightTotal)} ${currency || 'USD'}` : '—'}
              </strong>
            </span>
            {!productsKnown && <span className="text-[12px] font-semibold text-amber-700">Recalculate to update totals</span>}
          </div>
        )}
      </div>
    </div>
  );
};
