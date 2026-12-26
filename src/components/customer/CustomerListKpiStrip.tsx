import React from 'react';
import type { KpiCardDefinition, KpiTone } from '../../domain/customerListKpi';
import { CustomerStats, type CustomerStat } from './CustomerStats';

const STAT_TONE: Partial<Record<KpiTone, CustomerStat['tone']>> = { success: 'done', copper: 'done' };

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
  <CustomerStats
    label="Status summary"
    stats={cards.map((card) => {
      const isTotal = card.bucket === 'TOTAL';
      return {
        id: card.bucket,
        label: card.label,
        value: isTotal ? total : (buckets[card.bucket] ?? 0),
        tone: STAT_TONE[card.tone] ?? 'info',
        title: card.caption ? `${card.label}: ${card.caption}` : card.label,
        pressed: isTotal ? selected === '' : selected === card.bucket,
        onClick: () => onSelect(isTotal ? '' : card.bucket),
      };
    })}
  />
);
