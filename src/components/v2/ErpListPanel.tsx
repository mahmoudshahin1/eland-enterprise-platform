/** A list of the V2 pages: title, search, tools and one table. */
import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Button, Card, Input, LoadingState, PermissionState, Table, TBody, Td, Th, THead, Tr } from '../ui';
import { shouldOpenOnRowClick } from '../ui/rowClick';

export interface ErpListColumn<T> {
  id: string;
  header: string;
  accessor: (row: T) => React.ReactNode;
  sortable?: boolean;
  className?: string;
  /** A figure column: right-aligned. */
  numeric?: boolean;
}

export interface ErpListPanelProps<T> {
  title: string;
  subtitle?: string;
  rows: T[];
  columns: ErpListColumn<T>[];
  rowKey: (row: T) => string;
  searchPlaceholder?: string;
  searchFilter?: (row: T, q: string) => boolean;
  primaryAction?: { label: string; onClick: () => void; disabled?: boolean };
  emptyMessage?: string;
  /** Said in place of the empty message while the rows are on their way. */
  loadingMessage?: string | null;
  permissionDenied?: boolean;
  toolbarExtra?: React.ReactNode;
  onRowClick?: (row: T) => void;
  /** The key of the row that is open beside the list. */
  selectedKey?: string | null;
}

export function ErpListPanel<T>({
  title,
  subtitle,
  rows,
  columns,
  rowKey,
  searchPlaceholder = 'Filter…',
  searchFilter,
  primaryAction,
  emptyMessage = 'No rows.',
  loadingMessage,
  permissionDenied,
  toolbarExtra,
  onRowClick,
  selectedKey,
}: ErpListPanelProps<T>) {
  const [q, setQ] = useState('');
  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query || !searchFilter) return rows;
    return rows.filter((r) => searchFilter(r, query));
  }, [rows, q, searchFilter]);

  if (permissionDenied) return <PermissionState moduleName={title} />;

  return (
    <Card
      flushBody
      className="overflow-hidden"
      title={title}
      subtitle={subtitle}
      action={
        primaryAction && (
          <Button size="sm" onClick={primaryAction.onClick} disabled={primaryAction.disabled}>
            {primaryAction.label}
          </Button>
        )
      }
      footer={<p className="eq-muted">{filtered.length} row(s)</p>}
    >
      {(searchFilter || toolbarExtra) && (
        <div className="flex flex-wrap items-center gap-2.5 px-[18px] pt-3">
          {searchFilter && (
            <div className="relative min-w-0 flex-1 basis-56 sm:max-w-xs">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input type="search" aria-label={`Search ${title.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} className="ps-9" />
            </div>
          )}
          {toolbarExtra}
        </div>
      )}
      <Table className="mt-3 !border-0 !shadow-none">
        <THead>
          <Tr>
            {columns.map((c) => (
              <Th key={c.id} numeric={c.numeric} className={c.className}>
                {c.header}
              </Th>
            ))}
          </Tr>
        </THead>
        <TBody>
          {filtered.map((row) => {
            const key = rowKey(row);
            const selected = selectedKey === key;
            return (
              <Tr
                key={key}
                aria-selected={onRowClick ? selected : undefined}
                className={`${onRowClick ? 'cursor-pointer hover:bg-brand-50' : ''} ${selected ? 'bg-tint' : ''}`.trim()}
                onClick={onRowClick ? (event) => shouldOpenOnRowClick(event) && onRowClick(row) : undefined}
              >
                {columns.map((c, i) => (
                  <Td key={c.id} numeric={c.numeric} className={c.className}>
                    {onRowClick && i === 0 ? (
                      <button type="button" className="eq-link" onClick={() => onRowClick(row)}>
                        {c.accessor(row)}
                      </button>
                    ) : (
                      c.accessor(row)
                    )}
                  </Td>
                ))}
              </Tr>
            );
          })}
          {filtered.length === 0 && (
            <Tr>
              <Td colSpan={columns.length}>
                {loadingMessage ? <LoadingState inline text={loadingMessage} className="justify-center py-6" /> : <p className="py-6 text-center text-muted">{emptyMessage}</p>}
              </Td>
            </Tr>
          )}
        </TBody>
      </Table>
    </Card>
  );
}
