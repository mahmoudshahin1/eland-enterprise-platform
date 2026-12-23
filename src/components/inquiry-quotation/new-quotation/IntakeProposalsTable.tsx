import React from 'react';
import type { IntakeOutcome } from '../../../domain/rfqIntakeAgent';
import type { IntakeProposalDto } from '../../../services/rfqIntakeApiService';
import { ProposedCableCard } from '../../cable-matching/ProposedCableCard';
import { hasConfirmedQuantity, isCatalogLine, type LineChoice } from './newQuotationModel';

const OUTCOME_STYLE: Record<IntakeOutcome, { label: string; className: string }> = {
  EXISTS: { label: 'EXISTS', className: 'bg-[#0050a2] text-white' },
  CLOSE: { label: 'CLOSE', className: 'bg-[#ccdcec] text-black' },
  NEW_DESIGN: { label: 'NEW DESIGN', className: 'bg-[#f05335] text-white font-bold' },
  NEEDS_INFO: { label: 'NEEDS INFO', className: 'bg-[#fcddd7] text-black' },
};

const Row: React.FC<{ p: IntakeProposalDto; c: LineChoice | undefined; onChange: (patch: Partial<LineChoice>) => void }> = ({ p, c, onChange }) => {
  const style = OUTCOME_STYLE[p.outcome];
  const qtyMissing = !!c?.use && !hasConfirmedQuantity(c);
  return (
    <tr className={`border-t border-[#ccdcec] align-top ${c?.use ? '' : 'text-slate-500'}`}>
      <td className="p-2.5">
        <input type="checkbox" aria-label={`Use line ${p.lineNo}`} className="h-5 w-5" checked={!!c?.use} onChange={(e) => onChange({ use: e.target.checked })} />
      </td>
      <td className="p-2.5">
        <div className="font-semibold">{isCatalogLine(p) ? p.text : `${p.lineNo}. ${p.text}`}</div>
        {p.materialNumber && <div className="mt-0.5 text-xs text-slate-600">Material No. in the file: {p.materialNumber}</div>}
        {p.source && <div className="mt-0.5 text-xs text-[#3373b5]">{p.source}</div>}
      </td>
      <td className={`p-2.5 ${qtyMissing ? 'bg-[#fcddd7]' : ''}`}>
        <div className="flex gap-1">
          <input
            aria-label={`Quantity line ${p.lineNo}`}
            inputMode="decimal"
            className="w-20 border border-[#99b9da] px-2 py-1"
            value={c?.quantity ?? ''}
            placeholder="confirm"
            onChange={(e) => onChange({ quantity: e.target.value })}
          />
          <select aria-label={`Unit line ${p.lineNo}`} className="border border-[#99b9da] px-1" value={c?.uom ?? 'KM'} onChange={(e) => onChange({ uom: e.target.value === 'M' ? 'M' : 'KM' })}>
            <option value="KM">km</option>
            <option value="M">m</option>
          </select>
        </div>
        {qtyMissing && <div className="mt-1 text-xs text-[#b3361f]">Confirm the quantity</div>}
      </td>
      <td className="p-2.5" style={{ minWidth: 300 }}>
        <span className={`px-2 py-0.5 text-xs ${style.className}`}>{style.label}</span>
        <div className="mt-1 text-xs text-[#3373b5]">{p.reason}</div>
        {isCatalogLine(p) ? null : p.candidates.length > 0 ? (
          <div className="mt-2 space-y-1.5" role="group" aria-label={`Proposed cables for line ${p.lineNo}`}>
            {p.candidates.map((cand) => (
              <ProposedCableCard
                key={`${cand.source}-${cand.id}`}
                forLabel={`line ${p.lineNo}`}
                c={cand}
                chosen={!!cand.materialNumber && c?.materialNumber === cand.materialNumber}
                onUse={() => onChange({ materialNumber: cand.materialNumber, use: true, requestDesign: false })}
                onClear={() => onChange({ materialNumber: null })}
              />
            ))}
          </div>
        ) : (
          <div className="mt-2 text-xs text-slate-600">No cable of the library is proposed for this line.</div>
        )}
        {p.outcome === 'NEW_DESIGN' && !c?.materialNumber && (
          <label className="mt-1.5 flex items-center gap-2">
            <input type="checkbox" checked={!!c?.requestDesign} onChange={(e) => onChange({ requestDesign: e.target.checked, use: e.target.checked ? true : c?.use })} />
            Request design from Technical Office
          </label>
        )}
      </td>
    </tr>
  );
};

/** The lines the agent read, one row each: use it or not, confirm the quantity, pick the cable. */
export const IntakeProposalsTable: React.FC<{
  proposals: IntakeProposalDto[];
  choices: Record<number, LineChoice>;
  onChange: (lineNo: number, patch: Partial<LineChoice>) => void;
}> = ({ proposals, choices, onChange }) => (
  <div className="overflow-x-auto border border-[#ccdcec]">
    <table className="w-full border-collapse text-sm" style={{ minWidth: 820 }}>
      <thead>
        <tr className="bg-[#eef4fa] text-left text-[12px] uppercase tracking-wide text-[#003d7c]">
          <th className="p-2.5">Use</th>
          <th className="p-2.5">What the customer asked for</th>
          <th className="p-2.5">Quantity</th>
          <th className="p-2.5">Proposed cables (up to three; choose one)</th>
        </tr>
      </thead>
      <tbody>
        {proposals.map((p) => (
          <Row key={p.lineNo} p={p} c={choices[p.lineNo]} onChange={(patch) => onChange(p.lineNo, patch)} />
        ))}
      </tbody>
    </table>
  </div>
);
