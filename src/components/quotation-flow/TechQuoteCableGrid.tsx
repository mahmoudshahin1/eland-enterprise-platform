import React from 'react';
import { ChevronDown, ChevronRight, FileText } from 'lucide-react';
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
import { CableCrossSectionIcon } from '../ui/icons/CableCrossSectionIcon';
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
  busyLineId,
  onSaveDescription2,
  onSaveRequiredLength,
  onOpenCutting,
  cutting,
  onUploadTds,
  onDownloadTds,
  onRemoveTds,
  onOpenApprovedTds,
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
  const rowsState = useCuttingRows(lines, Boolean(cutting), cutting?.onUnsavedChange);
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
    <div className="overflow-x-auto border border-line">
      <p className="sr-only" aria-live="polite" data-testid="techquote-move-announcement">
        {mover.announcement}
      </p>
      <table className="eq-table w-full text-[12px]" data-testid="techquote-cable-grid">
        <thead>
          <tr>
            {mover.active && <th className="w-8" aria-label="Move" />}
            <th className="w-8" aria-label="Expand" />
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
                  {mover.active && (
                    <td>
                      <TechQuoteMoveHandle line={line} index={index} count={lines.length} disabled={busyLineId !== null} {...mover.handleProps(line, index)} />
                    </td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="p-1 text-brand-500 hover:bg-brand-50"
                      aria-expanded={open}
                      aria-label={open ? `Hide drums of line ${line.lineNumber}` : `Show drums of line ${line.lineNumber}`}
                      title={open ? 'Hide drums' : 'Show drums'}
                      onClick={() => toggle(line.id)}
                    >
                      {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </td>
                  <td className="min-w-[180px]">
                    <div className="flex items-start gap-2.5">
                    <CableCrossSectionIcon className="mt-0.5 h-7 w-7 shrink-0 text-brand-500" />
                    <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
                      <span className="tabular-nums">{line.lineNumber}.</span>
                      {line.isCustom ? (
                        <span className="inline-flex border border-accent-500 px-1.5 py-0.5 text-[12px] font-semibold text-accent-700" title="Not in the Cable Master">
                          Custom
                        </span>
                      ) : (
                        <span>{displayValue(line.itemCode ?? line.materialNumber)}</span>
                      )}
                      {line.itemCode && line.materialNumber && line.itemCode !== line.materialNumber && (
                        <span className="text-[12px] font-normal text-slate-500">({line.materialNumber})</span>
                      )}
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
                    <div className="mt-0.5 text-[12px] text-slate-800">{displayValue(line.description)}</div>
                    <div className="mt-1 text-[12px] text-muted">
                      {[line.voltage, line.conductorMaterial, line.cores && line.size ? `${line.cores}×${line.size} mm²` : null, line.diameterMm != null ? `Ø ${line.diameterMm} mm` : null, line.weightKgPerKm != null ? `${line.weightKgPerKm} kg/km` : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    </div>
                    </div>
                  </td>
                  <td className="w-[96px] tabular-nums">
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
                  <td className="whitespace-nowrap tabular-nums [&>div>div]:flex-col [&>div>div]:items-start [&>div>div>span]:hidden [&>div]:!min-w-0" data-testid="techquote-tolerance">
                    <TechQuoteToleranceCell line={line} editable={canEdit && Boolean(onSaveTolerance) && !busy} onSave={onSaveTolerance ?? (async () => undefined)} />
                  </td>
                  <td className="whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold tabular-nums text-ink" data-testid="techquote-drum-count">
                        {rows.length ? `${lineDrumCount(line)} drum${lineDrumCount(line) === 1 ? '' : 's'}` : '—'}
                      </span>
                      <span className={`text-[12px] font-semibold ${CUTTING_TONE_CLASS[progress.tone]}`} data-testid="techquote-cutting-status">
                        {progress.label}
                      </span>
                    </div>
                    {rows.length > 0 && <div className="text-[12px] tabular-nums text-slate-500">{formatMetres(progress.cutM)} cut</div>}
                  </td>
                  <td className="min-w-[130px]">
                    <div className="space-y-1.5">
                      <TechQuoteTdsStatus line={line} onOpenApproved={onOpenApprovedTds} />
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
                    />
                  </td>
                </tr>
                {rows.length > 0 && (
                  <tr className="bg-brand-surface" {...rowProps}>
                    {mover.active && <td />}
                    <td />
                    <td colSpan={COLUMNS.length} className="px-2 py-1">
                      <TechQuoteDrumSummary
                        line={line}
                        open={open}
                        onToggle={() => toggle(line.id)}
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
                    </td>
                  </tr>
                )}
                {open && (
                  <tr>
                    {mover.active && <td />}
                    <td />
                    <td colSpan={COLUMNS.length} className="bg-white p-3">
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
            {mover.active && <td />}
            <td />
            <td className="py-2">{lines.length} cable{lines.length === 1 ? '' : 's'}</td>
            <td className="tabular-nums">{formatMetres(lines.reduce((sum, l) => sum + (Number(l.requestedLengthMeters) || 0), 0))}</td>
            <td />
            <td className="tabular-nums">{lines.reduce((sum, l) => sum + (l.drumSchedule?.rows?.length ? lineDrumCount(l) : 0), 0)} drums</td>
            <td className="whitespace-nowrap tabular-nums">TDS {lines.filter((l) => l.technicalOffer || l.approvedTds).length} of {lines.length}</td>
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
        <Modal open onClose={closeCutting} title={`Cutting and drums of line ${cuttingLine.lineNumber}`} widthClassName="max-w-6xl" keepOnOutsidePress>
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
