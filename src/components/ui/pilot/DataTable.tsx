import React from 'react';

export interface DataTableColumn<Row> {
  key: string;
  header: string;
  render: (row: Row) => React.ReactNode;
  align?: 'left' | 'right';
}

/** R13-2 (D9): a plain, read-only data table — the pilot screens never add an action this list doesn't already have. */
export function DataTable<Row>({ columns, rows, rowKey, emptyText = 'Nothing to show.' }: { columns: DataTableColumn<Row>[]; rows: Row[]; rowKey: (row: Row) => string; emptyText?: string }) {
  if (rows.length === 0) {
    return (
      <div className="pilot-card p-4 text-[13px]" style={{ color: 'var(--pilot-fg-subtle)' }}>
        {emptyText}
      </div>
    );
  }
  return (
    <div className="pilot-card overflow-x-auto">
      <table className="eq-stack-phone eq-stack-plain w-full text-[13px]">
        <thead>
          <tr style={{ borderBottom: '1px solid var(--pilot-border)' }}>
            {columns.map((col) => (
              <th key={col.key} className={`px-3 py-2 font-semibold ${col.align === 'right' ? 'text-right' : 'text-left'}`} style={{ color: 'var(--pilot-fg-subtle)' }}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} style={{ borderBottom: '1px solid var(--pilot-border)' }}>
              {columns.map((col) => (
                <td key={col.key} data-label={col === columns[0] ? undefined : col.header} className={`px-3 py-2 ${col.align === 'right' ? 'text-right' : 'text-left'}`}>
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
