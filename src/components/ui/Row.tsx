import React from 'react';
import type { RowTone } from './rowTone';

export interface RowListProps {
  children: React.ReactNode;
  label?: string;
  className?: string;
  testId?: string;
}

/** A list of raised rows: quotations, orders, cases, requests. */
export const RowList: React.FC<RowListProps> = ({ children, label, className = '', testId }) => (
  <ul className={`eq-rows ${className}`.trim()} aria-label={label} data-testid={testId}>
    {children}
  </ul>
);

export interface RowProps extends React.LiHTMLAttributes<HTMLLIElement> {
  /** Its colour (rowTone.ts). */
  tone?: RowTone;
}

/** One raised row of a RowList. */
export const Row: React.FC<RowProps> = ({ tone = 'info', className = '', children, ...props }) => (
  <li className={`eq-row ${className}`.trim()} data-tone={tone} {...props}>
    {children}
  </li>
);

/** The number of a quotation, an order or a case: opens the record, and takes the colour of a late or returned row. */
export const RowNumber: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({ className = '', children, type: _type, disabled, ...props }) =>
  props.onClick ? (
    <button type="button" disabled={disabled} className={`eq-row-no hover:underline ${className}`.trim()} {...props}>
      {children}
    </button>
  ) : (
    <b className={`eq-row-no ${className}`.trim()} {...(props as React.HTMLAttributes<HTMLElement>)}>{children}</b>
  );
