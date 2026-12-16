import React from 'react';
import { Eye } from 'lucide-react';
import { Badge, VersionLabel } from '../ui';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { IconButton } from './CustomerInquiryListParts';
import type { CustomerInquiryListState } from './useCustomerInquiryList';

/** The customer quotation register as cards. Split out of CustomerInquiryList.tsx. */
export function CustomerQuotationCards({ list }: { list: CustomerInquiryListState }) {
  const { quotationRows, selectedIds, toggleSelected, openInquiry } = list;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 p-4">
      {quotationRows.map((row) => (
        <div
          key={row.id}
          className="eq-panel eq-panel-pad hover:border-slate-300 transition-all flex flex-col justify-between"
        >
          <div>
            <div className="flex items-start justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <input
                  type="checkbox"
                  checked={selectedIds.has(row.id)}
                  onChange={() => toggleSelected(row.id)}
                  className="rounded-none border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                <button
                  type="button"
                  className="font-mono font-bold text-sm text-brand-600 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                  title={`Open ${row.quotationNumber}`}
                  onClick={() => openInquiry(row.inquiryId, 'quotation')}
                >
                  {row.quotationNumber}
                </button>
                <VersionLabel version={row.versionRow} />
              </div>
              <Badge tone={row.statusTone}>{row.statusLabel}</Badge>
            </div>
            <div className="space-y-1.5">
              <p className="font-bold text-sm text-slate-800 truncate">{row.projectName}</p>
              <p className="text-xs text-slate-500 font-mono">
                Ref:{' '}
                <button
                  type="button"
                  className="font-mono text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                  title={`Open ${row.inquiryNumber}`}
                  onClick={() => openInquiry(row.inquiryId)}
                >
                  {row.inquiryNumber}
                </button>
              </p>
              <div className="text-[11px] text-slate-400 space-y-0.5 pt-1">
                <p>Issued: {row.issuedDate}</p>
                <p>Valid until: {row.validUntil}</p>
              </div>
              <p className="mt-2 text-xl font-bold font-display text-slate-900">{row.totalLabel}</p>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-end">
            <button
              type="button"
              onClick={() => openInquiry(row.inquiryId, 'quotation')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-none text-xs font-semibold bg-brand-500 text-white hover:bg-brand-600 transition-colors shadow-2xs"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>View Quotation</span>
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The customer quotation register as a table (the default view). Split out of CustomerInquiryList.tsx. */
export function CustomerQuotationTable({ list }: { list: CustomerInquiryListState }) {
  const { quotationRows, selectedIds, setSelectedIds, toggleSelected, allSelected, visibleIds, openInquiry } = list;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs min-w-[760px]">
        <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wide text-[11px]">
          <tr>
            <th className="px-3 py-3 w-10">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() => {
                  if (allSelected) setSelectedIds(new Set());
                  else setSelectedIds(new Set(visibleIds));
                }}
                aria-label="Select all quotations on this page"
              />
            </th>
            <th className="px-3 py-3">Quotation No.</th>
            <th className="px-3 py-3">Inquiry No.</th>
            <th className="px-3 py-3">Project</th>
            <th className="px-3 py-3">Issued</th>
            <th className="px-3 py-3">Valid Until</th>
            <th className="px-3 py-3">Total</th>
            <th className="px-3 py-3">Status</th>
            <th className="px-3 py-3 text-end">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {quotationRows.map((row) => (
            <tr
              key={row.id}
              data-testid="customer-quotation-row"
              tabIndex={0}
              // Phase 6: a click anywhere on the row opens the quotation.
              onClick={(event) => {
                if (shouldOpenOnRowClick(event)) openInquiry(row.inquiryId, 'quotation');
              }}
              onKeyDown={(event) => {
                if (event.target === event.currentTarget && event.key === 'Enter') openInquiry(row.inquiryId, 'quotation');
              }}
              className="cursor-pointer hover:bg-brand-50/40"
            >
              <td className="px-3 py-3">
                <input
                  type="checkbox"
                  checked={selectedIds.has(row.id)}
                  onChange={() => toggleSelected(row.id)}
                />
              </td>
              <td className="px-3 py-3 font-mono font-semibold text-brand-700 whitespace-nowrap">
                {/* Item 3: the number is the primary link into that quotation's inquiry. */}
                <button
                  type="button"
                  className="font-mono font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                  title={`Open ${row.quotationNumber}`}
                  onClick={() => openInquiry(row.inquiryId, 'quotation')}
                >
                  {row.quotationNumber}
                </button>
                <VersionLabel version={row.versionRow} className="ms-1.5" />
              </td>
              <td className="px-3 py-3 font-mono">
                <button
                  type="button"
                  className="font-mono text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                  title={`Open ${row.inquiryNumber}`}
                  onClick={() => openInquiry(row.inquiryId)}
                >
                  {row.inquiryNumber}
                </button>
              </td>
              <td className="px-3 py-3 text-slate-700">{row.projectName}</td>
              <td className="px-3 py-3 whitespace-nowrap">{row.issuedDate}</td>
              <td className="px-3 py-3 whitespace-nowrap">{row.validUntil}</td>
              <td className="px-3 py-3 whitespace-nowrap">{row.totalLabel}</td>
              <td className="px-3 py-3">
                <Badge tone={row.statusTone}>{row.statusLabel}</Badge>
              </td>
              <td className="px-3 py-3">
                <div className="flex justify-end gap-1">
                  <IconButton label="View quotation" onClick={() => openInquiry(row.inquiryId, 'quotation')}>
                    <Eye className="h-4 w-4" />
                  </IconButton>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
