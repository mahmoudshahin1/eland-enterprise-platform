import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Trash2, Upload } from 'lucide-react';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import {
  DIFFERENCE_CLASS,
  DIFFERENCE_WORD,
  cuttingSummary,
  displayValue,
  formatMetres,
  lengthDifference,
  rowLengthM,
  scheduleTotalM,
} from './TechQuoteHelpers';

export interface TechQuoteCableGridProps {
  lines: TechnicalLine[];
  canEdit: boolean;
  /** The line a request is running for; its buttons wait. */
  busyLineId: string | null;
  onSaveDescription2: (line: TechnicalLine, value: string) => void;
  onSaveRequiredLength: (line: TechnicalLine, metres: number) => void;
  onOpenCutting: (line: TechnicalLine) => void;
  onUploadTds: (line: TechnicalLine, file: File) => void;
  onDownloadTds: (line: TechnicalLine) => void;
  onRemoveTds: (line: TechnicalLine) => void;
  onDelete: (line: TechnicalLine) => void;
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
  'Item Code',
  'Description',
  'Description 2',
  'Voltage',
  'Conductor Material',
  'Size',
  'Cores',
  'Color Coding',
  'Diameter (mm)',
  'Weight (kg/km)',
  'Required length',
  'Cutting length',
  'TDS',
  '',
];

/** The drums under one cable: one row per drum line, with the line totals. */
export const TechQuoteDrumRows: React.FC<{ line: TechnicalLine }> = ({ line }) => {
  const rows = line.drumSchedule?.rows ?? [];
  if (rows.length === 0) {
    return <p className="px-3 py-2 text-[12px] text-slate-500">No cutting lengths yet for this cable.</p>;
  }
  const total = scheduleTotalM(rows);
  const diff = lengthDifference(total, line.requestedLengthMeters);
  return (
    <table className="eq-table w-full text-[12px]" data-testid="techquote-drum-rows">
      <thead>
        <tr>
          <th className="text-left">Drum code</th>
          <th className="text-right">No. of drums</th>
          <th className="text-right">Cutting length</th>
          <th className="text-right">Tolerance</th>
          <th className="text-right">Line total</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.drumCode}-${i}`}>
            <td className="font-semibold text-[#002f60]">{r.drumCode}</td>
            <td className="text-right tabular-nums">{r.noOfDrums}</td>
            <td className="text-right tabular-nums">{formatMetres(Number(r.cuttingLengthM))}</td>
            <td className="text-right tabular-nums">{displayValue(r.drumTolerancePercent)} %</td>
            <td className="text-right tabular-nums">{formatMetres(rowLengthM(r))}</td>
          </tr>
        ))}
        <tr className="bg-[#f2f6fb] font-semibold">
          <td colSpan={4} className="text-right">
            Total {line.drumSchedule?.source === 'AUTO' ? '(proposed by Recalculate)' : '(manual)'}
          </td>
          <td className="text-right tabular-nums">
            {formatMetres(total)}{' '}
            {diff.tone !== 'unknown' && (
              <span className={DIFFERENCE_CLASS[diff.tone]}>
                ({diff.label} {DIFFERENCE_WORD[diff.tone]})
              </span>
            )}
          </td>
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
  canEdit,
  busyLineId,
  onSaveDescription2,
  onSaveRequiredLength,
  onOpenCutting,
  onUploadTds,
  onDownloadTds,
  onRemoveTds,
  onDelete,
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const toggle = (id: string) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  if (lines.length === 0) {
    return (
      <p className="border border-dashed border-[#ccdcec] px-4 py-6 text-center text-[13px] text-slate-500" data-testid="techquote-no-cables">
        No cables on this quotation yet.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto border border-[#ccdcec]">
      <table className="eq-table w-full min-w-[1400px] text-[12px]" data-testid="techquote-cable-grid">
        <thead>
          <tr>
            <th className="w-8" aria-label="Expand" />
            {COLUMNS.map((c, i) => (
              <th key={`${c}-${i}`} className="whitespace-nowrap text-left">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const open = Boolean(expanded[line.id]);
            const busy = busyLineId === line.id;
            const rows = line.drumSchedule?.rows ?? [];
            const diff = lengthDifference(scheduleTotalM(rows), line.requestedLengthMeters);
            return (
              <React.Fragment key={line.id}>
                <tr className={open ? 'bg-[#f2f6fb]' : undefined} data-testid="techquote-cable-row">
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
                  <td className="whitespace-nowrap font-semibold text-[#002f60]">
                    {displayValue(line.itemCode ?? line.materialNumber)}
                    {line.itemCode && line.materialNumber && line.itemCode !== line.materialNumber && (
                      <div className="text-[11px] font-normal text-slate-500">{line.materialNumber}</div>
                    )}
                  </td>
                  <td className="min-w-[220px]">{displayValue(line.description)}</td>
                  <td className="min-w-[180px]">
                    {canEdit ? (
                      <InlineEdit
                        label={`Description 2 of line ${line.lineNumber}`}
                        value={line.description2 ?? ''}
                        disabled={busy}
                        onSave={(v) => onSaveDescription2(line, v)}
                      />
                    ) : (
                      displayValue(line.description2)
                    )}
                  </td>
                  <td className="whitespace-nowrap">{displayValue(line.voltage)}</td>
                  <td>{displayValue(line.conductorMaterial)}</td>
                  <td className="whitespace-nowrap">{displayValue(line.size)}</td>
                  <td>{displayValue(line.cores)}</td>
                  <td>{displayValue(line.colorCoding)}</td>
                  <td className="tabular-nums">{displayValue(line.diameterMm)}</td>
                  <td className="tabular-nums">{displayValue(line.weightKgPerKm)}</td>
                  <td className="min-w-[110px] tabular-nums">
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
                  <td className="whitespace-nowrap">
                    <div className="tabular-nums">{cuttingSummary(line.drumSchedule)}</div>
                    {rows.length > 0 && diff.tone !== 'unknown' && (
                      <div className={`text-[11px] font-semibold ${DIFFERENCE_CLASS[diff.tone]}`}>
                        {diff.label} {DIFFERENCE_WORD[diff.tone]}
                      </div>
                    )}
                  </td>
                  <td className="min-w-[160px]">
                    {line.technicalOffer ? (
                      <div className="space-y-1">
                        <span className="inline-flex items-center border border-green-600 px-1.5 py-0.5 text-[11px] font-semibold text-green-700">Uploaded</span>
                        <div className="max-w-[180px] truncate text-[11px] text-slate-600" title={line.technicalOffer.fileName}>
                          {line.technicalOffer.fileName}
                        </div>
                      </div>
                    ) : (
                      <span className="inline-flex items-center border border-[#f05335] px-1.5 py-0.5 text-[11px] font-semibold text-[#f05335]">Missing</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    <div className="flex flex-wrap items-center gap-1">
                      <button type="button" className="eq-btn2" onClick={() => onOpenCutting(line)} disabled={busy}>
                        {canEdit ? 'Cutting length' : 'View cutting length'}
                      </button>
                      {line.technicalOffer && (
                        <button type="button" className="eq-btn2" title="Download the technical offer" aria-label={`Download TDS of line ${line.lineNumber}`} onClick={() => onDownloadTds(line)}>
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {canEdit && (
                        <label
                          className={`eq-btn2 inline-flex cursor-pointer items-center gap-1 ${busy ? 'pointer-events-none opacity-55' : ''}`}
                          title={line.technicalOffer ? 'Replace the technical offer file' : 'Upload the technical offer file'}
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
                      {canEdit && line.technicalOffer && (
                        <button type="button" className="eq-btn2" disabled={busy} onClick={() => onRemoveTds(line)}>
                          Remove TDS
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
                {open && (
                  <tr>
                    <td />
                    <td colSpan={COLUMNS.length} className="bg-white p-2">
                      <TechQuoteDrumRows line={line} />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
