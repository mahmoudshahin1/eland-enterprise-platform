import React from 'react';
import { Check } from 'lucide-react';
import { Badge } from '../../../ui/Badge';
import { Card } from '../../../ui/Card';
import { freightAtCostLabel, moneyLabel, offerFreight, offerTotalWithFreight } from './quotationSectionSteps';
import type { ChecklistItem } from './offerChecklist';
import type { V2QuotationOffer } from './useV2QuotationOffer';
import { hasSalesTerms, quotationTermsResult, readSalesTerms } from '../../../../domain/salesTerms';

/** The amount without its currency: the grand total under the lines names it once. */
const figure = (value: number) => value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What the discounts took off, over all cables; null when the server sent no discount on any line. */
function discountOf(lines: ReadonlyArray<{ discountAmount?: number | string | null }>): number | null {
  if (!lines.some((l) => l.discountAmount != null)) return null;
  return Math.round(lines.reduce((sum, l) => sum + Number(l.discountAmount ?? 0), 0) * 100) / 100;
}

const row = 'flex items-start justify-between gap-3 border-t border-line py-2 first:border-t-0 first:pt-0';

/** The offer's price: each cable, the discount and the freight where there are any, and what the customer pays. */
export const PriceSummaryCard: React.FC<{ quotation: NonNullable<V2QuotationOffer['quotation']> }> = ({ quotation }) => {
  const { currency } = quotation;
  const lines = [...quotation.lines].sort((a, b) => a.lineNumber - b.lineNumber);
  const freight = moneyLabel(offerFreight(quotation), currency);
  const discount = discountOf(lines);
  const cables = Number(quotation.sellingPrice);
  const freightInPrices = !freight && lines.some((l) => Number(l.freightAtCost) > 0);
  // Sales' delivery and VAT choices: the cable prices, transport, insurance and VAT as the offer shows them.
  const metadata = quotation.inquiry?.commercialMetadata;
  const chosen = hasSalesTerms(readSalesTerms(metadata)) ? quotationTermsResult(lines.map((l) => Number(l.sellingPrice ?? 0)), metadata, currency) : null;
  return (
    <Card title="Price summary">
      <dl className="text-[14px]" data-testid="v2-quotation-totals">
        {lines.map((line) => {
          const incl = freightAtCostLabel(line.freightAtCost, currency);
          return (
            <div key={line.id} className={row}>
              <dt className="min-w-0 break-words text-muted">
                Line {line.lineNumber}
                <span className="block text-[13px] text-ink">{line.itemDescription}</span>
                {/* Why the line's price is higher: the costed freight it carries at cost (staff screens only). */}
                {incl && (
                  <span className="block text-[12px]" data-testid={`v2-quotation-line-freight-${line.lineNumber}`}>
                    {incl}
                  </span>
                )}
              </dt>
              <dd className="shrink-0 font-semibold tabular-nums text-ink">{moneyLabel(chosen && line.sellingPrice != null ? chosen.lineTotals[lines.indexOf(line)] : line.sellingPrice, currency) ?? '—'}</dd>
            </div>
          );
        })}
        {discount !== null && (
          <>
            <div className={row}>
              <dt className="text-muted">Before discount</dt>
              <dd className="tabular-nums text-ink">{figure(cables + discount)}</dd>
            </div>
            <div className={row}>
              <dt className="text-muted">Discount</dt>
              <dd className="tabular-nums text-ink">{discount > 0 ? `−${figure(discount)}` : figure(0)}</dd>
            </div>
          </>
        )}
        {chosen && (
          <>
            {chosen.transportLine !== null && <div className={row}><dt className="text-muted">Transport</dt><dd className="tabular-nums text-ink">{moneyLabel(chosen.transportLine, currency)}</dd></div>}
            {chosen.insuranceLine !== null && <div className={row}><dt className="text-muted">Insurance</dt><dd className="tabular-nums text-ink">{moneyLabel(chosen.insuranceLine, currency)}</dd></div>}
            {chosen.vat && <div className={row}><dt className="text-muted">VAT {chosen.vat.ratePercent}%{chosen.vat.mode === 'INCLUDED' ? ' (included)' : ''}</dt><dd className="tabular-nums text-ink">{moneyLabel(chosen.vat.amount, currency)}</dd></div>}
          </>
        )}
        {!chosen && freight && (
          <div className={row} data-testid="v2-quotation-freight">
            <dt className="text-muted">Freight</dt>
            <dd className="tabular-nums text-ink">{freight}</dd>
          </div>
        )}
        {!chosen && freightInPrices && (
          <div className={row}>
            <dt className="text-muted">Freight in the offer</dt>
            <dd className="text-end text-ink">Included in cable prices</dd>
          </div>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-t-2 border-line-strong pt-2.5 font-semibold text-ink">
          <dt>Grand total</dt>
          <dd className="text-[17px] tabular-nums">{moneyLabel(offerTotalWithFreight(quotation), currency)}</dd>
        </div>
      </dl>
    </Card>
  );
};

const MARK: Record<ChecklistItem['state'], string> = {
  done: 'border-success-500 bg-success-500 text-white',
  now: 'border-accent-500 bg-white',
  later: 'border-line-strong bg-white',
};
const STATE_WORD: Record<ChecklistItem['state'], string> = { done: 'done', now: 'now', later: 'later' };

/** "Before you issue": what is done and what is left, with how much of it is done. */
export const BeforeYouIssueCard: React.FC<{ items: ChecklistItem[] }> = ({ items }) => {
  if (!items.length) return null;
  const done = items.filter((i) => i.state === 'done').length;
  return (
    <Card title="Before you issue" action={<Badge tone="info">{`${done} of ${items.length}`}</Badge>} data-testid="offer-checklist">
      <div className="mb-3 h-2 overflow-hidden rounded-full bg-brand-50" aria-hidden>
        <div className="h-full rounded-full bg-success-500" style={{ width: `${(done / items.length) * 100}%` }} />
      </div>
      <ul className="space-y-3 text-[14px]">
        {items.map((item) => (
          <li key={item.key} className="flex items-start gap-2.5" data-state={item.state} data-blocked={item.blocked || undefined}>
            <span className={`mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${MARK[item.state]}`} aria-hidden>
              {item.state === 'done' && <Check className="h-3 w-3" strokeWidth={3} />}
            </span>
            <div className="min-w-0 break-words">
              <p className={`font-semibold ${item.state === 'later' ? 'text-muted' : 'text-ink'}`}>
                {item.title}
                <span className="sr-only"> ({STATE_WORD[item.state]})</span>
              </p>
              {item.note && <p className={`text-[13px] ${item.blocked ? 'text-near' : 'text-muted'}`}>{item.note}</p>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
};
