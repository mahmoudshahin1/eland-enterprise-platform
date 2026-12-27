import React from 'react';
import type { RowTone } from './rowTone';

/**
 * Design-system Table primitives. Item 9.5: one calm table for the whole app. The styling lives
 * once in the .eq-table class in src/styles/shape-a.css (a light header, sentence-case labels); a figure column passes `numeric` to right-align it in tabular digits.
 * The panel around it takes the shared panel radius and shadow (item 9.3).
 * `raised` is for lists of quotations, orders and cases: every row is a raised strip in the colour of its state,
 * given on each row as `<Tr tone={rowTone({ late, returned })}>`.
 * Compose as: <Table><THead>…</THead><TBody>…</TBody></Table>.
 */
export const Table: React.FC<{ children: React.ReactNode; className?: string; minWidth?: number; raised?: boolean }> = ({
  children,
  className = '',
  minWidth,
  raised = false,
}) => (
  <div className={`eq-panel overflow-auto ${raised ? 'px-3 pb-2.5' : ''} ${className}`.trim()}>
    <table className={`eq-table min-w-full${raised ? ' eq-table-rows' : ''}`} style={minWidth ? { minWidth } : undefined}>
      {children}
    </table>
  </div>
);

/** On a phone each row is a card of "name: value" lines; give every cell a `data-label`. */
export const TABLE_PHONE_ROWS = 'eq-stack-phone max-sm:[&_table]:!block max-sm:[&_table]:!min-w-0 max-sm:[&_td]:!px-1 max-sm:[&_td]:!h-auto max-sm:[&_td]:!whitespace-normal';

export const THead: React.FC<{ children: React.ReactNode }> = ({ children }) => <thead>{children}</thead>;

export const TBody: React.FC<{ children: React.ReactNode }> = ({ children }) => <tbody>{children}</tbody>;

export const Tr: React.FC<React.HTMLAttributes<HTMLTableRowElement> & { tone?: RowTone }> = ({ className = '', tone, ...props }) => (
  <tr className={tone ? `eq-row ${className}`.trim() : className} data-tone={tone} {...props} />
);

export interface CellProps extends React.TdHTMLAttributes<HTMLTableCellElement> {
  children?: React.ReactNode;
  className?: string;
  /** A figure column: right-aligned, tabular digits. */
  numeric?: boolean;
}

export const Th: React.FC<CellProps & React.ThHTMLAttributes<HTMLTableHeaderCellElement>> = ({
  children,
  className = '',
  numeric = false,
  ...props
}) => (
  <th scope="col" className={`${numeric ? 'eq-num' : ''} ${className}`.trim() || undefined} {...props}>
    {children}
  </th>
);

export const Td: React.FC<CellProps> = ({ children, className = '', numeric = false, ...props }) => (
  <td className={`${numeric ? 'eq-num' : ''} text-ink ${className}`.trim()} {...props}>
    {children}
  </td>
);
