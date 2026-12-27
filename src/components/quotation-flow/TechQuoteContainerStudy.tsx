import React, { Suspense, lazy, useState } from 'react';
import { AlertTriangle, ArrowUp, Box } from 'lucide-react';
import { Art3D } from '../ui/art3d/Art3D';
import type { StuffingMethod } from '../../domain/energyaCertifiedContainerStudyEngine';
import type { TechnicalContainerStudyStamp } from '../../services/quotationFlowApiService';
import { StateBadge, TechQuoteContainerCards, TechQuoteContainerTotals } from './TechQuoteContainerCards';
import { TechQuoteContainerArrange } from './TechQuoteContainerArrange';
import { TechQuoteContainerSave } from './TechQuoteContainerSave';
import { TechQuoteContainerStacking } from './TechQuoteContainerStacking';
import { TechQuoteContainerUnits } from './TechQuoteContainerUnits';
import { useContainerStudy } from './useContainerStudy';

// The 3D view (three.js) loads only once the study is shown.
const VipContainerVisualizer = lazy(() => import('../inquiry-quotation/VipContainerVisualizer').then((m) => ({ default: m.VipContainerVisualizer })));

export interface TechQuoteContainerStudyProps {
  inquiryId: string;
  token: string;
  /** Export (and not Ex-Works): the study is expected. Local and Ex-Works usually need none. */
  shownByDefault: boolean;
  hiddenReason?: 'LOCAL' | 'EX_WORKS' | null;
  canEdit: boolean;
  /** The plan saved on the quotation (when, by whom, its state) and whether the drums changed since. */
  stamp: TechnicalContainerStudyStamp | null | undefined;
  /** A plan was saved: the page reads the quotation again. */
  onSaved: () => Promise<void> | void;
  /** The quotation, for the study's own page head (path, title, picture) once it is shown. */
  head?: { number: string; customer: string | null; cables: number };
}

const INTRO: Record<'EXPORT' | 'LOCAL' | 'EX_WORKS', string> = {
  EXPORT: 'Export quotation: show the container study to put the drums of every cable into containers.',
  LOCAL: 'Local quotation: usually no container study is needed.',
  EX_WORKS: 'Ex-Works: the customer collects, so usually no container study is needed.',
};

/**
 * The container study under the cable grid (R13-8A). The server works it out from the quotation's own data and decides everything
 * that matters: the plans on offer, whether a plan is PRELIMINARY or FINAL and what is missing, and whether a drum CAN STACK,
 * CANNOT STACK or is NOT CHECKED. The engineer chooses a plan, may look at it stacked two high and confirm that, and saves it;
 * the server checks it again on save.
 */
export const TechQuoteContainerStudy: React.FC<TechQuoteContainerStudyProps> = ({ inquiryId, token, shownByDefault, hiddenReason, canEdit, stamp, onSaved, head }) => {
  const [shown, setShown] = useState(false);
  const [arranging, setArranging] = useState(false);
  const control = useContainerStudy(token, inquiryId, shown, onSaved);
  const { view, plan, option } = control;
  const intro = INTRO[shownByDefault ? 'EXPORT' : hiddenReason ?? 'LOCAL'];

  return (
    <section className="eq-card space-y-3 p-4" data-testid="techquote-container">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {shown && head && <Art3D kind="ship" className="h-[72px] w-[92px] flex-none" />}
        <div className="mr-auto flex min-w-0 flex-col gap-1">
          {shown && head && <p className="text-[13px] text-muted">Technical Office / {head.number} / Containers</p>}
          <h2 className={shown && head ? 'text-[30px] font-bold leading-tight text-ink' : 'eq-h2'}>Containers</h2>
          {shown && head && (
            <p className="text-[13px] text-muted">
              {[head.number, head.customer, `${head.cables} cable${head.cables === 1 ? '' : 's'}${view ? ` on ${view.units.filter((u) => u.kind === 'DRUM').length} drums` : ''}`].filter(Boolean).join(' · ')}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {stamp?.stale && (
            <span className="inline-flex items-center gap-1 border border-accent-500 bg-orange-50 px-2 py-0.5 text-[12px] font-semibold text-accent-700" data-testid="techquote-container-stale">
              <AlertTriangle className="h-3.5 w-3.5" /> Out of date: the drums changed
            </span>
          )}
          {stamp && !stamp.stale && (
            <span className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500" data-testid="techquote-container-saved-line">
              <StateBadge state={stamp.state ?? null} legacy={stamp.legacy} testId="techquote-container-saved-state" />
              {stamp.mix ?? (stamp.plan ? `${stamp.plan.containers} × ${stamp.plan.containerTypeCode}` : 'Calculated')} · saved {new Date(stamp.calculatedAt).toLocaleString()}
              {stamp.calculatedBy ? ` by ${stamp.calculatedBy}` : ''}
            </span>
          )}
          </div>
        </div>
        {shown && (
          <button type="button" className="eq-btn2 inline-flex items-center gap-1.5" onClick={() => setShown(false)}>
            <ArrowUp className="h-4 w-4" aria-hidden /> Hide
          </button>
        )}
      </div>

      {!shown ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[12px] text-slate-500">{intro}</p>
          <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => setShown(true)} data-testid="techquote-show-container">
            <Box className="h-3.5 w-3.5" /> Show container study
          </button>
        </div>
      ) : (
        <div className="space-y-4" data-testid="techquote-container-plan">
          {control.loading && !view && <p className="text-[12px] text-slate-500">Working out the containers…</p>}
          {control.error && (
            <p className="text-[12px] text-accent-700" role="alert" data-testid="techquote-container-error">
              {control.error}
            </p>
          )}
          {view && view.linesWithoutDrums.length > 0 && (
            <p className="text-[12px] text-accent-700" role="status">
              Line{view.linesWithoutDrums.length === 1 ? '' : 's'} {view.linesWithoutDrums.join(', ')} {view.linesWithoutDrums.length === 1 ? 'has' : 'have'} no drums yet and{' '}
              {view.linesWithoutDrums.length === 1 ? 'is' : 'are'} not in the containers. Set them in Cutting &amp; Drums.
            </p>
          )}
          {view && view.linesWithoutWeight.length > 0 && (
            <p className="text-[12px] text-accent-700" role="status">
              Line{view.linesWithoutWeight.length === 1 ? '' : 's'} {view.linesWithoutWeight.join(', ')}: the cable has no weight, so the weight of its drums is not known.
            </p>
          )}
          {view && view.unavailable.length > 0 && (
            <ul className="space-y-0.5 text-[12px] text-amber-800" data-testid="techquote-container-unavailable">
              {view.unavailable.map((u) => (
                <li key={u.typeCode}>
                  {u.typeCode} is not planned: {u.reasons.join('; ')}.
                </li>
              ))}
            </ul>
          )}
          {view && (!plan || !option) && !control.loading && view.units.length === 0 && (
            <p className="text-[13px] text-slate-600" data-testid="techquote-container-empty">
              No drums yet. Set the drums of each cable in Cutting &amp; Drums, then the containers are planned here.
            </p>
          )}
          {view && (!plan || !option) && !control.loading && view.units.length > 0 && (
            <p className="text-[13px] font-semibold text-accent-700" role="status" data-testid="techquote-container-no-plan">
              No plan passes the checks. The reasons are below; change the drums or the container data and the study is worked out again.
            </p>
          )}
          {view && view.rejected.length > 0 && (
            <div className="space-y-1 border border-accent-500 bg-orange-50 p-2 text-[12px] text-slate-800" data-testid="techquote-container-rejected">
              <p className="font-semibold text-accent-700">Plans the checks refused ({view.rejected.length}):</p>
              <ul className="list-disc space-y-0.5 pl-5">
                {view.rejected.map((r) => (
                  <li key={r.key} data-testid="techquote-container-rejected-plan">
                    <span className="font-semibold">{r.label}</span>: {r.violations.join(' ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {view && plan && option && (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <StateBadge state={plan.state} />
                <span className="text-[12px] text-slate-600">{plan.stacked ? 'Stacked two high (after you confirm it)' : 'One layer'}</span>
              </div>
              <TechQuoteContainerTotals plan={plan} units={view.units} />
              {/* The design: the view and the tables on the left; the plans, stacking and this plan beside them. */}
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_296px]">
                <div className="min-w-0 space-y-4">
              <div data-testid="techquote-container-3d">
                <Suspense fallback={<p className="text-[12px] text-slate-500">Loading the 3D view…</p>}>
                  <VipContainerVisualizer
                    studySummary={plan.summary}
                    stuffingMethod={view.stuffing as StuffingMethod}
                    onChangeStuffingMethod={control.setStuffing}
                    selectedContainerType={plan.containers[0]?.typeCode ?? '40HQ'}
                  />
                </Suspense>
                {view.units.some((u) => u.kind === 'PALLET') && <p className="mt-1 text-[12px] text-slate-500">The 3D view shows the drums; the pallets are in the table below.</p>}
              </div>
              <TechQuoteContainerUnits plan={plan} units={view.units} />
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="eq-btn2 font-semibold" onClick={() => setArranging((a) => !a)} aria-pressed={arranging} data-testid="techquote-arrange-open">
                  {arranging ? 'Close the arranging view' : 'Arrange by hand'}
                </button>
                <span className="text-[12px] text-slate-600">Move drums and pallets yourself, in the 3D view or with fields and keys. The checks stay on.</span>
              </div>
                </div>
                <aside className="space-y-4">
              <div className="space-y-2">
                <h3 className="text-[12px] font-bold text-ink">Plan {control.option?.recommended ? '· the recommended plan is selected' : '· chosen by hand'}</h3>
                <TechQuoteContainerCards options={view.options} selected={option.key} onSelect={control.choose} />
              </div>
              <TechQuoteContainerStacking option={option} control={control} note={view.stackingBasisNote} canEdit={canEdit && view.canEdit} />
              <TechQuoteContainerSave view={view} control={control} canEdit={canEdit && view.canEdit} />
                </aside>
              </div>
              {arranging && (
                <TechQuoteContainerArrange token={token} inquiryId={inquiryId} view={view} plan={plan} canEdit={canEdit && view.canEdit} adoptView={control.adoptView} onSaved={onSaved} onClose={() => setArranging(false)} />
              )}
              {view.history.length > 0 && (
                <details data-testid="techquote-container-history">
                  <summary className="cursor-pointer text-[12px] font-semibold text-slate-700">Saved plans ({view.history.length}, newest first; they are never changed or deleted)</summary>
                  <ul className="mt-1 space-y-0.5 text-[12px] text-slate-700">
                    {view.history.map((h) => (
                      <li key={h.at}>
                        {new Date(h.at).toLocaleString()} · {h.by ?? 'someone'} · {h.mix}
                        {h.stacked ? ', stacked' : ''} · {h.state ? h.state.toLowerCase() : ''}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
