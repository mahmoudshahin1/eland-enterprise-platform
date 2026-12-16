import React from 'react';
import { InquiryVersionExpander, InquiryVersionRows } from '../inquiry-quotation/InquiryVersionRows';
import { inquiryHasEarlierVersions } from '../../domain/inquiryVersioning';
import { VersionLabel } from '../ui';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { InquiryExpandPanel } from './CustomerInquiryExpandPanel';
import { InquiryStatusBadge, RowActions } from './CustomerInquiryListParts';
import type { CustomerInquiryListState } from './useCustomerInquiryList';

/**
 * The customer inquiry register as a table (the default view): one row per inquiry, earlier versions
 * behind the version expander. Split out of CustomerInquiryList.tsx.
 */
export function CustomerInquiryTable({ list }: { list: CustomerInquiryListState }) {
  const {
    jwtToken,
    rows,
    inquiryRows,
    selectedIds,
    setSelectedIds,
    toggleSelected,
    allSelected,
    visibleIds,
    expandedId,
    setExpandedId,
    openInquiry,
    menuId,
    setMenuId,
    menuRef,
    runAction,
  } = list;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs min-w-[860px]">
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
                aria-label="Select all inquiries on this page"
              />
            </th>
            <th className="px-3 py-3">Inquiry No.</th>
            <th className="px-3 py-3">Created Date</th>
            <th className="px-3 py-3">Project Name / Reference</th>
            <th className="px-3 py-3">Quantity</th>
            <th className="px-3 py-3">Status</th>
            <th className="px-3 py-3">Last Updated</th>
            <th className="px-3 py-3 text-end">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {inquiryRows.map((row) => {
            const inquiry = rows.find((item) => item.id === row.id);
            return (
              <React.Fragment key={row.id}>
                <tr
                  data-testid="customer-inquiry-row"
                  tabIndex={0}
                  // Phase 6: a click anywhere on the row opens the inquiry (its own controls keep their action).
                  onClick={(event) => {
                    if (shouldOpenOnRowClick(event)) openInquiry(row.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && event.key === 'Enter') openInquiry(row.id);
                  }}
                  className={`cursor-pointer hover:bg-brand-50/40 ${expandedId === row.id ? 'bg-brand-50/30' : ''}`}
                >
                  <td className="px-3 py-3">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(row.id)}
                      onChange={() => toggleSelected(row.id)}
                      aria-label={`Select ${row.inquiryNumber}`}
                    />
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                    <InquiryVersionExpander
                      expanded={expandedId === row.id}
                      inquiryNumber={row.inquiryNumber}
                      hasEarlierVersions={Boolean(inquiry && inquiryHasEarlierVersions(inquiry))}
                      onToggle={() => setExpandedId((id) => (id === row.id ? null : row.id))}
                    />
                    <button
                      type="button"
                      className="font-mono font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                      title={`Open ${row.inquiryNumber}`}
                      onClick={() => openInquiry(row.id)}
                    >
                      {row.inquiryNumber}{' '}
                      <VersionLabel version={row.versionRow} className="ms-1" />
                    </button>
                    </span>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap text-slate-600">{row.createdDate}</td>
                  <td className="px-3 py-3 text-slate-700 max-w-[12rem] truncate" title={row.projectName}>
                    {row.projectName}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">{row.quantityLabel}</td>
                  <td className="px-3 py-3">
                    <InquiryStatusBadge label={row.statusLabel} tone={row.statusTone} detail={row.statusDetail} />
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap text-slate-500">{row.lastUpdated}</td>
                  <td className="px-3 py-3">
                    <RowActions
                      actions={row.actions}
                      open={menuId === row.id}
                      menuRef={menuId === row.id ? menuRef : undefined}
                      onView={() => openInquiry(row.id)}
                      onToggleMenu={() => setMenuId((id) => (id === row.id ? null : row.id))}
                      onAction={(action) => runAction(action, row.id)}
                    />
                  </td>
                </tr>
                {expandedId === row.id && inquiry ? (
                  <tr>
                    <td colSpan={8} className="bg-slate-50/70 p-0">
                      {inquiryHasEarlierVersions(inquiry) && (
                        <InquiryVersionRows token={jwtToken} inquiryId={inquiry.id} onOpen={(versionId) => openInquiry(versionId)} />
                      )}
                      <InquiryExpandPanel
                        inquiry={inquiry}
                        onOpen={() => openInquiry(inquiry.id)}
                        onCopy={() => runAction('copy', inquiry.id)}
                      />
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
