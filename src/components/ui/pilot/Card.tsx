import React from 'react';

/** R13-2 (D9): the pilot's outlined panel — a light border and a soft shadow, lifting slightly when pressable. */
export const Card: React.FC<{ pressable?: boolean; className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>> = ({
  pressable,
  className = '',
  children,
  ...rest
}) => (
  <div className={`pilot-card p-4 ${pressable ? 'pilot-pressable' : ''} ${className}`} {...rest}>
    {children}
  </div>
);

/** The same panel with a tinted, borderless fill (the accent tint) — for a highlighted card among plain ones. */
export const SolidCard: React.FC<{ className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>> = ({ className = '', children, ...rest }) => (
  <div className={`pilot-card pilot-card--solid p-4 ${className}`} {...rest}>
    {children}
  </div>
);
