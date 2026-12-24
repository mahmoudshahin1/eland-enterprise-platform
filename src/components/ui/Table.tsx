import React from 'react';

/**
 * Design-system Table primitives. Item 9.5: one calm table for the whole app. The styling lives
 * once in the .eq-table class in src/index.css (36px rows, 11px uppercase labels with letter
 * spacing, a light header); a figure column passes `numeric` to right-align it in tabular digits.
 * The panel around it takes the shared panel radius and shadow (item 9.3).
 * Compose as: <Table><THead>…</THead><TBody>…</TBody></Table>.
 */
export const Table: React.FC<{ children: React.ReactNode; className?: string; minWidth?: number }> = ({
  children,
  className = '',
  minWidth,
}) => (
  <div className={`eq-panel overflow-auto ${className}`}>
    <table className="eq-table min-w-full" style={minWidth ? { minWidth } : undefined}>
      {children}
    </table>
  </div>
);

export const THead: React.FC<{ children: React.ReactNode }> = ({ children }) => <thead>{children}</thead>;

export const TBody: React.FC<{ children: React.ReactNode }> = ({ children }) => <tbody>{children}</tbody>;

export const Tr: React.FC<React.HTMLAttributes<HTMLTableRowElement>> = ({ className = '', ...props }) => (
  <tr className={className} {...props} />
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
  <td className={`${numeric ? 'eq-num' : ''} text-slate-800 ${className}`.trim()} {...props}>
    {children}
  </td>
);
