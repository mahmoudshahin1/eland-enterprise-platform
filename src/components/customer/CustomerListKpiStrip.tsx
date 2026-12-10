import React from 'react';
import type { KpiCardDefinition, KpiTone } from '../../domain/customerListKpi';

/** Top-border accent per tone (redesign KPI card: white card, 4px coloured top edge). */
const TONE_ACCENT: Record<KpiTone, string> = {
  neutral: '#0050a2',
  info: '#d97706',
  success: '#1e8e3e',
  copper: '#f05335',
  error: '#b93a22',
  muted: '#99b9da',
};

interface CustomerListKpiStripProps {
  cards: readonly KpiCardDefinition<string>[];
  total: number;
  buckets: Record<string, number>;
  /** Selected bucket code, or '' for the Total card. */
  selected: string;
  onSelect: (bucket: string) => void;
}

/** Compact KPI strip. One card per bucket of the active tab; Total clears the status filter. */
export const CustomerListKpiStrip: React.FC<CustomerListKpiStripProps> = ({
  cards,
  total,
  buckets,
  selected,
  onSelect,
}) => (
  <div
    className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-none xl:grid-flow-col xl:auto-cols-fr gap-2"
    role="group"
    aria-label="Status summary"
  >
    {cards.map((card) => {
      const isTotal = card.bucket === 'TOTAL';
      const value = isTotal ? total : buckets[card.bucket] ?? 0;
      const active = isTotal ? selected === '' : selected === card.bucket;
      return (
        <button
          key={card.bucket}
          type="button"
          title={card.caption ? `${card.label}: ${card.caption}` : card.label}
          aria-pressed={active}
          onClick={() => onSelect(isTotal ? '' : card.bucket)}
          style={{ borderTopColor: TONE_ACCENT[card.tone] }}
          className={`min-w-0 flex flex-col items-start gap-1 text-start border-t-4 px-4 py-3 transition-colors ${
            active ? 'border-x-2 border-b-2 border-x-[#0050a2] border-b-[#0050a2] bg-[#eef4fa]' : 'border-x border-b border-x-[#ccdcec] border-b-[#ccdcec] bg-white hover:bg-[#eef4fa]'
          }`}
        >
          <span className="block max-w-full truncate whitespace-nowrap text-[12px] text-[#3373b5]">{card.label}</span>
          <span className="block text-[28px] leading-tight tabular-nums text-black">{value}</span>
        </button>
      );
    })}
  </div>
);
