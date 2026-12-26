import React from 'react';
import { Download } from 'lucide-react';
import { Button, Card } from '../../ui';
import { CardTable, Note, SearchInput } from './MasterParts';

/** One master list: its name with how many match, the search, the Excel export and the table. `shown` says when only the first rows are drawn. */
export const GridCard: React.FC<{
  title: string;
  note?: React.ReactNode;
  q: string;
  setQ: (v: string) => void;
  searchPlaceholder: string;
  onExport: () => void;
  total: number;
  shown?: number;
  minWidth: number;
  emptyText: string;
  children: React.ReactNode;
}> = ({ title, note, q, setQ, searchPlaceholder, onExport, total, shown = total, minWidth, emptyText, children }) => (
  <Card
    title={title}
    subtitle={note}
    flushBody
    className="overflow-hidden"
    action={
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder={searchPlaceholder} />
        <Button variant="secondary" leadingIcon={Download} onClick={onExport}>Export Excel</Button>
      </div>
    }
  >
    <div className="mt-3.5">
      {total === 0 ? (
        <div className="eq-panel-pad pt-0"><Note>{emptyText}</Note></div>
      ) : (
        <CardTable scroll minWidth={minWidth}>{children}</CardTable>
      )}
      {shown < total && <p className="eq-muted border-t border-line px-[18px] py-2.5">The first {shown.toLocaleString('en-US')} rows are shown. Search to find the others; the Excel file holds them all.</p>}
    </div>
  </Card>
);
