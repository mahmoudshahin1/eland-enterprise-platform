import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { DrumMasterSelect, useDrumMasterList } from '../common/DrumMasterSelect';
import {
  flowErrorMessage,
  quotationFlowApi,
  type TechnicalLine,
  type TechnicalQuotation,
} from '../../services/quotationFlowApiService';
import {
  DIFFERENCE_CLASS,
  DIFFERENCE_WORD,
  blankCuttingRow,
  cuttingRowsProblem,
  displayValue,
  formatMetres,
  lengthDifference,
  manualScheduleFromRows,
  rowLengthM,
  rowsFromSchedule,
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
  /** The server's new technical view after Recalculate or Save. */
  onUpdated: (next: TechnicalQuotation) => void;
}

const startingTolerance = (line: TechnicalLine): string => {
  const v = line.drumSchedule?.cableTolerancePercent ?? line.cableTolerancePercent ?? 0;
  return Number.isFinite(Number(v)) ? String(v) : '0';
};

const inputClass =
  'w-full border border-[#ccdcec] bg-white px-1.5 py-1 text-right text-[12px] tabular-nums focus:border-[#0050a2] focus:outline-none disabled:bg-slate-50';

/**
 * Cutting lengths for one cable. The engineer adds rows by hand (drum code, drums, cutting length,
 * tolerance) and sees the total and how far it is over or under the required length. Recalculate asks
 * the server to propose the drums; it never runs by itself when the dialog opens.
 */
export const TechQuoteCuttingDialog: React.FC<TechQuoteCuttingDialogProps> = ({ token, inquiryId, line, canEdit, onClose, onUpdated }) => {
  const drums = useDrumMasterList(Boolean(line) && canEdit);
  const [rows, setRows] = useState<TechQuoteCuttingRow[]>([]);
  const [tolerance, setTolerance] = useState('0');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | 'recalculate' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRecalc, setConfirmRecalc] = useState(false);

  useEffect(() => {
    if (!line) return;
    setRows(rowsFromSchedule(line.drumSchedule));
    setTolerance(startingTolerance(line));
    setDirty(false);
    setError(null);
    setConfirmRecalc(false);
    // Only when another line opens; a refresh of the same line keeps the engineer's edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line?.id]);

  const total = useMemo(() => scheduleTotalM(rows), [rows]);
  const drumCount = useMemo(() => scheduleDrumCount(rows), [rows]);
  const diff = lengthDifference(total, line?.requestedLengthMeters);
  const problem = cuttingRowsProblem(rows, tolerance);

  if (!line) return null;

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

  const recalculate = async () => {
    setConfirmRecalc(false);
    setBusy('recalculate');
    setError(null);
    try {
      const tol = Number(tolerance);
      const next = await quotationFlowApi.recalculateLine(token, inquiryId, line.id, {
        ...(line.requestedLengthMeters ? { totalLengthM: line.requestedLengthMeters } : {}),
        ...(Number.isFinite(tol) && tol >= 0 ? { cableTolerancePercent: tol } : {}),
      });
      const updated = next.lines.find((l) => l.id === line.id);
      if (updated) {
        setRows(rowsFromSchedule(updated.drumSchedule));
        setTolerance(startingTolerance(updated));
      }
      setDirty(false);
      onUpdated(next);
    } catch (e) {
      setError(flowErrorMessage(e, 'Recalculate did not go through.'));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (problem) return;
    setBusy('save');
    setError(null);
    try {
      const next = await quotationFlowApi.updateLine(token, inquiryId, line.id, {
        drumSchedule: manualScheduleFromRows(rows, tolerance),
        cableTolerancePercent: Number(tolerance),
      });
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

  return (
    <Modal
      open
      onClose={working ? () => undefined : onClose}
      widthClassName="max-w-4xl"
      title={`Cutting length · line ${line.lineNumber}`}
      footer={
        canEdit ? (
          <>
            <button type="button" className="eq-btn2" onClick={onClose} disabled={working}>Cancel</button>
            <button
              type="button"
              className="eq-btn2"
              disabled={working}
              onClick={() => (dirty ? setConfirmRecalc(true) : void recalculate())}
              title="The server proposes the drums for the required length and saves them"
              data-testid="techquote-recalculate"
            >
              {busy === 'recalculate' ? 'Recalculating…' : 'Recalculate'}
            </button>
            <button
              type="button"
              className="eq-btn"
              disabled={working || Boolean(problem) || !dirty}
              title={problem ?? (dirty ? undefined : 'Nothing changed yet')}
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
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 border border-[#ccdcec] bg-[#f2f6fb] px-3 py-2 sm:grid-cols-4">
          <div className="col-span-2 sm:col-span-4">
            <span className="font-semibold text-[#002f60]">{displayValue(line.itemCode ?? line.materialNumber)}</span>{' '}
            <span className="text-slate-600">{displayValue(line.description)}</span>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Required length</div>
            <div className="font-semibold tabular-nums">{formatMetres(line.requestedLengthMeters)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Total on drums</div>
            <div className="font-semibold tabular-nums" data-testid="techquote-cutting-total">{formatMetres(total)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Difference</div>
            <div className={`font-semibold tabular-nums ${DIFFERENCE_CLASS[diff.tone]}`} data-testid="techquote-cutting-diff">
              {diff.label} {DIFFERENCE_WORD[diff.tone]}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Drums</div>
            <div className="font-semibold tabular-nums">{drumCount}</div>
          </div>
        </div>

        <label className="flex items-center gap-2">
          <span className="font-semibold">Cable tolerance %</span>
          <input
            type="number"
            min={0}
            step="0.1"
            className={`${inputClass} max-w-[100px]`}
            value={tolerance}
            disabled={!editable}
            onChange={(e) => {
              setTolerance(e.target.value);
              setDirty(true);
            }}
          />
        </label>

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
                    {canEdit ? 'No cutting lengths yet. Add one, or press Recalculate to have the drums proposed.' : 'No cutting lengths yet.'}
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

        {canEdit && problem && rows.length > 0 && <p className="text-[12px] text-[#f05335]">{problem}</p>}
        {canEdit && rows.length === 0 && dirty && (
          <p className="text-[12px] text-slate-600">Saving with no rows clears the drums of this cable.</p>
        )}

        {confirmRecalc && (
          <div className="flex flex-wrap items-center gap-2 border border-[#f05335] bg-orange-50 px-3 py-2 text-[12px]">
            <span>Recalculate replaces the rows you changed with the drums the server proposes.</span>
            <button type="button" className="eq-btn2" onClick={() => void recalculate()}>Recalculate anyway</button>
            <button type="button" className="eq-btn2" onClick={() => setConfirmRecalc(false)}>Keep my rows</button>
          </div>
        )}

        {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700" role="alert">{error}</p>}
      </div>
    </Modal>
  );
};
