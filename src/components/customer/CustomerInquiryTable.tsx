import React from 'react';
import { InquiryVersionExpander, InquiryVersionRows } from '../inquiry-quotation/InquiryVersionRows';
import { inquiryHasEarlierVersions } from '../../domain/inquiryVersioning';
import { Table, TBody, Td, Th, THead, Tr, VersionLabel } from '../ui';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { InquiryExpandPanel } from './CustomerInquiryExpandPanel';
import { InquiryStatusBadge, RowActions } from './CustomerInquiryListParts';
import { customerRowTone } from './customerInquiryListPresentation';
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
    <Table raised minWidth={900}>
        <THead>
          <tr>
            <Th className="w-10">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() => {
                  if (allSelected) setSelectedIds(new Set());
                  else setSelectedIds(new Set(visibleIds));
                }}
                aria-label="Select all inquiries on this page"
              />
            </Th>
            <Th>Inquiry No.</Th>
            <Th>Created Date</Th>
            <Th>Project Name / Reference</Th>
            <Th numeric>Quantity</Th>
            <Th>Status</Th>
            <Th>Last Updated</Th>
            <Th numeric>Actions</Th>
          </tr>
        </THead>
        <TBody>
          {inquiryRows.map((row) => {
            const inquiry = rows.find((item) => item.id === row.id);
            return (
              <React.Fragment key={row.id}>
                <Tr
                  tone={customerRowTone(row.statusTone)}
                  data-testid="customer-inquiry-row"
                  tabIndex={0}
                  // Phase 6: a click anywhere on the row opens the inquiry (its own controls keep their action).
                  onClick={(event) => {
                    if (shouldOpenOnRowClick(event)) openInquiry(row.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && event.key === 'Enter') openInquiry(row.id);
                  }}
                  className="cursor-pointer"
                >
                  <Td>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(row.id)}
                      onChange={() => toggleSelected(row.id)}
                      aria-label={`Select ${row.inquiryNumber}`}
                    />
                  </Td>
                  <Td className="whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                    <InquiryVersionExpander
                      expanded={expandedId === row.id}
                      inquiryNumber={row.inquiryNumber}
                      hasEarlierVersions={Boolean(inquiry && inquiryHasEarlierVersions(inquiry))}
                      onToggle={() => setExpandedId((id) => (id === row.id ? null : row.id))}
                    />
                    <button
                      type="button"
                      className="eq-row-no hover:underline"
                      title={`Open ${row.inquiryNumber}`}
                      onClick={() => openInquiry(row.id)}
                    >
                      {row.inquiryNumber}{' '}
                      <VersionLabel version={row.versionRow} className="ms-1 !font-sans" />
                    </button>
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap">{row.createdDate}</Td>
                  <Td className="min-w-[10rem] break-words">
                    {row.projectName}
                  </Td>
                  <Td numeric className="whitespace-nowrap">{row.quantityLabel}</Td>
                  <Td>
                    <InquiryStatusBadge label={row.statusLabel} tone={row.statusTone} detail={row.statusDetail} />
                  </Td>
                  <Td className="whitespace-nowrap">{row.lastUpdated}</Td>
                  <Td>
                    <RowActions
                      actions={row.actions}
                      open={menuId === row.id}
                      menuRef={menuId === row.id ? menuRef : undefined}
                      onView={() => openInquiry(row.id)}
                      onToggleMenu={() => setMenuId((id) => (id === row.id ? null : row.id))}
                      onAction={(action) => runAction(action, row.id)}
                    />
                  </Td>
                </Tr>
                {expandedId === row.id && inquiry ? (
                  <tr>
                    <td colSpan={8} className="!px-0">
                      <InquiryExpandPanel
                        inquiry={inquiry}
                        onOpen={() => openInquiry(inquiry.id)}
                        onCopy={() => runAction('copy', inquiry.id)}
                      />
                      {inquiryHasEarlierVersions(inquiry) && (
                        <div className="eq-panel mb-2 overflow-auto">
                          <InquiryVersionRows token={jwtToken} inquiryId={inquiry.id} onOpen={(versionId) => openInquiry(versionId)} />
                        </div>
                      )}
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            );
          })}
        </TBody>
    </Table>
  );
}
