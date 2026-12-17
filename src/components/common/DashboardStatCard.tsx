import React from 'react';

export type DashboardStatIcon = React.ComponentType<{ className?: string }>;

export interface DashboardStatCardProps {
  icon?: DashboardStatIcon;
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

export const DashboardStatCard: React.FC<DashboardStatCardProps> = ({
  icon: Icon,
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

  return (
    <div
      className={`eq-panel eq-panel-in border-t-4 border-t-[#0050a2] flex flex-col h-full w-full min-w-0 ${
        compact ? 'px-3 py-2 min-h-[120px]' : 'px-4 py-3 min-h-[112px]'
      } ${selected ? 'border-[#0050a2] bg-[#eef4fa]' : 'border-[#ccdcec]'} ${className}`}
    >
      <div
        className={`flex items-center gap-1.5 min-w-0 ${compact ? 'h-4' : 'min-h-[1.125rem]'}`}
      >
        {Icon ? (
          <Icon
            className={`${compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} text-[#3373b5] stroke-[1.5] shrink-0`}
            aria-hidden
          />
        ) : null}
        <h3
          className={`${compact ? 'text-[12px] truncate' : 'text-[12px]'} font-normal text-[#3373b5] leading-tight`}
          title={label}
        >
          {label}
        </h3>
      </div>
      {/* Spaces between the label, the number and the subtitle keep them apart when the card is read as text
          ("Done today 6 6 Sales · 0 VIP", not "Done today66 Sales"); the flex column does not show them. */}
      {' '}
      {onViewAll ? (
        <button
          type="button"
          onClick={onViewAll}
          className={`${compact ? 'text-[20px] mt-1' : 'text-[30px] mt-1'} leading-tight font-normal text-black text-left break-words tabular-nums hover:text-[#0050a2]`}
        >
          <StatValue value={value} />
        </button>
      ) : (
        <p
          className={`${compact ? 'text-[20px] mt-1' : 'text-[30px] mt-1'} leading-tight font-normal text-black break-words tabular-nums`}
        >
          <StatValue value={value} />
        </p>
      )}
      {' '}
      {subtitle ? (
        <div className={`${compact ? 'text-[11px] mt-1 space-y-0' : 'text-[12px] mt-1.5 space-y-0.5'} text-black`}>
          {subtitle}
        </div>
      ) : null}
      {onViewAll ? (
        <div className={`${compact ? 'mt-auto pt-1.5' : 'mt-auto pt-2'} flex justify-end`}>
          <button
            type="button"
            onClick={onViewAll}
            className={`${compact ? 'text-[11px]' : 'text-[12px]'} font-medium text-[#0050a2] hover:underline`}
          >
            {viewAllLabel}
          </button>
        </div>
      ) : (
        <div className="mt-auto" />
      )}
    </div>
  );
};
