import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, RefreshCw } from 'lucide-react';
import { flowErrorMessage, quotationFlowApi, type LinePackingChoices, type ManualPackingRowBody, type PackingRowView, type TechnicalLine } from '../../services/quotationFlowApiService';
import { COIL_TYPE_WORD } from './techQuotePackingModel';
import type { LinePackingControl } from './useLinePacking';

/**
 * R13-7A: choosing the packing of a cable by hand. The list always holds the drums and the packings, grouped; a cable may
 * mix them (some spools and a drum, say). The ordered quantity is never changed here.
 */

interface DraftRow {
  key: number;
  packingKind: 'DRUM' | 'COIL';
  code: string;
  pieceLengthM: string;
  pieces: string;
}

const GROUPS: Array<NonNullable<PackingRowView['coilType']>> = ['AIR_COIL', 'PLASTIC_SPOOL', 'CARTON_SPOOL', 'PLYWOOD_SPOOL'];

function startRows(line: TechnicalLine): DraftRow[] {
  const plan = line.packing?.plan;
  if (plan && plan.source === 'MANUAL' && plan.rows.length) {
    return plan.rows.map((r, i) => ({ key: i, packingKind: r.packingKind, code: r.code, pieceLengthM: r.pieceLengthM === null ? '' : String(r.pieceLengthM), pieces: r.pieces === null ? '' : String(r.pieces) }));
  }
  return [{ key: 0, packingKind: 'COIL', code: '', pieceLengthM: line.cuttingLengthMeters ? String(line.cuttingLengthMeters) : '', pieces: '' }];
}

export const TechQuotePackingManual: React.FC<{
  line: TechnicalLine;
  token: string;
  inquiryId: string;
  control: LinePackingControl;
  onClose: () => void;
  foot?: HTMLElement | null;
  toggle?: React.ReactNode;
}> = ({ line, token, inquiryId, control, onClose, foot, toggle }) => {
  const [rows, setRows] = useState<DraftRow[]>(() => startRows(line));
  const [choices, setChoices] = useState<LinePackingChoices | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const busy = control.busyId === line.id;

  useEffect(() => {
    let live = true;
    quotationFlowApi
      .linePackingChoices(token, inquiryId, line.id)
      .then((c) => live && setChoices(c))
      .catch((e) => live && setLoadError(flowErrorMessage(e, 'The list of drums and packings did not load.')));
    return () => {
      live = false;
    };
  }, [token, inquiryId, line.id]);

  const change = (key: number, patch: Partial<DraftRow>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  // The choice is "KIND:code" so a drum and a packing with the same code stay apart.
  const choiceValue = (r: DraftRow) => (r.code ? `${r.packingKind}:${r.code}` : '');
  const pick = (key: number, value: string) => {
    const [kind, ...rest] = value.split(':');
    change(key, { packingKind: kind === 'DRUM' ? 'DRUM' : 'COIL', code: rest.join(':') });
  };

  const save = async () => {
    const body: ManualPackingRowBody[] = rows
      .filter((r) => r.code)
      .map((r) => ({
        packingKind: r.packingKind,
        code: r.code,
        ...(r.pieceLengthM ? { pieceLengthM: Number(r.pieceLengthM) } : {}),
        ...(r.pieces ? { pieces: Number(r.pieces) } : {}),
      }));
    if (body.length === 0) return;
    if (await control.set(line, true, body)) onClose();
  };

  const actions = (
    <>
      <button type="button" className="eq-btn inline-flex items-center gap-1.5" disabled={busy || rows.every((r) => !r.code)} onClick={() => void save()} data-testid="techquote-packing-save-manual">
        <Check className="h-4 w-4" aria-hidden /> Save packing
      </button>
      <button type="button" className="eq-btn2 inline-flex items-center gap-1.5" disabled={busy} onClick={() => void control.set(line, true).then((ok) => ok && onClose())} data-testid="techquote-packing-auto">
        <RefreshCw className="h-4 w-4" aria-hidden /> Back to automatic
      </button>
      {toggle}
      <button type="button" className="eq-btn2" disabled={busy} onClick={onClose}>
        Cancel
      </button>
    </>
  );

  return (
    <div data-testid="techquote-packing-manual">
      <p className="text-[15px] font-semibold text-ink">Choose the packing by hand. A cable can use drums and packings together.</p>
      {loadError && <p className="text-late">{loadError}</p>}
      {rows.map((r, i) => (
        <div key={r.key} className="mt-3 grid gap-x-4 gap-y-3 border-b border-line pb-4 md:grid-cols-[222px_minmax(0,1fr)_minmax(0,1fr)]" data-testid="techquote-packing-manual-row">
          <p className="text-[15px] font-semibold text-ink md:row-span-3">Packing {i + 1}</p>
          <label className="eq-label">
            <span>Packing {i + 1}</span>
            <select
              className="eq-input w-full"
              aria-label={`Packing ${i + 1} of line ${line.lineNumber}`}
              value={choiceValue(r)}
              disabled={busy || !choices}
              onChange={(e) => pick(r.key, e.target.value)}
            >
              <option value="">Choose...</option>
              <optgroup label="Drums">
                {(choices?.drums ?? []).map((d) => (
                  <option key={`D${d.code}`} value={`DRUM:${d.code}`}>
                    Drums: {d.code}
                    {d.type ? ` (${d.type})` : ''}
                  </option>
                ))}
              </optgroup>
              {GROUPS.map((g) => (
                <optgroup key={g} label={COIL_TYPE_WORD[g]}>
                  {(choices?.packings ?? [])
                    .filter((p) => p.coilType === g)
                    .map((p) => (
                      <option key={p.code} value={`COIL:${p.code}`}>
                        {COIL_TYPE_WORD[g]}: {p.label}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="eq-label">
            <span>Piece length (m)</span>
            <input
              className="eq-input w-full"
              inputMode="decimal"
              aria-label={`Piece length of packing ${i + 1} of line ${line.lineNumber}`}
              value={r.pieceLengthM}
              disabled={busy}
              onChange={(e) => change(r.key, { pieceLengthM: e.target.value })}
            />
          </label>
          <label className="eq-label md:col-start-2">
            <span>Pieces</span>
            <input
              className="eq-input w-full"
              inputMode="numeric"
              aria-label={`Pieces of packing ${i + 1} of line ${line.lineNumber}`}
              value={r.pieces}
              disabled={busy}
              onChange={(e) => change(r.key, { pieces: e.target.value })}
            />
          </label>
          <div className="flex flex-wrap gap-2 md:col-start-2">
            {rows.length > 1 && (
              <button type="button" className="eq-btn2" disabled={busy} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>
                Remove
              </button>
            )}
            {i === rows.length - 1 && (
              <button type="button" className="eq-btn2 inline-flex items-center gap-1.5" disabled={busy} onClick={() => setRows((all) => [...all, { key: Math.max(...all.map((x) => x.key)) + 1, packingKind: 'COIL', code: '', pieceLengthM: '', pieces: '' }])} data-testid="techquote-packing-add-row">
                <Plus className="h-4 w-4" aria-hidden /> Add packing
              </button>
            )}
          </div>
        </div>
      ))}
      {foot ? createPortal(actions, foot) : <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
};
