import React from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { customerInquiryDetailPath } from '../../app/shellRoutes';
import type { CustomerServiceCaseListItem, CustomerServiceMeta } from '../../services/customerServiceApiService';
import { Badge, Button, EmptyState, Input, LoadingState, RowNumber, Select, Table, TBody, Td, Th, THead, Tr } from '../ui';
import { caseRowTone, caseStatusLabel, caseStatusTone, formatSupportDate, supportPageNumbers } from './supportCenterPresentation';

export interface SupportCaseFilters {
  searchInput: string;
  categoryId: string;
  status: string;
  dateFrom: string;
  dateTo: string;
}

interface SupportCaseListProps {
  meta: CustomerServiceMeta | null;
  filters: SupportCaseFilters;
  /** The search text is applied on Enter; every other filter at once. */
  onFilter: (next: Partial<SupportCaseFilters>) => void;
  onSearch: () => void;
  rows: CustomerServiceCaseListItem[];
  loading: boolean;
  total: number;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  onOpen: (id: string) => void;
  onNew: () => void;
}

/** The customer's cases: filters, the raised rows (cards on a phone) and the pages. */
export function SupportCaseList({
  meta,
  filters,
  onFilter,
  onSearch,
  rows,
  loading,
  total,
  page,
  pageSize,
  onPage,
  onPageSize,
  onOpen,
  onNew,
}: SupportCaseListProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="space-y-3">
      <div className="eq-panel eq-panel-pad grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="relative col-span-2 md:col-span-4">
          <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            value={filters.searchInput}
            onChange={(e) => onFilter({ searchInput: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSearch();
            }}
            placeholder="Search by case no., subject, inquiry no."
            className="!ps-9"
            aria-label="Search cases"
          />
        </div>
        <label className="eq-label min-w-0">
          Category
          <Select value={filters.categoryId} onChange={(e) => onFilter({ categoryId: e.target.value })}>
            <option value="">All</option>
            {(meta?.categories || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="eq-label min-w-0">
          Status
          <Select value={filters.status} onChange={(e) => onFilter({ status: e.target.value })}>
            <option value="">All</option>
            {(meta?.statuses || []).map((s) => (
              <option key={s.code} value={s.code}>
                {caseStatusLabel(s.code)}
              </option>
            ))}
          </Select>
        </label>
        <label className="eq-label min-w-0">
          From
          <Input type="date" value={filters.dateFrom} onChange={(e) => onFilter({ dateFrom: e.target.value })} />
        </label>
        <label className="eq-label min-w-0">
          To
          <Input type="date" value={filters.dateTo} onChange={(e) => onFilter({ dateTo: e.target.value })} />
        </label>
      </div>

      {loading ? (
        <LoadingState inline text="Loading cases…" className="eq-panel justify-center py-14" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No support cases yet"
          hint={
            <>
              <p>Raise a complaint or support request linked to one of your Energya inquiries.</p>
              <Button variant="secondary" size="sm" leadingIcon={Plus} className="mt-3" onClick={onNew}>
                New Complaint / Support Request
              </Button>
            </>
          }
        />
      ) : (
        <>
          <div className="hidden md:block">
            <Table raised minWidth={860}>
              <THead>
                <tr>
                  <Th>Case No.</Th>
                  <Th>Date</Th>
                  <Th>Subject</Th>
                  <Th>Category</Th>
                  <Th>Related Inquiry</Th>
                  <Th>Status</Th>
                  <Th numeric>Actions</Th>
                </tr>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <Tr key={row.id} tone={caseRowTone(row.status)}>
                    <Td>
                      <RowNumber onClick={() => onOpen(row.id)}>{row.caseNumber}</RowNumber>
                    </Td>
                    <Td className="whitespace-nowrap">{formatSupportDate(row.createdAt)}</Td>
                    <Td className="break-words">{row.subject}</Td>
                    <Td>{row.categoryName}</Td>
                    <Td className="whitespace-nowrap">
                      {row.inquiryId ? (
                        <Link className="eq-link" to={customerInquiryDetailPath(row.inquiryId)}>
                          {row.inquiryNumber}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </Td>
                    <Td>
                      <Badge tone={caseStatusTone(row.status)}>{caseStatusLabel(row.status)}</Badge>
                    </Td>
                    <Td numeric>
                      <Button variant="secondary" size="sm" onClick={() => onOpen(row.id)}>
                        View
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
          <div className="space-y-2 md:hidden">
            {rows.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onOpen(row.id)}
                data-tone={caseRowTone(row.status)}
                className="eq-row block w-full space-y-1 text-start"
              >
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="eq-row-no">{row.caseNumber}</span>
                  <Badge tone={caseStatusTone(row.status)}>{caseStatusLabel(row.status)}</Badge>
                </span>
                <span className="block break-words text-sm font-semibold text-ink">{row.subject}</span>
                <span className="block text-[13px] text-muted">
                  {row.categoryName} · {row.inquiryNumber || 'No inquiry'} · {formatSupportDate(row.createdAt)}
                </span>
              </button>
            ))}
          </div>
          <div className="eq-panel flex flex-wrap items-center justify-between gap-3 px-[18px] py-3 text-[13px] text-muted">
            <p>
              Showing {total === 0 ? 0 : (page - 1) * pageSize + 1} to {Math.min(page * pageSize, total)} of {total} cases
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                Rows per page
                <select className="eq-input !h-9 !py-1" value={String(pageSize)} onChange={(e) => onPageSize(Number(e.target.value))}>
                  {[5, 10, 25].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {supportPageNumbers(page, pageCount).map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-label={`Page ${n}`}
                    aria-current={n === page ? 'page' : undefined}
                    onClick={() => onPage(n)}
                    className={`h-9 min-w-9 rounded-btn px-2 font-semibold ${n === page ? 'bg-brand-500 text-white' : 'text-brand-500 hover:bg-tint'}`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
