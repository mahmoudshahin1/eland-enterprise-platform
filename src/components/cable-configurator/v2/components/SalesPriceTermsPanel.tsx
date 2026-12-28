import React from 'react';
import type { PriceTermsDraft } from '../../../../domain/salesPriceTerms';
import { Card } from '../../../ui/Card';
import { TechQuoteCableSection } from '../../../quotation-flow/TechQuoteCableSection';
import { moneyLabel, priceAgainOffered } from './quotationSectionSteps';
import type { V2QuotationOffer } from './useV2QuotationOffer';

const input = 'eq-input h-9 w-16 px-2 text-right tabular-nums disabled:bg-brand-surface disabled:text-muted';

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

  const money = (value: number) => moneyLabel(value, quotation.currency);
  const cables = Number(quotation.sellingPrice);

  return (
    <Card title="Margin and discount" flushBody aria-label="Margin and discount" data-testid="sales-price-terms">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 px-[18px] py-3 text-[13px] font-semibold text-ink">
        <span className="flex items-center gap-2">
          All cables: margin %
          <PercentBox label="Margin % for all cables" testId="terms-margin-all" value={draft.margin} placeholder="By rule" disabled={readOnly} onChange={(margin) => set({ margin })} />
        </span>
        <span className="flex items-center gap-2">
          Discount %
          <PercentBox label="Discount % for all cables" testId="terms-discount-all" value={draft.discount} placeholder="0" disabled={readOnly} onChange={(discount) => set({ discount })} />
        </span>
        {!readOnly && (
          <button
            type="button"
            className="eq-btn2 sm:ml-auto"
            data-testid="terms-apply"
            disabled={offer.loading || (priced && !offer.priceTermsChanged)}
            title={priced && !offer.priceTermsChanged ? 'The prices already use these numbers.' : undefined}
            onClick={() => void (priced ? offer.priceAgain() : offer.runStep('PRICE'))}
          >
            Apply and price
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="eq-table min-w-[560px] [&_th]:px-2 [&_td]:px-2">
          <thead>
            <tr>
              <th scope="col">Cable</th>
              <th scope="col" className="eq-num">Margin %</th>
              <th scope="col" className="eq-num">Discount %</th>
              <th scope="col" className="eq-num">Before discount</th>
              <th scope="col" className="eq-num">Price</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id} data-testid={`terms-line-${line.lineNumber}`}>
                <td className="font-semibold text-ink">
                  <span className="flex items-center gap-3">
                    <TechQuoteCableSection line={{ description: line.itemDescription ?? '', cores: null, conductorMaterial: null, voltage: null }} />
                    <span className="min-w-0">
                      {line.lineNumber}. {line.itemDescription}
                    </span>
                  </span>
                </td>
                <td className="eq-num">
                  <PercentBox label={`Margin % of line ${line.lineNumber}`} testId={`terms-margin-${line.lineNumber}`} value={draft.lines[line.id]?.margin ?? ''} placeholder={draft.margin || 'By rule'} disabled={readOnly} onChange={(margin) => setLine(line.id, { margin })} />
                </td>
                <td className="eq-num">
                  <PercentBox label={`Discount % of line ${line.lineNumber}`} testId={`terms-discount-${line.lineNumber}`} value={draft.lines[line.id]?.discount ?? ''} placeholder={draft.discount || '0'} disabled={readOnly} onChange={(discount) => setLine(line.id, { discount })} />
                </td>
                <td className="eq-num whitespace-nowrap text-ink">{(priced && money(before(line))) || '—'}</td>
                <td className="eq-num whitespace-nowrap font-semibold text-ink">{(priced && moneyLabel(line.sellingPrice, quotation.currency)) || '—'}</td>
              </tr>
            ))}
          </tbody>
          {priced && Number.isFinite(cables) && lines.length > 1 && (
            <tfoot>
              <tr className="font-semibold text-ink">
                <td colSpan={3}>All cables</td>
                <td className="eq-num whitespace-nowrap">{money(lines.reduce((sum, l) => sum + before(l), 0))}</td>
                <td className="eq-num whitespace-nowrap">{money(cables)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {!readOnly && (
        <p className={`border-t border-line px-[18px] py-3 text-[13px] ${offer.priceTermsChanged ? 'font-semibold text-near' : 'text-muted'}`} role="status">
          {offer.priceTermsChanged
            ? 'Changed. The prices do not use these numbers until you press Apply and price.'
            : 'A cable left empty follows “All cables”. Within the limits you issue the offer yourself. A discount above the limit, a price below cost or a price with an alarm waits for a Sales manager.'}
        </p>
      )}
    </Card>
  );
};
