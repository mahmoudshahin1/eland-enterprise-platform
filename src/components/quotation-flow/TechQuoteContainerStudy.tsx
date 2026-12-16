import React, { Suspense, lazy, useMemo, useState } from 'react';
import { AlertTriangle, Box } from 'lucide-react';
import { InquiryContainerStudyPanel } from '../inquiry-quotation/InquiryContainerStudyPanel';
import { calculateCertifiedContainerStudy, type StuffingMethod } from '../../domain/energyaCertifiedContainerStudyEngine';
import type { InquiryContainerStudyWorkspaceDto } from '../../services/inquiryContainerStudyApiService';
import type {
  MarketRegion,
  TechnicalContainerStudyStamp,
  TechnicalDrumInfo,
  TechnicalLine,
} from '../../services/quotationFlowApiService';
import { certifiedContainerKey, containerDrumInputs, containerDrumsRefreshToken } from './TechQuoteHelpers';

// The 3D view (three.js) loads only when there is a container to show.
const VipContainerVisualizer = lazy(() => import('../inquiry-quotation/VipContainerVisualizer').then((m) => ({ default: m.VipContainerVisualizer })));

export interface TechQuoteContainerStudyProps {
  inquiryId: string;
  /** Export (and not Ex-Works): shown straight away. Local and Ex-Works start hidden. */
  shownByDefault: boolean;
  hiddenReason?: 'LOCAL' | 'EX_WORKS' | null;
  marketRegion: MarketRegion | null;
  canEdit: boolean;
  /** When the containers were last calculated here, and whether the drums changed since. */
  stamp: TechnicalContainerStudyStamp | null | undefined;
  lines: TechnicalLine[];
  drums: Record<string, TechnicalDrumInfo> | undefined;
  /** Calculate succeeded: the page stamps the result so later changes mark it out of date. */
  onCalculated: () => void;
}

const HIDDEN_TEXT: Record<'LOCAL' | 'EX_WORKS', string> = {
  LOCAL: 'Local quotation: no container study needed by default.',
  EX_WORKS: 'Ex-Works: the customer collects, so no container study is needed by default.',
};

/** True when the study holds a calculated result. */
export function hasContainerResult(workspace: Pick<InquiryContainerStudyWorkspaceDto, 'study' | 'summary'> | null): boolean {
  return Boolean(workspace?.study?.currentResultId || workspace?.summary?.estimatedContainers);
}

/** The container type the 3D view shows: the one selected, else the recommended one. */
export function shownContainerType(workspace: Pick<InquiryContainerStudyWorkspaceDto, 'options' | 'summary'> | null): string | null {
  if (!workspace) return null;
  return workspace.options.find((o) => o.selected)?.typeCode ?? workspace.summary.recommendedTypeCode ?? null;
}

/**
 * The container study under the cable grid: the existing inquiry container panel (no shipping cost),
 * with the 3D loading view of the selected container. Nothing is calculated by itself. When a cable or
 * a drum changes after the calculation, the result is marked out of date.
 */
export const TechQuoteContainerStudy: React.FC<TechQuoteContainerStudyProps> = ({
  inquiryId,
  shownByDefault,
  hiddenReason,
  marketRegion,
  canEdit,
  stamp,
  lines,
  drums,
  onCalculated,
}) => {
  const [revealed, setRevealed] = useState(false);
  const [workspace, setWorkspace] = useState<InquiryContainerStudyWorkspaceDto | null>(null);
  const [stuffing, setStuffing] = useState<StuffingMethod>('Rolling');
  const visible = shownByDefault || revealed;
  // The stamp says the drums changed since the last calculation. Once the study is loaded, a study with no
  // result left (options cleared) is not "out of date" any more, just empty.
  const stale = Boolean(stamp?.stale) && (workspace === null || hasContainerResult(workspace));

  // Saving cutting and drums changes the lines: the study loads the drum plan again.
  const drumsToken = useMemo(() => containerDrumsRefreshToken(lines), [lines]);

  const typeCode = shownContainerType(workspace);
  const key = certifiedContainerKey(typeCode);
  const plan = useMemo(() => {
    if (!key || !hasContainerResult(workspace)) return null;
    const { inputs, missingSize } = containerDrumInputs(lines, drums);
    if (inputs.length === 0) return null;
    return { summary: calculateCertifiedContainerStudy(inputs, stuffing, 26000, key), missingSize };
  }, [key, workspace, lines, drums, stuffing]);

  return (
    <section className="eq-card space-y-3 p-4" data-testid="techquote-container">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="font-bold text-[#002f60]">Containers</h2>
          {stale && (
            <span className="inline-flex items-center gap-1 border border-[#f05335] bg-orange-50 px-2 py-0.5 text-[12px] font-semibold text-[#f05335]" data-testid="techquote-container-stale">
              <AlertTriangle className="h-3.5 w-3.5" /> Out of date - Recalculate
            </span>
          )}
          {stamp && !stale && hasContainerResult(workspace) && (
            <span className="text-[12px] text-slate-500">
              Calculated {new Date(stamp.calculatedAt).toLocaleString()}
              {stamp.calculatedBy ? ` by ${stamp.calculatedBy}` : ''}
            </span>
          )}
        </div>
        {visible && !shownByDefault && (
          <button type="button" className="text-[12px] text-[#0050a2] underline" onClick={() => setRevealed(false)}>
            Hide
          </button>
        )}
      </div>

      {!visible ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[12px] text-slate-500">{HIDDEN_TEXT[hiddenReason ?? 'LOCAL']}</p>
          <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => setRevealed(true)} data-testid="techquote-show-container">
            <Box className="h-3.5 w-3.5" /> Show container study
          </button>
        </div>
      ) : (
        <>
          <InquiryContainerStudyPanel
            inquiryId={inquiryId}
            isV2Inquiry
            initialRegion={marketRegion === 'EXPORT_AFRICA' ? 'Africa' : 'Europe'}
            readOnly={!canEdit}
            hideShippingCost
            refreshToken={drumsToken}
            calculateLabel={stale ? 'Recalculate containers' : 'Calculate Containers'}
            onWorkspace={setWorkspace}
            onCalculated={onCalculated}
          />
          {plan && (
            <div className="space-y-2" data-testid="techquote-container-3d">
              <h3 className="font-bold text-[#002f60]">Loading view · {typeCode}</h3>
              {plan.missingSize > 0 && (
                <p className="text-[12px] text-[#f05335]">{plan.missingSize} drum(s) have no size in the Drum Master and are not drawn.</p>
              )}
              <Suspense fallback={<p className="text-[12px] text-slate-500">Loading the 3D view…</p>}>
                <VipContainerVisualizer studySummary={plan.summary} stuffingMethod={stuffing} onChangeStuffingMethod={setStuffing} selectedContainerType={key ?? ''} />
              </Suspense>
            </div>
          )}
        </>
      )}
    </section>
  );
};
