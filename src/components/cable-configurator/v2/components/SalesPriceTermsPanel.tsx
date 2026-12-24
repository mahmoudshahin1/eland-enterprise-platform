import React from 'react';
import type { PriceTermsDraft } from '../../../../domain/salesPriceTerms';
import { moneyLabel, priceAgainOffered } from './quotationSectionSteps';
import type { V2QuotationOffer } from './useV2QuotationOffer';

const input = 'w-20 rounded-none border border-slate-300 px-2 py-1 text-right text-xs tabular-nums disabled:bg-slate-100';

/** One percent box. Empty = not entered (the placeholder says what applies then). */
const PercentBox: React.FC<{ label: string; testId: string; value: string; placeholder: string; disabled: boolean; onChange: (value: string) => void }> = ({ label, testId, value, placeholder, disabled, onChange }) => (
  <input type="text" inputMode="decimal" className={input} aria-label={label} data-testid={testId} value={value} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
);

/**
 * The margin and discount of a quotation Sales made: once for all its cables, and per cable where one is different. The
 * price changes when it is priced with them (Apply and price, or the page's own Price step). Read only once
 * the price may not change (commercially approved or issued), and for a user who may not price it.
 */
export const SalesPriceTermsPanel: React.FC<{ offer: V2QuotationOffer; blockedReason: string | null }> = ({ offer, blockedReason }) => {
  const { quotation, priceTerms: draft, step } = offer;
  if (!quotation || !draft) return null;
  const readOnly = (step !== 'PRICE' && !priceAgainOffered(step, offer.pricingApproval, quotation)) || Boolean(blockedReason);
  const priced = step !== 'PRICE';
  const set = (change: Partial<PriceTermsDraft>) => offer.setPriceTerms({ ...draft, ...change });
  const setLine = (id: string, change: Partial<PriceTermsDraft['lines'][string]>) =>
    set({ lines: { ...draft.lines, [id]: { ...draft.lines[id], ...change } } });
  const lines = [...quotation.lines].sort((a, b) => a.lineNumber - b.lineNumber);
  const before = (line: (typeof lines)[number]) => Number(line.sellingPrice) + Number(line.discountAmount ?? 0);

  return (
    <section className="mb-4 border border-slate-200 p-3" aria-label="Margin and discount" data-testid="sales-price-terms">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-700">
        <h4 className="font-semibold text-slate-900">Margin and discount</h4>
        <span className="flex items-center gap-1">
          All cables: margin %
          <PercentBox label="Margin % for all cables" testId="terms-margin-all" value={draft.margin} placeholder="By rule" disabled={readOnly} onChange={(margin) => set({ margin })} />
        </span>
        <span className="flex items-center gap-1">
          Discount %
          <PercentBox label="Discount % for all cables" testId="terms-discount-all" value={draft.discount} placeholder="0" disabled={readOnly} onChange={(discount) => set({ discount })} />
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500">
              <th className="py-1 pr-2 font-medium">Cable</th>
              <th className="py-1 pr-2 font-medium">Margin %</th>
              <th className="py-1 pr-2 font-medium">Discount %</th>
              <th className="py-1 pr-2 text-right font-medium">Before discount</th>
              <th className="py-1 text-right font-medium">Price</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id} className="border-t border-slate-200" data-testid={`terms-line-${line.lineNumber}`}>
                <td className="py-1 pr-2 text-slate-700">
                  {line.lineNumber}. {line.itemDescription}
                </td>
                <td className="py-1 pr-2">
                  <PercentBox label={`Margin % of line ${line.lineNumber}`} testId={`terms-margin-${line.lineNumber}`} value={draft.lines[line.id]?.margin ?? ''} placeholder={draft.margin || 'By rule'} disabled={readOnly} onChange={(margin) => setLine(line.id, { margin })} />
                </td>
                <td className="py-1 pr-2">
                  <PercentBox label={`Discount % of line ${line.lineNumber}`} testId={`terms-discount-${line.lineNumber}`} value={draft.lines[line.id]?.discount ?? ''} placeholder={draft.discount || '0'} disabled={readOnly} onChange={(discount) => setLine(line.id, { discount })} />
                </td>
                <td className="py-1 pr-2 text-right tabular-nums text-slate-700">{(priced && moneyLabel(before(line), quotation.currency)) || '—'}</td>
                <td className="py-1 text-right font-medium tabular-nums text-slate-900">{(priced && moneyLabel(line.sellingPrice, quotation.currency)) || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="rounded-none bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            data-testid="terms-apply"
            disabled={offer.loading || (priced && !offer.priceTermsChanged)}
            onClick={() => void (priced ? offer.priceAgain() : offer.runStep('PRICE'))}
          >
            Apply and price
          </button>
          <span className="text-xs text-slate-600" role="status">
            {offer.priceTermsChanged
              ? 'Changed. The prices do not use these numbers until you press Apply and price.'
              : 'A cable left empty follows “All cables”. Within the limits you issue the offer yourself. A discount above the limit, a price below cost or a price with an alarm waits for a Sales manager.'}
          </span>
        </div>
      )}
    </section>
  );
};
