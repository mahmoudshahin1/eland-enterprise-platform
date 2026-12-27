import React, { useState } from 'react';
import type { CostPreviewFreight } from '../../domain/costing/quotationFreight';
import { money } from './CostPreviewModel';

export interface CostingTermsInput {
  insurance?: string;
  vatRatePercent?: string;
}

const SOURCE = { GENERAL: 'the general rate', CUSTOMER: "this customer's rate", COSTING: 'entered for this quotation' } as const;
const field = 'eq-input h-7 w-28 py-0 text-right text-[12px]';
const button = 'eq-btn2 h-7 px-2 py-0 text-[12px]';

/** Sales' delivery choice as Costing needs it: what to enter, the insurance, and the VAT rate of this quotation. */
export const CostPreviewTermsLine: React.FC<{ currency: string; terms: NonNullable<CostPreviewFreight['terms']>; saving: boolean; onSave?: (input: CostingTermsInput) => Promise<boolean> }> = ({ currency, terms, saving, onSave }) => {
  const [rate, setRate] = useState(terms.vatRatePercent === null ? '' : String(terms.vatRatePercent));
  const [insurance, setInsurance] = useState(terms.insurance === null ? '' : String(terms.insurance));
  const insured = terms.incoterm === 'CIF' || terms.incoterm === 'CIP';
  const chosen =
    terms.incoterm ? `Sales chose ${terms.incoterm}.`
    : terms.delivery === 'COLLECT' ? 'Sales chose: collected from the factory.'
    : terms.delivery ? `Sales chose: delivered to site, transport ${terms.delivery === 'SITE_INSIDE' ? 'inside the price' : 'on its own line'}.`
    : null;
  if (!terms.local && !insured && !chosen) return null;

  return (
    <div className="space-y-2 border border-line bg-white px-3 py-2 text-[13px]" data-testid="cost-preview-terms">
      <h4 className="font-semibold text-ink">{terms.local ? 'Delivery and VAT' : 'Delivery and insurance'}</h4>
      {chosen && <p className="text-[12px] text-ink">{chosen}</p>}
      {terms.reminders.map((text) => <p key={text} className="text-[12px] font-semibold text-accent-700">{text}</p>)}
      {insured && (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <label className="flex items-center gap-1.5">
            Insurance ({currency})
            <input className={field} inputMode="decimal" aria-label="Insurance amount" value={insurance} disabled={saving || !onSave} onChange={(e) => setInsurance(e.target.value)} />
          </label>
          {onSave && <button type="button" className={button} disabled={saving} onClick={() => void onSave({ insurance })}>Save insurance</button>}
          {terms.insurance !== null && <span className="text-slate-500">Saved: {money(terms.insurance)} {currency}</span>}
        </div>
      )}
      {terms.local && (
        <div className="flex flex-wrap items-center gap-2 text-[12px]" data-testid="costing-vat">
          <label className="flex items-center gap-1.5">
            VAT rate (%)
            <input className={field} inputMode="decimal" aria-label="VAT rate of this quotation" value={rate} disabled={saving || !onSave} onChange={(e) => setRate(e.target.value)} />
          </label>
          {onSave && <button type="button" className={button} disabled={saving} onClick={() => void onSave({ vatRatePercent: rate })}>Save rate</button>}
          <span className="text-slate-500">
            {terms.vatSource ? `This is ${SOURCE[terms.vatSource]}.` : 'No rate is set: no VAT is worked out.'} A change here is for this quotation only.
          </span>
        </div>
      )}
    </div>
  );
};
