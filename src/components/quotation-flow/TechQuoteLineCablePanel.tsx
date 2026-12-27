import React, { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw } from 'lucide-react';
import { TechQuoteFootSlot } from './TechQuoteFootSlot';
import { cableLibraryApi, type QuotationLineMatch, type TechnicalLineWithSpec } from '../../services/cableLibraryApiService';
import { flowErrorMessage, type TechnicalLine, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { CableSpecForm, paramsFromDraft, specDraftFrom, type CableSpecDraft } from '../cable-build/CableSpecForm';
import { RematchResults } from '../cable-build/RematchResults';
import { CableHistoryPanel } from '../cable-build/CableHistoryPanel';
import { paramPairs } from '../cable-build/cableBuildFormat';
import { LineCableVersion } from '../cable-versions/LineCableVersion';
import { CustomCableBomForm } from '../custom-cable/CustomCableBomForm';
import type { CustomCableMatchPrefill } from '../../domain/designBomCableMatch';
import type { CreateCustomCableInput } from '../../services/customCableRequestApiService';

export interface TechQuoteLineCablePanelProps {
  token: string;
  inquiryId: string;
  line: TechnicalLine;
  canEdit: boolean;
  /** Rematch and the cable history are for the Technical Office only (other roles only read the specs). Off unless set. */
  canRematch?: boolean;
  /** The viewer is a Technical Office manager or Section Head: adds the new cable to the master, whoever holds the quotation. */
  canApproveNewCable?: boolean;
  onChanged: (next: TechnicalQuotation, message: string) => void;
}

/** The saved new cable as the starting values of the cable form (to edit it before approval). */
function prefillOf(line: TechnicalLine): CustomCableMatchPrefill | null {
  const nc = line.newCable;
  if (!nc || nc.status !== 'PENDING_APPROVAL' || !nc.cable) return null;
  return {
    materialNumber: nc.materialNumber,
    description: nc.cable.description,
    outerDiameterMm: nc.cable.outerDiameterMm == null ? '' : String(nc.cable.outerDiameterMm),
    weightKgKm: nc.cable.weightKgKm == null ? '' : String(nc.cable.weightKgKm),
    attributes: nc.cable.attributes as CustomCableMatchPrefill['attributes'],
    bomLines: nc.cable.bomLines.map((b) => ({ rawMaterialCode: b.rawMaterialCode, consumption: String(b.consumption), uom: b.uom, stage: b.stage })),
  };
}

/**
 * A custom cable becomes a real cable: the engineer gives it a material number, its construction and BOM (it goes
 * is saved for this quotation, which uses it at once); a Technical Office manager or Section Head adds it to the Cable
 * Master at any time, also after the quotation left the Technical Office.
 */
const NewCableSection: React.FC<{
  token: string;
  inquiryId: string;
  line: TechnicalLine;
  canBuild: boolean;
  canApprove: boolean;
  onChanged: (next: TechnicalQuotation, message: string) => void;
}> = ({ token, inquiryId, line, canBuild, canApprove, onChanged }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nc = line.newCable ?? null;
  const pending = nc?.status === 'PENDING_APPROVAL';
  if (nc?.status === 'APPROVED') {
    return (
      <p className="text-slate-600" data-testid="techquote-new-cable-status">
        New cable {nc.materialNumber} added to the Cable Master{nc.approvedBy ? ` by ${nc.approvedBy}` : ''}.
      </p>
    );
  }
  if (!pending && (!line.isCustom || !canBuild)) return null;
  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
    } finally {
      setBusy(false);
    }
  };
  const save = (input: CreateCustomCableInput) =>
    run(async () => {
      const next = await cableLibraryApi.buildNewCable(token, inquiryId, line.id, input);
      setOpen(false);
      onChanged(next, `New cable ${input.materialNumber} saved for line ${line.lineNumber}. The quotation goes on; adding it to the Cable Master waits for a manager or Section Head.`);
    }, 'The new cable was not saved.');
  const approve = () =>
    run(async () => {
      // Names the cable as shown here: if the engineer saved it again since, the server refuses (reload).
      const next = await cableLibraryApi.approveNewCable(token, inquiryId, line.id, {
        materialNumber: nc!.materialNumber,
        builtAt: nc!.builtAt,
        cableUpdatedAt: nc!.cable?.updatedAt ?? null,
      });
      onChanged(next, `Cable ${nc?.materialNumber ?? ''} added to the Cable Master.`);
    }, 'The cable was not added to the master.');
  return (
    <div className="space-y-2 border border-line bg-brand-surface p-2" data-testid="techquote-new-cable">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-ink">New cable</span>
        {pending ? (
          <span className="text-warning-700" data-testid="techquote-new-cable-status">
            {nc!.returned
              ? `${nc!.materialNumber} was returned${nc!.returned.by ? ` by ${nc!.returned.by}` : ''}: ${nc!.returned.reason}. Correct it and save it again. The quotation goes on.`
              : <>{nc!.materialNumber} saved{nc!.builtBy ? ` by ${nc!.builtBy}` : ''}.{' '}
            {nc!.cable ? 'Not in the Cable Master yet: a manager or Section Head adds it. The quotation goes on.' : 'Its Cable Master record is not available here: save the new cable again.'}</>}
          </span>
        ) : (
          <span className="text-slate-600">Not in the Cable Master yet. Give it a material number, its construction and BOM.</span>
        )}
        {canBuild && !open && (
          <button type="button" className="eq-btn2" disabled={busy} onClick={() => setOpen(true)} data-testid="techquote-new-cable-open">
            {pending ? 'Edit new cable' : 'Save as a new cable'}
          </button>
        )}
        {pending && canApprove && nc!.canApprove !== false && !nc!.returned && nc!.cable && (
          <button type="button" className="eq-btn" disabled={busy} onClick={() => void approve()} data-testid="techquote-new-cable-approve">
            {busy ? 'Adding…' : 'Add to master'}
          </button>
        )}
      </div>
      {open && (
        <CustomCableBomForm
          requestId=""
          requestNumber={`line ${line.lineNumber}`}
          initialMaterialNumber=""
          initialPrefill={prefillOf(line)}
          prefillNote={pending && nc!.cable ? `Editing the saved new cable ${nc!.materialNumber} (${nc!.cable.bomLines.length} BOM item(s)). Save to replace it.` : null}
          jwtToken={token}
          busy={busy}
          onSave={(input) => void save(input)}
          onCancel={() => setOpen(false)}
        />
      )}
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert">{error}</p>}
    </div>
  );
};

/**
 * Under an opened cable row: the custom cable's specs (diameter and weight feed the drums), Rematch this
 * cable with % and differences, "Use this", and the cable's history.
 */
export const TechQuoteLineCablePanel: React.FC<TechQuoteLineCablePanelProps> = ({ token, inquiryId, line, canEdit, canRematch = false, canApproveNewCable = false, onChanged }) => {
  const spec = (line as TechnicalLineWithSpec).spec ?? null;
  const [draft, setDraft] = useState<CableSpecDraft>(() => specDraftFrom(spec?.params));
  // The colour can also be set in the grid. When the stored colour changes from outside, the draft takes it,
  // so a later "Save specs" never puts the old colour back.
  const storedColour = specDraftFrom(spec?.params).colour ?? '';
  const seenColour = useRef(storedColour);
  useEffect(() => {
    if (storedColour === seenColour.current) return;
    seenColour.current = storedColour;
    setDraft((current) => {
      const next = { ...current };
      if (storedColour) next.colour = storedColour;
      else delete next.colour;
      return next;
    });
  }, [storedColour]);
  const [tolerance, setTolerance] = useState(line.cableTolerancePercent == null ? '' : String(line.cableTolerancePercent));
  const [match, setMatch] = useState<QuotationLineMatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editSpecs = canEdit && Boolean(line.isCustom);
  const foot = useContext(TechQuoteFootSlot);

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  const rematch = () =>
    run(async () => {
      const [result] = await cableLibraryApi.rematchQuotation(token, inquiryId, line.id);
      setMatch(result ?? null);
    }, 'The rematch did not go through.');

  const save = () =>
    run(async () => {
      const next = await cableLibraryApi.saveLineSpec(token, inquiryId, line.id, {
        params: paramsFromDraft(draft),
        tolerancePercent: tolerance.trim() === '' ? null : Number(tolerance),
      });
      onChanged(next, `Cable specs saved for line ${line.lineNumber}.`);
    }, 'The specs were not saved.');

  const rematchButton = (
    <button type="button" className="eq-btn2 inline-flex items-center gap-1" disabled={busy} onClick={() => void rematch()} data-testid="techquote-rematch-line">
      <RefreshCw className="h-3.5 w-3.5" aria-hidden /> {busy && !match ? 'Rematching…' : 'Rematch this cable'}
    </button>
  );

  return (
    <div className="space-y-3 border-t border-line pt-2 text-[12px]" data-testid="techquote-line-cable-panel">
      {editSpecs ? (
        <div className="space-y-2">
          <div className="font-semibold text-ink">
            Cable specs{spec?.fileName ? ` · read from ${spec.fileName}` : ''}
            {spec?.matchedFrom?.reference ? ` · from ${spec.matchedFrom.reference}` : ''}
          </div>
          <CableSpecForm draft={draft} onChange={setDraft} tolerance={tolerance} onToleranceChange={setTolerance} disabled={busy} />
          <button type="button" className="eq-btn" disabled={busy} onClick={() => void save()} data-testid="techquote-save-specs">
            Save specs
          </button>
        </div>
      ) : spec && paramPairs(spec.params).length > 0 ? (
        <div className="text-slate-600">Specs: {paramPairs(spec.params).map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
      ) : null}
      <LineCableVersion token={token} inquiryId={inquiryId} line={line} canChange={canEdit && Boolean(canRematch)} onChanged={onChanged} />
      <NewCableSection token={token} inquiryId={inquiryId} line={line} canBuild={canEdit && canRematch} canApprove={canApproveNewCable} onChanged={onChanged} />
      {canRematch && foot && createPortal(rematchButton, foot)}
      {canRematch && (!foot || match) && (
        <div className="flex items-center gap-2">
          {!foot && rematchButton}
          {match && <span className="text-slate-500">Matched as: {paramPairs(match.params).map(([k, v]) => `${k} ${v}`).join(' · ') || match.description}</span>}
        </div>
      )}
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert">{error}</p>}
      {match && (
        <>
          <RematchResults
            candidates={match.candidates}
            busy={busy}
            onUse={
              canEdit
                ? (c) =>
                    void run(async () => {
                      const next = await cableLibraryApi.useMatch(token, inquiryId, line.id, { source: c.source, id: c.id });
                      setMatch(null);
                      onChanged(next, `Line ${line.lineNumber} now uses ${c.reference || c.materialNumber || 'the chosen cable'}.`);
                    }, 'The match was not used.')
                : undefined
            }
          />
          <div>
            <h4 className="mb-1 font-semibold text-slate-500">Cable history</h4>
            <CableHistoryPanel history={match.history} />
          </div>
        </>
      )}
    </div>
  );
};
