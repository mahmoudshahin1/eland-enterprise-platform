import React from 'react';
import type { CostPreview } from '../../services/quotationFlowApiService';
import { EXCHANGE_RATES_HREF, METAL_PRICES_HREF, dayText, money, rateNumber } from './CostPreviewModel';

const Cell: React.FC<{ testId: string; title: string; missing?: boolean; value: React.ReactNode; detail: React.ReactNode }> = ({ testId, title, missing, value, detail }) => (
  <div className={`border px-3 py-2 ${missing ? 'border-[#f05335] bg-[#fff6f3]' : 'border-[#ccdcec] bg-white'}`} data-testid={testId}>
    <div className="text-[11px] uppercase text-slate-500">{title}</div>
    <div className={`tabular-nums ${missing ? 'text-[13px] font-semibold text-[#9a3412]' : 'text-[16px] font-bold text-[#002f60]'}`}>{value}</div>
    <div className="text-[12px] text-slate-600">{detail}</div>
  </div>
);

/** "Set on the quotation, quoted 10 Dec 2026". */
const origin = (source: string | null, dateWord: string, date: string | null, noDate: string) => {
  const day = dayText(date);
  return [source, day ? `${dateWord} ${day}` : noDate].filter(Boolean).join(', ');
};

/**
 * What the costing is worked out from, always on top: copper and aluminium in USD per tonne and the exchange rates,
 * each with its source and date. A figure that is missing says so, with where to enter it; it is never shown as 0.
 */
export const CostPreviewRateStrip: React.FC<{ rates: NonNullable<CostPreview['rates']> }> = ({ rates }) => (
  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="Metal prices and exchange rates" data-testid="cost-preview-rates">
    {rates.metals.map((m) => {
      const unused = m.used ? null : <div className="text-slate-500">No cable in this quotation uses it.</div>;
      return m.usdPerTonne == null ? (
        <Cell
          key={m.metal}
          testId={`cost-preview-metal-${m.metal}`}
          title={m.metal}
          missing={m.used}
          value={m.note ?? 'No published price'}
          detail={<>{unused ?? <a className="font-semibold text-[#0050a2] underline" href={METAL_PRICES_HREF}>Enter it in Market Metals (LME)</a>}</>}
        />
      ) : (
        <Cell
          key={m.metal}
          testId={`cost-preview-metal-${m.metal}`}
          title={m.metal}
          value={<>{money(m.usdPerTonne)} <span className="text-[12px] font-semibold">USD per tonne</span></>}
          detail={<>{origin(m.source, 'quoted', m.quoteDate, 'no quote date')}{unused}</>}
        />
      );
    })}
    {rates.exchangeRates.map((r) =>
      r.rate == null ? (
        <Cell
          key={r.currency}
          testId={`cost-preview-rate-${r.currency}`}
          title={`${r.currency} to ${r.toCurrency}`}
          missing
          value="No exchange rate"
          detail={<a className="font-semibold text-[#0050a2] underline" href={EXCHANGE_RATES_HREF}>Enter it in Exchange Rates</a>}
        />
      ) : (
        <Cell
          key={r.currency}
          testId={`cost-preview-rate-${r.currency}`}
          title={`${r.currency} to ${r.toCurrency}`}
          value={`1 ${r.currency} = ${rateNumber(r.rate)} ${r.toCurrency}`}
          detail={origin(r.source, 'from', r.date, '')}
        />
      )
    )}
  </div>
);
