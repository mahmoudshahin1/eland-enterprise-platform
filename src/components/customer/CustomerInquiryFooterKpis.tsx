import React from 'react';
import { Banknote, Layers, Ruler, Ship, Sparkles } from 'lucide-react';
import { WoodenDrumIcon } from '../common/WoodenDrumIcon';

/** The customer inquiry screen's footer totals (split out of CustomerInquiryDetailChrome.tsx, item 10.6). */
export function CustomerInquiryFooterKpis({
  totalLines,
  totalDrums,
  totalLength,
  estimatedValueLabel,
  freightCostLabel,
  grandTotalLabel,
  totalsPending,
  incoterm,
  destination,
  containerType,
}: {
  totalLines: number;
  totalDrums: number;
  totalLength: number;
  estimatedValueLabel: string | null;
  freightCostLabel?: string | null;
  grandTotalLabel?: string | null;
  totalsPending?: boolean;
  incoterm?: string | null;
  destination?: string | null;
  containerType?: string | null;
}) {
  const showFreightBreakdown = Boolean(freightCostLabel && grandTotalLabel);
  const pendingNote = totalsPending ? 'Recalculate to update totals' : null;

  const cards = [
    {
      label: 'Total Lines',
      value: String(totalLines),
      icon: Layers,
      wrap: 'bg-sky-50 text-sky-700',
      helper: null as string | null,
      isGrandTotal: false,
    },
    {
      label: 'Total Drums',
      value: String(totalDrums),
      icon: WoodenDrumIcon,
      wrap: 'bg-slate-100 text-slate-600',
      helper: null,
      isGrandTotal: false,
    },
    {
      label: 'Total Length (m)',
      value: Math.round(totalLength).toLocaleString('en-GB'),
      icon: Ruler,
      wrap: 'bg-brand-50 text-brand-700',
      helper: null,
      isGrandTotal: false,
    },
    {
      label: showFreightBreakdown ? 'Products Subtotal' : 'Estimated Value',
      value: estimatedValueLabel || '—',
      icon: Banknote,
      wrap: 'bg-amber-50 text-amber-700',
      helper: pendingNote
        ? pendingNote
        : showFreightBreakdown
          ? 'Ex-Works / Cable value'
          : estimatedValueLabel
            ? null
            : 'Shown when a selling price is available',
      isGrandTotal: false,
    },
    ...(showFreightBreakdown
      ? [
          {
            label: `Sea Freight (${containerType || '20STD'})`,
            value: freightCostLabel || '—',
            icon: Ship,
            wrap: 'bg-blue-50 text-blue-700',
            helper: pendingNote || (freightCostLabel === 'Not included' ? 'Ex-Works: no freight' : destination ? `To ${destination}` : 'Container shipping'),
            isGrandTotal: false,
          },
          {
            label: `Grand Total (${incoterm || 'DAP'})`,
            value: grandTotalLabel || '—',
            icon: Sparkles,
            wrap: 'bg-emerald-50 text-emerald-800 ring-2 ring-emerald-500/30',
            helper: pendingNote || (freightCostLabel === 'Not included' ? 'Products only' : 'All Inclusive: Products + Freight'),
            isGrandTotal: true,
          },
        ]
      : []),
  ];

  return (
    <div
      className={`grid gap-3.5 ${
        showFreightBreakdown
          ? 'grid-cols-2 md:grid-cols-3 xl:grid-cols-[minmax(100px,0.7fr)_minmax(100px,0.7fr)_minmax(120px,0.9fr)_minmax(180px,1.4fr)_minmax(150px,1.1fr)_minmax(200px,1.5fr)]'
          : 'grid-cols-2 xl:grid-cols-4'
      }`}
    >
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            // On a phone a money figure takes the whole row: half a row cuts a six-figure total.
            className={`eq-panel eq-panel-pad min-w-0 transition-colors ${card.value.length > 9 ? 'max-sm:col-span-2 ' : ''}${
              card.isGrandTotal ? 'border-emerald-300' : ''
            }`}
          >
            <div className="flex items-center gap-2.5 text-muted">
              <span className={`inline-flex h-8 w-8 items-center justify-center rounded-chip shrink-0 ${card.wrap}`}>
                <Icon className="h-4 w-4" />
              </span>
              <span className={`text-[12px] font-semibold leading-tight text-slate-600 ${card.isGrandTotal ? 'font-semibold text-emerald-950' : ''}`}>
                {card.label}
              </span>
            </div>
            <p className={`mt-2.5 text-xl leading-tight font-display font-semibold tabular-nums whitespace-nowrap ${
              card.isGrandTotal ? 'text-emerald-900 font-semibold' : 'text-brand-800'
            }`}>
              {card.value}
            </p>
            {card.helper ? (
              <p className={`mt-1 text-[12px] break-words ${card.isGrandTotal ? 'text-emerald-700 font-semibold' : 'text-muted'}`}>
                {card.helper}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
