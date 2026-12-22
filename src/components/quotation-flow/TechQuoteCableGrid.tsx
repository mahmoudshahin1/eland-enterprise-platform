import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, FileText, Trash2, Upload } from 'lucide-react';
import type { TechnicalDrumInfo, TechnicalLine, TechnicalQuotation } from '../../services/quotationFlowApiService';
import type { DrumMasterRecord } from '../../types';
import { Modal } from '../ui/Modal';
import {
  CUTTING_TONE_CLASS,
  DIFFERENCE_CLASS,
  DIFFERENCE_WORD,
  cuttingProgress,
  displayValue,
  formatKg,
  formatMetres,
  lengthDifference,
  lineDrumCount,
  physicalDrumRows,
  scheduleTotalM,
} from './TechQuoteHelpers';
import { TechQuoteMoveHandle, useLineMove } from './TechQuoteLineMove';
import { TechQuoteToleranceCell } from './TechQuoteToleranceCell';
import { TechQuoteDrumSummary } from './TechQuoteDrumSummary';
import { TechQuoteCuttingRow } from './TechQuoteCuttingRow';

/** R13-6: with this the cutting lengths and drums of a cable are edited in a row under it, on the same screen. */
export interface TechQuoteCableGridCutting {
  token: string;
  inquiryId: string;
  /** The Drum Master the rows choose drums from (loaded once by the page). */
  drumMaster: DrumMasterRecord[];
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

/** A text or number cell that saves on Enter or when it loses focus; Escape puts the old value back. */
const InlineEdit: React.FC<{
  value: string;
  label: string;
  type?: 'text' | 'number';
  disabled?: boolean;
  onSave: (value: string) => void;
  className?: string;
}> = ({ value, label, type = 'text', disabled, onSave, className }) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft.trim() === value.trim()) return;
    if (type === 'number') {
      const n = Number(draft);
      if (!Number.isFinite(n) || n <= 0) {
        setDraft(value);
        return;
      }
    }
    onSave(draft);
  };
  return (
    <input
      type={type}
      aria-label={label}
      title={label}
      className={`w-full border border-[#ccdcec] bg-white px-1.5 py-1 text-[12px] focus:border-[#0050a2] focus:outline-none disabled:bg-slate-50 ${className ?? ''}`}
      value={draft}
      disabled={disabled}
      min={type === 'number' ? 0 : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(value);
      }}
    />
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

/** The drums under one cable: one row per drum (a row of 3 drums gives drums 1, 2 and 3). */
export const TechQuoteDrumRows: React.FC<{ line: TechnicalLine; drums?: Record<string, TechnicalDrumInfo> }> = ({ line, drums }) => {
  const schedule = line.drumSchedule?.rows ?? [];
  if (schedule.length === 0) {
    return <p className="px-3 py-2 text-[12px] text-slate-500">No cutting lengths yet for this cable.</p>;
  }
  const { rows, total: drumTotal } = physicalDrumRows(line, drums);
  const total = scheduleTotalM(schedule);
  const diff = lengthDifference(total, line.requestedLengthMeters);
  const totalWeight = rows.every((r) => r.weightKg != null) ? rows.reduce((sum, r) => sum + (r.weightKg ?? 0), 0) : null;
  return (
    <table className="eq-table w-full text-[12px]" data-testid="techquote-drum-rows">
      <thead>
        <tr>
          <th className="text-left">Drum No.</th>
          <th className="text-left">Drum code</th>
          <th className="text-left">Type</th>
          <th className="text-right">Length</th>
          <th className="text-right">Tolerance</th>
          <th className="text-right" title="Empty drum (Drum Master) + cable weight × length">Weight</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.drumNo} data-testid="techquote-drum-row">
            <td className="tabular-nums">{r.drumNo}</td>
            <td className="font-semibold text-[#002f60]">{r.drumCode}</td>
            <td>{displayValue(r.drumType)}</td>
            <td className="text-right tabular-nums">{formatMetres(r.lengthM)}</td>
            <td className="text-right tabular-nums">{r.tolerancePercent == null ? '—' : `${r.tolerancePercent} %`}</td>
            <td className="text-right tabular-nums" title={r.weightPartial ? 'Drum or cable weight is missing in the master data' : undefined}>
              {formatKg(r.weightKg)}
              {r.weightPartial ? ' *' : ''}
            </td>
          </tr>
        ))}
        {drumTotal > rows.length && (
          <tr>
            <td colSpan={6} className="text-center text-slate-500">{drumTotal - rows.length} more drums not listed.</td>
          </tr>
        )}
        <tr className="bg-[#f2f6fb] font-semibold">
          <td colSpan={3} className="text-right">
            {drumTotal} drum{drumTotal === 1 ? '' : 's'} {line.drumSchedule?.source === 'AUTO' ? '(suggested)' : '(set by hand)'}
          </td>
          <td className="text-right tabular-nums">
            {formatMetres(total)}{' '}
            {diff.tone !== 'unknown' && (
              <span className={DIFFERENCE_CLASS[diff.tone]}>
                ({diff.label} {DIFFERENCE_WORD[diff.tone]})
              </span>
            )}
          </td>
          <td />
          <td className="text-right tabular-nums">{formatKg(totalWeight)}</td>
        </tr>
      </tbody>
    </table>
  );
};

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
  // One row is open by default (the first cable's) wherever the cutting is edited on the page.
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => (cutting && lines[0] ? { [lines[0].id]: true } : {}));
  const mover = useLineMove(lines, onReorder, canEdit);
  const [unsaved, setUnsaved] = useState<Record<string, boolean>>({});
  const [discardId, setDiscardId] = useState<string | null>(null);
  const anyUnsaved = Object.values(unsaved).some(Boolean);
  const reportUnsaved = cutting?.onUnsavedChange;
  useEffect(() => {
    reportUnsaved?.(anyUnsaved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyUnsaved]);
  // Read straight from a ref, so a click right after an edit still sees that the row holds unsaved changes.
  const unsavedRef = useRef<Record<string, boolean>>({});
  const setLineUnsaved = useCallback((id: string, value: boolean) => {
    if (Boolean(unsavedRef.current[id]) === value) return;
    unsavedRef.current = { ...unsavedRef.current, [id]: value };
    setUnsaved(unsavedRef.current);
  }, []);
  /** Closing a row that holds unsaved changes asks first. */
  const closeRow = (id: string) => (unsavedRef.current[id] ? setDiscardId(id) : setExpanded((prev) => ({ ...prev, [id]: false })));
  const toggle = (id: string) => (expanded[id] ? closeRow(id) : setExpanded((prev) => ({ ...prev, [id]: true })));
  /** The "Cutting & Drums" button: opens the cable's row and puts the cursor in its required length. */
  const openCuttingRow = (line: TechnicalLine) => {
    setExpanded((prev) => ({ ...prev, [line.id]: true }));
    window.setTimeout(() => {
      const box = document.querySelector<HTMLInputElement>(`[data-testid="techquote-cutting-row"][data-line-id="${line.id}"] [data-testid="techquote-cutting-required"]`);
      box?.scrollIntoView?.({ block: 'nearest' });
      box?.focus?.();
    }, 0);
  };

  if (lines.length === 0) {
    return (
      <p className="border border-dashed border-[#ccdcec] px-4 py-6 text-center text-[13px] text-slate-500" data-testid="techquote-no-cables">
        No cables on this quotation yet.
      </p>
    );
  }

  return (
    <>
    {/* The wrapper is the size container the open rows measure their width against (cqw); the discard question below sits outside it. */}
    <div className="[container-type:inline-size]">
    <div className="overflow-x-auto border border-[#ccdcec]">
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
                  className={`${open ? 'bg-[#f2f6fb]' : ''} ${dropHere ? 'outline outline-2 -outline-offset-2 outline-[#0050a2]' : ''} ${dragging ? 'opacity-50' : ''}`}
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
                      className="p-1 text-[#0050a2] hover:bg-[#eef4fa]"
                      aria-expanded={open}
                      aria-label={open ? `Hide drums of line ${line.lineNumber}` : `Show drums of line ${line.lineNumber}`}
                      title={open ? 'Hide drums' : 'Show drums'}
                      onClick={() => toggle(line.id)}
                    >
                      {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </td>
                  <td className="min-w-[180px]">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#002f60]">
                      {line.isCustom ? (
                        <span className="inline-flex border border-[#f05335] px-1.5 py-0.5 text-[11px] font-semibold text-[#f05335]" title="Not in the Cable Master">
                          Custom
                        </span>
                      ) : (
                        <span>{displayValue(line.itemCode ?? line.materialNumber)}</span>
                      )}
                      {line.itemCode && line.materialNumber && line.itemCode !== line.materialNumber && (
                        <span className="text-[11px] font-normal text-slate-500">({line.materialNumber})</span>
                      )}
                      {line.designFile && onDownloadDesign && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 text-[11px] font-normal text-[#0050a2] underline"
                          onClick={() => onDownloadDesign(line)}
                          title={`Download the design file ${line.designFile.fileName}`}
                        >
                          <FileText className="h-3 w-3" /> Design file
                        </button>
                      )}
                    </div>
                    <div className="mt-0.5 text-[12px] text-slate-800">{displayValue(line.description)}</div>
                    <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                      {line.voltage && <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5">{line.voltage}</span>}
                      {line.conductorMaterial && <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5">{line.conductorMaterial}</span>}
                      {line.cores && line.size && <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5">{line.cores}×{line.size} mm²</span>}
                      {line.diameterMm != null && <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5">Ø {line.diameterMm} mm</span>}
                      {line.weightKgPerKm != null && <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5">{line.weightKgPerKm} kg/km</span>}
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
                  <td className="whitespace-nowrap tabular-nums" data-testid="techquote-tolerance">
                    <TechQuoteToleranceCell line={line} editable={canEdit && Boolean(onSaveTolerance) && !busy} onSave={onSaveTolerance ?? (async () => undefined)} />
                  </td>
                  <td className="whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold tabular-nums text-[#002f60]" data-testid="techquote-drum-count">
                        {rows.length ? `${lineDrumCount(line)} drum${lineDrumCount(line) === 1 ? '' : 's'}` : '—'}
                      </span>
                      <span className={`text-[11px] font-semibold ${CUTTING_TONE_CLASS[progress.tone]}`} data-testid="techquote-cutting-status">
                        {progress.label}
                      </span>
                    </div>
                    {rows.length > 0 && <div className="text-[11px] tabular-nums text-slate-500">{formatMetres(progress.cutM)} cut</div>}
                  </td>
                  <td className="min-w-[130px]">
                    <div className="space-y-1.5">
                      <div>
                        {line.technicalOffer ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center border border-green-600 px-1.5 py-0.5 text-[11px] font-semibold text-green-700">TDS Uploaded</span>
                            <div className="max-w-[140px] truncate text-[11px] text-slate-600" title={line.technicalOffer.fileName}>
                              {line.technicalOffer.fileName}
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex items-center border border-[#f05335] px-1.5 py-0.5 text-[11px] font-semibold text-[#f05335]">TDS Missing</span>
                        )}
                      </div>
                      {line.technicalSheet && (
                        <div className="space-y-0.5 border-t border-slate-200 pt-1">
                          <span className="inline-flex items-center border border-[#0050a2] bg-[#eef5fc] px-1.5 py-0.5 text-[11px] font-semibold text-[#0050a2]" title="Visible to Technical Office and Costing only (hidden from Sales)">
                            Tech Sheet (Costing)
                          </span>
                          <div className="max-w-[140px] truncate text-[11px] text-slate-600" title={line.technicalSheet.fileName}>
                            {line.technicalSheet.fileName}
                          </div>
                        </div>
                      )}
                    </div>
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1 [&_.eq-btn2]:!whitespace-normal [&_.eq-btn2]:!px-2 [&_.eq-btn2]:text-left">
                      {(cutting || onOpenCutting) && (
                        <button
                          type="button"
                          className="eq-btn2 font-semibold"
                          onClick={() => (cutting ? openCuttingRow(line) : onOpenCutting?.(line))}
                          disabled={busy}
                          title={cutting ? 'Open the cutting lengths and drums of this cable under it' : undefined}
                          data-testid="techquote-open-cutting"
                        >
                          Cutting &amp; Drums
                        </button>
                      )}
                      {line.technicalOffer && (
                        <button type="button" className="eq-btn2 inline-flex items-center gap-1" title="Download the technical offer (TDS)" aria-label={`Download TDS of line ${line.lineNumber}`} onClick={() => onDownloadTds(line)}>
                          <Download className="h-3.5 w-3.5" /> TDS
                        </button>
                      )}
                      {(canEditTds ?? canEdit) && (
                        <label
                          className={`eq-btn2 inline-flex cursor-pointer items-center gap-1 ${busy ? 'pointer-events-none opacity-55' : ''}`}
                          title={line.technicalOffer ? 'Replace the technical offer file (visible to Sales)' : 'Upload the technical offer file (visible to Sales)'}
                        >
                          <Upload className="h-3.5 w-3.5" />
                          {line.technicalOffer ? 'Replace TDS' : 'Upload TDS'}
                          <input
                            type="file"
                            className="hidden"
                            disabled={busy}
                            aria-label={`${line.technicalOffer ? 'Replace' : 'Upload'} TDS of line ${line.lineNumber}`}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (file) onUploadTds(line, file);
                            }}
                          />
                        </label>
                      )}
                      {(canEditTds ?? canEdit) && line.technicalOffer && (
                        <button type="button" className="eq-btn2" disabled={busy} onClick={() => onRemoveTds(line)}>
                          Remove TDS
                        </button>
                      )}
                      {line.technicalSheet && onDownloadTechSheet && (
                        <button
                          type="button"
                          className="eq-btn2 inline-flex items-center gap-1 border-[#0050a2] text-[#0050a2]"
                          title="Download Technical Sheet / BOM (Costing only)"
                          aria-label={`Download Technical Sheet of line ${line.lineNumber}`}
                          data-testid="techquote-download-tech-sheet"
                          onClick={() => onDownloadTechSheet(line)}
                        >
                          <Download className="h-3.5 w-3.5" /> Tech Sheet
                        </button>
                      )}
                      {canEdit && onUploadTechSheet && (
                        <label
                          className={`eq-btn2 inline-flex cursor-pointer items-center gap-1 border-[#0050a2] text-[#0050a2] ${busy ? 'pointer-events-none opacity-55' : ''}`}
                          title="Upload Technical Sheet / BOM for Costing only (hidden from Sales)"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          {line.technicalSheet ? 'Replace Tech Sheet' : 'Upload Tech Sheet'}
                          <input
                            type="file"
                            className="hidden"
                            disabled={busy}
                            aria-label={`${line.technicalSheet ? 'Replace' : 'Upload'} Technical Sheet of line ${line.lineNumber}`}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (file) onUploadTechSheet(line, file);
                            }}
                          />
                        </label>
                      )}
                      {canEdit && line.technicalSheet && onRemoveTechSheet && (
                        <button type="button" className="eq-btn2" disabled={busy} onClick={() => onRemoveTechSheet(line)}>
                          Remove Tech Sheet
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          className="eq-btn2 text-red-700"
                          disabled={busy}
                          title="Delete this cable"
                          aria-label={`Delete line ${line.lineNumber}`}
                          onClick={() => onDelete(line)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {rows.length > 0 && (
                  <tr className="bg-[#f8fafc]" {...rowProps}>
                    {mover.active && <td />}
                    <td />
                    <td colSpan={COLUMNS.length} className="px-2 py-1">
                      <TechQuoteDrumSummary line={line} open={open} onToggle={() => toggle(line.id)} />
                    </td>
                  </tr>
                )}
                {open && (
                  <tr>
                    {mover.active && <td />}
                    <td />
                    <td colSpan={COLUMNS.length} className="bg-white p-3">
                      {/* One block as wide as the visible grid: a wide drum table scrolls inside it, and the row's Save and Cancel stay in view. */}
                      <div className="space-y-3 overflow-x-auto" style={{ width: 'calc(100cqw - 8rem)' }} data-testid="techquote-open-row-body">
                      <div className="grid grid-cols-1 gap-3 border border-[#e2ebf5] bg-[#f8fbff] p-2.5 md:grid-cols-2">
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Description 2
                          <div className="mt-1">
                            {canEdit ? (
                              <InlineEdit
                                label={`Description 2 of line ${line.lineNumber}`}
                                value={line.description2 ?? ''}
                                disabled={busy}
                                onSave={(v) => onSaveDescription2(line, v)}
                              />
                            ) : (
                              <span className="font-normal text-slate-800">{displayValue(line.description2)}</span>
                            )}
                          </div>
                        </label>
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Color Coding
                          <div className="mt-1">
                            {canEdit && onSaveColour ? (
                              <InlineEdit
                                label={`Colour coding of line ${line.lineNumber}`}
                                value={line.colorCoding ?? ''}
                                disabled={busy}
                                onSave={(v) => onSaveColour(line, v)}
                              />
                            ) : (
                              <span className="font-normal text-slate-800">{displayValue(line.colorCoding)}</span>
                            )}
                          </div>
                        </label>
                      </div>
                      {cutting && (
                        <TechQuoteCuttingRow
                          token={cutting.token}
                          inquiryId={cutting.inquiryId}
                          line={line}
                          drumMaster={cutting.drumMaster}
                          canEdit={canEdit}
                          busy={busy}
                          readOnlyReason={cutting.readOnlyReason}
                          onUpdated={cutting.onUpdated}
                          onDirtyChange={setLineUnsaved}
                          onRequestClose={() => closeRow(line.id)}
                        />
                      )}
                      <TechQuoteDrumRows line={line} drums={drums} />
                      {renderLineExtra?.(line)}
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
    </div>
      {discardId && (
        <Modal
          open
          onClose={() => setDiscardId(null)}
          title="Discard the unsaved changes?"
          footer={
            <>
              <button type="button" className="eq-btn2" onClick={() => setDiscardId(null)} data-testid="techquote-discard-keep">
                Keep editing
              </button>
              <button
                type="button"
                className="eq-btn border-red-700 bg-red-700 hover:bg-red-800"
                onClick={() => {
                  setExpanded((prev) => ({ ...prev, [discardId]: false }));
                  setDiscardId(null);
                }}
                data-testid="techquote-discard-confirm"
              >
                Discard changes
              </button>
            </>
          }
        >
          <p className="text-[13px] text-slate-700" data-testid="techquote-discard-message">
            Line {lines.find((l) => l.id === discardId)?.lineNumber ?? ''} has cutting lengths or drums that are not saved. Closing the row loses them.
          </p>
        </Modal>
      )}
    </>
  );
};
