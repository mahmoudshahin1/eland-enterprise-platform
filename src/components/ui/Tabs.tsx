import React, { useLayoutEffect, useRef, useState } from 'react';

/**
 * Design-system Tabs — a horizontal, underline-style tab bar (controlled).
 * Keeps state in the parent so it composes with routing or local state
 * without imposing a router dependency.
 *
 * Item 9.4: the orange underline slides to the active tab (CSS transition, under 200ms, off under
 * reduced motion). Until the bar has been measured (first paint, server render) the active tab
 * draws its own underline, so a tab is never shown without one.
 */
export interface TabItem {
  id: string;
  label: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  className?: string;
  /** Content placed at the end of the bar, after the tabs (for example an "Expand all" link). */
  trailing?: React.ReactNode;
  /** Accessible name for the tab list. */
  label?: string;
}

interface IndicatorBox {
  left: number;
  width: number;
}

export const Tabs: React.FC<TabsProps> = ({ items, activeId, onChange, className = '', trailing, label }) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const [box, setBox] = useState<IndicatorBox | null>(null);

  useLayoutEffect(() => {
    const bar = barRef.current;
    const active = tabRefs.current.get(activeId);
    if (!bar || !active) {
      setBox(null);
      return;
    }
    const measure = () => setBox({ left: active.offsetLeft, width: active.offsetWidth });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(active);
    return () => observer.disconnect();
  }, [activeId, items]);

  return (
    <div
      ref={barRef}
      role="tablist"
      aria-label={label}
      className={`relative flex items-center gap-1 border-b border-line overflow-x-auto no-scrollbar ${className}`}
    >
      {items.map((item) => {
        const active = item.id === activeId;
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            ref={(node) => {
              if (node) tabRefs.current.set(item.id, node);
              else tabRefs.current.delete(item.id);
            }}
            role="tab"
            aria-selected={active}
            disabled={item.disabled}
            type="button"
            onClick={() => onChange(item.id)}
            className={[
              'inline-flex items-center gap-1.5 px-[14px] py-3 -mb-px text-[14px] border-b-[3px] whitespace-nowrap transition-colors',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-500',
              'disabled:opacity-40 disabled:pointer-events-none',
              active && !box ? 'border-brand-500' : 'border-transparent',
              'rounded-field font-semibold',
              active ? 'text-brand-500' : 'text-muted hover:text-ink',
            ].join(' ')}
          >
            {Icon ? <Icon className="h-4 w-4" /> : null}
            {item.label}
          </button>
        );
      })}
      {trailing ? <div className="ms-auto shrink-0">{trailing}</div> : null}
      {box ? (
        <span
          aria-hidden="true"
          data-testid="tab-indicator"
          className="eq-tab-indicator"
          style={{ width: box.width, transform: `translateX(${box.left}px)` }}
        />
      ) : null}
    </div>
  );
};
