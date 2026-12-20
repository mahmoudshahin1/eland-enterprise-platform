import React, { useState } from 'react';
import type { VipBuildCable, VipUploadedDesign } from '../../../services/cableLibraryApiService';
import type { CreateCustomCableInput } from '../../../services/customCableRequestApiService';
import type { RematchCandidate } from '../../../domain/cableLibrary/cableRematch';
import type { CableParams } from '../../../domain/cableLibrary/cableParameters';
import { CustomCableBomForm } from '../../custom-cable/CustomCableBomForm';
import { RematchResults } from '../../cable-build/RematchResults';
import { CableHistoryPanel } from '../../cable-build/CableHistoryPanel';
import { CableSpecRematchPanel } from '../../cable-build/CableSpecRematchPanel';
import { specDraftFrom, type CableSpecDraft } from '../../cable-build/CableSpecForm';
import { paramPairs } from '../../cable-build/cableBuildFormat';
import { TechnicalOfficeSection } from '../TechnicalOfficeSection';
import { RequestCommentsPanel } from '../RequestCommentsPanel';
import { WorkStatusDot } from '../TechnicalOfficeWorkTable';
import { technicalOfficeStateLabel } from '../technicalOfficeWorkPresentation';
import { VipCableDesignFiles } from './VipCableDesignFiles';
import { VipCableAssignControl } from './VipCableAssignControl';
import type { VipEditor } from './useVipCableBuild';

export interface VipCableBuildCardProps {
  cable: VipBuildCable;
  token: string;
  busy: boolean;
  editor: VipEditor | null;
  onUse: (candidate: RematchCandidate) => void;
  onBuildNew: (params: CableParams) => void;
  onEdit: () => void;
  onCloseEditor: () => void;
  onSave: (input: CreateCustomCableInput) => void;
  onSubmit: () => void;
  /** B1: Tech Lead / supervisor (mirrors the server); an unheld cable is assigned, never taken. */
  canAssign: boolean;
  engineers: ReadonlyArray<{ userId: string; name: string }>;
  /** The assign control's data is still loading / could not be loaded. */
  assignLoading: boolean;
  assignError: string | null;
  onAssign: (engineerUserId: string) => void;
  onUpload: (file: File) => void;
  onUseDesign: (design: VipUploadedDesign) => void;
  onOpenRelease?: (requestId: string) => void;
}

/**
 * One cable of the inquiry on the build page: what the customer asked for, the rematch with % and
 * differences, its history, the design files, then "Use this" or "Build new" into the cable editor (BOM
 * included) and Submit for the Tech Lead's approval.
 */
export const VipCableBuildCard: React.FC<VipCableBuildCardProps> = (props) => {
  const { cable, token, busy, editor } = props;
  const r = cable.request;
  const [draft, setDraft] = useState<CableSpecDraft>(() => specDraftFrom(cable.params));
  const inReview = r.state === 'TO_IN_REVIEW';
  const canBuild = inReview && !editor;
  const status = technicalOfficeStateLabel(r.state);

  return (
    <section className="eq-card space-y-3 p-3" data-testid="vip-cable-card" aria-label={`Cable ${r.requestNumber}`}>
      <header className="flex flex-wrap items-center gap-3">
        <h3 className="text-[15px] font-bold text-[#002f60]">{r.requestNumber}</h3>
        <WorkStatusDot tone={status.tone} label={status.label} />
        {r.lineNumber != null && <span className="text-[12px] text-slate-500">Line {r.lineNumber}</span>}
        {r.requestedLengthMeters != null && <span className="text-[12px] text-slate-500">{r.requestedLengthMeters.toLocaleString()} m</span>}
        <span className="text-[12px] text-slate-500">{r.holderName ? `Engineer: ${r.holderName}` : 'Not assigned'}</span>
        {r.createdMaterialNumber && <span className="text-[12px] font-semibold text-[#002f60]">Cable {r.createdMaterialNumber}</span>}
      </header>
      <div className="text-[13px]">
        <div className="font-semibold text-slate-800">{cable.requestedDescription}</div>
        <div className="text-[12px] text-slate-600" data-testid="vip-requested-params">
          {paramPairs(cable.params).map(([k, v]) => `${k} ${v}`).join(' · ') || 'The request states no parameters; enter them under Change specs.'}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <VipCableAssignControl
          state={r.state}
          holderUserId={r.holderUserId}
          canAssign={props.canAssign}
          engineers={props.engineers}
          loading={props.assignLoading}
          error={props.assignError}
          busy={busy}
          onAssign={props.onAssign}
        />
        {canBuild && !r.createdMaterialNumber && (
          <button type="button" className="eq-btn" disabled={busy} onClick={() => props.onBuildNew(cable.params)} data-testid="vip-build-new">Build new</button>
        )}
        {canBuild && r.createdMaterialNumber && (
          <button type="button" className="eq-btn2" disabled={busy} onClick={props.onEdit} data-testid="vip-edit-cable">Edit cable &amp; BOM</button>
        )}
        {inReview && r.createdMaterialNumber && !editor && (
          <button type="button" className="eq-btn" disabled={busy} onClick={props.onSubmit} data-testid="vip-submit">Submit for Tech Lead approval</button>
        )}
        {r.state === 'CABLE_CREATED' && props.onOpenRelease && (
          <button type="button" className="eq-btn2" onClick={() => props.onOpenRelease?.(r.id)}>View approval</button>
        )}
      </div>

      {editor && (
        <div className="border border-[#ccdcec] p-2" data-testid="vip-cable-editor">
          {editor.basedOn && <p className="mb-2 text-[12px] text-slate-600">Started from {editor.basedOn}.</p>}
          <CustomCableBomForm
            key={`${r.id}-${editor.basedOn ?? 'own'}`}
            requestId={r.id}
            requestNumber={r.requestNumber}
            initialMaterialNumber={r.createdMaterialNumber || ''}
            initialPrefill={editor.prefill}
            jwtToken={token}
            busy={busy}
            onSave={props.onSave}
            onCancel={props.onCloseEditor}
          />
        </div>
      )}

      <TechnicalOfficeSection title="Rematch" subtitle={`${cable.candidates.length} candidate${cable.candidates.length === 1 ? '' : 's'}`} testId="vip-section-rematch">
        <RematchResults
          candidates={cable.candidates}
          busy={busy}
          onUse={canBuild ? props.onUse : undefined}
          newAction={canBuild && !r.createdMaterialNumber ? { label: 'Build new', onClick: () => props.onBuildNew(cable.params), testId: 'vip-rematch-build-new' } : null}
        />
      </TechnicalOfficeSection>
      <TechnicalOfficeSection title="Change specs and rematch" defaultOpen={false} testId="vip-section-specs">
        <CableSpecRematchPanel
          token={token}
          draft={draft}
          onDraftChange={setDraft}
          context={{ inquiryId: r.inquiryId ?? undefined, excludeRequestIds: [r.id] }}
          busy={busy || !canBuild}
          newLabel="Build new with these specs"
          onNew={props.onBuildNew}
          onUse={(c) => props.onUse(c)}
        />
      </TechnicalOfficeSection>
      <TechnicalOfficeSection title="Cable history" subtitle={`Seen ${cable.history.timesSeen} time${cable.history.timesSeen === 1 ? '' : 's'}`} defaultOpen={false} testId="vip-section-history">
        <CableHistoryPanel history={cable.history} />
      </TechnicalOfficeSection>
      <TechnicalOfficeSection title="Design files" subtitle={`${cable.uploadedDesigns.length} uploaded`} defaultOpen={cable.uploadedDesigns.length > 0} testId="vip-section-design">
        <VipCableDesignFiles designs={cable.uploadedDesigns} canEdit={inReview} busy={busy} onUpload={props.onUpload} onUseDesign={props.onUseDesign} />
      </TechnicalOfficeSection>
      <TechnicalOfficeSection title="Messages" defaultOpen={false} testId="vip-section-messages">
        <RequestCommentsPanel requestId={r.id} token={token} />
      </TechnicalOfficeSection>
    </section>
  );
};
