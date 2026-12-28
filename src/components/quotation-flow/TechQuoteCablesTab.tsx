import React, { useState } from 'react';
import { Modal } from '../ui/Modal';
import { Check, ChevronDown, HelpCircle, MoreHorizontal, Plus, RefreshCw, Search, Upload } from 'lucide-react';
import { quotationFlowApi, type RecalculateLineResult } from '../../services/quotationFlowApiService';
import { cableLibraryApi } from '../../services/cableLibraryApiService';
import { CombinedOfferPanel } from './CombinedOfferPanel';
import { TechQuoteAddCable, type AddCableView } from './TechQuoteAddCable';
import { TechQuoteCableSearch } from './TechQuoteCableSearch';
import { TechQuoteItemProposals } from './TechQuoteItemProposals';
import { TechQuoteCableGrid } from './TechQuoteCableGrid';
import { TechQuoteLaggingAlarms } from './TechQuoteLaggingAlarms';
import { TechQuoteLineCablePanel } from './TechQuoteLineCablePanel';
import { TechQuoteRematchAll } from './TechQuoteRematchAll';
import { missingTdsNote } from './TechQuoteHelpers';
import { DownloadAllSheetsButton } from './DownloadAllSheetsButton';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import type { TechQuotationPage } from './useTechQuotationPage';

const RESULT_TONE: Record<RecalculateLineResult['status'], string> = {
  UPDATED: 'text-green-700',
  KEPT: 'text-brand-500',
  SKIPPED: 'text-slate-500',
  FAILED: 'text-red-700',
};

/**
 * The Cables tab of a Technical Office quotation, shared by the classic page and the pilot page (R13-11):
 * the TDS counter, Recalculate / Rematch / Add cable, the combined offer, the recalculate result, the add-cable
 * form and the cable grid with its inline cutting rows. `pilot` only swaps the button style; nothing else differs.
 */
export const TechQuoteCablesTab: React.FC<{ page: TechQuotationPage; pilot?: boolean }> = ({ page, pilot = false }) => {
  const [searching, setSearching] = React.useState(false);
  const {
    token, detail, technical, canEdit, tds, drumMaster, recalcBusy, recalcResults, setRecalcResults, addingCable, setAddingCable,
    setConfirm, recalculateAll, activityKey, bumpActivity, setTechnical, setNotice, setOpError, busyLineId, lineOp, onCableChanged,
    reorderLines, saveTolerance, download, setCuttingUnsaved, confirmDiscard, cuttingResetKey,
  } = page;
  // "Upload cable file" under More opens the add window on its upload.
  const [addCableView, setAddCableView] = useState<AddCableView>('all');
  const secondary = 'eq-btn2';
  const onProposalBound = (next: Parameters<typeof setTechnical>[0], text: string) => {
    setTechnical(next);
    setNotice(text);
    setOpError(null);
    bumpActivity();
  };
  const header = (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <div>
            <h2 className="eq-h2">Cables</h2>
            {pilot && <p className="text-[12px] text-muted">Every line needs a cable and saved Cutting &amp; Drums before Release. The TDS is optional.</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-chip px-2.5 py-0.5 text-[12px] font-semibold tabular-nums ${tds.complete ? 'bg-success-50 text-success-600' : 'bg-tint text-brand-500'}`}
            data-testid="techquote-tds-counter"
            title="Cables with a technical offer (TDS) file. It is optional: a cable without one can still be released"
          >
            TDS {tds.done} of {tds.total}
          </span>
          {canEdit && !addingCable && (
            <button type="button" className={`${secondary} inline-flex items-center gap-1 !border-transparent !bg-tint`} onClick={() => { setAddCableView('all'); setAddingCable(true); }} data-testid="techquote-open-add-cable">
              <Plus className="h-3.5 w-3.5" /> Add cable
            </button>
          )}
          {canEdit && technical.canUseCableLibrary === true && !searching && (
            <button type="button" className={`${secondary} inline-flex items-center gap-1`} onClick={() => setSearching(true)} data-testid="techquote-open-cable-search">
              <Search className="h-3.5 w-3.5" /> Search cables
            </button>
          )}
          <DownloadAllSheetsButton token={token} inquiryId={detail.inquiryId} lines={technical.lines} zipName={`${detail.inquiryNumber}-V${detail.versionNo}-TDS-and-sheets.zip`} onError={setOpError} />
          {canEdit && (
            <RowMenu label="More cable actions" text={<><MoreHorizontal className="h-4 w-4" aria-hidden /> More <ChevronDown className="h-4 w-4" aria-hidden /></>}>
              <button
                type="button"
                role="menuitem"
                className={ROW_MENU_ITEM}
                data-testid="techquote-upload-cable-file"
                onClick={() => {
                  setAddCableView('upload');
                  setAddingCable(true);
                }}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden /> Upload cable file
              </button>
              <button
                type="button"
                role="menuitem"
                className={ROW_MENU_ITEM}
                disabled={recalcBusy || technical.lines.length === 0}
                title="Suggest drums again for every cable. Drums you set by hand are kept."
                data-testid="techquote-recalculate-all"
                onClick={() => {
                  // Recalculate suggests the drums again and reloads the rows: a row holding unsaved drums is asked about first.
                  if (!confirmDiscard()) return;
                  setConfirm({
                    title: 'Recalculate drums?',
                    message:
                      'Drums are suggested again for every cable from its required length and tolerance. Cables whose drums you set by hand keep them. The container study may need a new calculation after this.',
                    confirmLabel: 'Recalculate drums',
                    run: recalculateAll,
                  });
                }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${recalcBusy ? 'animate-spin' : ''}`} /> {recalcBusy ? 'Recalculating…' : 'Recalculate drums'}
              </button>
              <TechQuoteRematchAll inMenu token={token} inquiryId={detail.inquiryId} canEdit={canEdit} disabled={technical.lines.length === 0} onChanged={onCableChanged} />
              {technical.canUseCableLibrary === true && (
                <TechQuoteItemProposals inMenu token={token} inquiryId={detail.inquiryId} canEdit={canEdit} reloadKey={activityKey} onBound={onProposalBound} />
              )}
            </RowMenu>
          )}
        </div>
      </div>
  );
  const combined = (
      <CombinedOfferPanel
        token={token}
        inquiryId={detail.inquiryId}
        lines={technical.lines}
        canWrite={canEdit}
        reloadKey={activityKey}
        onSaved={(next) => {
          setTechnical(next);
          bumpActivity();
        }}
      />
  );
  const recalc = (
    <>
      {recalcResults && recalcResults.length > 0 && (
        <div className="eq-panel px-[18px] py-4 text-[13px]" role="status" data-testid="techquote-recalc-results">
          <div className="flex items-center justify-between gap-2">
            <h3 className="eq-h2">Recalculate result</h3>
            <button type="button" className="eq-btn2" onClick={() => setRecalcResults(null)}>
              Hide
            </button>
          </div>
          <ul className="mt-2 divide-y divide-line">
            {recalcResults.map((r) => (
              <li key={r.lineId} className="flex items-center gap-3 py-2.5">
                <span className="grid h-9 w-9 flex-none place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
                  <Check className="h-4 w-4" />
                </span>
                <span>
                  <span className="font-semibold">Line {r.lineNumber}: </span>
                  <span className={RESULT_TONE[r.status]}>{r.message}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
  const adders = (
    <>
      {canEdit && addingCable && (
        <Modal open onClose={() => setAddingCable(false)} title={addCableView === 'upload' ? 'Upload cables and BOM file' : 'Add or build a cable'} widthClassName="max-w-[1180px]" keepOnOutsidePress>
        <TechQuoteAddCable
          inWindow
          token={token}
          inquiryId={detail.inquiryId}
          adverseConnected={technical.adverseConnected}
          initialView={addCableView}
          onViewChange={setAddCableView}
          onClose={() => setAddingCable(false)}
          onAdded={(next) => {
            setTechnical(next);
            setNotice('Cable added.');
            setOpError(null);
            bumpActivity();
          }}
        />
        </Modal>
      )}

      {canEdit && searching && (
        <Modal
          open
          onClose={() => setSearching(false)}
          title={
            <>
              Search the cable library
              <span className="block text-[13px] font-normal text-muted">By material number, item code, customer code or description, and by parameters. Searching adds nothing: press Bind on the cable you want.</span>
            </>
          }
          footer={<button type="button" className="eq-btn2" onClick={() => setSearching(false)}>Close</button>}
          widthClassName="max-w-[1180px]"
        >
        <TechQuoteCableSearch
          inWindow
          token={token}
          inquiryId={detail.inquiryId}
          canEdit={canEdit}
          onClose={() => setSearching(false)}
          onBound={(next, text) => {
            setTechnical(next);
            setNotice(text);
            setOpError(null);
            bumpActivity();
          }}
        />
        </Modal>
      )}
    </>
  );
  const proposals = (
    <>
      {technical.canUseCableLibrary === true && !canEdit && (
        <TechQuoteItemProposals
          token={token}
          inquiryId={detail.inquiryId}
          canEdit={canEdit}
          reloadKey={activityKey}
          onBound={onProposalBound}
        />
      )}
    </>
  );
  const alarms = <TechQuoteLaggingAlarms technical={technical} />;
  const grid = (
      <TechQuoteCableGrid
        key={cuttingResetKey}
        lines={technical.lines}
        canEdit={canEdit}
        openFirst={detail.toStatus === 'IN_PROGRESS'}
        renderLineExtra={(line) => <TechQuoteLineCablePanel windowed token={token} inquiryId={detail.inquiryId} line={line} canEdit={canEdit} canRematch={technical.canUseCableLibrary === true} canApproveNewCable={technical.canApproveNewCables === true} onChanged={onCableChanged} />}
        busyLineId={busyLineId}
        drums={technical.drums}
        onSaveColour={(line, value) =>
          void lineOp(line, () => cableLibraryApi.saveLineColour(token, detail.inquiryId, line.id, value), value.trim() ? 'Colour coding saved.' : 'Colour coding cleared.')
        }
        onSaveDescription2={(line, value) =>
          void lineOp(line, () => quotationFlowApi.updateLine(token, detail.inquiryId, line.id, { description2: value }), 'Description 2 saved.')
        }
        onSaveRequiredLength={(line, metres) =>
          void lineOp(line, () => quotationFlowApi.updateLine(token, detail.inquiryId, line.id, { requestedLengthMeters: metres }), 'Required length saved.')
        }
        cutting={{
          token,
          inquiryId: detail.inquiryId,
          drumMaster,
          lagging: page.lagging,
          quotationLagged: technical.lagging?.mode === 'ON',
          readOnlyReason: detail.readOnlyBanner ?? technical.lockedReason ?? null,
          onUpdated: (next) => {
            setTechnical(next);
            setOpError(null);
            setNotice('Cutting and drums saved.');
            bumpActivity();
          },
          onUnsavedChange: setCuttingUnsaved,
        }}
        onReorder={reorderLines}
        onSaveTolerance={saveTolerance}
        onUploadTds={(line, file) =>
          void lineOp(line, () => quotationFlowApi.uploadTechnicalOffer(token, detail.inquiryId, line.id, file), `Technical offer uploaded for line ${line.lineNumber}.`)
        }
        onDownloadTds={(line) => {
          const offer = line.technicalOffer;
          if (offer) download(() => quotationFlowApi.downloadTechnicalOffer(token, detail.inquiryId, line.id, offer));
        }}
        onOpenApprovedTds={(line) => {
          const tds = line.approvedTds;
          if (tds) download(() => quotationFlowApi.downloadApprovedTds(token, detail.inquiryId, line.id, tds));
        }}
        onOpenCableTds={(materialNumber) => download(() => quotationFlowApi.downloadCableTds(token, materialNumber))}
        onUploadTechSheet={(line, file) =>
          void lineOp(
            line,
            () => quotationFlowApi.uploadTechnicalSheet(token, detail.inquiryId, line.id, file),
            `Technical sheet (Costing only) uploaded for line ${line.lineNumber}.`
          )
        }
        onDownloadTechSheet={(line) => {
          const sheet = line.technicalSheet;
          if (sheet) download(() => quotationFlowApi.downloadTechnicalSheet(token, detail.inquiryId, line.id, sheet));
        }}
        onRemoveTechSheet={(line) => {
          const sheet = line.technicalSheet;
          if (!sheet) return;
          setConfirm({
            title: 'Remove the technical sheet?',
            message: `The Costing technical sheet “${sheet.fileName}” is removed from line ${line.lineNumber}.`,
            confirmLabel: 'Remove Tech Sheet',
            danger: true,
            run: () => lineOp(line, () => quotationFlowApi.removeTechnicalSheet(token, detail.inquiryId, line.id, sheet.id), 'Technical sheet removed.'),
          });
        }}
        onDownloadDesign={(line) => {
          const f = line.designFile;
          if (f) download(() => quotationFlowApi.downloadLineFile(token, detail.inquiryId, line.id, f));
        }}
        onRemoveTds={(line) => {
          const offer = line.technicalOffer;
          if (!offer) return;
          setConfirm({
            title: 'Remove the technical offer?',
            message: `The TDS file “${offer.fileName}” is removed from line ${line.lineNumber}. ${
              line.approvedTds ? 'The approved TDS of the cable is used instead.' : 'The cable is then released without one unless you upload another.'
            }`,
            confirmLabel: 'Remove TDS',
            danger: true,
            run: () => lineOp(line, () => quotationFlowApi.removeTechnicalOffer(token, detail.inquiryId, line.id, offer.id), 'Technical offer removed.'),
          });
        }}
        onDelete={(line) =>
          setConfirm({
            title: 'Delete this cable?',
            message: `Line ${line.lineNumber} (${line.materialNumber ?? line.itemCode ?? 'cable'}) is removed from the quotation with its drums and technical offer.`,
            confirmLabel: 'Delete cable',
            danger: true,
            run: () => lineOp(line, () => quotationFlowApi.deleteLine(token, detail.inquiryId, line.id), 'Cable deleted.'),
          })
        }
      />
  );
  const tdsNote = missingTdsNote(tds, page.urgentApproved);
  if (pilot) {
    // The design's order: what stops a release, the Cables card with its table, then the combined offer beside the proposals.
    return (
      <>
        {tdsNote && detail.availableActions.includes('release') && (
          <p className="flex items-center gap-3 rounded-panel bg-tint px-5 py-4 text-[13px] text-ink" data-testid="techquote-missing-tds-note">
            <HelpCircle className="h-4 w-4 flex-none text-brand-500" aria-hidden />
            {tdsNote}
          </p>
        )}
        {alarms}
        {/* The table runs edge to edge in its card, as drawn. */}
        <section className="eq-panel overflow-hidden" aria-label="Cables">
          <div className="space-y-3 px-[18px] py-4 empty:hidden">
            {header}
            {adders}
          </div>
          {grid}
        </section>
        <div className="grid grid-cols-1 items-start gap-4 empty:hidden xl:grid-cols-2 [&>*]:min-w-0">
          <div className="empty:hidden">{combined}</div>
          <div className="space-y-4 empty:hidden">
            {technical.canUseCableLibrary === true && canEdit && (
              <TechQuoteItemProposals card token={token} inquiryId={detail.inquiryId} canEdit={canEdit} reloadKey={activityKey} onBound={onProposalBound} />
            )}
            {recalc}
          </div>
        </div>
        {/* The read-only table needs the whole width. */}
        {proposals}
      </>
    );
  }
  return (
    <>
      {header}
      {combined}
      {recalc}
      {adders}
      {proposals}
      {alarms}
      {grid}
    </>
  );
};
