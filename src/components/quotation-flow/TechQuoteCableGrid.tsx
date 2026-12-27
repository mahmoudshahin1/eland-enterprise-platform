import React from 'react';
import { FileText, Info } from 'lucide-react';
import type { TechnicalDrumInfo, TechnicalLine, TechnicalQuotation } from '../../services/quotationFlowApiService';
import type { DrumMasterRecord } from '../../types';
import { Badge } from '../ui/Badge';
import {
  CUTTING_TONE_CLASS,
  cuttingProgress,
  displayValue,
  formatMetres,
  lineDrumCount,
  scheduleTotalM,
  tdsProgress,
} from './TechQuoteHelpers';
import { TechQuoteMoveHandle, useLineMove } from './TechQuoteLineMove';
import { TechQuoteToleranceCell } from './TechQuoteToleranceCell';
import { TechQuoteTdsStatus } from './TechQuoteTdsStatus';
import { TechQuoteDrumSummary } from './TechQuoteDrumSummary';
import { InlineEdit } from './TechQuoteInlineEdit';
import { TechQuoteLineActions } from './TechQuoteLineActions';
import { TechQuoteOpenRowBody } from './TechQuoteOpenRowBody';
import { useLinePacking } from './useLinePacking';
import { useLagging, type LaggingControl } from './useLagging';
import { choiceAfterToggle } from '../../domain/lagging/laggingChoice';
import { TechQuoteLaggingToggle } from './TechQuoteLaggingToggle';
import { TechQuoteDiscardDialog } from './TechQuoteDiscardDialog';
import { TechQuoteCuttingRow } from './TechQuoteCuttingRow';
import { Modal } from '../ui/Modal';
import { TechQuoteCableSection } from './TechQuoteCableSection';
import { useCuttingRows } from './useCuttingRows';

// The drum rows moved to their own file; the grid keeps exporting them for the screens that import them from here.
export { TechQuoteDrumRows } from './TechQuoteDrumRows';

/** R13-6: with this the cutting lengths and drums of a cable are edited in a window opened from its Cutting & Drums button. */
export interface TechQuoteCableGridCutting {
  token: string;
  inquiryId: string;
  /** The Drum Master the rows choose drums from (loaded once by the page). */
  drumMaster: DrumMasterRecord[];
  /** R13-7B: the page's one lagging control (the header's switch uses it too); without it the grid makes its own. */
  lagging?: LaggingControl;
  /** R13-7B: the quotation's lagging is on (what a cable inherits). */
  quotationLagged?: boolean;
  /** The server's words for why the rows are read-only (the owner banner or the lock), or null. */
  readOnlyReason?: string | null;
  /** The server's new technical view after one cable's Save; the other rows keep what they hold. */
  onUpdated: (next: TechnicalQuotation) => void;
  /** True while any row holds changes nobody saved. */
  onUnsavedChange?: (unsaved: boolean) => void;
}

export interface TechQuoteCableGridProps {
  lines: TechnicalLine[];
  /** Drum type and empty weight by drum code, for the drum rows (from the technical view). */
  drums?: Record<string, TechnicalDrumInfo>;
  canEdit: boolean;
  /** The first cable's drums open with the page (while it is being worked on). Off elsewhere, as drawn. */
  openFirst?: boolean;
  /** R13-5: Costing uploads the technical offer (TDS) of a cable, and only that, while an approved Urgent request deferred it. Defaults to canEdit. */
  canEditTds?: boolean;
  /** The line a request is running for; its buttons wait. */
  busyLineId: string | null;
  onSaveDescription2: (line: TechnicalLine, value: string) => void;
  onSaveRequiredLength: (line: TechnicalLine, metres: number) => void;
  /** Without `cutting`: opens a read-only view of the cable's drums (Costing). */
  onOpenCutting?: (line: TechnicalLine) => void;
  /** The cutting row under each cable (Technical Office page). The first cable's row is open when the page opens. */
  cutting?: TechQuoteCableGridCutting;
  onUploadTds: (line: TechnicalLine, file: File) => void;
  onDownloadTds: (line: TechnicalLine) => void;
  onRemoveTds: (line: TechnicalLine) => void;
  /** R13-14.3: opens the approved TDS of the line's cable version. */
  onOpenApprovedTds?: (line: TechnicalLine) => void;
  /** Opens the Cable Master sheet of a chosen cable that has no file of its own. */
  onOpenCableTds?: (materialNumber: string) => void;
  /** Costing-only Technical Sheet / BOM file (hidden from Sales & Customers). */
  onUploadTechSheet?: (line: TechnicalLine, file: File) => void;
  onDownloadTechSheet?: (line: TechnicalLine) => void;
  onRemoveTechSheet?: (line: TechnicalLine) => void;
  onDelete: (line: TechnicalLine) => void;
  /** Download the design file of a custom cable. */
  onDownloadDesign?: (line: TechnicalLine) => void;
  /** Every line id in the new order after the engineer moved a cable (drag or arrow keys). */
  onReorder?: (lineIds: string[]) => void;
  /** Saves the line's + / − tolerance (null clears it); rejects with the error to show in the cell. */
  onSaveTolerance?: (line: TechnicalLine, plusPercent: number | null, minusPercent: number | null) => Promise<void>;
  /** Saves the line's own colour coding (any cable; empty clears it). */
  onSaveColour?: (line: TechnicalLine, value: string) => void;
  /** Extra content under an opened cable row (specs, rematch and history of the cable). */
  renderLineExtra?: (line: TechnicalLine) => React.ReactNode;
}

/** What the cable or the BOM uploaded on this quotation waits for in the Cable Master. The quotation goes on with it. */
const LineMasterMark: React.FC<{ state: NonNullable<TechnicalLine['masterState']> }> = ({ state }) =>
  state.state === 'RETURNED' ? (
    <span className="inline-flex flex-wrap items-center gap-1"><Badge tone="error">Returned</Badge>{state.reason && <span className="text-[12px] font-normal text-accent-700">{state.reason}</span>}</span>
  ) : (
    <Badge tone="warning">{state.state === 'NEW_BOM_WAITING' ? 'New BOM, not in master yet' : 'Not in master yet'}</Badge>
  );

/** The opened cable's first line: how many drums, of what, and who chose them; the button closes the row. */
const DrumsNote: React.FC<{ line: TechnicalLine; onHide: () => void }> = ({ line, onHide }) => {
  const rows = (line.drumSchedule?.rows ?? []).filter((r) => r.drumCode && Number(r.noOfDrums) > 0);
  const drums = lineDrumCount(line);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-field bg-tint px-4 py-2.5 text-[13px] text-ink" style={{ width: 'calc(100cqw - 1.5rem)' }}>
      <Info className="h-4 w-4 flex-none text-brand-500" aria-hidden />
      <span className="tabular-nums">
        {drums} drum{drums === 1 ? '' : 's'}, {formatMetres(scheduleTotalM(rows))} · {rows.map((r) => `${Number(r.noOfDrums)} × ${r.drumCode} @ ${formatMetres(Number(r.cuttingLengthM))}`).join(' · ')} (
        {line.drumSchedule?.source === 'AUTO' ? 'chosen automatically' : 'set by hand'})
      </span>
      <button type="button" className="eq-btn2 ml-auto" onClick={onHide}>
        Hide each drum
      </button>
    </div>
  );
};

const COLUMNS = [
  'Cable & Specs',
  'Required length',
  'Tolerance',
  'Drums & Cutting',
  'TDS & Tech Sheet',
  'Actions',
];

/**
 * The cables, one row each, with the technical fields only (no prices). Each row expands to show its
 * drums. Description 2 and the required length are edited in place when the engineer holds the quotation.
 */
export const TechQuoteCableGrid: React.FC<TechQuoteCableGridProps> = ({
  lines,
  drums,
  canEdit,
  canEditTds,
  openFirst,
  busyLineId,
  onSaveDescription2,
  onSaveRequiredLength,
  onOpenCutting,
  cutting,
  onUploadTds,
  onDownloadTds,
  onRemoveTds,
  onOpenApprovedTds,
  onOpenCableTds,
  onUploadTechSheet,
  onDownloadTechSheet,
  onRemoveTechSheet,
  onDelete,
  onDownloadDesign,
  onReorder,
  onSaveTolerance,
  onSaveColour,
  renderLineExtra,
}) => {
  const mover = useLineMove(lines, onReorder, canEdit);
  const rowsState = useCuttingRows(lines, Boolean(cutting), cutting?.onUnsavedChange, openFirst);
  // R13-7A: the Packing button of each cable (Technical Office page only).
  const packing = useLinePacking(cutting ? { token: cutting.token, inquiryId: cutting.inquiryId, onUpdated: cutting.onUpdated } : null);
  // R13-7B: the Lagging switch of each cable and of each of its drum rows (Technical Office page only).
  const ownLagging = useLagging(cutting && !cutting.lagging ? { token: cutting.token, inquiryId: cutting.inquiryId, onUpdated: cutting.onUpdated } : null);
  const lagging = cutting?.lagging ?? ownLagging;
  const { expanded, cuttingId, discardId, setLineUnsaved, toggle, openCutting, closeCutting } = rowsState;
  const cuttingLine = cuttingId ? lines.find((l) => l.id === cuttingId) : undefined;

  if (lines.length === 0) {
    return (
      <p className="border border-dashed border-line px-4 py-6 text-center text-[13px] text-slate-500" data-testid="techquote-no-cables">
        No cables on this quotation yet.
      </p>
    );
  }

  return (
    <>
    {/* The wrapper is the size container the open rows measure their width against (cqw); the discard question below sits outside it. */}
    <div className="[container-type:inline-size]">
    <div className="overflow-x-auto">
      <p className="sr-only" aria-live="polite" data-testid="techquote-move-announcement">
        {mover.announcement}
      </p>
      <table className="eq-table w-full text-[12px] max-[1700px]:[&>tbody>tr>td]:!px-2 max-[1700px]:[&>thead>tr>th]:!px-2 max-md:!block max-md:[&>tbody]:block max-md:[&>thead]:sr-only max-md:[&>tbody>tr]:block max-md:[&>tbody>tr]:border-t max-md:[&>tbody>tr]:border-line max-md:[&>tbody>tr>td]:!flex max-md:[&>tbody>tr>td]:!h-auto max-md:[&>tbody>tr>td]:!w-auto max-md:[&>tbody>tr>td]:!min-w-0 max-md:[&>tbody>tr>td]:flex-wrap max-md:[&>tbody>tr>td]:justify-between max-md:[&>tbody>tr>td]:gap-3 max-md:[&>tbody>tr>td]:!border-0 max-md:[&>tbody>tr>td]:!px-4 max-md:[&>tbody>tr>td]:!py-1.5 max-md:[&_td[data-label]]:before:text-muted max-md:[&_td[data-label]]:before:content-[attr(data-label)]" data-testid="techquote-cable-grid">
        <thead>
          <tr>
            {COLUMNS.map((c, i) => (
              <th key={`${c}-${i}`} className="text-left">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const open = Boolean(expanded[line.id]);
            const busy = busyLineId === line.id;
            const rows = line.drumSchedule?.rows ?? [];
            const progress = cuttingProgress(scheduleTotalM(rows), line.requestedLengthMeters);
            const rowProps = mover.rowProps(line, index);
            const dropHere = 'data-drop-target' in rowProps && rowProps['data-drop-target'] === 'true';
            const dragging = mover.dragId === line.id;
            return (
              <React.Fragment key={line.id}>
                <tr
                  className={`${open ? 'bg-brand-surface' : ''} ${dropHere ? 'outline outline-2 -outline-offset-2 outline-brand-500' : ''} ${dragging ? 'opacity-50' : ''}`}
                  data-testid="techquote-cable-row"
                  data-line-id={line.id}
                  {...rowProps}
                >
                  <td className="relative min-w-[250px] !pl-4 max-[1700px]:min-w-[200px]">
                    {/* The design has no move column: the handle shows at the row's edge on hover and on keyboard focus. */}
                    {mover.active && (
                      <span className="absolute -left-1 top-1/2 -translate-y-1/2 opacity-0 focus-within:opacity-100 [tr:hover_&]:opacity-100">
                        <TechQuoteMoveHandle line={line} index={index} count={lines.length} disabled={busyLineId !== null} {...mover.handleProps(line, index)} />
                      </span>
                    )}
                    <div className="flex items-center gap-2.5">
                    <TechQuoteCableSection line={line} />
                    <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-bold text-ink">
                      <span className="tabular-nums">{line.lineNumber}.</span>
                      {line.isCustom ? (
                        <span className="inline-flex border border-accent-500 px-1.5 py-0.5 text-[12px] font-semibold text-accent-700" title="Not in the Cable Master">
                          Custom
                        </span>
                      ) : (
                        <span title={line.itemCode && line.itemCode !== line.materialNumber ? `Item code ${line.itemCode}` : undefined}>{displayValue(line.materialNumber ?? line.itemCode)}</span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[12px] text-muted">{displayValue(line.description)}</div>
                    </div>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 empty:hidden">
                      {line.newCable?.status === 'PENDING_APPROVAL' && <Badge tone="warning">Not in master yet</Badge>}
                      {line.masterState && <LineMasterMark state={line.masterState} />}
                      {line.cableVersion && (
                        <span
                          className={`inline-flex rounded-chip px-2.5 py-0.5 text-[12px] font-semibold ${line.cableVersion.isLatest ? 'bg-tint text-brand-500' : 'bg-near-tint text-near'}`}
                          title={line.cableVersion.isLatest ? 'The line is made with the latest version of this cable.' : `Version ${line.cableVersion.latestVersionNo} of this cable is available.`}
                          data-testid={`line-cable-version-chip-${line.lineNumber}`}
                        >
                          Version {line.cableVersion.versionNo}{line.cableVersion.isLatest ? '' : ' (newer available)'}
                        </span>
                      )}
                      {line.designFile && onDownloadDesign && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 text-[12px] font-normal text-brand-500 underline"
                          onClick={() => onDownloadDesign(line)}
                          title={`Download the design file ${line.designFile.fileName}`}
                        >
                          <FileText className="h-3 w-3" /> Design file
                        </button>
                      )}
                    </div>
                    <div className="mt-1 text-[12px] text-muted">
                      {[line.voltage, line.conductorMaterial, line.cores && line.size ? `${line.cores}×${line.size} mm²` : null, line.diameterMm != null ? `Ø ${line.diameterMm} mm` : null, line.weightKgPerKm != null ? `${line.weightKgPerKm} kg/km` : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </td>
                  <td data-label="Required length" className="w-[110px] tabular-nums max-[1700px]:w-[96px] [&_input]:text-right">
                    {canEdit ? (
                      <InlineEdit
                        type="number"
                        label={`Required length (m) of line ${line.lineNumber}`}
                        value={line.requestedLengthMeters == null ? '' : String(line.requestedLengthMeters)}
                        disabled={busy}
                        onSave={(v) => onSaveRequiredLength(line, Number(v))}
                      />
                    ) : (
                      formatMetres(line.requestedLengthMeters)
                    )}
                  </td>
                  {/* One box above the other, the sign inside its box, as drawn. */}
                  <td data-label="Tolerance" className="whitespace-nowrap tabular-nums [&_label]:flex [&_label]:h-[38px] [&_label]:w-[78px] [&_label]:items-center [&_label]:justify-end [&_label]:rounded-field [&_label]:border [&_label]:border-line-strong [&_label]:bg-white [&_label]:px-2.5 [&_label>span]:!text-[15px] [&_label>span]:!text-ink [&_label_input]:min-w-[1ch] [&_label_input]:max-w-[44px] [&_label_input]:!border-0 [&_label_input]:!bg-transparent [&_label_input]:!p-0 [&_label_input]:!text-[15px] [&_label_input]:[field-sizing:content] [&_label_input]:[appearance:textfield] [&>div>div]:flex-col [&>div>div]:items-start max-md:[&>div>div]:items-end [&>div>div>span]:hidden [&>div]:!min-w-0" data-testid="techquote-tolerance">
                    <TechQuoteToleranceCell line={line} editable={canEdit && Boolean(onSaveTolerance) && !busy} onSave={onSaveTolerance ?? (async () => undefined)} />
                  </td>
                  <td data-label="Drums & Cutting">
                    <div className="flex items-start gap-3 max-[1700px]:flex-col max-[1700px]:gap-1">
                      <div className="whitespace-nowrap">
                        <div className="text-[13px] font-bold tabular-nums text-ink" data-testid="techquote-drum-count">
                          {rows.length ? `${lineDrumCount(line)} drum${lineDrumCount(line) === 1 ? '' : 's'}` : '—'}
                        </div>
                        <div className="text-[12px] tabular-nums text-muted">
                          <span className={progress.tone === 'complete' ? '' : `font-semibold ${CUTTING_TONE_CLASS[progress.tone]}`} data-testid="techquote-cutting-status">
                            {progress.label}
                          </span>
                          {rows.length > 0 ? ` · ${formatMetres(progress.cutM)} cut` : ''}
                        </div>
                      </div>
                      <TechQuoteDrumSummary
                        line={line}
                        lagging={
                          cutting
                            ? {
                                disabled: !canEdit || busy || lagging.busy !== null,
                                onToggle: (row) => void lagging.set({ level: 'DRUM', lineId: line.id, drumKey: row.key }, choiceAfterToggle(row.lagged, line.lagging!.lagged)),
                                onReset: (row) => void lagging.set({ level: 'DRUM', lineId: line.id, drumKey: row.key }, 'INHERIT'),
                              }
                            : undefined
                        }
                      />
                    </div>
                  </td>
                  <td data-label="TDS & Tech Sheet" className="min-w-[130px] max-[1700px]:min-w-0">
                    <div className="space-y-1.5">
                      <TechQuoteTdsStatus line={line} onOpenApproved={onOpenApprovedTds} onOpenSheet={onOpenCableTds} />
                      {line.technicalSheet && (
                        <div className="space-y-0.5 border-t border-slate-200 pt-1">
                          <span className="inline-flex items-center rounded-chip bg-tint px-2.5 py-0.5 text-[12px] font-semibold text-brand-500" title="Visible to Technical Office and Costing only (hidden from Sales)">
                            Tech Sheet (Costing)
                          </span>
                          <div className="max-w-[140px] truncate text-[12px] text-slate-600" title={line.technicalSheet.fileName}>
                            {line.technicalSheet.fileName}
                          </div>
                        </div>
                      )}
                    </div>
                  </td>
                  <td>
                    <TechQuoteLineActions
                      line={line}
                      busy={busy}
                      canEdit={canEdit}
                      canEditTds={canEditTds}
                      cuttingInPlace={Boolean(cutting)}
                      onOpenCutting={cutting || onOpenCutting ? () => (cutting ? openCutting(line) : onOpenCutting?.(line)) : undefined}
                      onTogglePacking={cutting && canEdit ? () => void packing.set(line, !line.packing?.enabled, undefined, 'button') : undefined}
                      packingError={cutting && canEdit ? packing.errorOf(line.id, 'button') : null}
                      laggingToggle={
                        cutting && line.lagging && line.lagging.rows.length > 0 ? (
                          <TechQuoteLaggingToggle
                            subject={`cable ${line.lineNumber}`}
                            lagged={line.lagging.lagged}
                            changedHere={line.lagging.changedHere}
                            disabled={!canEdit || busy || lagging.busy !== null}
                            disabledReason="The quotation is read-only."
                            onToggle={() => void lagging.set({ level: 'LINE', lineId: line.id }, choiceAfterToggle(line.lagging!.lagged, Boolean(cutting.quotationLagged)))}
                            onReset={() => void lagging.set({ level: 'LINE', lineId: line.id }, 'INHERIT')}
                            testId="techquote-lagging-line"
                          />
                        ) : undefined
                      }
                      onUploadTds={onUploadTds}
                      onDownloadTds={onDownloadTds}
                      onRemoveTds={onRemoveTds}
                      onUploadTechSheet={onUploadTechSheet}
                      onDownloadTechSheet={onDownloadTechSheet}
                      onRemoveTechSheet={onRemoveTechSheet}
                      onDelete={onDelete}
                      drumsOpen={open}
                      onToggleDrums={() => toggle(line.id)}
                    />
                  </td>
                </tr>
                {open && (
                  <tr>
                    <td colSpan={COLUMNS.length} className="bg-brand-surface p-3">
                      {rows.length > 0 && <DrumsNote line={line} onHide={() => toggle(line.id)} />}
                      <TechQuoteOpenRowBody
                        line={line}
                        busy={busy}
                        canEdit={canEdit}
                        drums={drums}
                        cutting={cutting}
                        onSaveDescription2={onSaveDescription2}
                        onSaveColour={onSaveColour}
                        renderLineExtra={renderLineExtra}
                        packing={cutting ? packing : undefined}
                        onOpenCutting={cutting ? openCutting : undefined}
                      />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-line bg-tint text-[13px] font-semibold text-ink" data-testid="techquote-cable-totals">
            <td className="!pl-4 py-2">{lines.length} cable{lines.length === 1 ? '' : 's'}</td>
            <td className="tabular-nums">{formatMetres(lines.reduce((sum, l) => sum + (Number(l.requestedLengthMeters) || 0), 0))}</td>
            <td />
            <td className="tabular-nums">{lines.reduce((sum, l) => sum + (l.drumSchedule?.rows?.length ? lineDrumCount(l) : 0), 0)} drums</td>
            <td className="whitespace-nowrap tabular-nums">TDS {tdsProgress(lines).done} of {lines.length}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
    </div>
      {lagging.error && (
        <p className="mt-1 text-[12px] font-semibold text-accent-700" role="alert" data-testid="techquote-lagging-grid-error">
          {lagging.error}
        </p>
      )}
      {cutting && cuttingLine && (
        <Modal
          open
          onClose={closeCutting}
          title={
            <>
              Cutting Length and Drum Selection
              <span className="block text-[13px] font-normal text-muted">
                {[`Line ${cuttingLine.lineNumber}`, cuttingLine.description, cuttingLine.diameterMm != null ? `Ø ${cuttingLine.diameterMm} mm` : null, cuttingLine.weightKgPerKm != null ? `${cuttingLine.weightKgPerKm.toLocaleString('en-US')} kg/km` : null].filter(Boolean).join(' · ')}
              </span>
            </>
          }
          widthClassName="max-w-[1180px]"
          keepOnOutsidePress
        >
          <TechQuoteCuttingRow
            key={cuttingLine.id}
            token={cutting.token}
            inquiryId={cutting.inquiryId}
            line={cuttingLine}
            drumMaster={cutting.drumMaster}
            canEdit={canEdit}
            busy={busyLineId === cuttingLine.id}
            readOnlyReason={cutting.readOnlyReason}
            onUpdated={cutting.onUpdated}
            onDirtyChange={setLineUnsaved}
            onRequestClose={closeCutting}
          />
        </Modal>
      )}
      {discardId && (
        <TechQuoteDiscardDialog lineNumber={lines.find((l) => l.id === discardId)?.lineNumber ?? ''} onKeep={rowsState.keepEditing} onDiscard={rowsState.discardRow} />
      )}
    </>
  );
};
