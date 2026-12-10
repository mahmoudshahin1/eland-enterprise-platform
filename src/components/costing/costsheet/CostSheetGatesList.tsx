import React from 'react';
import type { CostSheetGateResult } from '../../../domain/costing/costSheetGates';

const GATE_LABEL: Record<CostSheetGateResult['gate'], string> = {
  engineering: 'Engineering mapping',
  bom: 'Governed BOM',
  rawMaterials: 'Raw materials',
  prices: 'Prices and cost parameters',
  fx: 'Currency / FX',
  drums: 'Drum plan',
};

const TONE: Record<CostSheetGateResult['status'], string> = {
  PASS: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  WARN: 'border-amber-300 bg-amber-50 text-amber-800',
  BLOCKED: 'border-rose-300 bg-rose-50 text-rose-800',
};

/** PASS / WARN / BLOCKED rows of the costing gates with their reasons (same list in the queue drawer and the Validation panel). */
export const CostSheetGatesList: React.FC<{ gates: readonly CostSheetGateResult[] }> = ({ gates }) => (
  <ol className="divide-y divide-slate-100 rounded-none border border-slate-200 bg-white">
    {gates.map((g, index) => (
      <li key={g.gate} className="flex items-start justify-between gap-3 px-3 py-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-none bg-slate-100 text-[10px] font-bold text-slate-600 tabular-nums">
            {index + 1}
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-slate-800">{GATE_LABEL[g.gate] ?? g.gate}</p>
            {g.status !== 'PASS' && <p className="break-words text-[11px] text-slate-600">{g.message}</p>}
          </div>
        </div>
        <span className={`inline-flex h-5 shrink-0 items-center rounded-none border px-1.5 text-[10px] font-bold uppercase tracking-wide ${TONE[g.status]}`}>
          {g.status === 'WARN' ? 'Warning' : g.status === 'PASS' ? 'Pass' : 'Blocked'}
        </span>
      </li>
    ))}
  </ol>
);
