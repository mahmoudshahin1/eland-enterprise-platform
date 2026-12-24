import React, { useRef } from 'react';

export interface PilotTabItem {
  id: string;
  label: React.ReactNode;
  testId?: string;
}

/** R13-11 (D9): the pilot's tab bar — underline in the accent colour, left/right arrows move between tabs. Controlled by the screen. */
export const PilotTabs: React.FC<{ items: PilotTabItem[]; activeId: string; onChange: (id: string) => void; label?: string }> = ({ items, activeId, onChange, label }) => {
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const move = (from: number, step: number) => {
    const next = items[(from + step + items.length) % items.length];
    onChange(next.id);
    refs.current.get(next.id)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="pilot-tabs">
      {items.map((item, i) => (
        <button
          key={item.id}
          ref={(node) => {
            if (node) refs.current.set(item.id, node);
            else refs.current.delete(item.id);
          }}
          type="button"
          role="tab"
          aria-selected={item.id === activeId}
          tabIndex={item.id === activeId ? 0 : -1}
          className="pilot-tab"
          data-testid={item.testId}
          onClick={() => onChange(item.id)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              move(i, 1);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              move(i, -1);
            }
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
};
