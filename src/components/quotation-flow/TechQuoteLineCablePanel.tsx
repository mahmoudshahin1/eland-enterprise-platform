import React, { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Clock, RotateCw } from 'lucide-react';
import { CableGlyph as CableIcon } from '../ui/CableGlyph';
import { Modal } from '../ui/Modal';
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
  /** The quotation page: specs, rematch and history open in their own window from Rematch this cable. */
  windowed?: boolean;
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
    <div className="space-y-2 rounded-panel border border-line bg-white p-4 shadow-sm" data-testid="techquote-new-cable">
      <p className="text-[15px] font-semibold text-ink">New cable</p>
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        <span className="grid h-9 w-9 flex-none place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
          {pending ? <Clock className="h-4 w-4" /> : <CableIcon className="h-4 w-4" />}
        </span>
        {pending ? (
          <span className="min-w-[200px] flex-1 text-ink" data-testid="techquote-new-cable-status">
            {nc!.returned
              ? `${nc!.materialNumber} was returned${nc!.returned.by ? ` by ${nc!.returned.by}` : ''}: ${nc!.returned.reason}. Correct it and save it again. The quotation goes on.`
              : <>{nc!.materialNumber} saved{nc!.builtBy ? ` by ${nc!.builtBy}` : ''}.{' '}
            {nc!.cable ? 'Not in the Cable Master yet: a manager or Section Head adds it. The quotation goes on.' : 'Its Cable Master record is not available here: save the new cable again.'}</>}
          </span>
        ) : (
          <span className="min-w-[200px] flex-1 text-ink">Not in the Cable Master yet. Give it a material number, its construction and BOM.</span>
        )}
        {pending && !nc!.returned && (
          <span className="eq-chip" data-tone="near">Waiting for approval</span>
        )}
        {canBuild && !open && (
          <button type="button" className={`eq-btn2 ${pending ? '' : '!border-transparent !bg-tint'}`} disabled={busy} onClick={() => setOpen(true)} data-testid="techquote-new-cable-open">
            {pending ? 'Edit new cable' : 'Save as a new cable'}
          </button>
        )}
        {pending && canApprove && nc!.canApprove !== false && !nc!.returned && nc!.cable && (
          <button type="button" className="eq-btn2 inline-flex items-center gap-1.5 !border-transparent !bg-tint" disabled={busy} onClick={() => void approve()} data-testid="techquote-new-cable-approve">
            <Check className="h-4 w-4" aria-hidden /> {busy ? 'Adding…' : 'Approve new cable'}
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
export const TechQuoteLineCablePanel: React.FC<TechQuoteLineCablePanelProps> = ({ token, inquiryId, line, canEdit, canRematch = false, canApproveNewCable = false, onChanged, windowed = false }) => {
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
  /** The rematch itself failed: it can be asked again. */
  const [retry, setRetry] = useState(false);
  const editSpecs = canEdit && Boolean(line.isCustom);
  const foot = useContext(TechQuoteFootSlot);
  const [open, setOpen] = useState(false);
  const inWindow = windowed && canRematch;

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    setRetry(false);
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
      try {
        const [result] = await cableLibraryApi.rematchQuotation(token, inquiryId, line.id);
        setMatch(result ?? null);
      } catch (e) {
        setRetry(true);
        throw e;
      }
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
    <button
      type="button"
      className="eq-btn2 inline-flex items-center gap-1.5"
      disabled={busy}
      onClick={() => {
        setOpen(true);
        void rematch();
      }}
      data-testid="techquote-rematch-line"
    >
      <RotateCw className="h-3.5 w-3.5" aria-hidden /> {busy && !match ? 'Rematching…' : 'Rematch this cable'}
    </button>
  );

  const specs = editSpecs ? (
    <div className="space-y-3">
      <div className={inWindow ? 'text-[15px] font-semibold text-ink' : 'font-semibold text-ink'}>
        Cable specs{spec?.fileName ? ` · read from ${spec.fileName}` : ''}
        {spec?.matchedFrom?.reference ? ` · from ${spec.matchedFrom.reference}` : ''}
      </div>
      <CableSpecForm wide={inWindow} draft={draft} onChange={setDraft} tolerance={tolerance} onToleranceChange={setTolerance} disabled={busy} />
    </div>
  ) : spec && paramPairs(spec.params).length > 0 ? (
    <div className="text-muted">Specs: {paramPairs(spec.params).map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
  ) : null;
  const saveButton = editSpecs && (
    <button type="button" className="eq-btn inline-flex items-center gap-1.5" disabled={busy} onClick={() => void save()} data-testid="techquote-save-specs">
      <Check className="h-4 w-4" aria-hidden /> Save specs
    </button>
  );
  const version = <LineCableVersion token={token} inquiryId={inquiryId} line={line} canChange={canEdit && Boolean(canRematch)} onChanged={onChanged} />;
  const newCable = <NewCableSection token={token} inquiryId={inquiryId} line={line} canBuild={canEdit && canRematch} canApprove={canApproveNewCable} onChanged={onChanged} />;
  const errorNote = error && (
    <div className="flex flex-wrap items-center gap-3 border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert">
      <span className="min-w-[200px] flex-1">{error}</span>
      {retry && (
        <button type="button" className="eq-btn2" disabled={busy} onClick={() => void rematch()} data-testid="techquote-rematch-retry">
          Try again
        </button>
      )}
    </div>
  );
  const results = match && (
    <>
      <div className="rounded-panel border border-line bg-white p-4">
        <p className="mb-1 text-[13px] font-semibold text-ink">Matched as: {paramPairs(match.params).map(([k, v]) => `${k} ${v}`).join(' · ') || match.description}</p>
        <RematchResults
          candidates={match.candidates}
          busy={busy}
          onUse={
            canEdit
              ? (c) =>
                  void run(async () => {
                    const next = await cableLibraryApi.useMatch(token, inquiryId, line.id, { source: c.source, id: c.id });
                    setMatch(null);
                    setOpen(false);
                    onChanged(next, `Line ${line.lineNumber} now uses ${c.reference || c.materialNumber || 'the chosen cable'}.`);
                  }, 'The match was not used.')
              : undefined
          }
        />
      </div>
      <div>
        <h4 className="mb-1 text-[15px] font-semibold text-ink">Cable history</h4>
        <CableHistoryPanel history={match.history} />
      </div>
    </>
  );

  if (inWindow) {
    return (
      <div className="space-y-3 text-[12px]" data-testid="techquote-line-cable-panel">
        {version}
        {foot ? createPortal(rematchButton, foot) : !open && <div>{rematchButton}</div>}
        {!open && errorNote}
        <Modal
          open={open}
          onClose={() => setOpen(false)}
          title={
            <>
              Cable specs and rematch
              <span className="block text-[13px] font-normal text-muted">
                {[`Line ${line.lineNumber}`, line.isCustom ? 'Custom' : line.materialNumber, line.description].filter(Boolean).join(' · ')}
              </span>
            </>
          }
          footer={
            <>
              {saveButton}
              <button
                type="button"
                className="eq-btn2 inline-flex items-center gap-1.5"
                disabled={busy}
                onClick={() => void rematch()}
                data-testid="techquote-rematch-again"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden /> {busy ? 'Rematching…' : 'Rematch this cable'}
              </button>
              <button type="button" className="eq-btn2" onClick={() => setOpen(false)}>
                Close
              </button>
            </>
          }
          widthClassName="max-w-[1180px]"
          keepOnOutsidePress
        >
          <div className="space-y-4 text-[13px]">
            {specs}
            {newCable}
            {errorNote}
            {results}
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-3 border-t border-line pt-2 text-[12px]" data-testid="techquote-line-cable-panel">
      {specs}
      {saveButton}
      {version}
      {newCable}
      {canRematch && foot && createPortal(rematchButton, foot)}
      {canRematch && !foot && <div>{rematchButton}</div>}
      {errorNote}
      {results}
    </div>
  );
};
