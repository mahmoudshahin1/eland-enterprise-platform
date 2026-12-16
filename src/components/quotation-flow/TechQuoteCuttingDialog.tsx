import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { DrumMasterSelect, useDrumMasterList } from '../common/DrumMasterSelect';
import {
  flowErrorMessage,
  quotationFlowApi,
  type DrumSuggestion,
  type TechnicalLine,
  type TechnicalQuotation,
} from '../../services/quotationFlowApiService';
import {
  CUTTING_TONE_CLASS,
  blankCuttingRow,
  cuttingProgress,
  cuttingRowsProblem,
  displayValue,
  formatMetres,
  lineTolerancePercent,
  manualScheduleFromRows,
  rowLengthM,
  rowsFromSchedule,
  rowsFromSuggestion,
  rowsMatchSuggestion,
  scheduleDrumCount,
  scheduleTotalM,
  type TechQuoteCuttingRow,
} from './TechQuoteHelpers';

export interface TechQuoteCuttingDialogProps {
  token: string;
  inquiryId: string;
  line: TechnicalLine | null;
  canEdit: boolean;
  onClose: () => void;
  /** The server's new technical view after Save. */
  onUpdated: (next: TechnicalQuotation) => void;
}

const inputClass =
  'w-full border border-[#ccdcec] bg-white px-1.5 py-1 text-right text-[12px] tabular-nums focus:border-[#0050a2] focus:outline-none disabled:bg-slate-50';

const BAR_CLASS = {
  complete: 'bg-green-600',
  left: 'bg-[#f05335]',
  over: 'bg-[#0050a2]',
  unset: 'bg-slate-300',
} as const;

/** The live bar: cut X of Y, Z left, with a warning when the drums are over or under the required length. */
export const TechQuoteCuttingProgress: React.FC<{ cutM: number; requiredM: number | null | undefined }> = ({ cutM, requiredM }) => {
  const p = cuttingProgress(cutM, requiredM);
  return (
    <div className="space-y-1" data-testid="techquote-cutting-progress">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[12px]">
        <span className="font-semibold text-[#002f60] tabular-nums">
          Cut {formatMetres(p.cutM)} of {formatMetres(p.requiredM)}
        </span>
        <span className={`font-semibold tabular-nums ${CUTTING_TONE_CLASS[p.tone]}`}>
          {p.tone === 'left' ? `${formatMetres(p.leftM)} left` : p.tone === 'over' ? `${formatMetres(p.overM)} over` : p.label}
        </span>
      </div>
      <div className="h-2 w-full border border-[#ccdcec] bg-white" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.percent}>
        <div className={`h-full ${BAR_CLASS[p.tone]}`} style={{ width: `${p.percent}%` }} />
      </div>
      {p.tone === 'left' && p.cutM > 0 && (
        <p className="text-[12px] text-[#f05335]" role="status">Under the required length: {formatMetres(p.leftM)} still to cut.</p>
      )}
      {p.tone === 'over' && (
        <p className="text-[12px] text-[#0050a2]" role="status">Over the required length by {formatMetres(p.overM)}.</p>
      )}
    </div>
  );
};

/**
 * Cutting & Drums for one cable. The engineer types the required length first, then the drum rows
 * (drum code, drums, cutting length, tolerance) and sees live how much is cut and what is left.
 * Suggest asks the server for a proposal (a dry run, never on open); nothing is saved until Save.
 */
export const TechQuoteCuttingDialog: React.FC<TechQuoteCuttingDialogProps> = ({ token, inquiryId, line, canEdit, onClose, onUpdated }) => {
  const drums = useDrumMasterList(Boolean(line) && canEdit);
  const [rows, setRows] = useState<TechQuoteCuttingRow[]>([]);
  const [required, setRequired] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | 'suggest' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmSuggest, setConfirmSuggest] = useState(false);
  const [suggestion, setSuggestion] = useState<DrumSuggestion | null>(null);

  useEffect(() => {
    if (!line) return;
    setRows(rowsFromSchedule(line.drumSchedule));
    setRequired(line.requestedLengthMeters == null ? '' : String(line.requestedLengthMeters));
    setDirty(false);
    setError(null);
    setConfirmSuggest(false);
    setSuggestion(null);
    // Only when another line opens; a refresh of the same line keeps the engineer's edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line?.id]);

  const total = useMemo(() => scheduleTotalM(rows), [rows]);
  const drumCount = useMemo(() => scheduleDrumCount(rows), [rows]);

  if (!line) return null;

  const tolerance = lineTolerancePercent(line) ?? 0;
  const requiredNumber = Number(required);
  const requiredOk = Number.isFinite(requiredNumber) && requiredNumber > 0;
  const problem = !requiredOk ? 'Enter the required length first.' : cuttingRowsProblem(rows, tolerance);
  const requiredChanged = requiredOk && requiredNumber !== line.requestedLengthMeters;

  const edit = (key: string, patch: Partial<TechQuoteCuttingRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setDirty(true);
  };
  const addRow = () => {
    setRows((prev) => [...prev, blankCuttingRow(tolerance)]);
    setDirty(true);
  };
  const removeRow = (key: string) => {
    setRows((prev) => prev.filter((r) => r.key !== key));
    setDirty(true);
  };

  const suggest = async () => {
    setConfirmSuggest(false);
    if (!requiredOk) {
      setError('Enter the required length first.');
      return;
    }
    setBusy('suggest');
    setError(null);
    try {
      const proposal = await quotationFlowApi.suggestDrums(token, inquiryId, line.id, { totalLengthM: requiredNumber, cableTolerancePercent: tolerance });
      setSuggestion(proposal);
      setRows(rowsFromSuggestion(proposal.rows));
      setDirty(true);
    } catch (e) {
      setError(flowErrorMessage(e, 'No drums could be suggested.'));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (problem) return;
    setBusy('save');
    setError(null);
    try {
      // Unchanged suggested rows stay AUTO, so the quotation's Recalculate may update them later.
      const source = rowsMatchSuggestion(rows, suggestion?.rows ?? null) ? 'AUTO' : 'MANUAL';
      // Only the required length changed: the drums stay exactly as they were saved.
      const next = await quotationFlowApi.updateLine(
        token,
        inquiryId,
        line.id,
        dirty ? { drumSchedule: manualScheduleFromRows(rows, tolerance, source), requestedLengthMeters: requiredNumber } : { requestedLengthMeters: requiredNumber }
      );
      setDirty(false);
      onUpdated(next);
      onClose();
    } catch (e) {
      setError(flowErrorMessage(e, 'The cutting lengths were not saved.'));
    } finally {
      setBusy(null);
    }
  };

  const working = busy !== null;
  const editable = canEdit && !working;
  const canSave = dirty || requiredChanged;

  return (
    <Modal
      open
      onClose={working ? () => undefined : onClose}
      widthClassName="max-w-4xl"
      title={`Cutting & Drums · line ${line.lineNumber}`}
      footer={
        canEdit ? (
          <>
            <button type="button" className="eq-btn2" onClick={onClose} disabled={working}>Cancel</button>
            <button
              type="button"
              className="eq-btn2"
              disabled={working || !requiredOk}
              onClick={() => (rows.length > 0 ? setConfirmSuggest(true) : void suggest())}
              title="Propose drums for the required length. Nothing is saved until you press Save."
              data-testid="techquote-suggest"
            >
              {busy === 'suggest' ? 'Suggesting…' : 'Suggest'}
            </button>
            <button
              type="button"
              className="eq-btn"
              disabled={working || Boolean(problem) || !canSave}
              title={problem ?? (canSave ? undefined : 'Nothing changed yet')}
              onClick={() => void save()}
              data-testid="techquote-save-cutting"
            >
              {busy === 'save' ? 'Saving…' : 'Save'}
            </button>
          </>
        ) : (
          <button type="button" className="eq-btn2" onClick={onClose}>Close</button>
        )
      }
    >
      <div className="space-y-3 text-[13px]">
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 border border-[#ccdcec] bg-[#f2f6fb] px-3 py-2 sm:grid-cols-4">
          <div className="col-span-2 sm:col-span-4">
            <span className="font-semibold text-[#002f60]">{displayValue(line.itemCode ?? line.materialNumber)}</span>{' '}
            <span className="text-slate-600">{displayValue(line.description)}</span>
          </div>
          <label className="block">
            <span className="block text-[11px] uppercase text-slate-500">Required length (m)</span>
            {canEdit ? (
              <input
                type="number"
                min={1}
                className={`${inputClass} max-w-[140px] font-semibold`}
                value={required}
                disabled={!editable}
                aria-label="Required length (m)"
                data-testid="techquote-cutting-required"
                onChange={(e) => {
                  setRequired(e.target.value);
                }}
                autoFocus
              />
            ) : (
              <span className="font-semibold tabular-nums">{formatMetres(line.requestedLengthMeters)}</span>
            )}
          </label>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Tolerance</div>
            <div className="font-semibold tabular-nums" title="From the cable line; read-only here" data-testid="techquote-cutting-tolerance">
              {tolerance} %
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Total on drums</div>
            <div className="font-semibold tabular-nums" data-testid="techquote-cutting-total">{formatMetres(total)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Drums</div>
            <div className="font-semibold tabular-nums">{drumCount}</div>
          </div>
        </div>

        <TechQuoteCuttingProgress cutM={total} requiredM={requiredOk ? requiredNumber : null} />

        <div className="overflow-x-auto border border-[#ccdcec]">
          <table className="eq-table w-full text-[12px]">
            <thead>
              <tr>
                <th className="text-left">Drum code</th>
                <th className="w-24 text-right">No. of drums</th>
                <th className="w-32 text-right">Cutting length (m)</th>
                <th className="w-24 text-right">Tolerance %</th>
                <th className="w-32 text-right">Line total</th>
                {canEdit && <th className="w-10" aria-label="Remove" />}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={canEdit ? 6 : 5} className="py-4 text-center text-slate-500">
                    {canEdit ? 'No cutting lengths yet. Add one, or press Suggest.' : 'No cutting lengths yet.'}
                  </td>
                </tr>
              )}
              {rows.map((r, i) => (
                <tr key={r.key}>
                  <td className="min-w-[220px]">
                    {canEdit ? (
                      <DrumMasterSelect
                        drums={drums}
                        value={r.drumCode}
                        onChange={(code) => edit(r.key, { drumCode: code })}
                        showSpecification={false}
                        disabled={!editable}
                      />
                    ) : (
                      <span className="font-semibold text-[#002f60]">{r.drumCode}</span>
                    )}
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      aria-label={`No. of drums, row ${i + 1}`}
                      className={inputClass}
                      value={r.noOfDrums}
                      disabled={!editable}
                      onChange={(e) => edit(r.key, { noOfDrums: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      aria-label={`Cutting length, row ${i + 1}`}
                      className={inputClass}
                      value={r.cuttingLengthM}
                      disabled={!editable}
                      onChange={(e) => edit(r.key, { cuttingLengthM: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      aria-label={`Tolerance, row ${i + 1}`}
                      className={inputClass}
                      value={r.drumTolerancePercent}
                      disabled={!editable}
                      onChange={(e) => edit(r.key, { drumTolerancePercent: e.target.value })}
                    />
                  </td>
                  <td className="text-right font-semibold tabular-nums">{formatMetres(rowLengthM(r))}</td>
                  {canEdit && (
                    <td>
                      <button
                        type="button"
                        className="p-1 text-red-700 hover:bg-red-50 disabled:opacity-50"
                        aria-label={`Remove row ${i + 1}`}
                        title="Remove this row"
                        disabled={!editable}
                        onClick={() => removeRow(r.key)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {canEdit && (
          <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={addRow} disabled={!editable} data-testid="techquote-add-cutting">
            <Plus className="h-3.5 w-3.5" /> Add Cutting Length
          </button>
        )}

        {suggestion && dirty && (
          <div className="border border-[#ccdcec] bg-[#f2f6fb] px-3 py-2 text-[12px] text-[#002f60]" role="status" data-testid="techquote-suggestion-note">
            Suggested: {suggestion.summary.expression}. Not saved until you press Save.
            {suggestion.warnings.length > 0 && <div className="mt-1 text-slate-600">{suggestion.warnings.join(' ')}</div>}
          </div>
        )}
        {canEdit && problem && (rows.length > 0 || !requiredOk) && <p className="text-[12px] text-[#f05335]">{problem}</p>}
        {canEdit && rows.length === 0 && dirty && (
          <p className="text-[12px] text-slate-600">Saving with no rows clears the drums of this cable.</p>
        )}

        {confirmSuggest && (
          <div className="flex flex-wrap items-center gap-2 border border-[#f05335] bg-orange-50 px-3 py-2 text-[12px]">
            <span>Suggest replaces the rows above with a proposal. Nothing is saved until you press Save.</span>
            <button type="button" className="eq-btn2" onClick={() => void suggest()}>Replace rows</button>
            <button type="button" className="eq-btn2" onClick={() => setConfirmSuggest(false)}>Keep my rows</button>
          </div>
        )}

        {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700" role="alert">{error}</p>}
      </div>
    </Modal>
  );
};
