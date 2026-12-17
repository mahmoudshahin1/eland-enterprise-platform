import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Box } from 'lucide-react';
import type { StuffingMethod } from '../../domain/energyaCertifiedContainerStudyEngine';
import type { ContainerType } from '../customer/vipCableCatalogData';
import type {
  MarketRegion,
  TechnicalContainerPlan,
  TechnicalContainerStudyStamp,
  TechnicalDrumInfo,
  TechnicalLine,
} from '../../services/quotationFlowApiService';
import {
  CONTAINER_TYPES,
  bestContainerType,
  containerPlanNeedsRecording,
  containerStudyInputs,
  containerStudyTotals,
  containerTypePlans,
} from './TechQuoteContainerModel';
import { TechQuoteContainerCards, TechQuoteContainerDrums, TechQuoteContainerTotals } from './TechQuoteContainerCards';

// The 3D view (three.js) loads only once the study is shown.
const VipContainerVisualizer = lazy(() => import('../inquiry-quotation/VipContainerVisualizer').then((m) => ({ default: m.VipContainerVisualizer })));

export interface TechQuoteContainerStudyProps {
  inquiryId: string;
  /** Export (and not Ex-Works): the study is expected. Local and Ex-Works usually need none. */
  shownByDefault: boolean;
  hiddenReason?: 'LOCAL' | 'EX_WORKS' | null;
  marketRegion: MarketRegion | null;
  canEdit: boolean;
  /** When the plan was last recorded, the plan itself, and whether the drums changed since. */
  stamp: TechnicalContainerStudyStamp | null | undefined;
  lines: TechnicalLine[];
  drums: Record<string, TechnicalDrumInfo> | undefined;
  /** The engineer showed the study or picked a container: the page records the plan. */
  onCalculated: (plan: TechnicalContainerPlan | null) => void;
}

const INTRO: Record<'EXPORT' | 'LOCAL' | 'EX_WORKS', string> = {
  EXPORT: 'Export quotation: show the container study to put the drums of every cable into containers.',
  LOCAL: 'Local quotation: usually no container study is needed.',
  EX_WORKS: 'Ex-Works: the customer collects, so usually no container study is needed.',
};

const isContainerType = (v: unknown): v is ContainerType => CONTAINER_TYPES.includes(v as ContainerType);

/**
 * The container study under the cable grid, worked out in the browser the Eland way: the fixed container
 * sizes, the drums of every cable put into each size, the best size picked automatically (fewest
 * containers, no freight), and the full 3D loading view. It appears when the button is pressed.
 */
export const TechQuoteContainerStudy: React.FC<TechQuoteContainerStudyProps> = ({ shownByDefault, hiddenReason, canEdit, stamp, lines, drums, onCalculated }) => {
  const [shown, setShown] = useState(false);
  const [stuffing, setStuffing] = useState<StuffingMethod>('Rolling');
  const savedType = stamp?.plan?.selected && isContainerType(stamp.plan.containerTypeCode) ? stamp.plan.containerTypeCode : null;
  const [picked, setPicked] = useState<ContainerType | null>(savedType);
  const recordWhenReady = useRef(false);

  const inputs = useMemo(() => (shown ? containerStudyInputs(lines, drums) : null), [shown, lines, drums]);
  const plans = useMemo(() => (inputs && inputs.drums.length ? containerTypePlans(inputs.drums, stuffing) : []), [inputs, stuffing]);
  const best = bestContainerType(plans);
  const selected: ContainerType | null = picked ?? best;
  const plan = plans.find((p) => p.type === selected) ?? null;
  const totals = useMemo(() => (inputs ? containerStudyTotals(inputs.drums) : null), [inputs]);

  /** Records the plan; `always` for the engineer's own "Record this plan", else only when it changed. */
  const record = (type: ContainerType | null, chosen: boolean, always = false) => {
    const p = plans.find((x) => x.type === type);
    if (!canEdit || !p || p.containers < 1) return;
    const next = { containerTypeCode: p.type, containers: p.containers, selected: chosen };
    if (!always && !containerPlanNeedsRecording(stamp, next)) return;
    onCalculated(next);
  };

  // Showing the study records the plan the engineer sees, once it is worked out, unless the same plan is
  // already recorded and still up to date.
  useEffect(() => {
    if (!recordWhenReady.current || !shown || !inputs) return;
    recordWhenReady.current = false;
    if (plan) record(plan.type, picked !== null && picked !== best);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, inputs, plan]);

  const show = () => {
    recordWhenReady.current = true;
    setShown(true);
  };

  const choose = (type: ContainerType) => {
    const manual = type !== best;
    setPicked(manual ? type : null);
    record(type, manual);
  };

  const intro = INTRO[shownByDefault ? 'EXPORT' : hiddenReason ?? 'LOCAL'];

  return (
    <section className="eq-card space-y-3 p-4" data-testid="techquote-container">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-bold text-[#002f60]">Containers</h2>
          {stamp?.stale && (
            <span className="inline-flex items-center gap-1 border border-[#f05335] bg-orange-50 px-2 py-0.5 text-[12px] font-semibold text-[#f05335]" data-testid="techquote-container-stale">
              <AlertTriangle className="h-3.5 w-3.5" /> Out of date: the drums changed
            </span>
          )}
          {stamp && !stamp.stale && (
            <span className="text-[12px] text-slate-500">
              {stamp.plan ? `${stamp.plan.containers} × ${stamp.plan.containerTypeCode}` : 'Calculated'} · {new Date(stamp.calculatedAt).toLocaleString()}
              {stamp.calculatedBy ? ` by ${stamp.calculatedBy}` : ''}
            </span>
          )}
        </div>
        {shown && (
          <div className="flex items-center gap-3">
            {canEdit && stamp?.stale && plan && (
              <button type="button" className="eq-btn2" onClick={() => record(plan.type, picked !== null, true)} data-testid="techquote-container-record">
                Record this plan
              </button>
            )}
            <button type="button" className="text-[12px] text-[#0050a2] underline" onClick={() => setShown(false)}>
              Hide
            </button>
          </div>
        )}
      </div>

      {!shown ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[12px] text-slate-500">{intro}</p>
          <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={show} data-testid="techquote-show-container">
            <Box className="h-3.5 w-3.5" /> Show container study
          </button>
        </div>
      ) : (
        <div className="space-y-4" data-testid="techquote-container-plan">
          {inputs && inputs.linesWithoutDrums.length > 0 && (
            <p className="text-[12px] text-[#f05335]" role="status">
              Line{inputs.linesWithoutDrums.length === 1 ? '' : 's'} {inputs.linesWithoutDrums.join(', ')} {inputs.linesWithoutDrums.length === 1 ? 'has' : 'have'} no drums yet and{' '}
              {inputs.linesWithoutDrums.length === 1 ? 'is' : 'are'} not in the containers. Set them in Cutting &amp; Drums.
            </p>
          )}
          {inputs && inputs.linesWithoutWeight.length > 0 && (
            <p className="text-[12px] text-[#f05335]" role="status">
              Line{inputs.linesWithoutWeight.length === 1 ? '' : 's'} {inputs.linesWithoutWeight.join(', ')}: the cable has no weight, so only the empty drums are weighed.
            </p>
          )}
          {!plan || !totals ? (
            <p className="text-[13px] text-slate-600" data-testid="techquote-container-empty">
              No drums yet. Set the drums of each cable in Cutting &amp; Drums, then the containers are planned here.
            </p>
          ) : (
            <>
              <TechQuoteContainerTotals totals={totals} plan={plan} />
              <div data-testid="techquote-container-3d">
                <Suspense fallback={<p className="text-[12px] text-slate-500">Loading the 3D view…</p>}>
                  <VipContainerVisualizer studySummary={plan.summary} stuffingMethod={stuffing} onChangeStuffingMethod={setStuffing} selectedContainerType={plan.type} />
                </Suspense>
              </div>
              <div className="space-y-2">
                <h3 className="text-[12px] font-bold uppercase text-[#002f60]">Container size {picked === null ? '· chosen automatically' : '· chosen by hand'}</h3>
                <TechQuoteContainerCards plans={plans} selected={plan.type} best={best} onSelect={choose} />
              </div>
              <TechQuoteContainerDrums drums={inputs!.drums} />
            </>
          )}
        </div>
      )}
    </section>
  );
};
