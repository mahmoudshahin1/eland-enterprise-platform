import React from 'react';
import type { BomScrapInput, CostPreviewLine, DrumStandardLengthInput } from '../../services/quotationFlowApiService';
import { bomScrapInput, drumTickDisabledReason, scrapPercentText, scrapRuleOptions, scrapRuleValue } from './CostPreviewModel';
import { CostPreviewDrums } from './CostPreviewDrums';

export interface CostPreviewBomProps {
  line: CostPreviewLine;
  rules: readonly string[];
  saving: boolean;
  onChange: (input: BomScrapInput) => void;
  /** Saves a drum row's standard production length; the drum rows are read-only without it. */
  onDrumLength?: (input: DrumStandardLengthInput) => void;
}

/** The "Scrap from drums" tick of one BOM line, off (with the reason) until a drum has a standard production length. */
const DrumTick: React.FC<{ line: CostPreviewLine; materialCode: string; drum: boolean; saving: boolean; onToggle: (drum: boolean) => void }> = ({
  line,
  materialCode,
  drum,
  saving,
  onToggle,
}) => {
  const reason = drumTickDisabledReason(line, { drum });
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="checkbox"
        aria-label={`Scrap from drums for ${materialCode}`}
        aria-describedby={reason ? `drum-tick-why-${line.lineNumber}-${materialCode}` : undefined}
        checked={drum}
        disabled={saving || Boolean(reason)}
        onChange={(e) => onToggle(e.target.checked)}
      />
      {reason && (
        <span id={`drum-tick-why-${line.lineNumber}-${materialCode}`} className="text-[11px] text-slate-500">
          {reason}
        </span>
      )}
    </span>
  );
};

/**
 * The BOM lines of one costed cable with the scrap each was costed with. Costing picks the scrap rule or ticks
 * "Scrap from drums" per BOM line, and enters each drum's standard production length; the server checks and keeps
 * them, and the preview runs again. The drum tick is off until a drum has a standard production length.
 */
export const CostPreviewBom: React.FC<CostPreviewBomProps> = ({ line, rules, saving, onChange, onDrumLength }) => (
  <div className="space-y-1 bg-[#f8fafc] px-3 py-2" data-testid={`cost-preview-bom-${line.lineNumber}`}>
    <p className="text-[12px] text-slate-600">
      Scrap per BOM line. Your choice is kept for this cable line, also when its BOM is loaded again. Scrap from drums
      replaces the line&apos;s scrap rule with each drum&apos;s standard production length minus its length (drums below).
    </p>
    <table className="w-full text-[12px]">
      <thead>
        <tr className="text-left text-[11px] uppercase text-slate-500">
          <th className="px-2 py-1">Material</th>
          <th className="px-2 py-1 text-right">kg per km</th>
          <th className="px-2 py-1">Scrap rule</th>
          <th className="px-2 py-1">Scrap from drums</th>
          <th className="px-2 py-1 text-right">Scrap</th>
        </tr>
      </thead>
      <tbody>
        {(line.bom ?? []).map((b) => (
          <tr key={b.materialCode} className="border-t border-[#e2e8f0]" data-testid={`cost-preview-bom-row-${b.materialCode}`}>
            <td className="px-2 py-1">
              <span className="font-semibold text-[#002f60]">{b.materialCode}</span>
              {b.description && <span className="ml-1 text-slate-500">{b.description}</span>}
              {b.chosen && <span className="ml-1 text-[11px] font-semibold text-[#0050a2]">(set by Costing)</span>}
            </td>
            <td className="px-2 py-1 text-right tabular-nums">{b.kgPerKm.toLocaleString('en-US', { maximumFractionDigits: 3 })}</td>
            <td className="px-2 py-1">
              <select
                className="eq-input h-7 py-0 text-[12px]"
                aria-label={`Scrap rule for ${b.materialCode}`}
                value={scrapRuleValue(b)}
                disabled={saving}
                onChange={(e) => onChange(bomScrapInput(b, { ruleValue: e.target.value }))}
              >
                {scrapRuleOptions(b, rules).map((o) => (
                  <option key={o.value || 'none'} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </td>
            <td className="px-2 py-1">
              <DrumTick line={line} materialCode={b.materialCode} drum={b.drum} saving={saving} onToggle={(drum) => onChange(bomScrapInput(b, { drum }))} />
            </td>
            <td className="px-2 py-1 text-right tabular-nums">{scrapPercentText(b.scrapPercent)}</td>
          </tr>
        ))}
      </tbody>
    </table>
    {onDrumLength && (line.drumRows ?? []).length > 0 && (
      <CostPreviewDrums lineNumber={line.lineNumber} rows={line.drumRows ?? []} saving={saving} onSave={onDrumLength} />
    )}
  </div>
);
