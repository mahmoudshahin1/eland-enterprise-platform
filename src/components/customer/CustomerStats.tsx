import React from 'react';

export interface CustomerStat {
  id: string;
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: 'info' | 'late' | 'near' | 'done' | 'copper' | 'honey';
  title?: string;
  /** Set on a figure that filters the list below it. */
  pressed?: boolean;
  onClick?: () => void;
  tour?: string;
}

const COLUMNS: Record<number, string> = {
  3: 'sm:grid-cols-3',
  4: 'lg:grid-cols-4',
  5: 'md:grid-cols-3 xl:grid-cols-5',
  6: 'sm:grid-cols-3 xl:grid-cols-6',
};

/**
 * The row of key figures on the customer pages: the shared stat look (.eq-stat), where the whole card opens or
 * filters a list. (The shared DashboardStatCard opens through its number and its link, so it cannot be a filter.)
 */
export function CustomerStats({ stats, label }: { stats: CustomerStat[]; label: string }) {
  return (
    <section aria-label={label} className={`grid grid-cols-2 gap-3 ${COLUMNS[stats.length] ?? 'lg:grid-cols-4'}`}>
      {stats.map(({ id, icon: Icon, ...stat }) => {
        const body = (
          <span className="eq-stat h-full !p-3.5" data-tone={stat.tone ?? 'info'}>
            {Icon ? (
              <span className="eq-stat-icon" aria-hidden>
                <Icon />
              </span>
            ) : null}
            <span className={`eq-stat-label ${Icon ? '' : 'col-span-2'}`}>{stat.label}</span>{' '}
            <span className={`eq-stat-value ${Icon ? '' : 'col-span-2'}`}>{stat.value}</span>{' '}
            {stat.note ? <span className="eq-stat-note !mt-1.5">{stat.note}</span> : null}
          </span>
        );
        return stat.onClick ? (
          <button
            key={id}
            type="button"
            title={stat.title}
            aria-pressed={stat.pressed}
            data-tour={stat.tour}
            onClick={stat.onClick}
            className={`eq-panel min-w-0 text-start hover:border-brand-500 ${stat.pressed ? '!border-brand-500 !bg-tint' : ''}`}
          >
            {body}
          </button>
        ) : (
          <div key={id} className="eq-panel min-w-0" title={stat.title} data-tour={stat.tour}>
            {body}
          </div>
        );
      })}
    </section>
  );
}
