import React, { useState } from 'react';
import type { CostPreview, FreightInput } from '../../services/quotationFlowApiService';
import type { CostPreviewFreight } from '../../domain/costing/quotationFreight';
import { typedAmount } from '../../domain/costing/quotationPrice';
import { dayText, money } from './CostPreviewModel';

/**
 * The freight of the quotation, a line of its own under the cables: a rate for each container of the Technical Office's
 * plan, or one amount, or none; then the quotation's total. A freight that is not known is said, never shown as 0.
 */
export const CostPreviewFreightLine: React.FC<{ preview: CostPreview; freight: CostPreviewFreight; saving: boolean; onSave?: (input: FreightInput) => Promise<boolean> }> = ({ preview, freight, saving, onSave }) => {
  const { containers, entered, knownRates, currency } = freight;
  const byContainer = containers.length > 0;
  const [asAmount, setAsAmount] = useState(entered?.mode === 'AMOUNT' || !byContainer);
  const [amount, setAmount] = useState(entered?.mode === 'AMOUNT' ? String(entered.total) : '');
  const [rates, setRates] = useState<Record<string, string>>(() =>
    Object.fromEntries(containers.map((c) => [c.type, String(entered?.containers.find((e) => e.type === c.type)?.rate ?? knownRates[c.type] ?? '')]))
  );
  const [problem, setProblem] = useState<string | null>(null);
  const editable = Boolean(onSave) && freight.canEnter;
  const typed = asAmount ? typedAmount(amount) : containers.reduce<number | null>((n, c) => { const r = typedAmount(rates[c.type]); return n === null || r === null ? null : n + r * c.count; }, 0);

  const save = () => {
    if (typed === null) {
      setProblem(asAmount ? 'Enter the freight above zero, in digits with a point for decimals.' : 'Enter the rate of every container above zero, in digits with a point for decimals.');
      return;
    }
    setProblem(null);
    void onSave!(asAmount ? { mode: 'AMOUNT', amount } : { mode: 'CONTAINERS', rates });
  };
  const total = freight.canEnter ? (preview.total === null || freight.total === null ? null : preview.total + freight.total) : preview.total;

  return (
    <div className="space-y-2 border border-[#ccdcec] bg-white px-3 py-2 text-[13px]" data-testid="cost-preview-freight">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-semibold text-[#002f60]">Freight{byContainer ? `: ${containers.map((c) => `${c.count} × ${c.type}`).join(' + ')}` : ''}</h4>
        <span className="font-semibold tabular-nums text-[#002f60]" data-testid="freight-total">
          {!freight.canEnter ? 'In the cables' : freight.total === null ? 'Not known' : entered?.mode === 'NONE' ? 'No freight' : `${money(freight.total)} ${currency}`}
        </span>
      </div>
      {freight.note && <p className="text-[12px] font-semibold text-[#9a3412]" data-testid="freight-note">{freight.note}</p>}
      {editable && (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          {asAmount ? (
            <label className="flex items-center gap-1.5">
              Freight ({currency})
              <input className="eq-input h-7 w-28 py-0 text-right text-[12px]" inputMode="decimal" aria-label="Freight amount" value={amount} disabled={saving} onChange={(e) => setAmount(e.target.value)} />
            </label>
          ) : (
            containers.map((c) => (
              <label key={c.type} className="flex items-center gap-1.5">
                One {c.type} ({currency})
                <input className="eq-input h-7 w-28 py-0 text-right text-[12px]" inputMode="decimal" aria-label={`Rate of one ${c.type}`} value={rates[c.type] ?? ''} disabled={saving} onChange={(e) => setRates((was) => ({ ...was, [c.type]: e.target.value }))} />
                {knownRates[c.type] != null && String(knownRates[c.type]) === rates[c.type] && !entered && <span className="text-slate-500">from Shipping Rates</span>}
              </label>
            ))
          )}
          <button type="button" className="eq-btn2 h-7 px-2 py-0 text-[12px]" disabled={saving} onClick={save} data-testid="freight-save">Save freight</button>
          <button type="button" className="eq-btn2 h-7 px-2 py-0 text-[12px]" disabled={saving || entered?.mode === 'NONE'} onClick={() => void onSave!({ mode: 'NONE' })} data-testid="freight-none">No freight</button>
          {byContainer && (
            <button type="button" className="text-[#0050a2] underline" disabled={saving} onClick={() => { setAsAmount(!asAmount); setProblem(null); }} data-testid="freight-way">
              {asAmount ? 'Enter by container' : 'Enter one amount'}
            </button>
          )}
          {problem && <span className="text-red-700" role="alert">{problem}</span>}
        </div>
      )}
      {entered && <p className="text-[12px] text-slate-500">Entered by {entered.enteredBy}, {dayText(entered.enteredAt)}.</p>}
      <div className="flex flex-wrap items-baseline justify-end gap-3 border-t border-[#0050a2] pt-2 font-semibold text-[#002f60]" data-testid="quotation-total">
        <span>{preview.complete ? 'Total for the quotation' : 'Total of what can be costed'}, with freight</span>
        <span className="text-[15px] font-bold tabular-nums">{total === null ? '—' : `${money(total)} ${currency}`}</span>
      </div>
    </div>
  );
};
