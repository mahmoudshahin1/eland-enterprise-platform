import React from 'react';
import { Picture, type PictureName } from '../ui/Picture';

export type DashboardStatIcon = React.ComponentType<{ className?: string }>;

export interface DashboardStatCardProps {
  icon?: DashboardStatIcon;
  /** A realistic picture in place of the icon, on a manager's dashboard only (ui/Picture.tsx). */
  picture?: PictureName;
  /** What the figure says: late in red, returned in teal, near the limit in amber, done in green. */
  tone?: 'info' | 'late' | 'returned' | 'near' | 'done' | 'copper' | 'honey';
  /** Its place in a row of cards with no state of their own (0, 1, 2, 3...): the icon boxes take the light colours in turn. */
  turn?: number;
  label: string;
  value: React.ReactNode;
  onViewAll?: () => void;
  viewAllLabel?: string;
  subtitle?: React.ReactNode;
  selected?: boolean;
  className?: string;
  /** Compact is for dense costing dashboards; other screens keep the default size. */
  size?: 'default' | 'compact';
}

/**
 * Item 9.4: a whole, non-negative number counts up once on mount (CSS only, under 200ms, off under
 * reduced motion). The number stays in the page as text for screen readers and tests; the animated
 * copy is decorative. Anything else (text, formatted figures, a dash) renders as it is.
 */
export function countUpTarget(value: React.ReactNode): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

const StatValue: React.FC<{ value: React.ReactNode }> = ({ value }) => {
  const target = countUpTarget(value);
  if (target == null) return <>{value ?? '\u2014'}</>;
  return (
    <>
      <span
        aria-hidden="true"
        className="eq-countup"
        style={{ ['--eq-count-to' as string]: target } as React.CSSProperties}
      />
      <span className="sr-only">{target}</span>
    </>
  );
};

/** The light colours of the icon boxes in a row of cards: blue, green, honey, copper, and again. */
const ICON_TURN = ['info', 'done', 'honey', 'copper'] as const;

export const DashboardStatCard: React.FC<DashboardStatCardProps> = ({
  icon: Icon,
  picture,
  tone,
  turn,
  label,
  value,
  onViewAll,
  viewAllLabel = 'View all',
  subtitle,
  selected = false,
  className = '',
  size = 'default',
}) => {
  const compact = size === 'compact';
  const figure = <StatValue value={value} />;
  const valueClass = `eq-stat-value ${compact ? '!text-[20px]' : ''}`;
  return (
    <div
      className={`eq-panel eq-panel-in flex h-full w-full min-w-0 flex-col ${selected ? '!border-brand-500 !bg-tint' : ''} ${className}`}
      data-selected={selected || undefined}
    >
      <div className={`eq-stat ${compact ? '!p-3.5' : ''}`} data-tone={tone ?? (turn === undefined ? 'info' : ICON_TURN[turn % ICON_TURN.length])}>
        {picture ? (
          <span className="row-span-2">
            <Picture name={picture} size={compact ? 34 : 46} />
          </span>
        ) : Icon ? (
          <span className="eq-stat-icon" aria-hidden>
            <Icon />
          </span>
        ) : null}
        <h3 className={`eq-stat-label ${picture || Icon ? '' : 'col-span-2'}`} title={label}>
          {label}
        </h3>
        {/* Spaces between the label, the number and the subtitle keep them apart when the card is read as text
            ("Done today 6 6 Sales · 0 VIP", not "Done today66 Sales"); the grid does not show them. */}
        {' '}
        {onViewAll ? (
          <button type="button" onClick={onViewAll} className={`${valueClass} rounded-field text-start hover:text-brand-500`}>
            {figure}
          </button>
        ) : (
          <p className={valueClass}>{figure}</p>
        )}
        {' '}
        {subtitle ? <div className="eq-stat-note space-y-0.5">{subtitle}</div> : null}
      </div>
      {onViewAll ? (
        <div className={`mt-auto flex justify-end ${compact ? 'px-3.5 pb-3' : 'px-[18px] pb-3.5'}`}>
          <button type="button" onClick={onViewAll} className="eq-link text-[13px]">
            {viewAllLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
};
