/**
 * Pieces of the Technical Office manager's Dashboard page (R3): the cards (each opens the Incoming
 * page on what it counts), the period switch, and region progress (Local, Export, Total) as a table
 * beside Local against Export: finished in the period out of finished plus open now.
 */
import React from 'react';
import { AlertTriangle, CheckCircle2, Hand, Hourglass, Inbox, PauseCircle, Send, ShoppingCart } from 'lucide-react';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { ChartFrame, DoneMeter } from '../dashboard/DashboardCharts';
import type { AssignSummary, AssignView, RegionProgress } from '../../services/technicalOfficeDashboardApiService';
import { OVERVIEW_PERIODS, type OverviewPeriod } from '../../domain/technicalOfficeManagerOverview';
import { MANAGER_CARDS, PERIOD_WORDS, managerCard, percentText, regionMeters, regionTableRows } from './ManagerDashboardModel';

const CARD_ICONS: Partial<Record<AssignView, React.ComponentType<{ className?: string }>>> = {
  unassigned: Inbox,
  in_progress: Hand,
  on_hold: PauseCircle,
  at_procurement: ShoppingCart,
  near_limit: Hourglass,
  late: AlertTriangle,
  done_today: CheckCircle2,
  released_week: Send,
};

export const ManagerCards: React.FC<{ summary: AssignSummary | null; onOpen: (link: string) => void }> = ({ summary, onOpen }) => (
  <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="manager-cards">
    {MANAGER_CARDS.map((def) => {
      const card = managerCard(def, summary);
      const alarm = def.view === 'late' && (card.count ?? 0) > 0;
      return (
        <DashboardStatCard
          key={def.view}
          size="compact"
          icon={CARD_ICONS[def.view]}
          label={def.label}
          value={card.count ?? '—'}
          onViewAll={() => onOpen(card.link)}
          viewAllLabel="Show"
          subtitle={
            <span title={def.hint} className={alarm ? 'text-red-700' : undefined}>
              {card.split ?? def.hint}
            </span>
          }
        />
      );
    })}
  </div>
);

export const PeriodSwitch: React.FC<{ value: OverviewPeriod; onChange: (p: OverviewPeriod) => void }> = ({ value, onChange }) => (
  <div className="inline-flex border border-line" role="group" aria-label="Period">
    {OVERVIEW_PERIODS.map((p) => (
      <button
        key={p.value}
        type="button"
        aria-pressed={value === p.value}
        onClick={() => onChange(p.value)}
        className={`px-3 py-1 text-[12px] font-semibold ${value === p.value ? 'bg-brand-500 text-white' : 'bg-white text-brand-500'}`}
      >
        {p.label}
      </button>
    ))}
  </div>
);

const NUM = 'px-2 py-1.5 text-right tabular-nums';

/** Received, open now and finished per region for the period; a region's name opens its open work. */
export const RegionProgressPanel: React.FC<{ regions: RegionProgress; period: OverviewPeriod; onOpen: (link: string) => void; part?: 'table' | 'meters'; title?: string }> = ({ regions, period, onOpen, part, title }) => {
  const rows = regionTableRows(regions);
  const words = PERIOD_WORDS[period];
  const meters = regionMeters(regions);
  return (
    <div className={part ? 'h-full min-w-0' : 'grid grid-cols-1 gap-4 lg:grid-cols-[2fr_1fr]'}>
      {part !== 'meters' && <section className={`eq-panel p-0 ${part ? 'h-full' : ''}`} aria-label="Regions" data-testid="manager-regions">
        <header className="border-b border-line px-4 py-2.5">
          <h3 className="text-[16px] font-semibold text-ink">{title ?? `Regions: Sales quotations ${words}`}</h3>
        </header>
        <div className="overflow-x-auto">
          <table className={`eq-stack-phone eq-stack-plain w-full ${part ? 'text-[14px] [&_thead]:bg-brand-surface [&_td]:py-2.5' : 'text-[12px]'}`}>
            <thead>
              <tr className="text-left text-slate-600">
                <th className="px-4 py-1.5 font-normal">Region</th>
                <th className={`${NUM} font-normal`}>Received</th>
                <th className={`${NUM} font-normal`} title="With the office now">Open now</th>
                <th className={`${NUM} font-normal`}>In the box</th>
                <th className={`${NUM} font-normal`} title="Taken by an engineer, not finished yet">{part ? 'In progress or on hold' : 'In progress'}</th>
                <th className={`${NUM} font-normal`} title="Released, returned to Sales or rejected">Finished</th>
                <th className={`${NUM} font-normal`}>Released</th>
                <th className="px-4 py-1.5 text-right font-normal" title="Finished within 3 working days">On time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key, row, indent, sum, link }) => (
                <tr key={key} className={`border-t border-line ${sum && row.label !== 'Export' ? 'bg-brand-surface font-semibold' : ''}`} data-testid="manager-region-row">
                  <td className={`py-1.5 ${indent ? 'pl-8 pr-4' : 'px-4'}`}>
                    {link ? (
                      <button type="button" className="text-left text-ink hover:underline" onClick={() => onOpen(link)} title={`Open work of ${row.label}`}>
                        {row.label}
                      </button>
                    ) : (
                      <span className="text-ink">{row.label}</span>
                    )}
                  </td>
                  <td className={NUM} data-label="Received">{row.received}</td>
                  <td className={NUM} data-label="Open now">{row.openNow}</td>
                  <td className={NUM} data-label="In the box">{row.inBox}</td>
                  <td className={NUM} data-label={part ? 'In progress or on hold' : 'In progress'}>{row.working}</td>
                  <td className={NUM} data-label="Finished">{row.finished}</td>
                  <td className={NUM} data-label="Released">{row.released}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums" data-label="On time">{percentText(row.onTimePct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={part ? 'sr-only' : 'px-4 py-2 text-[11px] text-slate-600'}>Received and finished count {words}; open now is the office at this moment. Days count Sunday to Thursday only.</p>
      </section>}
      {part !== 'table' && <ChartFrame
        title={`Local and Export: finished ${words}`}
        rows={meters.map((m) => ({ label: m.label, value: `${m.done} finished, ${m.total - m.done} open now` }))}
        valueHead="Finished, open"
        testId="manager-regions-chart"
      >
        <div className="space-y-4">
          {meters.map((m) => (
            <DoneMeter
              key={m.key}
              label={m.label}
              done={m.done}
              total={m.total}
              onPickOpen={m.openLink ? () => onOpen(m.openLink!) : undefined}
              testId={`manager-meter-${m.key.toLowerCase()}`}
            />
          ))}
          <p className="text-[11px] text-slate-600">Done: finished {words}. Not done: with the office now.</p>
        </div>
      </ChartFrame>}
    </div>
  );
};
