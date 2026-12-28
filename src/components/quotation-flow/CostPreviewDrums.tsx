import React, { useEffect, useState } from 'react';
import type { CostPreviewDrumRow, DrumStandardLengthInput } from '../../services/quotationFlowApiService';
import { drumScrapMetres, drumStandardLengthInput, metres } from './CostPreviewModel';
import { DRUM_STANDARD_LENGTH_MAX_M } from '../../domain/costing/costSheetDrumStandardLength';

export interface CostPreviewDrumsProps {
  lineNumber: number;
  rows: readonly CostPreviewDrumRow[];
  saving: boolean;
  onSave: (input: DrumStandardLengthInput) => void;
}

const DrumRow: React.FC<{ row: CostPreviewDrumRow; index: number; saving: boolean; onSave: (input: DrumStandardLengthInput) => void }> = ({
  row,
  index,
  saving,
  onSave,
}) => {
  const saved = row.standardLengthM == null ? '' : String(row.standardLengthM);
  const [text, setText] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(saved);
    setError(null);
  }, [saved]);
  const scrap = drumScrapMetres(row);
  const save = () => {
    const checked = drumStandardLengthInput(row, text);
    if (checked.ok === false) {
      setError(checked.error);
      return;
    }
    setError(null);
    onSave(checked.input);
  };
  return (
    <tr className="border-t border-line" data-testid={`cost-preview-drum-row-${index}`}>
      <td className="px-2 py-1 font-semibold text-ink">{row.drumCode}</td>
      <td data-label="Drums" className="px-2 py-1 text-right tabular-nums">{row.numberOfDrums}</td>
      <td data-label="Drum length" className="px-2 py-1 text-right tabular-nums">{metres(row.cuttingLengthM)}</td>
      <td data-label="Standard production length (m)" className="px-2 py-1">
        <div className="flex items-center gap-1">
          <input
            type="number"
            min={row.cuttingLengthM}
            max={DRUM_STANDARD_LENGTH_MAX_M}
            step="any"
            className="eq-input h-7 w-28 py-0 text-right text-[12px]"
            aria-label={`Standard production length for drum ${row.drumCode} (${row.cuttingLengthM} m)`}
            value={text}
            disabled={saving}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="button" className="eq-btn2 h-7 px-2 py-0 text-[12px]" disabled={saving || text.trim() === saved} onClick={save}>
            Save
          </button>
        </div>
        {error && (
          <div className="text-[11px] text-red-700" role="alert">
            {error}
          </div>
        )}
      </td>
      <td data-label="Scrap per drum" className="px-2 py-1 text-right tabular-nums">{scrap == null ? '—' : metres(scrap)}</td>
    </tr>
  );
};

/**
 * The drums of one cable with Costing's standard production length per drum row (OneFlow drum schedule `cut`):
 * scrap from drums is the standard length minus the drum length, for each drum. Empty clears it.
 */
export const CostPreviewDrums: React.FC<CostPreviewDrumsProps> = ({ lineNumber, rows, saving, onSave }) => (
  <div className="mt-2" data-testid={`cost-preview-drums-${lineNumber}`}>
    <p className="text-[12px] text-slate-600">
      Standard production length per drum (at least the drum length). Leave it empty for none: that drum then adds no scrap.
    </p>
    <table className="w-full text-[12px] max-sm:!block">
      <thead>
        <tr className="text-left text-[11px] text-slate-500">
          <th className="px-2 py-1">Drum</th>
          <th className="px-2 py-1 text-right">Drums</th>
          <th className="px-2 py-1 text-right">Drum length</th>
          <th className="px-2 py-1">Standard production length (m)</th>
          <th className="px-2 py-1 text-right">Scrap per drum</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <DrumRow key={`${r.drumCode}|${r.cuttingLengthM}|${i}`} row={r} index={i} saving={saving} onSave={onSave} />
        ))}
      </tbody>
    </table>
  </div>
);
